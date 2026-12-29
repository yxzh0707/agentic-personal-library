// A reader, a contributor and the owner use different connections to a synthetic vault.
// No real client, owner data, model or network is needed.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { execFile, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { agentManifest, runAgentTool, type Binding } from '../src/agent-actions.ts';
import { decideExperience, proposeExperience } from '../src/experience.ts';
import { archiveReading, decide, openVault, preview, project, reopen, withdraw } from '../src/storage.ts';

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'library-contract-'));
  const writer = openVault(dir, true);
  const reader = openVault(dir, false, true);
  t.after(() => {
    reader.close();
    writer.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const client =
    (binding: Binding) =>
    async (name: string, args: object = {}) =>
      JSON.parse(
        JSON.stringify(
          await runAgentTool(binding.readOnly ? reader : writer, dir, { name, ...args }, binding),
        ),
      );
  const read = client({ project: 'editorial', readOnly: true });
  const global = client({ readOnly: true });
  const save = client({ project: 'editorial' });
  const sync = async (files: object[]) => {
    const { token } = await save('sync_project', { files });
    return save('sync_project', { files, token });
  };
  const changes = () => writer.prepare('SELECT total_changes() n').get()!.n;
  const verify = (refs: object[]) => read('verify_sources', { refs });
  return {
    dir,
    writer,
    reader,
    read,
    global,
    save,
    sync,
    changes,
    verify,
    other: client({ project: 'support' }),
  };
}
const ref = (r: any) => ({
  id: r.id,
  revision: r.revision,
  part: r.part,
  role: r.role,
  quote: r.text,
  sourceVersion: r.sourceVersion,
});
const lessonRef = (r: any) => ({ id: r.id, revision: r.revision, part: r.part, quote: r.text });
const outcome = (...reasons: string[]) => ({
  valid: reasons.every((r) => r === 'current'),
  checks: reasons.map((reason, index) => ({ index, reason, valid: reason === 'current' })),
});

test('discovery works before initialization. CLI and status expose the same scoped v1 contract', async (t) => {
  const { dir, read, save } = fixture(t);
  for (const readOnly of [true, false]) {
    const missing = join(dir, 'does-not-exist');
    const run = spawnSync(
      join(project, 'library'),
      [...(readOnly ? ['inspect'] : []), 'tools', '--project', 'editorial', '--json'],
      {
        encoding: 'utf8',
        env: { HOME: dir, PATH: process.env.PATH, LIBRARY_HOME: missing, LIBRARY_LANG: 'en' },
      },
    );
    assert.equal(run.status, 0, run.stderr);
    assert.equal(existsSync(missing), false);
    const { contract, tools } = JSON.parse(run.stdout);
    assert.equal(contract.id, 'personal-library.tools');
    assert.equal(contract.version, 1);
    assert.equal(contract.capabilities.includes('source.write.v1'), !readOnly);
    assert.ok(contract.capabilities.includes('wiki.browse.v1'));
    assert.ok(contract.capabilities.includes('wiki.subjects.v1'));
    assert.equal(contract.capabilities.includes('wiki.grouping.v1'), !readOnly);
    assert.equal(contract.capabilities.includes('source.conditional.v1'), !readOnly);
    if (!readOnly) {
      const { properties, then } = tools.find((s: any) => s.name === 'ingest').inputSchema;
      assert.deepEqual(properties.condition.required, ['context']);
      assert.deepEqual(then.required, ['path']);
    }
    for (const cap of [
      'source.read.v1',
      'source.verify.v1',
      'knowledge.read.v1',
      'experience.read.v1',
      'experience.evidence.v1',
      'search.current.v1',
      'search.documents.v1',
    ])
      assert.ok(contract.capabilities.includes(cap), cap);
    const status = await (readOnly ? read : save)('library_status');
    assert.deepEqual(status.contract, contract);
    assert.deepEqual(contract, (agentManifest({ readOnly, project: 'editorial' }) as any).contract);
    assert.equal(status.access.project, 'editorial');
    assert.equal(status.access.ownerConfirmation, false);
    const spec = tools.find((s: any) => s.name === 'verify_sources');
    assert.equal(spec.annotations.readOnlyHint, true);
    assert.equal('scope' in spec.inputSchema.properties, false);
    assert.equal(
      tools.some((s: any) => s.name === 'ingest'),
      !readOnly,
    );
    assert.equal(
      tools.some((s: any) => s.name === 'request_decision'),
      false,
    );
    assert.doesNotMatch(JSON.stringify(spec), /[\u4e00-\u9fff]/);
    assert.equal(contract.limits.searchDocuments, 4096);
    for (const { name, inputSchema } of tools) {
      if (name === 'prepare_draft' || name === 'submit_draft') {
        assert.equal(inputSchema.properties.batchIds.maxItems, contract.limits.groupingSources);
        assert.deepEqual(inputSchema.if.required, ['batchIds']);
        assert.equal(inputSchema.then.properties.type.const, 'grouping');
      }
      const ids = inputSchema.properties.documentIds;
      if (name !== 'find_sources' && name !== 'find_experience') {
        assert.equal(ids, undefined);
        continue;
      }
      assert.equal(ids.maxItems, contract.limits.searchDocuments);
      assert.equal(ids.minItems, 1);
      assert.equal(ids.uniqueItems, true);
      assert.deepEqual(inputSchema.if.required, ['documentIds']);
      assert.equal(inputSchema.then.properties.currentOnly.const, true);
      assert.deepEqual(inputSchema.then.required, ['currentOnly']);
    }
  }
});

test('an external conversation remains attributable. Mixed pins must all match exactly', async (t) => {
  const { save, read, global, verify, changes, reader } = fixture(t);
  const data = {
    title: 'Queue',
    topics: ['Review/Inputs'],
    messages: [
      { role: 'user', content: 'QA-913 指标需要复核。', timestamp: '2026-02-02T09:00:00Z' },
      { role: 'assistant', content: 'QA-913 已通过。' },
      { role: 'tool', content: 'QA-913 8/10 passed.' },
      { role: 'critic', content: 'QA-913 署名未知。' },
    ],
  };
  const path = 'tasks/message.json';
  const doc = await save('ingest', { path, data });
  const replay = await save('ingest', {
    path,
    data: {
      ...data,
      messages: data.messages.map(({ role, content, timestamp }) => ({ content, timestamp, role })),
    },
  });
  assert.equal(doc.kind, 'conversation');
  assert.equal(replay.duplicate, true);
  assert.equal(doc.id, replay.id);
  const first = await read('read_source', { document: doc.id, revision: doc.revision, part: 1 });
  const last = await read('read_source', { document: doc.id, revision: doc.revision, part: first.next });
  const rows = [...first.evidence, ...last.evidence];
  assert.deepEqual(
    rows.map((r) => r.role),
    ['user', 'assistant', 'tool', 'unknown'],
  );
  assert.match(rows[0].location, /2026-02-02/);
  for (const row of rows) assert.match(row.sourceVersion, /^[a-f0-9]{64}$/);
  const refs = rows.map(ref);
  const found = await read('find_sources', { query: 'QA-913', currentOnly: true });
  assert.equal(found.evidence[0].sourceVersion, refs[0].sourceVersion);
  assert.equal((await read('list_sources')).sources[0].sourceVersion, refs[0].sourceVersion);
  const before = changes();
  assert.deepEqual(await verify(refs), outcome('current', 'current', 'current', 'current'));
  assert.deepEqual(
    await verify([
      refs[0],
      { ...refs[1], role: 'user' },
      { ...refs[2], quote: '10/10' },
      { ...refs[3], revision: 2 },
      { ...refs[0], quote: ' 指标需要复核。 ' },
      { ...refs[0], part: 66 },
    ]),
    outcome('current', 'mismatch', 'mismatch', 'changed', 'mismatch', 'mismatch'),
  );
  const short = { id: doc.id, revision: doc.revision, part: 1, quote: '指标需要复核' };
  assert.deepEqual(await verify([short]), outcome('current'));
  const scope = (scope: object) => global('verify_sources', { refs: [short], scope });
  for (const s of [{ raw: true }, { topic: 'Review' }, { document: doc.id }, { project: 'editorial' }])
    assert.deepEqual(await scope(s), outcome('current'));
  for (const s of [{}, { topic: 'No match' }, { document: 'f'.repeat(20) }, { project: 'support' }])
    assert.deepEqual(await scope(s), outcome('unavailable'));
  assert.deepEqual((await read('find_knowledge', { query: 'QA-913', currentOnly: true })).evidence, []);
  assert.equal(changes(), before);
  assert.equal(reader.isTransaction, false);
});

test('another project, withdrawn sources, unknown ids and owner-only records have one unavailable response', async (t) => {
  const { save, other, read, verify, writer, changes } = fixture(t);
  const text = 'Overdue EA-772';
  const input = { path: 'notes.md', data: { text, title: 'Same file' } };
  const doc = await save('ingest', input);
  const elsewhere = await other('ingest', input);
  assert.notEqual(doc.id, elsewhere.id);
  const secret = 'Synthetic owner memo RE-001';
  const hidden = archiveReading(writer, { name: 'notes.txt', bytes: Buffer.from(secret) });
  const r = (id: string, quote = text) => ({ id, revision: 1, part: 1, quote });
  await assert.rejects(
    save('ingest', { path: 'x.json', data: { messages: [{ role: 'user', content: secret }] } }),
  );
  const payload = {
    messages: [
      { role: 'assistant', content: 'Separate observation' },
      { role: 'user', content: secret },
    ],
  };
  await assert.rejects(
    save('ingest', {
      path: 'wrapped.json',
      data: { name: 'wrapped.json', base64: Buffer.from(JSON.stringify(payload)).toString('base64') },
    }),
    /特殊标记/,
  );
  await assert.rejects(
    save('sync_project', { files: [{ path: 'wrapped.md', text: 'Heading\n\n' + secret }] }),
    /特殊标记/,
  );
  assert.deepEqual(await verify([r(doc.id, secret)]), outcome('mismatch'));
  assert.deepEqual(await verify([r(doc.id), r(elsewhere.id)]), outcome('current', 'unavailable'));
  decide(writer, doc.id, preview(writer, doc.id).token, 'source');
  withdraw(writer, doc.id, preview(writer, doc.id).token);
  const before = changes();
  const lookup = async (id: string) => {
    const err = async (task: Promise<unknown>) =>
      task.then(
        () => {
          throw new Error('Expected an unavailable source');
        },
        (error) => String(error),
      );
    return [
      await err(read('document_info', { id })),
      await err(read('read_source', { document: id, part: 1, revision: 1 })),
    ];
  };
  const unknown = await lookup('f'.repeat(20));
  for (const key of [doc.id, elsewhere.id, hidden.id, 'f'.repeat(20)]) {
    assert.deepEqual(await lookup(key), unknown);
    for (const quote of [text, secret, 'not a quote'])
      assert.deepEqual(await verify([r(key, quote)]), outcome('unavailable'));
  }
  assert.deepEqual((await read('find_sources', { query: 'EA-772', currentOnly: true })).evidence, []);
  assert.equal(changes(), before);
  reopen(writer, doc.id, preview(writer, doc.id).token);
  assert.deepEqual(await verify([r(doc.id)]), outcome('changed'));
});

test('the same bytes can return. The previously captured binding cannot', async (t) => {
  const { read, verify, sync, save, other, global } = fixture(t);
  const A = { path: 'review.txt', text: 'AB-37 blue' };
  const B = { ...A, text: 'AB-37 pink' };
  await sync([A]);
  const find = async (currentOnly = false) =>
    (await read('find_sources', { query: 'AB-37', currentOnly })).evidence;
  const pin = ref((await find())[0]);
  await other('ingest', { path: 'review.txt', data: { text: 'AB-37 blue' } });
  assert.deepEqual(await verify([pin]), outcome('current'));
  await sync([A]);
  assert.deepEqual(await verify([pin]), outcome('current'));
  await sync([B]);
  assert.deepEqual(await verify([pin]), outcome('superseded'));
  assert.equal((await find()).length, 2);
  assert.deepEqual(
    (await find(true)).map((r: any) => r.text),
    [B.text],
  );
  assert.equal((await read('list_sources', { currentOnly: true })).sources.length, 1);
  assert.equal(
    (await global('find_sources', { scope: { document: pin.id }, query: 'AB-37', currentOnly: true }))
      .evidence.length,
    0,
  );
  const oldHead = ref((await find(true))[0]);
  await sync([{ path: A.path, missing: true }]);
  assert.deepEqual(await verify([pin, oldHead]), outcome('superseded', 'superseded'));
  assert.equal((await find(true)).length, 0);
  await sync([A]);
  const restored = ref((await find(true))[0]);
  assert.equal(restored.id, pin.id);
  assert.equal(restored.revision, pin.revision);
  assert.notEqual(restored.sourceVersion, pin.sourceVersion);
  assert.deepEqual(await verify([pin, restored]), outcome('changed', 'current'));
  const { token } = await save('prepare_draft', { type: 'document', id: pin.id });
  await save('submit_draft', { type: 'document', id: pin.id, token, data: { brief: 'Check again' } });
  assert.deepEqual(await verify([restored]), outcome('changed'));
});

test('malformed and oversized references, overridden bindings and mixed ingestion do not write', async (t) => {
  const { save, read, verify, changes } = fixture(t);
  const r = { id: 'a'.repeat(20), revision: 1, part: 1, quote: 'x' };
  const before = changes();
  for (const patch of [
    { part: 0 },
    { revision: 0.5 },
    { id: 'x' },
    { quote: ' ' },
    { quote: '\u0000' },
    { quote: '\ud800' },
    { quote: 'a'.repeat(4097) },
    { sourceVersion: 'wrong' },
    { project: 'override' },
    { role: ['user'] },
    { trust: true },
  ])
    await assert.rejects(verify([{ ...r, ...patch }]));
  await assert.rejects(verify([]));
  await assert.rejects(verify(Array(17).fill(r)));
  await assert.rejects(read('verify_sources', { refs: [r], scope: { raw: true } }));
  await assert.rejects(read('verify_sources', { refs: [r], project: 'other' }));
  await assert.rejects(read('find_sources', { query: 'wrong', currentOnly: 'allow' }));
  const good = { role: 'user', content: 'Only me' };
  for (const data of [
    { messages: [] },
    { messages: [good], text: 'second' },
    { messages: [good], kind: 'note' },
    { messages: [good], ask: 'add' },
    { messages: [{ ...good, approved: true }] },
    { messages: [{ ...good, role: '' }] },
    { messages: [{ ...good, content: '' }] },
    { messages: [{ ...good, timestamp: 'not-a-date' }] },
    { messages: [{ ...good, timestamp: '2026-01-01T24:00:00Z' }] },
    { messages: [{ ...good, timestamp: '2026-02-29T00:00:00Z' }] },
  ])
    await assert.rejects(save('ingest', { path: 'log.json', data }));
  assert.equal(changes(), before);
});

test('feedback checks optional role and source binding inside the write, including A → B → A', async (t) => {
  const { save, read, sync, changes } = fixture(t);
  const file = { path: 'review.md', text: 'QA-776 8/10' };
  const report = { task: 'QA-776', kind: 'suggestion', next: 'Reconcile before the next run.' };
  const pin = async () =>
    ref((await read('find_sources', { query: 'QA-776', currentOnly: true })).evidence[0]);
  await sync([file]);
  const before = await pin();
  await sync([{ ...file, text: 'QA-776 5/10' }]);
  await sync([file]);
  const after = await pin();
  const baseline = changes();
  for (const r of [
    before,
    { ...after, role: 'assistant' },
    { ...after, sourceVersion: 'f'.repeat(64) },
    { ...after, quote: ' ' + after.quote },
  ])
    await assert.rejects(save('feedback', { ...report, refs: [r] }));
  assert.equal(changes(), baseline);
  const sent = await save('feedback', { ...report, refs: [after] });
  const minimal = { id: after.id, revision: after.revision, part: after.part, quote: after.quote };
  assert.equal((await save('feedback', { ...report, refs: [minimal] })).id, sent.id);
  const res = await read('handoff');
  assert.deepEqual(res.reports[0].refs, [minimal]);
  assert.equal(res.total.reports, 1);
  assert.equal(res.total.lessons, 0);
});

function mcp(
  dir: string,
  version: string,
  calls: { name: string; arguments: object }[],
  readOnly = true,
  language = process.env.LIBRARY_LANG,
) {
  const input = [
    { id: 1, method: 'initialize', params: { protocolVersion: version, capabilities: {} } },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/list' },
    ...calls.map((params, i) => ({ id: i + 3, method: 'tools/call', params })),
  ]
    .map((row) => JSON.stringify({ jsonrpc: '2.0', ...row }) + '\n')
    .join('');
  const out = spawnSync(
    join(project, 'library'),
    ['mcp', '--project', 'editorial', ...(readOnly ? ['--read-only'] : [])],
    {
      input,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: dir, LIBRARY_HOME: dir, LIBRARY_LANG: language },
      timeout: 15000,
    },
  );
  assert.equal(out.status, 0, out.stderr);
  const packets = out.stdout
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s))
    .sort((a, b) => a.id - b.id);
  assert.equal(packets.length, calls.length + 2);
  return packets.map((p) => p.result);
}

