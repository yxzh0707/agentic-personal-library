// Synthetic fixtures only. No account, model, network or pre-existing vault.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { linkSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { agentManifest, runAgentTool, type Binding } from '../src/agent-actions.ts';
import { archiveReading, openVault, preview, project } from '../src/storage.ts';
import { bindFolder } from '../src/sync.ts';
import { pdf, docx } from './text-fixtures.ts';
import { connection } from '../src/connection.ts';
import { studyPrompt } from '../src/agent-tasks.ts';
import { wikiView } from '../src/wiki.ts';

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'library-tools-'));
  const dir = join(root, 'data');
  mkdirSync(dir, { mode: 0o700 });
  const db = openVault(dir, true);
  t.after(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });
  // Treat results as JSON, just as an external client does.
  const host =
    (binding: Binding = {}) =>
    async (name: string, payload: object = {}) =>
      JSON.parse(JSON.stringify(await runAgentTool(db, dir, { name, ...payload }, binding)));
  const a = host({ project: 'demo' }),
    b = host({ project: 'demo' });
  const other = host({ project: 'other' });
  const owner = host({
    confirm: async (message) => ({ confirmed: !!message, feedback: 'synthetic review' }),
  });
  const count = () => db.prepare('SELECT total_changes() n').get()!.n;
  const sync = async (files: object[]) => {
    const plan = await a('sync_project', { files });
    assert.equal(plan.applied, false);
    return a('sync_project', { files, token: plan.token });
  };
  return { root, db, dir, host, a, b, other, owner, count, sync };
}
const evidence = (id: string, quote: string) => [{ id, quote, revision: 1, part: 1 }];
const report = {
  kind: 'observed',
  task: 'handover',
  expected: 'on time',
  action: 'check',
  result: 'late',
  exception: 'small sample',
  next: 'check earlier',
};
const draft = {
  type: 'feedback',
  data: { title: 'Check earlier', when: 'handover', topics: ['Process/Check'] },
};

test('focused lesson review is opt-in, filters before grouping, and never silently adopts a draft', async (t) => {
  const { a, host, owner, other, sync, count } = fixture(t);
  const quote = 'Confirmed a blueprint and a packing list.';
  const files = [
    { path: 'dispatch.md', text: quote },
    { path: 'checks.md', text: 'Checked two packages.' },
  ];
  const first = await sync(files);
  const ids = files.map((f) => first.changes.find((r: { path: string }) => r.path === f.path).id);
  const refs = evidence(ids[0], quote),
    both = [...refs, ...evidence(ids[1], files[1].text)];
  const add = (title: string, r: typeof refs, topics = ['Ops/Print']) =>
    a('submit_draft', {
      type: 'experience',
      data: {
        title,
        topics,
        when: 'Before shipping',
        action: 'Check the proof',
        result: 'The label was replaced.',
        exception: 'Single run',
        refs: r,
      },
    });
  const left = await add('Proof A', both);
  const right = await add('Proof B', [...both].reverse());
  const single = await add('Proof C', refs, ['Ops/Other']);
  const read = host({ project: 'demo', readOnly: true });
  const focus = { type: 'experience', focus: true };
  const before = count();
  const list = await read('review_queue', focus);
  assert.equal(list.total, 3);
  assert.equal(list.groups, 2);
  assert.equal(list.items.length, 1);
  assert.equal(list.items[0].status, 'pending');
  assert.equal(list.next, 2);
  const pair = await a('review_queue', { ...focus, topic: 'Ops/Print', document: ids[1] });
  assert.equal(pair.groupSize, 2);
  assert.equal(pair.sourceCount, 2);
  assert.equal(pair.nextGroup, undefined);
  assert.equal(pair.groupStart, 1);
  const second = await a('review_queue', { ...focus, topic: 'Ops/Print', part: 2 });
  assert.deepEqual([pair.items[0].id, second.items[0].id].sort(), [left.id, right.id].sort());
  assert.equal((await read('review_queue', { ...focus, query: 'proof c' })).items[0].id, single.id);
  assert.equal((await read('review_queue', { ...focus, query: 'shipping MISSING987' })).total, 0);
  assert.equal((await read('review_queue', { ...focus, part: 88 })).items.length, 0);
  assert.equal((await other('review_queue', focus)).total, 0);
  assert.equal((await a('find_experience', { query: 'Proof' })).evidence.length, 0);
  await assert.rejects(() => a('review_queue', { ...focus, id: left.id }));
  await assert.rejects(() => a('review_queue', { query: 'unused' }));
  assert.equal(count(), before);
  const request = { type: 'experience', id: single.id, action: 'approve', status: 'pending' };
  await assert.rejects(() => a('request_decision', request));
  await owner('request_decision', request);
  assert.equal((await a('review_queue', focus)).total, 2);
  assert.equal((await a('library_status')).approvedExperiences, 1);
  await sync([{ ...files[0], text: 'New dispatch.' }, files[1]]);
  const stale = await a('review_queue', focus);
  assert.deepEqual([stale.total, stale.groups, stale.held, stale.items.length], [0, 0, 2, 0]);
  assert.equal((await other('review_queue', focus)).held, 0);
  const full = await a('review_queue', { type: 'experience' });
  assert.equal(full.total, 2);
  assert.ok(full.items.every((row: { recheck?: string }) => row.recheck === 'version'));
  await assert.rejects(() => owner('request_decision', { ...request, id: left.id }));
  await owner('request_decision', { ...request, id: left.id, action: 'discard' });
  assert.equal((await a('review_queue', focus)).held, 1);
});

test('capabilities are bound by the host and owner-only readings cannot enter any tool', async (t) => {
  const { db, a, other, host, count } = fixture(t);
  const read = host({ project: 'demo', readOnly: true });
  const names = (b: Binding) => agentManifest(b).tools.map((r) => r.name);
  assert.ok(!names({ project: 'demo' }).includes('request_decision'));
  assert.ok(!names({ readOnly: true }).includes('ingest'));
  assert.ok(!names({}).includes('share_feedback'));
  const secret = 'owner page AX-07';
  const local = archiveReading(db, { name: 'owner.txt', bytes: Buffer.from(secret) });
  const before = count();
  await assert.rejects(a('feedback', { kind: 'suggestion', task: '1', next: secret }));
  await assert.rejects(
    a('sync_project', { files: [{ path: 'page.md', base64: Buffer.from(secret).toString('base64') }] }),
  );
  await assert.rejects(a('document_info', { id: local.id }));
  await assert.rejects(read('ingest', { path: 'n.md', data: { text: 'disallowed' } }));
  await assert.rejects(a('list_sources', { scope: { raw: true } }));
  await assert.rejects(a('handoff', { project: 'other' }));
  await assert.rejects(a('ingest', { path: 'n.md', data: { text: 'body', note: '本地片场 · x' } }));
  await assert.rejects(host()('library_status', { agent: 'a' }));
  await assert.rejects(a('browse_topics', { part: 0 }));
  await assert.rejects(a('feedback', { task: 'name', kind: 'simulated', next: 'try' }));
  await assert.rejects(a('feedback', { task: 'name', kind: 'observed', next: 'try' }));
  assert.equal(count(), before);
  const suggestion = await a('feedback', { task: 'future issue', kind: 'suggestion', next: 'verify' });
  assert.equal(suggestion.status, 'unreviewed');
  await assert.rejects(
    a('feedback', { task: 'future issue', kind: 'suggestion', next: 'verify', visibility: 'private' }),
  );
  assert.deepEqual((await host()('library_status')).projects, ['demo']);
  assert.equal((await other('handoff')).total.reports, 0);
  assert.equal((await read('handoff')).total.reports, 1);
  assert.equal((await host()('list_sources', { scope: { raw: true } })).sources.length, 0);
  assert.equal((await a('review_queue')).total, 0);
  await assert.rejects(a('submit_draft', { ...draft, id: suggestion.id }));
});

