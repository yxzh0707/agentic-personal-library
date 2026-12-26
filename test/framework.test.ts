import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { invokeLibraryTool } from '../src/agent-tools.ts';
import { archiveReading, decide, openVault, stage, withdraw } from '../src/storage.ts';
import { refreshNavigation } from '../src/navigation.ts';
import { vectorKey } from '../src/semantic.ts';

function isolated(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'library-smoke-'));
  const db = openVault(dir, true);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { db, dir };
}

test('a topic opens original evidence without changing the formal knowledge base', async (t) => {
  const { db, dir } = isolated(t);
  const data = { name: 'sample.md', topics: ['A/B'], bytes: Buffer.from('# Source\n\nReference AB-172') };
  const doc = await stage(db, data);
  assert.equal((await stage(db, data)).duplicate, true);
  const look = (scope: object) =>
    invokeLibraryTool(db, dir, { name: 'find_sources', scope, query: 'AB-172' }).evidence;
  assert.equal(look({}).length, 0);
  const first = look({ topic: 'A/B' })[0];
  assert.equal(first.id, doc.id);
  assert.equal(first.text, 'Reference AB-172');
  assert.equal(first.revision, doc.revision);
  decide(db, doc.id, doc.token, 'source');
  assert.equal(look({})[0].part, first.part);
  withdraw(db, doc.id, doc.token);
  assert.equal(look({ raw: true }).length, 0);
});

test('a local navigation rebuild is incremental and excludes private readings', async (t) => {
  const { db, dir } = isolated(t);
  archiveReading(db, { name: 'private.txt', bytes: Buffer.from('local-only') });
  await stage(db, { name: 'index.txt', topics: ['A'], bytes: Buffer.from('visible text') });
  const stub = {
    key: vectorKey,
    encode(input: string[]) {
      assert.ok(input.every((s) => !s.includes('local-only') && !s.includes('private')));
      return input.map(() => Float32Array.from({ length: 1024 }, (_, i) => Number(i === 0)));
    },
  };
  assert.equal(refreshNavigation(db, dir, stub).indexed, 2);
  assert.equal(refreshNavigation(db, dir, stub).indexed, 0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM vectors').get()?.n, 0);

  const sync = (text: string) =>
    stage(db, {
      name: 'shift.md',
      linked: { project: 'line', path: 'shift.md' },
      topics: ['A'],
      bytes: Buffer.from(text),
    });
  const prior = await sync('Previous report');
  refreshNavigation(db, dir, stub);
  const next = await sync('Current report');
  const current = () =>
    invokeLibraryTool(
      db,
      dir,
      { name: 'find_sources', scope: { project: 'line' }, query: 'current version' },
      stub.encode(['lookup'])[0],
    ).evidence;
  assert.deepEqual(current(), []);
  const rebuilt = refreshNavigation(db, dir, stub);
  assert.equal(rebuilt.reused, 2);
  assert.equal(rebuilt.documents, 3);
  assert.deepEqual(
    current().map((e) => e.id),
    [next.id],
  );
  assert.equal(refreshNavigation(db, dir, stub).indexed, 0);
  assert.equal(
    invokeLibraryTool(db, dir, {
      name: 'read_source',
      document: prior.id,
      revision: prior.revision,
      part: 1,
    }).evidence[0].text,
    'Previous report',
  );
});

test('an offline handoff carries only a scoped read request and no text or history', async (t) => {
  const { assistant } = await import('../src/assistant.ts');
  const { db, dir } = isolated(t);
  const secret = 'A protected local reading.';
  const local = archiveReading(db, { name: 'owner.txt', bytes: Buffer.from(secret) });
  const a = await stage(db, {
    name: 'one.md',
    bytes: Buffer.from('Reference ZX-172. Check the original.'),
    topics: ['Project/A'],
  });
  await stage(db, {
    name: 'two.md',
    bytes: Buffer.from('Reference ZX-172. A different project.'),
    topics: ['Project/B'],
  });
  const helper = assistant(db, dir, async () => assert.fail('A handoff cannot start a model'), false);
  const changes = () => db.prepare('select total_changes() as n').get()?.n;
  const before = changes();
  const query = async (scope: object, question = 'ZX-172') =>
    helper.post({ op: 'handoff', question, scope }) as Promise<{ prompt: string; total: number }>;
  for (const scope of [{ document: a.id }, { topic: 'Project/A' }, {}]) {
    const task = await query(scope);
    assert.doesNotMatch(task.prompt, /protected|Check the original|different project|owner\.txt|one\.md/);
    assert.ok(!task.prompt.includes(dir));
    assert.equal(task.total, Object.keys(scope).length === 0 ? 0 : 1);
    const call = JSON.parse(task.prompt.split('\n').find((s) => s.startsWith('{'))!);
    assert.deepEqual(call.scope, scope);
    const result = invokeLibraryTool(db, dir, call);
    assert.deepEqual(
      result.evidence.map((e) => e.id),
      task.total ? [a.id] : [],
    );
  }
  const intent = async (tool: string, question: string) => {
    const { prompt } = (await helper.post({
      op: 'handoff',
      question,
      scope: { topic: 'Project/A' },
      tool,
    })) as { prompt: string };
    const call = JSON.parse(prompt.split('\n').find((s) => s.startsWith('{'))!);
    invokeLibraryTool(db, dir, call);
    return call;
  };
  for (const name of ['find_knowledge', 'find_experience', 'list_sources', 'prepare_request']) {
    assert.equal((await intent(name, 'ZX-172')).name, name);
  }
  assert.equal((await intent('find_sources', 'Q'.repeat(351))).name, 'list_sources');
  await assert.rejects(intent('approve', 'ZX-172'));
  await assert.rejects(query({ document: local.id }));
  await assert.rejects(query({}, secret));
  await assert.rejects(query({ topic: 'Project/A', raw: true }));
  await assert.rejects(query({ topic: 'Unknown' }));
  await assert.rejects(helper.post({ op: 'handoff', scope: {}, question: 'x', approve: true }));
  assert.equal(changes(), before);
});

test('on-demand mode rejects automatic backlog requests even from an older tab', async (t) => {
  const { assistant } = await import('../src/assistant.ts');
  const { reflectionSetting, reflectionInfo } = await import('../src/reflection.ts');
  const { db, dir } = isolated(t);
  reflectionSetting(db, true);
  const previous = process.env.LIBRARY_ON_DEMAND;
  process.env.LIBRARY_ON_DEMAND = '1';
  const calls: string[] = [];
  const generate = async (method: string): Promise<never> => {
    calls.push(method);
    throw Error('unexpected model call');
  };
  try {
    const active = assistant(db, dir, generate, true);
    const offline = assistant(db, dir, generate, false);
    assert.equal(active.overview().onDemand, true);
    assert.equal(offline.overview().online, false);
    const auto = { op: 'start', mode: 'reflect', includeToday: false, scope: {}, question: 'Yesterday' };
    await assert.rejects(active.post(auto), /手动/);
    await assert.rejects(offline.post({ ...auto, includeToday: true }), /离线/);
    assert.equal(reflectionInfo(db).enabled, true);
    assert.deepEqual(calls, []);
  } finally {
    if (previous === undefined) delete process.env.LIBRARY_ON_DEMAND;
    else process.env.LIBRARY_ON_DEMAND = previous;
  }
});