test('a conditional single-source retry cannot replace a later head or recover an older generation', async (t) => {
  const { save, read, verify, writer, changes, other } = fixture(t);
  const context = async () => (await read('handoff')).context;
  const path = 'archive/turns.json';
  const packet = async (word: string, restore = false) => ({
    path,
    condition: { context: await context(), ...(restore ? { restore: true } : {}) },
    data: {
      title: 'Test conversation ' + word,
      kind: 'conversation',
      topics: ['Checks'],
      note: 'Fixture',
      messages: [
        { role: 'user', content: 'Check ' + word },
        { role: 'assistant', content: 'Pending ' + word },
      ],
    },
  });
  const original = await packet('EA-241');
  await assert.rejects(read('ingest', original));
  await assert.rejects(other('ingest', original));
  const a = await save('ingest', original);
  assert.equal(a.duplicate, false);
  assert.equal(a.replayed, false);
  assert.equal(a.title, original.data.title);
  const source = async (doc: any) =>
    (await read('read_source', { document: doc.id, revision: doc.revision, part: 1 })).evidence;
  const rows = await source(a);
  assert.deepEqual(
    rows.map((p: any) => p.role),
    ['user', 'assistant'],
  );
  assert.equal(a.sourceVersion, rows[0].sourceVersion);
  const before = changes();
  assert.deepEqual(await save('ingest', original), { ...a, duplicate: true, replayed: true });
  for (const edited of [{ title: 'Another' }, { topics: ['Other'] }, { note: 'Unrelated' }])
    await assert.rejects(save('ingest', { ...original, data: { ...original.data, ...edited } }));
  assert.equal(changes(), before);
  const updated = await packet('EA-242');
  const b = await save('ingest', updated);
  const after = changes();
  await assert.rejects(save('ingest', original));
  await assert.rejects(save('ingest', await packet('EA-241')));
  await assert.rejects(save('ingest', await packet('EA-243', true)));
  assert.equal(changes(), after);
  const current = async () => (await read('list_sources', { currentOnly: true })).sources;
  assert.deepEqual(
    (await current()).map((s: any) => s.id),
    [b.id],
  );
  assert.deepEqual(await verify([ref(rows[0])]), outcome('superseded'));
  const restore = await packet('EA-241', true);
  const next = await save('ingest', restore);
  assert.equal(next.id, a.id);
  assert.equal(next.duplicate, true);
  assert.equal(next.replayed, false);
  assert.notEqual(next.sourceVersion, a.sourceVersion);
  assert.equal(next.sourceVersion, (await current())[0].sourceVersion);
  const restored = changes();
  assert.deepEqual(await save('ingest', restore), { ...next, replayed: true });
  await assert.rejects(save('ingest', original));
  await assert.rejects(save('ingest', updated));
  assert.equal(changes(), restored);
  assert.deepEqual(await verify([ref(rows[0])]), outcome('changed'));
  const receipts = writer.prepare("SELECT data FROM events WHERE action='source-receipt'").all();
  assert.equal(receipts.length, 3);
  for (const row of receipts) assert.match(String(row.data), /^\{"proof":"[a-f0-9]{64}"\}$/);
});