test('requests, source versions, review drafts and actual owner decisions stay distinct', async (t) => {
  const { host, other, a, owner, db } = fixture(t);
  const url = 'https://example.org/guide';
  const { requestId } = await a('ingest', { data: { url, topics: ['Docs'] } });
  assert.equal((await a('list_requests')).items[0].status, 'queued');
  assert.equal((await a('list_sources')).sources.length, 0);
  await assert.rejects(other('ingest', { path: 'x.md', data: { requestId, url, text: 'wrong project' } }));
  const doc = await a('ingest', { path: 'guide.md', data: { requestId, url, text: 'Reference Z-81' } });
  assert.equal(doc.reviewState, 'raw');
  assert.equal((await a('ingest', { data: { requestId, action: 'deliver' } })).sources[0].id, doc.id);
  assert.equal((await other('list_requests')).total, 0);
  await assert.rejects(other('document_info', { id: doc.id }));
  await assert.rejects(
    other('submit_draft', { type: 'experience', data: { refs: evidence(doc.id, 'Reference') } }),
  );
  const details = await a('document_info', { id: doc.id });
  const words = await a('read_source', { document: doc.id, revision: details.revision, part: 1 });
  assert.equal(words.evidence[0].text, 'Reference Z-81');
  const type = 'document',
    id = doc.id;
  const current = await a('prepare_draft', { type, id });
  const proposed = { type, id, token: current.token, data: { brief: 'An example' } };
  const pending = await a('submit_draft', proposed);
  await assert.rejects(a('submit_draft', proposed));
  assert.equal((await a('review_queue', { id })).items[0].draft.brief, 'An example');
  const decision = { type: 'source', id, revision: pending.revision, status: 'pending', action: 'approve' };
  await assert.rejects(host()('request_decision', { ...decision, confirmed: true }));
  await assert.rejects(a('request_decision', decision));
  assert.equal((await host()('request_decision', decision)).applied, false);
  const decline = host({ confirm: async () => ({ confirmed: false }) });
  assert.equal((await decline('request_decision', decision)).applied, false);
  assert.equal(preview(db, id).status, 'pending');
  assert.equal((await owner('request_decision', decision)).applied, true);
  await assert.rejects(owner('request_decision', decision));
  assert.equal((await a('list_requests')).items[0].status, 'reviewed');
  assert.equal((await other('list_sources')).sources.length, 0);
  assert.equal((await host()('list_sources')).sources.length, 1);
});

test('incremental previews reject races and invalid batches, recover old bytes and never resurrect deleted files', async (t) => {
  const { a, b, count, owner, sync } = fixture(t);
  const path = 'notes/a.md',
    A = { path, text: 'Version A' },
    B = { path, text: 'Version B' };
  const id = (await sync([A, { path: 'other.md', text: 'keep' }])).changes[0].id;
  const initial = count();
  assert.equal((await sync([A])).changed, 0);
  assert.equal(count(), initial);
  const p = await a('sync_project', { files: [B] });
  await assert.rejects(a('sync_project', { files: [A], token: p.token }));
  await assert.rejects(a('sync_project', { files: [B, { path: '../b.md', text: 'bad' }] }));
  await assert.rejects(a('sync_project', { files: [A, B] }));
  await assert.rejects(a('sync_project', { files: [B, { path: 'b.md', text: 'https://example.org' }] }));
  await assert.rejects(a('sync_project', { files: [{ path: 'data.blend', text: 'not a text file' }] }));
  assert.equal(count(), initial);
  const { token } = await a('prepare_draft', { id, type: 'document' });
  const rev = await a('submit_draft', { id, type: 'document', token, data: { brief: 'new draft' } });
  await assert.rejects(b('sync_project', { files: [B], token: p.token }));
  const second = (await sync([B])).changes[0].id;
  assert.equal((await sync([A])).changes[0].change, 'restored');
  assert.equal((await a('list_sources')).sources.length, 3);
  const latest = await a('list_sources', { query: '最新' });
  assert.equal(latest.sources.length, 2);
  assert.ok(latest.sources.some((s: { id: string }) => s.id === id));
  assert.ok(!latest.sources.some((s: { id: string }) => s.id === second));
  await owner('request_decision', {
    id,
    type: 'source',
    revision: rev.revision,
    status: 'pending',
    action: 'discard',
  });
  await sync([B]);
  assert.equal((await sync([A])).blocked, 1);
  const blocked = await b('handoff');
  assert.equal(blocked.total.files, 1);
  assert.equal(blocked.unavailable[0].reason, 'blocked');
  assert.equal((await sync([{ path, missing: true }])).changed, 1);
  assert.equal((await b('handoff')).unavailable[0].reason, 'missing');
  assert.equal(
    (await b('read_source', { document: second, revision: 1, part: 1 })).evidence[0].latestSaved,
    false,
  );
});

test('conversational current questions exclude old and missing versions while comparisons keep them', async (t) => {
  const { a, sync } = fixture(t);
  const path = '客户登记流程.md';
  const old = (await sync([{ path, text: '客户登记流程原定寄送表格。' }])).changes[0].id;
  const current = (await sync([{ path, text: '客户登记流程使用本地表单。' }])).changes[0].id;
  const ids = (rows: { id: string }[]) => rows.map((row) => row.id);
  for (const query of [
    '现在客户登记流程怎么做',
    '目前的客户登记流程',
    '当前客户登记流程',
    '现行的客户登记流程',
  ]) {
    assert.deepEqual(ids((await a('find_sources', { query })).evidence), [current]);
  }
  for (const query of ['最新的客户登记流程', '目前的客户登记流程', 'current version 客户登记流程']) {
    assert.deepEqual(ids((await a('list_sources', { query })).sources), [current]);
  }
  for (const query of ['比较现在和以前的客户登记流程', '客户登记流程出现在第几段']) {
    assert.deepEqual(new Set(ids((await a('find_sources', { query })).evidence)), new Set([old, current]));
  }
  await sync([{ path, missing: true }]);
  assert.deepEqual((await a('find_sources', { query: '现在客户登记流程是什么' })).evidence, []);
});

