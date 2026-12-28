import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { relatedSource } from '../scripts/related-source.ts';
import { runAgentTool } from '../src/agent-actions.ts';
import { archiveReading, openVault, project } from '../src/storage.ts';
import { vectorKey } from '../src/semantic.ts';
import { vaultStamp } from '../src/read-model.ts';

const protocol = 'related-source/1';
const vector = (x: number) => {
  const v = new Float32Array(1024);
  v[0] = x;
  v[1] = Math.sqrt(1 - x * x);
  return v;
};
const query = '哪一轮需要重新核对样本？';

async function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'library-offline-locator-'));
  const writer = openVault(dir, true);
  const db = openVault(dir, false, true);
  t.after(() => {
    db.close();
    writer.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const add = async (path: string, text: string, project = 'lab') => {
    const result = await runAgentTool(writer, dir, { name: 'ingest', path, data: { text } }, { project });
    const { id, revision } = JSON.parse(JSON.stringify(result));
    return { id, revision, part: 1 };
  };
  const a = await add('first.txt', '第二轮应核验缺失项。');
  const b = await add('second.txt', '研讨会明天开始。');
  const req = { protocol, query, refs: [a, b] };
  const run = (raw: unknown, scores = [0.85, 0.35], effect?: () => void) =>
    relatedSource(db, dir, 'lab', raw, () => ({
      key: vectorKey,
      encode: (texts) => {
        effect?.();
        assert.deepEqual(texts, [query, '第二轮应核验缺失项。', '研讨会明天开始。']);
        return [vector(1), ...scores.map(vector)];
      },
    }));
  return { db, dir, writer, add, req, run };
}

test('Optional related text only returns a current locator. A tie and a weak neighbour abstain', async (t) => {
  const { db, req, run } = await fixture(t);
  const stamp = vaultStamp(db);
  const result = run(req);
  assert.equal(result.status, 'candidate');
  const { sourceVersion, ...ref } = result.pin;
  assert.deepEqual(ref, req.refs[0]);
  assert.match(sourceVersion, /^[a-f0-9]{64}$/);
  assert.deepEqual(Object.keys(result).sort(), ['pin', 'protocol', 'status']);
  for (const scores of [
    [0.83, 0.8],
    [0.6, 0.1],
    [0.8, 0.8],
  ])
    assert.deepEqual(run(req, scores), { protocol, status: 'none' });
  for (const scores of [[0.8], [NaN, 0.1], [0.9, 1.1]]) assert.throws(() => run(req, scores));
  assert.equal(vaultStamp(db), stamp);
});

test('Unknown, unavailable, historical and other-project ids fail before inference. A change during encoding invalidates a locator', async (t) => {
  const { writer, add, req, run } = await fixture(t);
  const hidden = archiveReading(writer, {
    name: 'hidden.txt',
    bytes: Buffer.from('Reserved content must never be encoded'),
  });
  const foreign = await add('other.txt', 'No access', 'elsewhere');
  let calls = 0;
  const attempt = (input: unknown) => run(input, undefined, () => calls++);
  for (const query of ['AB-19 漏项', 'ＡＢ_１７', 'report.md missing file', '复查', 'small query']) {
    assert.deepEqual(attempt({ ...req, query }), { protocol, status: 'keyword' });
  }
  for (const input of [
    { ...req, project: 'elsewhere' },
    { ...req, query: 'Reserved content must never be encoded' },
    { ...req, refs: [] },
    { ...req, refs: [req.refs[0]] },
    { ...req, refs: [req.refs[0], req.refs[0]] },
    { ...req, refs: Array.from({ length: 97 }, (_, i) => ({ ...req.refs[0], part: i + 1 })) },
  ])
    assert.throws(() => attempt(input));
  const a = req.refs[0];
  for (const other of [
    foreign,
    { ...a, id: hidden.id },
    { ...a, id: 'f'.repeat(20) },
    { ...a, revision: 3 },
    { ...a, part: 15 },
  ]) {
    assert.throws(() => attempt({ ...req, refs: [req.refs[1], other] }), /No current source selection/);
  }
  assert.throws(() =>
    run(req, undefined, () =>
      archiveReading(writer, { name: 'changed.txt', bytes: Buffer.from('Another owner-only record') }),
    ),
  );
  await add('first.txt', '替换第二轮安排。');
  assert.throws(() => attempt(req));
  assert.equal(calls, 0);
});

test('The locator never guesses a vault, follows a scope from stdin, or starts an encoder for an identifier', async (t) => {
  const { dir, req } = await fixture(t);
  const command = (data: string, home?: string) =>
    spawnSync(process.execPath, [join(project, 'scripts', 'related-source.ts'), '--project', 'lab'], {
      encoding: 'utf8',
      env: { HOME: dir, ...(home ? { LIBRARY_HOME: home } : {}) },
      input: data,
    });
  const record = JSON.stringify({ ...req, query: 'AB-19' });
  assert.equal(command(record).status, 1);
  const missing = join(dir, 'absent');
  assert.equal(command(record, missing).status, 1);
  assert.equal(existsSync(missing), false);
  for (const bad of [
    record.replace('{', '{"project":"lab",'),
    record.replace('{', '{"query":"hidden",'),
    record.repeat(100),
  ]) {
    const run = command(bad, dir);
    assert.equal(run.status, 1);
    assert.equal(run.stdout, '');
    assert.doesNotMatch(run.stderr, /AB-19|hidden/);
  }
  const ok = command(record, dir);
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(JSON.parse(ok.stdout), { protocol, status: 'keyword' });
});