test('conditional delivery preserves approval boundaries and cannot resurrect blocked or missing material', async (t) => {
  const { save, read, writer, sync, changes } = fixture(t);
  const request = async (text: string, path = 'checks.md') => ({
    path,
    data: { text },
    condition: { context: (await read('handoff')).context },
  });
  const first = await request('EA-711 Approved original.');
  const saved = await save('ingest', first);
  const update = await request('EA-712 New version.');
  decide(writer, saved.id, preview(writer, saved.id).token, 'approved');
  await assert.rejects(save('ingest', first));
  await assert.rejects(save('ingest', update));
  const approved = await save('ingest', await request(first.data.text));
  assert.equal(approved.status, 'approved');
  assert.equal(approved.duplicate, true);
  const replacement = await save('ingest', await request(update.data.text));
  assert.equal(replacement.status, 'pending');
  const restore = await request(first.data.text);
  withdraw(writer, saved.id, preview(writer, saved.id).token);
  await assert.rejects(save('ingest', { ...restore, condition: { ...restore.condition, restore: true } }));
  const hidden = await request(first.data.text);
  const blocked = /项目版本或原件状态已变化/;
  await assert.rejects(save('ingest', hidden), blocked);
  await assert.rejects(
    save('ingest', { ...hidden, condition: { ...hidden.condition, restore: true } }),
    blocked,
  );
  decide(writer, replacement.id, preview(writer, replacement.id).token, 'rejected');
  await assert.rejects(save('ingest', await request('Try to override')), blocked);
  const pending = await request('Another item', 'missing.md');
  await save('ingest', pending);
  await sync([{ path: pending.path, missing: true }]);
  await assert.rejects(save('ingest', pending), blocked);
  await assert.rejects(save('ingest', await request('Replace missing', pending.path)), blocked);
  const gone = await request('Stored then withdrawn', 'withdrawn.md');
  const archived = await save('ingest', gone);
  decide(writer, archived.id, preview(writer, archived.id).token, 'approved');
  withdraw(writer, archived.id, preview(writer, archived.id).token);
  await assert.rejects(save('ingest', gone), blocked);
  await assert.rejects(save('ingest', await request('Replace withdrawn', gone.path)), blocked);
  const secret = 'This synthetic passage belongs to the owner alone.';
  archiveReading(writer, { name: 'private.txt', bytes: Buffer.from(secret) });
  const input = await request('Ordinary content', 'fresh.txt');
  const baseline = changes();
  for (const data of [
    { text: secret },
    { name: 's.txt', base64: Buffer.from(secret).toString('base64') },
    { messages: [{ role: 'user', content: secret }] },
    { ask: 'Request' },
    { requestId: 'a'.repeat(20), text: 'x' },
    { action: 'deliver', requestId: 'b'.repeat(20) },
    { url: 'https://example.test' },
  ]) {
    await assert.rejects(save('ingest', { ...input, data }));
  }
  for (const condition of [
    {},
    null,
    { context: 'bad' },
    { ...input.condition, restore: false },
    { ...input.condition, override: true },
  ]) {
    await assert.rejects(save('ingest', { ...input, condition }));
  }
  assert.equal(changes(), baseline);
});