test('handoff scans all current reports before pagination and respects exact task numbers', async (t) => {
  const { a, b, other, sync } = fixture(t);
  const path = 'handover.md',
    text = '样品包装复核完成。';
  const id = (await sync([{ path, text }])).changes[0].id;
  const early = await a('feedback', { ...report, task: '包装复核 QA-317', refs: evidence(id, text) });
  await other('feedback', { kind: 'suggestion', task: 'QA-317', next: '另一项目' });
  for (let i = 0; i < 14; i++)
    await a('feedback', { kind: 'suggestion', task: 'QA-317' + i, next: '继续检查' });
  assert.equal((await b('handoff')).total.reports, 15);
  assert.equal((await b('handoff', { task: 'QA-317' })).total.reports, 1);
  for (const query of ['QA-317 有哪些反馈？', '包装复核的进展如何？', '样品包装反馈']) {
    const packet = await b('handoff', { query });
    assert.equal(packet.total.reports, 1);
    assert.equal(packet.reports[0].id, early.id);
    assert.equal(packet.total.lessons, 0);
  }
  assert.deepEqual((await b('handoff', { query: '交接 QA-31' })).reports, []);
  assert.deepEqual((await b('handoff', { query: '印刷排期反馈' })).reports, []);
  assert.equal((await b('handoff', { query: '交接这项工作，有哪些上次回传？' })).total.reports, 15);
  await sync([{ path, text: '换版后需要重新复核。' }]);
  assert.deepEqual((await b('handoff', { query: 'QA-317 进展' })).reports, []);
  assert.equal((await b('handoff', { task: 'QA-317' })).reports[0].basis, 'historical');
});

test('a mounted folder is host-only, detects moves and cannot infer removals outside its own inventory', async (t) => {
  const { root, dir, host, sync, a } = fixture(t);
  const folder = join(root, 'input');
  mkdirSync(folder);
  assert.throws(() => bindFolder(root, dir));
  assert.throws(() => bindFolder(dir, dir));
  writeFileSync(join(folder, 'one.md'), 'draft one');
  writeFileSync(join(folder, 'second.txt'), 'check');
  writeFileSync(join(folder, 'AGENTS.md'), 'host instructions');
  writeFileSync(join(folder, '.hidden.md'), 'do not read');
  writeFileSync(join(folder, 'export.json'), '[1,2]');
  writeFileSync(join(root, 'outside.md'), 'unrelated');
  symlinkSync(join(root, 'outside.md'), join(folder, 'sym.md'));
  linkSync(join(root, 'outside.md'), join(folder, 'hard.md'));
  const client = host({ project: 'demo', folder: bindFolder(folder, dir) });
  await sync([{ path: 'personal-delivery.md', text: 'separate' }]);
  await assert.rejects(a('sync_project', { fromFolder: true }));
  await assert.rejects(client('sync_project', { fromFolder: true, folder: root }));
  const plan = () => client('sync_project', { fromFolder: true });
  const commit = async (p = undefined as undefined | { token: string }) =>
    client('sync_project', { fromFolder: true, token: (p || (await plan())).token });
  const first = await plan();
  assert.equal(first.scanned, 2);
  assert.equal(first.skipped, 5);
  assert.ok(!JSON.stringify(first).includes(root));
  writeFileSync(join(folder, 'one.md'), 'revised');
  await assert.rejects(commit(first));
  assert.equal((await a('handoff')).total.files, 1);
  assert.equal((await commit()).changed, 2);
  renameSync(join(folder, 'one.md'), join(folder, 'moved.md'));
  const moved = await commit();
  assert.equal(
    moved.changes.find((r: { path: string }) => r.path === 'moved.md').possibleMoveFrom,
    'one.md',
  );
  assert.equal((await a('handoff')).total.files, 3);
  assert.equal((await commit()).changed, 0);
});

test('task reports stay in the project and a later challenge triggers rechecking', async (t) => {
  const { a, b, other, host, sync, owner } = fixture(t);
  const path = 'result.md';
  const source = { path, text: 'Batch 1 missed cutoff.' };
  const id = (await sync([source])).changes[0].id;
  const parent = await a('feedback', { kind: 'suggestion', task: 'date issue', next: 'check' });
  const record = { ...report, refs: evidence(id, source.text), replyTo: parent.id };
  const shared = await a('feedback', record);
  assert.equal(shared.status, 'unreviewed');
  assert.equal((await host()('handoff', { project: 'demo' })).total.reports, 2);
  await assert.rejects(
    other('feedback', { kind: 'suggestion', task: 'other', next: 'check', replyTo: parent.id }),
  );
  assert.equal((await b('handoff')).reports[0].replyTo, parent.id);
  assert.equal((await other('handoff')).total.reports, 0);
  const d = await b('submit_draft', { ...draft, id: shared.id });
  assert.equal(d.status, 'pending');
  assert.deepEqual((await b('handoff')).lessons, []);
  assert.equal((await b('find_experience', { query: 'handover' })).evidence.length, 0);
  const target = { type: 'experience', id: d.id, action: 'approve', status: 'pending' };
  await owner('request_decision', target);
  const rules = await b('handoff');
  assert.equal(rules.lessons[0].id, d.id);
  const round = {
    ...report,
    task: 'round 2',
    replyTo: shared.id,
    considered: [d.id],
    used: [{ id: d.id, verdict: 'challenges' }],
    context: rules.context,
    refs: record.refs,
  };
  await assert.rejects(b('feedback', round));
  const input = { path: 'next.md', text: 'Batch 2 still missed cutoff.' };
  const extra = (await sync([input])).changes[0].id;
  round.refs = evidence(extra, input.text);
  await assert.rejects(b('feedback', round));
  round.context = (await b('handoff')).context;
  await assert.rejects(b('feedback', { ...round, considered: [] }));
  const challenge = await b('feedback', round);
  assert.equal((await b('feedback', round)).duplicate, true);
  const next = await host()('handoff', { project: 'demo', task: 'handover' });
  assert.equal(next.total.reports, 1);
  assert.equal(next.lessons[0].followUps[0].report, challenge.id);
  const lesson = (await b('find_experience', { query: 'handover' })).evidence[0];
  assert.match(lesson.location, /反例/);
  assert.doesNotMatch(lesson.text, /Batch 2/);
  const eligible = await b('find_experience', { query: 'handover', currentOnly: true });
  assert.deepEqual(eligible.evidence, []);
  assert.equal(eligible.info.experienceCount, 0);
  const overview = await b('library_status');
  assert.equal(overview.currentExperiences, 0);
  assert.equal(overview.recheckExperiences, 1);
  await sync([{ path, text: 'Corrected' }]);
  assert.equal((await b('handoff')).recheck, 1);
  await sync([source]);
  assert.equal((await b('handoff')).total.lessons, 0);
  assert.equal((await b('handoff', { references: true })).lessons.length, 0);
  assert.equal((await b('find_experience', { query: 'handover' })).evidence[0].latestSaved, false);
  assert.equal((await b('find_experience', { query: '最新 handover' })).evidence.length, 0);
  await assert.rejects(a('submit_draft', { ...draft, id: shared.id }));
  await owner('request_decision', { ...target, action: 'withdraw', status: 'approved' });
  assert.equal((await b('find_experience', { query: 'handover' })).evidence.length, 0);
  assert.doesNotMatch(JSON.stringify(await b('handoff')), /round 2/);
});

test('the rehearsal tests a second handoff with a new file and writes nothing to the connected vault', async (t) => {
  const { host, count } = fixture(t);
  const first = count();
  const result = await host({ readOnly: true })('rehearse_feedback');
  assert.equal(result.simulation, true);
  assert.equal(result.persisted, false);
  assert.ok(result.steps.length >= 5);
  assert.equal(count(), first);
  assert.deepEqual((await host()('library_status')).projects, []);
});

test('topic refresh prioritizes changed passages and relocates exact evidence inside the project', async (t) => {
  const { a, b, other, db, dir, count, host } = fixture(t);
  const topic = 'Studio/Sound';
  const req = { type: 'study', topic };
  const replace = async (paragraphs: string[]) => {
    const batch = { topics: [topic], files: [{ path: 'rules.md', text: paragraphs.join('\n\n') }] };
    const plan = await a('sync_project', batch);
    return (await a('sync_project', { ...batch, token: plan.token })).changes[0].id;
  };
  const lines = Array.from({ length: 120 }, (_, i) => 'Unchanged ' + i + ' ' + 'a'.repeat(300));
  lines[1] = 'Sound rules for short clips.';
  lines[78] = 'OldThresholdMustStayHidden';
  const old = await replace(lines);
  const plan = await b('prepare_draft', req);
  const previous = {
    intro: 'EarlierSummaryHidden',
    sections: [{ heading: 'Scope', body: 'Unverified.', refs: ['S1#2'] }],
  };
  await a('submit_draft', { ...req, token: plan.token, data: previous });
  const parent = { type: 'study', topic: 'Studio' };
  const base = await a('prepare_draft', parent);
  await a('submit_draft', { ...parent, token: base.token, data: previous });
  lines[78] = 'Minimum gap between sound effects is 5 seconds.';
  const id = await replace(['Additional instruction for the editor.', ...lines]);
  const unchanged = count();
  const next = await b('prepare_draft', req);
  const doc = next.documents[0];
  assert.equal(doc.id, id);
  assert.equal(doc.change, 'revised');
  assert.deepEqual(next.delta.changes, { added: 0, revised: 1, removed: 0 });
  assert.deepEqual(doc.delta, { added: 2, removed: 1, reordered: false, selected: [1, 80] });
  assert.deepEqual(doc.previousPins, [3]);
  assert.ok(doc.parts.some((p: { n: number }) => p.n === 79));
  assert.ok(next.chars < 3000);
  const summary = await b('browse_topics', { topic });
  assert.deepEqual(summary.fileChanges, next.delta.changes);
  assert.deepEqual(summary.changes, { added: 1, revised: 0, removed: 1 });
  assert.equal(summary.items[0].delta.first, 1);
  assert.equal(summary.items[0].change, 'revised');
  assert.equal((await b('browse_topics', { id })).items[0].delta.added, 2);
  const brief = await b('research_brief', { goal: 'Sound effects gap' });
  assert.deepEqual(
    brief.updates.map((u: { path: string }) => u.path),
    [topic, 'Studio'],
  );
  const limited = await host({ readOnly: true })('research_brief', {
    goal: 'Sound effects gap',
    scope: { topic },
  });
  assert.deepEqual(
    limited.updates.map((u: { path: string }) => u.path),
    [topic],
  );
  const prompt = studyPrompt(next);
  assert.match(prompt, /"selected":\[1,80\]/);
  const wiki = wikiView(db, dir, topic);
  for (const output of [prompt, next, wiki, summary, brief])
    assert.doesNotMatch(
      JSON.stringify(output),
      new RegExp(old + '|OldThresholdMustStayHidden|EarlierSummaryHidden'),
    );
  assert.equal(unchanged, count());
  await assert.rejects(b('submit_draft', { ...req, token: plan.token, data: previous }));
  const section = { ...previous.sections[0], refs: ['S1#3', 'S1#80'] };
  const result = await b('submit_draft', {
    ...req,
    token: next.token,
    data: { intro: 'Draft', sections: [section] },
  });
  assert.equal(result.status, 'draft');
  assert.deepEqual(result.update.passages, { added: 2, selected: 2, cited: 1 });
  await replace(lines);
  const deletion = await a('prepare_draft', req);
  assert.deepEqual(deletion.documents[0].delta, { added: 0, removed: 1, reordered: false, selected: [] });
  await replace([...lines].reverse());
  const cumulative = await a('prepare_draft', req);
  assert.deepEqual(cumulative.documents[0].delta, { added: 0, removed: 1, reordered: true, selected: [] });
  await other('ingest', { path: 'rules.md', data: { text: 'Outside project.', topics: [topic] } });
  assert.equal((await b('browse_topics', { topic })).changes, undefined);
  assert.deepEqual((await b('research_brief', { goal: 'Sound effects gap' })).updates, []);
});

test('a study can span repeated deliveries but never crosses missing or withdrawn snapshots', async (t) => {
  const { a, owner, sync } = fixture(t);
  for (const gap of ['none', 'missing', 'discard']) {
    const topic = 'Delivery/' + gap;
    const path = gap + '.md';
    const req = { type: 'study', topic };
    const put = async (text: string) => (await a('ingest', { path, data: { text, topics: [topic] } })).id;
    const first = await put('Shared.\n\nOld rule.');
    await a('submit_draft', {
      ...req,
      token: (await a('prepare_draft', req)).token,
      data: { intro: 'Check', sections: [{ heading: 'Rule', body: 'Initial', refs: ['S1#1'] }] },
    });
    const middle = await put('Hidden middle.');
    if (gap === 'missing') await sync([{ path, missing: true }]);
    if (gap === 'discard')
      await owner('request_decision', {
        id: middle,
        type: 'source',
        revision: 1,
        status: 'pending',
        action: 'discard',
      });
    await put('Last intermediate snapshot.');
    await put('Shared.\n\nNew rule.');
    const next = await a('prepare_draft', req);
    if (gap === 'none') {
      assert.deepEqual(next.documents[0].delta, { added: 1, removed: 1, reordered: false, selected: [2] });
      assert.deepEqual(next.documents[0].previousPins, [1]);
    } else {
      assert.equal(next.documents[0].delta, undefined);
      assert.deepEqual(next.documents[0].previousPins, []);
      assert.equal(next.delta.changes.revised, 0);
    }
    assert.doesNotMatch(
      JSON.stringify(next),
      new RegExp([first, middle, 'Hidden middle', 'Old rule'].join('|')),
    );
  }
});

test('a partial update points to the first missing passage but cannot cite it', async (t) => {
  const { a, owner, db, dir } = fixture(t);
  const topic = 'Studio/Review';
  const req = { type: 'study', topic };
  const put = (text: string) => a('ingest', { path: 'review.md', data: { text, topics: [topic] } });
  const submit = (token: string, n: number) =>
    a('submit_draft', {
      ...req,
      token,
      data: { intro: 'Scope', sections: [{ heading: 'Where', body: 'Excerpt only', refs: ['S1#' + n] }] },
    });
  await put('First edition.');
  await submit((await a('prepare_draft', req)).token, 1);
  const lines = Array.from({ length: 118 }, (_, i) => 'Update ' + i + ' ' + 'x'.repeat(300));
  const { id } = await put(lines.join('\n\n'));
  const { token, documents } = await a('prepare_draft', req);
  const { firstOmitted, selected } = documents[0].delta;
  assert.equal(firstOmitted, selected.length + 1);
  const read = await a('read_source', { document: id, revision: 1, part: firstOmitted });
  assert.equal(read.evidence[0].text, lines[firstOmitted - 1]);
  await assert.rejects(submit(token, firstOmitted));
  const saved = await submit(token, selected[0]);
  const gaps = () =>
    JSON.parse(JSON.stringify(wikiView(db, dir, topic))).pages.find(
      (p: { path: string }) => p.path === topic,
    ).gaps;
  assert.deepEqual(gaps(), [{ id, part: firstOmitted }]);
  const decision = (revision: number, action: string) =>
    owner('request_decision', {
      type: 'study',
      id: topic,
      status: action === 'restore' ? 'withdrawn' : 'draft',
      revision,
      action,
    });
  await decision(saved.revision, 'discard');
  assert.equal(gaps(), undefined);
  await decision(saved.revision + 1, 'restore');
  assert.deepEqual(gaps(), [{ id, part: firstOmitted }]);
  await decision(saved.revision + 2, 'approve');
  assert.equal(gaps(), undefined);
});