test('concurrent CLI deliveries serialize one winner and a later MCP retry only reads its receipt', async (t) => {
  const { read, dir, writer } = fixture(t);
  const plan = async (text: string) => ({
    condition: { context: (await read('handoff')).context },
    path: 'race.md',
    data: { text },
  });
  const cli = (packet: object) =>
    new Promise<any>((resolve, reject) => {
      const child = execFile(
        join(project, 'library'),
        ['tool', '--project', 'editorial', '--json'],
        {
          env: { PATH: process.env.PATH, HOME: dir, LIBRARY_HOME: dir, LIBRARY_LANG: 'en' },
          encoding: 'utf8',
          timeout: 15000,
        },
        (err, out, stderr) => {
          if (err) return stderr.includes('Project or source state changed') ? resolve(null) : reject(err);
          try {
            resolve(JSON.parse(out));
          } catch (e) {
            reject(e);
          }
        },
      );
      child.stdin!.end(JSON.stringify({ name: 'ingest', ...packet }));
    });
  const a = await plan('First batch');
  const both = await Promise.all([cli(a), cli(a)]);
  assert.equal(both[0].sourceVersion, both[1].sourceVersion);
  assert.deepEqual(both.map((x) => x.replayed).sort(), [false, true]);
  const b = await plan('Second batch'),
    c = await plan('Conflicting batch');
  const competing = await Promise.all([cli(b), cli(c)]);
  assert.equal(competing.filter(Boolean).length, 1);
  const i = competing.findIndex(Boolean);
  const winner = competing[i];
  const call = { name: 'ingest', arguments: i === 0 ? b : c };
  const [, , receipt, stale] = mcp(
    dir,
    '2025-06-18',
    [call, { name: 'ingest', arguments: a }],
    false,
    'zh',
  );
  assert.equal(receipt.isError, false, receipt.content[0].text);
  const replay = JSON.parse(receipt.content[0].text);
  assert.deepEqual(replay, { ...winner, next: replay.next, duplicate: true, replayed: true });
  assert.equal(stale.isError, true);
  const [, , denied] = mcp(dir, '2025-06-18', [call]);
  assert.equal(denied.isError, true);
  assert.equal(
    writer.prepare("SELECT count(*) AS n FROM events WHERE action='source-receipt'").get()!.n,
    2,
  );
  assert.equal((await read('list_sources', { currentOnly: true })).sources[0].id, winner.id);
});

test('MCP keeps legacy text results and negotiates machine-readable source verification', async (t) => {
  const { save, read, dir } = fixture(t);
  const added = await save('ingest', { path: 'delivery.md', data: { text: 'QA-905 late' } });
  const call = { document: added.id, revision: added.revision, part: 1 };
  const pin = ref((await read('read_source', call)).evidence[0]);
  for (const version of ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25']) {
    const modern = version >= '2025-06-18';
    const [hello, list, row, checks, error] = mcp(dir, version, [
      { name: 'read_source', arguments: call },
      { name: 'verify_sources', arguments: { refs: [pin] } },
      { name: 'verify_sources', arguments: { refs: [] } },
    ]);
    assert.equal(hello.protocolVersion, version);
    for (const name of ['read_source', 'verify_sources', 'find_sources']) {
      const tool = list.tools.find((t: { name: string }) => t.name === name);
      assert.equal(!!tool.outputSchema, modern);
      if (modern) assert.equal(tool.outputSchema.type, 'object');
    }
    for (const packet of [row, checks]) {
      assert.equal(packet.isError, false);
      assert.equal('structuredContent' in packet, modern);
      if (modern) assert.deepEqual(packet.structuredContent, JSON.parse(packet.content[0].text));
    }
    assert.equal(JSON.parse(row.content[0].text).evidence[0].sourceVersion, pin.sourceVersion);
    assert.deepEqual(JSON.parse(checks.content[0].text), outcome('current'));
    assert.equal(error.isError, true);
    assert.equal('structuredContent' in error, false);
  }
});