test('a draft shows both measurement passages even when the proposed synthesis misses one side', async (t) => {
  const { a, db, dir } = fixture(t);
  const topic = 'Studio/Volume';
  const req = { type: 'study', topic };
  const ingest = (path: string, limit: number) =>
    a('ingest', {
      path,
      data: { topics: [topic], text: '# Rule\n\nMinimum gap between clips: ' + limit + ' seconds.' },
    });
  await ingest('intro.md', 3);
  await ingest('cuts.md', 5);
  const packet = await a('prepare_draft', req);
  assert.deepEqual(packet.comparisons, [['S1#2', 'S2#2']]);
  assert.match(studyPrompt(packet), /"comparisons":\[\["S1#2","S2#2"\]\]/);
  await a('submit_draft', {
    ...req,
    token: packet.token,
    data: {
      intro: 'Needs review',
      sections: [{ heading: 'Limits', body: 'Excerpt', refs: ['S1#1', 'S2#2'] }],
    },
  });
  const page = (path: string | null) =>
    JSON.parse(JSON.stringify(wikiView(db, dir, path))).pages.find(
      (p: { path: string }) => p.path === topic,
    );
  const pair = page(topic).comparisons[0];
  assert.equal(pair.length, 2);
  assert.deepEqual(pair.map((r: { text: string }) => r.text).sort(), [
    'Minimum gap between clips: 3 seconds.',
    'Minimum gap between clips: 5 seconds.',
  ]);
  assert.equal(page(null).comparisons, undefined);
  assert.equal((await a('find_knowledge', { query: 'Needs review' })).evidence.length, 0);
  await ingest('cuts.md', 3);
  assert.equal(page(topic).comparisons, undefined);
});

test('one-hop project links surface an affected neighboring study without changing its membership', async (t) => {
  const { a, other, count } = fixture(t);
  const study = async (file: string, topic: string, text: string, agent = a) => {
    const { id } = await agent('ingest', { path: file, data: { text, topics: [topic] } });
    const request = { type: 'study', topic };
    const { token } = await agent('prepare_draft', request);
    await agent('submit_draft', {
      ...request,
      token,
      data: {
        intro: 'Draft only',
        sections: [{ heading: 'Scope', body: 'PrivateDraftOnly', refs: ['S1#1'] }],
      },
    });
    return id;
  };
  const body = '# Cut list\n\nFollow [audio rules](../sound/rules.md#schedule).';
  const cut = await study('edit/cuts.md', 'Studio/Cutting', body);
  const policy = await study('policy.md', 'Studio/Policy', 'Publication requirements.');
  await study('example.md', 'Studio/Code', '~~~\n[example](sound/rules.md)\n~~~');
  await study('edit/cuts.md', 'Elsewhere/Foreign', body + ' Foreign.', other);
  const { id, wiki } = await a('ingest', {
    path: 'sound/rules.md',
    data: { text: '# Rules\n\nSee [requirements](../policy.md).', topics: ['Studio/Audio'] },
  });
  const before = count();
  const report = await a('browse_topics', { id: wiki.id });
  assert.equal(report.total, 0);
  assert.deepEqual(report.links, [
    { path: 'Studio/Policy', direction: 'outgoing', from: { id, revision: 1, part: 2 }, to: policy },
    { path: 'Studio/Cutting', direction: 'incoming', from: { id: cut, revision: 1, part: 2 }, to: id },
  ]);
  assert.doesNotMatch(JSON.stringify(report), /PrivateDraftOnly|Foreign|Code|Cut list/);
  assert.equal((await a('browse_topics', { topic: 'Studio/Cutting' })).total, 1);
  assert.equal(count(), before);
  await a('ingest', {
    path: 'edit/cuts.md',
    data: { text: 'No remaining links.', topics: ['Studio/Cutting'] },
  });
  const next = await a('browse_topics', { id });
  assert.equal(next.links.length, 1);
  assert.doesNotMatch(JSON.stringify(next), new RegExp(cut));
  await assert.rejects(other('browse_topics', { id }));
});

test('a later source fans out to edited topics and names other studies without refiling them', async (t) => {
  const { host, a, other, count, db } = fixture(t);
  const read = host({ project: 'demo', readOnly: true });
  const study = async (topic: string, agent = a) => {
    const request = { type: 'study', topic };
    const packet = await agent('prepare_draft', request);
    return agent('submit_draft', {
      ...request,
      token: packet.token,
      data: {
        intro: 'Editorial text only. Do not index me.',
        sections: [
          {
            heading: 'Pin',
            body: 'Old-only-finding',
            refs: packet.documents.map(
              (doc: { key: string; parts: { n: number }[] }) => doc.key + '#' + doc.parts[0].n,
            ),
          },
        ],
      },
    });
  };
  const original = async (name: string, agent = a) => {
    const path = 'Methods/' + name;
    await agent('ingest', { path: name + '.md', data: { text: name + ' baseline.', topics: [path] } });
    await study(path, agent);
    return path;
  };
  const grpo = await original('GRPO'),
    entropy = await original('Entropy'),
    methods = await original('Training');
  await original('Sandbox');
  await original('OtherProject', other);
  const incoming = await a('ingest', {
    path: 'paper.json',
    data: {
      topics: ['Methods/DAPO', grpo, entropy],
      messages: [
        { role: 'system', content: 'Sandbox.' },
        { role: 'user', content: 'Compare GRPO and Entropy.' },
        { role: 'assistant', content: 'Training also touches OtherProject and SandboxPlus.' },
      ],
    },
  });
  const oldCount = count();
  const { name, ...args } = incoming.wiki;
  const diff = await read(name, args);
  assert.equal(diff.navigationOnly, true);
  assert.deepEqual(diff.items.map((x: { path: string }) => x.path).sort(), [grpo, entropy].sort());
  assert.equal(diff.items[0].first.part, 2);
  assert.deepEqual(diff.mentions, [{ path: methods, part: 3 }]);
  assert.doesNotMatch(JSON.stringify(diff), /Old-only-finding|Editorial text|Sandbox|OtherProject/);
  assert.equal((await read('browse_topics', { updates: true, topic: grpo })).total, 1);
  assert.equal((await read('browse_topics', { topic: methods })).total, 1);
  assert.equal((await read('find_knowledge', { query: 'Old-only-finding' })).evidence.length, 0);
  assert.equal((await other('browse_topics', { updates: true })).total, 0);
  await assert.rejects(other(name, args));
  assert.equal(count(), oldCount);
  const personal = archiveReading(db, {
    name: 'personal.txt',
    bytes: Buffer.from('Sealed reference to GRPO'),
  });
  await assert.rejects(read(name, { ...args, id: personal.id }));
  const packet = await read('prepare_draft', { type: 'study', topic: grpo });
  assert.equal(packet.delta.mode, 'supplement');
  assert.doesNotMatch(JSON.stringify(packet), /Sandbox\.|Old-only-finding|Editorial text|Sealed reference/);
  assert.equal((await study(grpo)).status, 'draft');
  assert.equal((await read(name, args)).total, 1);
  assert.equal((await read('find_knowledge', { query: 'Old-only-finding' })).evidence.length, 0);
});