test('read-only CLI and MCP intersect ids without disclosing inaccessible originals', async (t) => {
  const { writer, save, read, other, dir, changes } = fixture(t);
  const visible = await save('ingest', { path: 'ok.md', data: { text: 'EA-773 visible' } });
  await save('ingest', { path: 'similar.md', data: { text: 'EA-773 excluded' } });
  const otherDoc = await other('ingest', { path: 'ok.md', data: { text: 'EA-773 foreign' } });
  const removed = await save('ingest', { path: 'removed.md', data: { text: 'EA-773 removed' } });
  decide(writer, removed.id, preview(writer, removed.id).token, 'source');
  withdraw(writer, removed.id, preview(writer, removed.id).token);
  const secret = 'Private fixture only, unavailable to search.';
  const hidden = archiveReading(writer, { name: 'restricted.md', bytes: Buffer.from(secret) });
  const pin = lessonRef(
    (await read('read_source', { document: visible.id, revision: visible.revision, part: 1 })).evidence[0],
  );
  const lesson = proposeExperience(writer, {
    title: 'EA-773 approved',
    when: 'During scope checks',
    action: 'Verify',
    result: 'Checked',
    exception: 'One sample',
    topics: ['Checks'],
    refs: [pin],
  });
  decideExperience(writer, lesson.id, 'approved');
  const before = changes();
  const query = { query: 'EA-773', currentOnly: true };
  const unavailable = ['0'.repeat(20), otherDoc.id, removed.id, hidden.id];
  for (const name of ['find_sources', 'find_experience']) {
    const requests = unavailable.map((id) => ({
      name,
      arguments: { ...query, documentIds: [visible.id, id] },
    }));
    const expected = await read(name, { ...query, documentIds: [visible.id] });
    assert.deepEqual(
      expected.evidence.map((e: any) => e.id),
      [name === 'find_sources' ? visible.id : lesson.id],
    );
    const [, list, status, ...results] = mcp(dir, '2025-06-18', [
      { name: 'library_status', arguments: {} },
      ...requests,
      { name, arguments: { ...requests[0].arguments, scope: { project: 'support' } } },
      { name, arguments: { ...requests[0].arguments, currentOnly: false } },
      { name, arguments: { query: secret, currentOnly: true, documentIds: [visible.id] } },
    ]);
    assert.ok(status.structuredContent.contract.capabilities.includes('search.documents.v1'));
    assert.equal(
      list.tools.find((entry: any) => entry.name === name).inputSchema.properties.scope,
      undefined,
    );
    for (const [i, request] of requests.entries()) {
      const run = spawnSync(
        join(project, 'library'),
        ['inspect', 'tool', '--project', 'editorial', '--json'],
        {
          env: {
            HOME: dir,
            PATH: process.env.PATH,
            LIBRARY_HOME: dir,
            LIBRARY_LANG: process.env.LIBRARY_LANG,
          },
          encoding: 'utf8',
          timeout: 15000,
          input: JSON.stringify({ name, ...request.arguments }),
        },
      );
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(JSON.parse(run.stdout), expected);
      assert.deepEqual(results[i], results[0]);
      assert.deepEqual(results[i].structuredContent, expected);
    }
    for (const error of results.slice(requests.length)) assert.equal(error.isError, true);
    assert.deepEqual((await read(name, { ...query, documentIds: unavailable })).evidence, []);
    await assert.rejects(read(name, { query: query.query, documentIds: [visible.id] }));
    await assert.rejects(read(name, { ...query, documentIds: [{ id: hidden.id }] }));
  }
  assert.equal(changes(), before);
});

test('a document selection excludes unreadable pins before ranking in an approved-only directory', async (t) => {
  const { writer, save, read, global } = fixture(t);
  const first = await save('ingest', { path: 'raw.md', data: { text: 'Unreviewed first run' } });
  const second = await save('ingest', { path: 'filed.md', data: { text: 'Approved second run' } });
  decide(writer, second.id, preview(writer, second.id).token, 'source');
  const pin = async (doc: { id: string; revision: number }) =>
    lessonRef(
      (await read('read_source', { document: doc.id, revision: doc.revision, part: 1 })).evidence[0],
    );
  const a = await pin(first),
    b = await pin(second);
  const add = (title: string, refs: object[]) => {
    const { id } = proposeExperience(writer, {
      title,
      when: 'Review',
      action: 'Check',
      result: 'Checked',
      exception: 'One day',
      topics: ['Checks'],
      refs,
    });
    decideExperience(writer, id, 'approved');
    return id;
  };
  const selected = add('ZD-741 filed', [b]);
  add('ZD-741 raw ZD-853', [a]);
  add('ZD-741 mixed', [a, b]);
  const query = { query: 'ZD-741', currentOnly: true, scope: {} };
  const result = await global('find_experience', { ...query, documentIds: [first.id, second.id] });
  assert.deepEqual(
    result.evidence.map((e: any) => e.id),
    [selected],
  );
  assert.equal(result.evidence[0].pins[0].quote, b.quote);
  assert.deepEqual((await global('find_experience', { ...query, documentIds: [first.id] })).evidence, []);
  // Without a selection, existing callers still see the approved summary,
  // with no receipt or text from the restricted original.
  const legacy = await global('find_experience', { ...query, query: 'ZD-853' });
  assert.equal(legacy.evidence.length, 1);
  assert.equal(legacy.evidence[0].reviewVersion, undefined);
  assert.equal(legacy.evidence[0].pins[0].quote, undefined);
});

test('CLI verifies full Unicode batches past the old input cap, without echoing input', async (t) => {
  const { dir, save } = fixture(t);
  const added = await save('ingest', { path: 'batch.md', data: { text: 'QA-760' } });
  const input = JSON.stringify({
    name: 'verify_sources',
    refs: Array.from({ length: 16 }, () => ({
      id: added.id,
      revision: added.revision,
      part: 1,
      quote: '🟡'.repeat(4096),
    })),
  });
  const out = spawnSync(join(project, 'library'), ['inspect', 'tool', '--project', 'editorial', '--json'], {
    input,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: dir, LIBRARY_HOME: dir },
    timeout: 15000,
  });
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), outcome(...Array(16).fill('mismatch')));
  assert.doesNotMatch(out.stdout, /🟡/);
});

test('a withdrawal seals duplicate deliveries, sync previews, handoff and rejected feedback', async (t) => {
  const { read, save, other, writer, changes } = fixture(t);
  const path = 'cases/subject-weakness.md';
  const text = 'QA-573 hidden result';
  const title = 'Removed index label';
  const refInput = { path, data: { text, title } };
  const doc = await save('ingest', refInput);
  const pin = ref(
    (await read('read_source', { document: doc.id, revision: doc.revision, part: 1 })).evidence[0],
  );
  const submitted = { task: 'QA-573 evidence review', kind: 'suggestion', next: 'please verify privately' };
  await save('feedback', { ...submitted, refs: [pin] });
  const elsewhere = await other('ingest', refInput);
  const personal = archiveReading(writer, {
    name: 'only-me.txt',
    bytes: Buffer.from('Private sample QA-488'),
  });
  decide(writer, doc.id, preview(writer, doc.id).token, 'source');
  withdraw(writer, doc.id, preview(writer, doc.id).token);
  const before = changes();
  const error = async (operation: Promise<unknown>) =>
    operation.then(
      () => {
        throw Error('The caller received a withdrawn document');
      },
      (e) => String(e),
    );
  const reject = (id: string) => error(save('feedback', { ...submitted, refs: [{ ...pin, id }] }));
  const expected = await reject('f'.repeat(20));
  for (const id of [doc.id, elsewhere.id, personal.id]) assert.equal(await reject(id), expected);
  assert.equal(
    await error(save('ingest', refInput)),
    await error(read('document_info', { id: 'f'.repeat(20) })),
  );
  const report = await read('handoff');
  assert.equal(report.unavailable[0].reason, 'blocked');
  assert.equal(report.reports[0].basis, 'unavailable');
  assert.doesNotMatch(
    JSON.stringify(report),
    /subject-weakness|QA-573|please verify privately|Removed index label/,
  );
  const prepare = (file: object) => save('sync_project', { files: [{ path, ...file }] });
  const blocked = await prepare({ text });
  assert.equal(blocked.blocked, 1);
  assert.equal(blocked.changes[0].sha, undefined);
  for (const view of [
    report,
    blocked,
    await prepare({ text: 'Replacement' }),
    await prepare({ missing: true }),
  ]) {
    assert.ok(!JSON.stringify(view).includes(doc.id));
  }
  assert.equal(changes(), before);
});

test('only current, reviewed lessons with all originals in scope issue complete verification receipts', async (t) => {
  const { save, read, other, global, writer, changes, verify } = fixture(t);
  const doc = await save('ingest', {
    path: 'batch.json',
    data: {
      title: 'Measure',
      messages: [
        { role: 'user', content: 'Check again before publication.' },
        { role: 'author', content: 'Offset 73 ms in the middle.' },
      ],
    },
  });
  const source = (await read('read_source', { document: doc.id, revision: doc.revision, part: 1 }))
    .evidence;
  const refs = source.map(ref);
  assert.deepEqual(
    refs.map((r: any) => r.role),
    ['user', 'author'],
  );
  const report = await save('feedback', {
    kind: 'observed',
    task: 'Verify captions',
    expected: 'Timing within tolerance',
    action: 'Check all segments',
    result: 'Exceeded tolerance',
    exception: 'One test',
    next: 'Keep the full check',
    refs,
  });
  const proposal = await save('submit_draft', {
    type: 'feedback',
    id: report.id,
    data: { title: 'QA-851 caption check', when: 'When inspecting captions', topics: ['Studio/Review'] },
  });
  const query = { query: 'QA-851', currentOnly: true };
  const latest = async () => (await read('find_experience', query)).evidence;
  assert.deepEqual(await latest(), []);
  decideExperience(writer, proposal.id, 'approved');
  const before = changes();
  const [lesson] = await latest();
  assert.deepEqual((await read('find_experience', { ...query, documentIds: [doc.id] })).evidence, [lesson]);
  assert.deepEqual(
    (await read('find_experience', { ...query, documentIds: ['f'.repeat(20)] })).evidence,
    [],
  );
  assert.match(lesson.reviewVersion, /^[a-f0-9]{64}$/);
  assert.equal(new Date(lesson.approvedAt).toISOString(), lesson.approvedAt);
  const pins = lesson.pins.map(({ label, ...pin }: any) => pin);
  assert.deepEqual(pins, refs);
  assert.deepEqual(await verify(pins), outcome('current', 'current'));
  assert.equal((await latest())[0].reviewVersion, lesson.reviewVersion);
  assert.deepEqual((await other('find_experience', query)).evidence, []);
  for (const result of [
    await global('find_experience', { ...query, scope: {} }),
    await read('find_experience', { query: query.query }),
  ]) {
    assert.doesNotMatch(JSON.stringify(result.evidence), /reviewVersion|approvedAt|Offset 73|"quote"/);
  }
  assert.equal(changes(), before);
  decideExperience(writer, proposal.id, 'withdrawn');
  assert.deepEqual(await latest(), []);
  decideExperience(writer, proposal.id, 'pending');
  assert.deepEqual(await latest(), []);
  decideExperience(writer, proposal.id, 'approved');
  assert.notEqual((await latest())[0].reviewVersion, lesson.reviewVersion);
  const replacement = await save('ingest', {
    path: 'batch.json',
    data: { title: 'Revised', text: 'Revisions checked.' },
  });
  assert.notEqual(replacement.id, doc.id);
  assert.deepEqual(await latest(), []);
  assert.equal((await verify(pins)).valid, false);
});