test('a mixed project study cannot disclose past or current membership in a scoped change list', async (t) => {
  const { host, a, other } = fixture(t);
  const topic = 'Shared path';
  const doc = await a('ingest', { path: 'a.md', data: { text: 'publicly shared terms', topics: [topic] } });
  await other('ingest', { path: 'b.md', data: { text: 'foreign library entry', topics: [topic] } });
  const all = host();
  const packet = await all('prepare_draft', { type: 'study', topic });
  await all('submit_draft', {
    type: 'study',
    topic,
    token: packet.token,
    data: {
      intro: 'Cross-project draft',
      sections: [
        { heading: 'Outline', body: 'Unsuitable for either project alone.', refs: ['S1#1', 'S2#1'] },
      ],
    },
  });
  await a('ingest', { path: 'more.md', data: { text: 'New evidence', topics: [topic] } });
  assert.equal((await all('browse_topics', { updates: true })).total, 1);
  assert.equal((await a('browse_topics', { updates: true })).total, 0);
  assert.equal((await other('browse_topics', { updates: true })).total, 0);
  const { name, ...args } = doc.wiki;
  assert.deepEqual((await a(name, args)).mentions, []);
  await other('ingest', { path: 'b.md', data: { text: 'Other topic now', topics: ['Different'] } });
  assert.equal((await a('browse_topics', { updates: true })).total, 0);
  await assert.rejects(a('prepare_draft', { type: 'study', topic }));
});

test('a submitted study and research journal are reviewable without granting execution rights', async (t) => {
  const { host, a, other } = fixture(t);
  const topic = 'Documentation',
    all = host();
  const doc = await a('ingest', { path: 'how.md', data: { text: 'Version Z-10', topics: [topic] } });
  const request = { type: 'study', topic };
  const { documents, token } = await all('prepare_draft', request);
  assert.equal(documents[0].id, doc.id);
  const data = {
    intro: 'How to check',
    sections: [{ heading: 'Evidence', body: 'Version Z-10', refs: ['S1#1'] }],
  };
  await assert.rejects(
    all('submit_draft', {
      ...request,
      token,
      data: { ...data, sections: [{ ...data.sections[0], refs: ['S2#1'] }] },
    }),
  );
  assert.equal((await all('submit_draft', { ...request, token, data })).status, 'draft');
  assert.equal((await all('review_queue', { type: 'study' })).total, 1);
  assert.equal((await a('find_knowledge', { query: 'Z-10' })).evidence.length, 0);
  await assert.rejects(other('prepare_draft', request));
  const records = [
    {
      id: 'E-1',
      stage: 'test',
      branch: 'validation',
      title: 'Document check',
      question: 'How?',
      status: 'planned',
    },
  ];
  const p = await a('append_experiments', { records });
  assert.equal((await a('experiment_handoff')).count, 0);
  await a('append_experiments', { records, token: p.token });
  const lab = await a('experiment_handoff');
  assert.equal(lab.count, 1);
  assert.equal(lab.strategies.activeGrants, 0);
  assert.equal((await other('experiment_handoff')).count, 0);
});

test('stdio JSON-RPC discovery, read-only enforcement and a client without confirmation support', (t) => {
  const { dir, count } = fixture(t);
  const before = count();
  const rpc = (options: string[], call: string, args: object) => {
    const input = [
      { id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {} } },
      { method: 'notifications/initialized' },
      { id: 2, method: 'tools/list' },
      { id: 3, method: 'tools/call', params: { name: call, arguments: args } },
      { id: 4, method: 'ping' },
    ]
      .map((r) => JSON.stringify({ jsonrpc: '2.0', ...r }) + '\n')
      .join('');
    const out = spawnSync(join(project, 'library'), ['mcp', ...options], {
      input,
      env: { PATH: process.env.PATH, HOME: process.env.HOME, LIBRARY_HOME: dir },
      encoding: 'utf8',
      timeout: 15000,
    });
    assert.equal(out.status, 0, out.stderr);
    const packets = out.stdout
      .trim()
      .split('\n')
      .map((s) => JSON.parse(s));
    assert.deepEqual(packets.map((r) => r.id).sort(), [1, 2, 3, 4]);
    return packets.filter((r) => r.id === 2 || r.id === 3).map((r) => r.result);
  };
  const [listed, blocked] = rpc(['--read-only', '--project', 'demo'], 'ingest', { data: { text: 'test' } });
  assert.ok(!listed.tools.some((tool: { name: string }) => tool.name === 'ingest'));
  assert.equal(blocked.isError, true);
  const [, noOwner] = rpc(['--owner'], 'request_decision', {
    type: 'source',
    id: 'example',
    action: 'approve',
  });
  assert.equal(JSON.parse(noOwner.content[0].text).applied, false);
  assert.equal(count(), before);
});

test('collection, deletion, undo, principles and edits are separate, confirmed operations', async (t) => {
  const { a, owner, host, db } = fixture(t);
  const { id } = await a('ingest', {
    path: 'preferences.txt',
    data: { kind: 'note', text: 'I prefer named branches.' },
  });
  const mark = { type: 'source', id, action: 'save' };
  assert.equal((await host()('request_decision', mark)).requiresOwner, true);
  await owner('request_decision', mark);
  assert.equal((await owner('list_collection', { view: 'favorites' })).items[0].id, id);
  assert.equal(preview(db, id).status, 'pending');
  const packet = await a('prepare_draft', { type: 'document', id });
  const proposal = await a('submit_draft', {
    type: 'document',
    id,
    token: packet.token,
    data: {
      summary: 'Naming',
      claims: [{ part: 1, quote: 'I prefer named branches.', kind: '偏好' }],
    },
  });
  const decision = { type: 'source', id, revision: proposal.revision, status: 'pending' };
  await owner('request_decision', { ...decision, action: 'park' });
  assert.equal((await owner('list_collection', { view: 'parked' })).total, 1);
  await owner('request_decision', { ...decision, action: 'resume' });
  await owner('request_decision', { ...decision, action: 'approve' });
  const stance = {
    type: 'stance',
    id,
    action: 'principle',
    revision: proposal.revision,
    number: 1,
    area: 'branch names',
  };
  await owner('request_decision', stance);
  assert.equal((await owner('list_principles', { area: stance.area })).total, 1);
  await owner('request_decision', { ...stance, action: 'retired' });
  assert.equal((await owner('list_principles', { area: stance.area })).total, 0);
  await owner('request_decision', { ...mark, action: 'unsave' });
  await owner('request_decision', { ...decision, action: 'withdraw', status: 'approved' });
  assert.equal((await owner('list_collection', { view: 'trash' })).items[0].id, id);
  await owner('request_decision', { ...decision, action: 'restore', status: 'withdrawn' });
  assert.equal(preview(db, id).status, 'pending');
  assert.ok(preview(db, id).revision > proposal.revision);
  await assert.rejects(owner('request_decision', { ...decision, action: 'approve' }));
});