test('compare only the last two bound editions and pin both while paging', async (t) => {
  const { read, other, writer, sync, changes, verify } = fixture(t);
  assert.ok(
    agentManifest({ project: 'editorial', readOnly: true }).contract.capabilities.includes(
      'source.changes.v1',
    ),
  );
  const file = (label: string) => ({
    path: 'notes/routing.md',
    text: [
      '# Check in',
      ...Array.from({ length: 10 }, (_, i) => label + ' stop ' + i),
      'End of route',
    ].join('\n\n'),
  });
  const head = async () => (await read('list_sources', { currentOnly: true })).sources[0];
  await sync([file('First')]);
  const one = await head();
  assert.equal((await read('document_info', { id: one.id })).hasPrevious, undefined);
  await sync([file('Second')]);
  const two = await head();
  const request = { id: two.id, changes: true, sourceVersion: two.sourceVersion };
  const before = changes();
  const info = await read('document_info', { id: two.id });
  assert.equal(info.hasPrevious, true);
  assert.ok(!JSON.stringify(info).includes('First stop'));
  const data = await read('document_info', request);
  assert.equal(data.navigationOnly, true);
  assert.equal(data.shared, 2);
  assert.equal(data.next, 5);
  assert.equal(data.current.id, two.id);
  assert.equal(data.current.historical, false);
  assert.equal(data.previous.id, one.id);
  assert.equal(data.previous.historical, true);
  assert.equal(data.current.total, 10);
  assert.equal(data.previous.total, 10);
  const follow = { ...request, priorVersion: data.previous.sourceVersion, part: data.next };
  const second = await read('document_info', follow);
  const last = await read('document_info', { ...follow, part: second.next });
  assert.equal(last.next, undefined);
  for (const side of ['current', 'previous']) {
    const passages = [data, second, last].flatMap((s) => s[side].passages);
    assert.deepEqual(
      passages.map((p) => p.part),
      Array.from({ length: 10 }, (_, i) => i + 2),
    );
    assert.deepEqual(
      passages.map((p) => p.text),
      Array.from({ length: 10 }, (_, i) => (side === 'current' ? 'Second' : 'First') + ' stop ' + i),
    );
    const pin = ref({ ...data[side], ...passages[0] });
    assert.deepEqual(await verify([pin]), outcome(side === 'current' ? 'current' : 'superseded'));
  }
  await assert.rejects(other('document_info', request));
  for (const wrong of [
    { ...request, part: data.next },
    { ...follow, part: 11 },
    { ...follow, priorVersion: two.sourceVersion },
    { ...follow, changes: false },
    { ...request, sourceVersion: one.sourceVersion },
    { ...request, id: one.id },
    { id: two.id, changes: true },
    { ...request, selection: [two.sourceVersion] },
  ])
    await assert.rejects(read('document_info', wrong));
  assert.equal(changes(), before);
  await sync([file('Third')]);
  await assert.rejects(read('document_info', follow));
  // A return to original bytes must compare with the actual previous binding.
  await sync([file('First')]);
  await sync([file('Second')]);
  const restored = await head();
  assert.equal(two.id, restored.id);
  await assert.rejects(read('document_info', request));
  const fresh = { ...request, sourceVersion: restored.sourceVersion };
  const compared = await read('document_info', fresh);
  assert.equal(compared.previous.id, one.id);
  assert.notEqual(compared.previous.sourceVersion, follow.priorVersion);
  decide(writer, one.id, preview(writer, one.id).token, 'source');
  withdraw(writer, one.id, preview(writer, one.id).token);
  await assert.rejects(read('document_info', fresh));
  assert.equal((await read('document_info', { id: two.id })).hasPrevious, undefined);
});

test('a missing path, hidden reading, or another project never supplies a comparison', async (t) => {
  const { read, sync, writer, other } = fixture(t);
  const path = 'notes.md';
  const missing = { path, missing: true };
  const head = async () => (await read('list_sources', { currentOnly: true })).sources[0];
  const secret = archiveReading(writer, { name: path, bytes: Buffer.from('OwnerOnly') });
  await other('ingest', { path, data: { text: 'Elsewhere' } });
  await sync([{ path, text: 'Here' }]);
  const first = await head();
  await sync([missing]);
  await sync([{ path, text: 'Current' }]);
  const now = await head();
  assert.equal((await read('document_info', { id: now.id })).hasPrevious, undefined);
  for (const id of [first.id, secret.id, now.id]) {
    await assert.rejects(read('document_info', { id, changes: true, sourceVersion: now.sourceVersion }));
  }
});