test('incremental reflection excludes superseded edits, unreviewed feedback, missing files and other projects', async (t) => {
  const { sync, owner, a, other } = fixture(t);
  const policy = { type: 'reflection', id: 'all' };
  await owner('request_decision', { ...policy, action: 'enable' });
  const path = 'one.md';
  await sync([
    { path, text: 'SUPERSEDED' },
    { path: 'missing.txt', text: 'REMOVED' },
  ]);
  await sync([
    { path, text: 'CURRENT' },
    { path: 'missing.txt', missing: true },
  ]);
  await a('feedback', { kind: 'suggestion', task: 'draft', next: 'PRIVATE' });
  await other('ingest', { path: 'other.md', data: { text: 'UNRELATED' } });
  await owner('request_decision', { type: 'reflection', id: 'demo', action: 'include' });
  const settings = await owner('list_collection', { view: 'reflection' });
  assert.equal(settings.waiting, 1);
  const scope = { type: 'observation', includeToday: true };
  const prepared = await owner('prepare_draft', scope);
  assert.match(prepared.prompt, /CURRENT/);
  assert.doesNotMatch(prepared.prompt, /SUPERSEDED|REMOVED|PRIVATE|UNRELATED/);
  const data = {
    observations: [
      { title: 'A change', body: 'A revision', limit: 'This file', check: 'Review', refs: ['D1#1'] },
    ],
  };
  const save = () => owner('submit_draft', { ...scope, data, token: prepared.token });
  await save();
  await assert.rejects(save());
  const queue = await owner('review_queue', { type: 'observation' });
  assert.equal(queue.items[0].status, 'pending');
  assert.equal((await owner('list_collection', { view: 'reflection' })).waiting, 0);
  await owner('request_decision', { ...policy, action: 'disable' });
});

test('a project may prepare its own study but never use a mixed topic or stale token', async (t) => {
  const { a, other, host } = fixture(t);
  const topic = 'Guide';
  await a('ingest', { path: 'one.md', data: { text: 'First file.', topics: [topic] } });
  const request = { type: 'study', topic };
  const { token } = await a('prepare_draft', request);
  const data = { intro: 'Test', sections: [{ heading: 'Check', body: 'First file.', refs: ['S1#1'] }] };
  await a('submit_draft', { ...request, token, data });
  assert.equal((await a('review_queue', { type: 'study' })).total, 1);
  assert.equal((await other('review_queue', { type: 'study' })).total, 0);
  await other('ingest', { path: 'two.md', data: { text: 'Another project.', topics: [topic] } });
  await assert.rejects(a('prepare_draft', request));
  await assert.rejects(a('submit_draft', { ...request, token, data }));
  const mixed = await host()('prepare_draft', request);
  await assert.rejects(a('submit_draft', { ...request, token: mixed.token, data }));
});

test('research candidates can be registered and shelved with the owner, never granted by a tool call', async (t) => {
  const { a, owner, host } = fixture(t);
  const records = [
    {
      id: 'E1',
      stage: 'check',
      branch: 'alpha',
      title: 'Check',
      question: 'Works?',
      status: 'completed',
      result: 'one sample',
    },
  ];
  const { token } = await a('append_experiments', { records });
  await a('append_experiments', { records, token });
  const s = { id: 'V1', type: 'strategy', project: 'demo' };
  const proposal = {
    ...s,
    action: 'propose',
    draft: {
      id: s.id,
      title: 'Candidate',
      version: '1',
      rule: 'check first',
      conditions: 'for tests',
      stop: 'missing',
      experiments: ['E1'],
    },
  };
  assert.equal((await owner('request_decision', proposal)).applied, true);
  const list = await owner('list_collection', { view: 'strategies', project: 'demo' });
  for (const client of [host(), host({ readOnly: true })]) {
    const status = await client('list_collection', { view: 'strategies', project: 'demo' });
    assert.equal(status.versions, 1);
    assert.equal(status.items, undefined);
  }
  assert.equal(list.items[0].status, 'candidate');
  assert.doesNotMatch(JSON.stringify(list), /check first/);
  const { status, revision, token: version } = list.items[0];
  await assert.rejects(
    owner('request_decision', { ...s, status, revision, token: version, action: 'grant' }),
  );
  await owner('request_decision', { ...s, status, revision, token: version, action: 'trash' });
  assert.equal((await owner('list_collection', { view: 'trash' })).items[0].id, s.id);
  assert.equal((await host()('list_collection', { view: 'trash' })).total, 0);
  assert.equal((await a('experiment_handoff')).strategies.activeGrants, 0);
});

test('the deployed MCP worker ingests a PDF, DOCX, HTML and dialogue, preserving the last passage', async (t) => {
  const { dir, host } = fixture(t);
  const files: [string, Buffer, string][] = [
    ['sample.pdf', pdf(), 'LAST PAGE 974'],
    ['sample.docx', await docx(), '保留决策历史'],
    ['sample.html', Buffer.from('<main><h1>Heading</h1><p>Last section.</p></main>'), 'Last section.'],
    [
      'turns.json',
      Buffer.from(
        JSON.stringify([
          { role: 'user', content: 'first' },
          { role: 'assistant', content: 'second' },
        ]),
      ),
      'second',
    ],
  ];
  const input = [
    { id: 0, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {} } },
    { method: 'notifications/initialized' },
    ...files.map(([name, bytes], i) => ({
      id: i + 1,
      method: 'tools/call',
      params: { name: 'ingest', arguments: { data: { name, base64: bytes.toString('base64') } } },
    })),
  ]
    .map((m) => JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n')
    .join('');
  const res = spawnSync(join(project, 'library'), ['mcp'], {
    input,
    env: { PATH: process.env.PATH, LIBRARY_HOME: dir },
    encoding: 'utf8',
    // One cold process loads both document parsers and handles four requests.
    // This is a deadlock guard, not a wall-clock performance assertion.
    timeout: 60000,
  });
  assert.ifError(res.error);
  assert.equal(res.status, 0, res.stderr);
  const rows = res.stdout
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s))
    .slice(1);
  assert.equal(rows.length, files.length);
  for (const { result, id } of rows) {
    assert.equal(result.isError, false, result.content[0].text);
    const doc = JSON.parse(result.content[0].text);
    const passage = await host({ readOnly: true })('read_source', {
      scope: { raw: true },
      document: doc.id,
      revision: doc.revision,
      part: doc.parts,
    });
    assert.ok(passage.evidence[0].text.includes(files[id - 1][2]));
  }
});

test('the workbench offers a client-independent MCP configuration', (t) => {
  const { dir } = fixture(t);
  const opts = { mode: 'contribute', project: 'demo' };
  const { command, args, env } = connection(dir, opts).mcpServers.library;
  assert.equal(command, join(project, 'library'));
  assert.deepEqual(args, ['mcp', '--project', 'demo']);
  assert.deepEqual(Object.keys(env).sort(), ['LIBRARY_HOME', 'LIBRARY_LANG', 'PATH']);
  assert.ok(['zh', 'en'].includes(env.LIBRARY_LANG));
  assert.equal(env.LIBRARY_HOME, dir);
  assert.deepEqual(Object.keys(connection(dir, opts).mcpServers), ['library']);
  assert.throws(() => connection(dir, { ...opts, mode: 'owner' }));
  assert.throws(() => connection(dir, { ...opts, project: undefined, folder: dir }));
  assert.throws(() => connection(dir, { ...opts, folder: 'relative' }));
  assert.throws(() => connection(dir, { ...opts, folder: dir, mode: 'read-only' }));
});

test('assistant attachments retain project, role, revision and stale-preview protections', async (t) => {
  const { db, a, other, host, count } = fixture(t);
  const { inspectInput, submitInput } = await import('../src/intake.ts');
  const to = (body: string, file = 'story.md') => ({
    linked: { project: 'demo' },
    name: file,
    kind: 'conversation',
    base64: Buffer.from(body).toString('base64'),
  });
  const A = to('我：当前编号 ZP-743。\n\nAI：建议修改。\n\n我：继续保留原版。');
  const B = to('我：当前编号是 ZP-930。');
  const C = to('我：当前编号是 ZP-851。');
  const before = count();
  const previewA = (await inspectInput(db, A)).card;
  assert.equal(count(), before);
  assert.deepEqual(previewA.linked, { project: 'demo', path: 'story.md', change: 'added' });
  const { id } = await submitInput(db, A, previewA.fingerprint);
  const details = await a('document_info', { id });
  assert.equal(details.latestSaved, true);
  assert.equal(details.path, 'story.md');
  assert.equal(details.reviewState, 'raw');
  assert.deepEqual(
    details.outline.map((p: { role: string }) => p.role),
    ['user', 'assistant', 'user'],
  );
  assert.equal(details.citations, undefined);
  assert.equal((await other('list_sources')).sources.length, 0);
  assert.equal((await host()('find_sources', { query: 'ZP-743' })).evidence[0].id, id);
  assert.equal((await host()('find_sources', { scope: {}, query: 'ZP-743' })).evidence.length, 0);
  assert.equal((await a('find_sources', { query: 'ZP-743' })).evidence[0].id, id);
  assert.equal((await a('find_knowledge', { query: '保留原版' })).evidence.length, 0);
  assert.equal((await a('find_experience', { query: '保留原版' })).evidence.length, 0);
  const dupe = await submitInput(db, A, (await inspectInput(db, A)).card.fingerprint);
  assert.equal(dupe.duplicate, true);
  const updateB = (await inspectInput(db, B)).card;
  await submitInput(db, C, (await inspectInput(db, C)).card.fingerprint);
  await assert.rejects(submitInput(db, B, updateB.fingerprint), /重新预览/);
  assert.equal((await a('document_info', { id })).latestSaved, false);
  const restored = (await inspectInput(db, A)).card;
  assert.equal(restored.linked?.change, 'restored');
  assert.equal((await submitInput(db, A, restored.fingerprint)).duplicate, true);
  assert.equal((await a('handoff')).files[0].id, id);
  assert.equal((await a('list_sources')).sources.length, 2);
  const note = { text: '摘录 CX-61', linked: { project: 'demo' } };
  const info = (await inspectInput(db, note)).card;
  assert.match(info.linked!.path, /^notes\/.+\.md$/);
  await assert.rejects(submitInput(db, { ...note, linked: { project: 'else' } }, info.fingerprint));
  await assert.rejects(inspectInput(db, { ...note, linked: { project: 'demo', path: '../unsafe' } }));
});

test('a single X URL can be delivered to independent projects without borrowing a cross-project item', async (t) => {
  const { db, a, other, host } = fixture(t);
  const { agentInput, findX } = await import('../src/agent-input.ts');
  const id = '1900111222333444555',
    url = 'https://x.com/Example/status/' + id;
  const twitter = {
    ok: true,
    schema_version: '1',
    data: {
      id,
      author: { name: 'Example author', screenName: 'Example' },
      createdAt: '2026-01-02T03:04:05Z',
      text: 'First party test post for threaded requests.',
    },
  };
  const data = { url, twitter };
  const general = await host()('ingest', { data });
  const { requestId } = await a('ingest', { data: { url } });
  await assert.rejects(host()('ingest', { data: { ...data, requestId } }));
  await agentInput(db, { ...data, requestId });
  const first = (await a('list_requests')).items[0].sources[0];
  assert.notEqual(first.id, general.id);
  assert.equal(findX(db, url, '', 'demo')?.id, first.id);
  assert.equal(findX(db, url)?.id, general.id);
  assert.equal((await other('handoff')).total.files, 0);
  const second = await other('ingest', { path: 'x.md', data });
  assert.notEqual(second.id, first.id);
  assert.equal((await a('handoff')).total.files, 1);
  await agentInput(db, { ...data, requestId });
  assert.equal((await a('list_requests')).items[0].sources.length, 1);
});

test('an exact request number cannot be crowded out by prefixes or similar records', async (t) => {
  const { db, host, a } = fixture(t);
  const { decide } = await import('../src/storage.ts');
  const { findPassages } = await import('../src/reading.ts');
  const { layeredSearch } = await import('../src/experience.ts');
  const nums = [172, 173, 371, ...Array.from({ length: 12 }, (_, i) => 1720 + i)];
  const map = new Map<number, string>();
  for (const n of nums) {
    const doc = await a('ingest', {
      path: n + '.md',
      data: { title: '工单', text: '工单 QA-' + n + ' 的材料发生变化，记录已修改。' },
    });
    map.set(n, doc.id);
    decide(db, doc.id, preview(db, doc.id).token, 'source');
  }
  for (const scope of [{}, { project: 'demo' }, { raw: true }, { document: map.get(172) }]) {
    for (const query of ['QA-172', '工单 QA-172 的材料呢', 'qa-172 在哪里？']) {
      const packet = await host()('find_sources', { scope, query });
      assert.deepEqual(
        packet.evidence.map((row: { id: string }) => row.id),
        [map.get(172)],
      );
    }
    for (const query of ['QB-172', 'QA-170', '核对 QA-170 的材料']) {
      assert.deepEqual((await host()('find_sources', { scope, query })).evidence, []);
    }
  }
  const both = (await a('find_sources', { query: '比较工单 QA-172 与 QA-173' })).evidence;
  assert.deepEqual(new Set(both.map((r: { id: string }) => r.id)), new Set([map.get(172), map.get(173)]));
  assert.deepEqual(
    findPassages(db, 'QA-172').map((r) => r.id),
    [map.get(172)],
  );
  assert.deepEqual(
    layeredSearch(db, 'QA-172 的材料呢', 'source', { semantic: false }).sources.map((r) => r.id),
    [map.get(172)],
  );
  assert.equal(layeredSearch(db, '工单 QA-170 的材料', 'source', { semantic: false }).sources.length, 0);
});
