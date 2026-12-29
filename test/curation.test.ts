// All tests use disposable, synthetic collections.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { runAgentTool, type Binding } from '../src/agent-actions.ts';
import { assistant } from '../src/assistant.ts';
import { auditPacket, auditPlan, auditQueue, saveAudit } from '../src/audit.ts';
import { adjustFiling, filing } from '../src/filing.ts';
import { sourceDirectory } from '../src/reading.ts';
import { archiveReading, decide, openVault, preview, propose, stage } from '../src/storage.ts';
import { withLanguage } from '../src/locale.ts';

function vault(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'sample-shelf-'));
  const db = openVault(dir, true);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const add = async (path: string, text: string, project = 'desk', topic = 'Workshop') => {
    const doc = await stage(db, {
      name: path.split('/').at(-1)!,
      bytes: Buffer.from(text),
      topics: [topic],
      ...(project ? { linked: { project, path } } : {}),
    });
    return preview(db, doc.id);
  };
  const tool =
    (binding: Binding = {}) =>
    async (name: string, args: object = {}) =>
      JSON.parse(JSON.stringify(await runAgentTool(db, dir, { name, ...args }, binding)));
  const pick = (id: string) => ({ id, token: filing(db, dir)[id].token });
  return { db, dir, add, tool, pick };
}
type Sample = { document: number; excerpts: { n: number; text: string }[] };
function output(prompt: string) {
  const samples: Sample[] = JSON.parse(prompt.split('\n').at(-1)!);
  return {
    findings: samples.map(({ document, excerpts }) => ({
      document,
      code: 'clear',
      part: excerpts[0].n,
      quote: excerpts[0].text.slice(0, 30),
      reason: 'No visible discrepancy.',
      target: '',
      other: 0,
      otherPart: 0,
      otherQuote: '',
    })),
  };
}

test('a named work folder selects synced originals and cannot turn them into adopted feedback', async (t) => {
  const { db, dir, add, tool, pick } = vault(t);
  const target = await add(
    'Task 4/Work logs/proof.md',
    'Reviewed the matte proof and kept the last label.',
  );
  const prior = await add('Task 4/Work logs/return.md', 'Original check differed.');
  const current = await add('Task 4/Work logs/return.md', 'Replacement proof from production.');
  const nearby = await add('Task 14/Work logs/foo.md', 'Task 4/Work logs is printed on the old carton.');
  const foreign = await add('Task 4/Work logs/outside.md', 'Do not expose this other team.', 'desk2');
  const host = tool({ project: 'desk', readOnly: true });
  const packet = await host('handoff');
  const shelf = filing(db, dir)[target.id].path;
  assert.ok(shelf.endsWith('Task 4/Work logs'));
  assert.equal(packet.total.reports, 0);
  assert.equal(packet.total.lessons, 0);
  assert.equal(packet.workFiles.count, 3);
  assert.equal(packet.workFiles.total, 2);
  assert.equal(packet.workFiles.items.find((r: { shelf: string }) => r.shelf === shelf).files, 2);
  assert.ok(!JSON.stringify(packet).includes(foreign.id));
  assert.equal((await host('handoff', { task: 'unrelated' })).workFiles, undefined);
  const expected = [target.id, current.id].sort();
  const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort();
  for (const query of [shelf, 'task 4/work logs', 'Task ４ / Work logs', 'Summarize Task 4/Work logs']) {
    assert.deepEqual(ids((await host('list_sources', { query })).sources), expected);
    const result = await host('find_sources', { query });
    assert.deepEqual(ids(result.evidence), expected);
    assert.ok(
      result.evidence.every(
        (e: { kind: string; match: string }) => e.kind === 'source' && e.match === 'preview',
      ),
    );
    const brief = await host('research_brief', { goal: query });
    assert.deepEqual(ids(brief.originals), expected);
    assert.equal(brief.coverage.available, 2);
    assert.deepEqual(brief.experience, []);
  }
  const query = 'Task 4/Work logs';
  assert.deepEqual(
    ids(
      (
        await host('find_sources', {
          query,
          currentOnly: true,
          documentIds: [prior.id, nearby.id, foreign.id, current.id],
        })
      ).evidence,
    ),
    [current.id],
  );
  for (const goal of ['Task 7/Work logs', 'Summarize Task 7/Work logs']) {
    assert.deepEqual((await host('list_sources', { query: goal })).sources, []);
    assert.deepEqual((await host('find_sources', { query: goal })).evidence, []);
    assert.deepEqual((await host('research_brief', { goal })).originals, []);
  }
  const cn = await add('第4组/工作回传/记录.txt', '只记录了当时的结果。');
  await add('第14组/工作回传/记录.txt', '这个原文提到了第4组的工作回传。');
  assert.deepEqual(ids((await host('find_sources', { query: '请总结第4组的工作回传。' })).evidence), [
    cn.id,
  ]);
  assert.deepEqual((await host('find_sources', { query: '第24组的工作回传' })).evidence, []);
  adjustFiling(db, dir, { items: [pick(target.id)], view: 'read', path: 'Review/Released' });
  assert.deepEqual(ids((await host('find_sources', { query })).evidence), [current.id]);
  assert.deepEqual(ids((await host('find_sources', { query: 'Review/Released' })).evidence), [target.id]);
  assert.equal((await host('handoff')).workFiles.count, 4);
  assert.equal((await host('review_queue', { type: 'experience' })).total, 0);
});

test('identically named work folders under separate channels require a full path before reading', async (t) => {
  const { db, dir, add, tool } = vault(t);
  const a = await add('Red/Shift 8/Work logs/check.md', 'Red finding.');
  const b = await add('Blue/Shift 8/Work logs/check.md', 'Blue finding.');
  const inspect = tool({ project: 'desk', readOnly: true });
  const query = 'Shift 8/Work logs';
  const listed = await inspect('list_sources', { query });
  assert.equal(listed.sources.length, 2);
  assert.deepEqual((await inspect('find_sources', { query })).evidence, []);
  const ambiguous = await inspect('research_brief', { goal: query });
  assert.equal(ambiguous.originals.length, 0);
  assert.ok(ambiguous.checks.some((check: { code: string }) => check.code === 'ambiguous_shelf'));
  for (const d of [a, b]) {
    const shelf = filing(db, dir)[d.id].path;
    const result = await inspect('find_sources', { query: shelf });
    assert.equal(result.evidence.length, 1);
    assert.equal(result.evidence[0].id, d.id);
  }
});

test('projects, branches, tasks and versions are a reversible view, never source rewrites', async (t) => {
  const { db, dir, add, pick, tool } = vault(t);
  writeFileSync(
    join(dir, 'atlas.json'),
    JSON.stringify({
      projects: [
        {
          id: 'desk',
          label: 'Journal',
          include: ['reading'],
          branches: [
            {
              path: 'Workshop',
              label: 'Production',
              replaceLeaf: ['Idea'],
              tasks: { Writing: ['script'], Editing: ['cut'] },
              working: ['/Scratch/'],
              retain: ['release'],
            },
            { path: 'Notes', label: 'References' },
          ],
        },
      ],
    }),
  );
  const first = await add(
    'Tailor/Episode 3/V2/script.md',
    'Earlier treatment.',
    'desk',
    'Workshop/Episode 3/Idea',
  );
  const second = await add(
    'Tailor/Episode 3/V10/script.md',
    'Current treatment.',
    'desk',
    'Workshop/Episode 3/Idea',
  );
  const ref = await add('notes.md', 'A third-party reading.', 'reading', 'Notes/Reference');
  const unbound = await add('notes.txt', 'A public reference.', '', 'Notes');
  const alien = await add('channel/issue/delivery.txt', 'A separate collection.', 'separate');
  const work = await add('Tailor/Scratch/cut.md', 'Time log XZ-88529, preliminary edit.');
  const release = await add('Tailor/Scratch/release.md', 'Approved export log.');
  const independent = await add(
    'working/file.md',
    'Current treatment.',
    'other',
    'Workshop/Episode 3/Idea',
  );
  const f = filing(db, dir);
  assert.equal(f[first.id].fold, 'version');
  assert.equal(f[second.id].fold, undefined);
  assert.equal(f[second.id].path, 'Journal/Production/Episode 3/Writing');
  assert.equal(f[ref.id].path, 'Journal/References/Reference');
  assert.equal(f[unbound.id].path, 'Journal/References');
  assert.equal(f[alien.id].path, 'separate/Workshop/channel/issue');
  assert.equal(f[work.id].fold, 'working');
  assert.equal(f[release.id].fold, undefined);
  assert.equal(f[independent.id].fold, undefined);
  const list = await tool({ project: 'desk' })('list_sources', {
    query: 'Journal/Production/Episode 3/Writing',
  });
  assert.equal(list.sources.length, 2);
  assert.equal(list.sources.find((d: { id: string }) => d.id === first.id).working, true);
  assert.equal(
    (await tool({ project: 'other' })('list_sources', { query: 'Journal/Production' })).sources.length,
    0,
  );
  assert.equal((await tool()('list_sources', { query: 'Journal/Production' })).sources.length, 0);
  assert.equal(
    (await tool({ project: 'desk' })('find_sources', { query: 'XZ-88529' })).evidence[0].id,
    work.id,
  );
  const before = pick(work.id);
  adjustFiling(db, dir, { items: [before], view: 'read', path: 'Journal/Experiments' });
  assert.equal(filing(db, dir)[work.id].path, 'Journal/Experiments');
  assert.equal(filing(db, dir)[work.id].fold, undefined);
  assert.deepEqual(preview(db, work.id), work);
  assert.throws(() => adjustFiling(db, dir, { items: [pick(second.id), before], view: 'working' }));
  assert.equal(filing(db, dir)[second.id].fold, undefined);
  adjustFiling(db, dir, { items: [pick(work.id)], view: 'reset' });
  assert.equal(filing(db, dir)[work.id].fold, 'working');
  assert.deepEqual(sourceDirectory(db, dir).find((d) => d.id === second.id)!.topics, [
    'Workshop/Episode 3/Idea',
  ]);
});

test('fold copies in one context, preserve a representative and never demote reviewed material', async (t) => {
  const { db, dir, add } = vault(t);
  const a = await add('Notes/a.md', 'Exactly the same bytes.');
  const b = await add('Notes/b.md', 'Exactly the same bytes.');
  const c = await add('Notes/c.md', 'Exactly the same bytes.', 'desk', 'Quality');
  const north = await add('North/a.md', 'Recurring meeting.', 'desk', 'Meetings/Reports');
  const south = await add('South/a.md', 'Recurring meeting.', 'desk', 'Meetings/Reports');
  const f = filing(db, dir);
  assert.equal([f[a.id], f[b.id]].filter((d) => d.fold === 'copy').length, 1);
  assert.equal(f[c.id].fold, undefined);
  assert.equal(f[north.id].fold, undefined);
  assert.equal(f[south.id].fold, undefined);
  const reviewed = await add('Work logs/keep.md', 'This owner preserved the source.');
  assert.equal(filing(db, dir)[reviewed.id].fold, 'working');
  decide(db, reviewed.id, reviewed.token, 'source');
  assert.equal(filing(db, dir)[reviewed.id].fold, undefined);
  assert.ok(!auditQueue(db, dir).some((d) => d.id === reviewed.id));
});

test('audit packets isolate projects and owner readings, validate two direct quotes, and leave approvals untouched', async (t) => {
  const { db, dir, add, tool } = vault(t);
  const a = await add('a.md', 'Record QB-1789 uses metric units throughout.');
  const b = await add('b.md', 'Record QB-1789 uses imperial units throughout.');
  const hidden = archiveReading(db, {
    name: 'secret.txt',
    bytes: Buffer.from('NeverInModel private shelf'),
  });
  await add('other.md', 'NeverInPacket outside project', 'elsewhere');
  const host = tool({ project: 'desk' });
  const req = { type: 'audit' };
  const packet = await host('prepare_draft', req);
  assert.equal(packet.documents.length, 2);
  assert.doesNotMatch(JSON.stringify(packet), /NeverIn|secret\.txt/);
  await assert.rejects(host('prepare_draft', { ...req, id: hidden.id }));
  await assert.rejects(host('prepare_draft', { ...req, project: 'elsewhere' }));
  const data = output(packet.prompt);
  const [one, two] = data.findings;
  Object.assign(two, {
    code: 'conflict',
    other: 1,
    otherPart: one.part,
    otherQuote: 'not actually in the source',
  });
  const submit = { ...req, token: packet.token, data };
  await assert.rejects(host('submit_draft', submit));
  assert.equal((await host('library_status')).awaitingAudit, 2);
  two.otherQuote = one.quote;
  await assert.rejects(tool({ project: 'elsewhere' })('submit_draft', submit));
  await assert.rejects(tool({ project: 'desk', readOnly: true })('submit_draft', submit));
  await assert.rejects(host('submit_draft', { ...submit, data: { ...data, approve: true } }));
  const ok = await host('submit_draft', submit);
  assert.deepEqual(ok, { checked: 2, issues: 1, remaining: 0 });
  await assert.rejects(host('submit_draft', submit));
  assert.equal((await host('review_queue', req)).items[0].suggestion.other.quote, one.quote);
  assert.equal((await host('review_queue')).total, 0);
  assert.equal((await tool({ project: 'elsewhere' })('review_queue', req)).total, 0);
  assert.deepEqual(await host('prepare_draft', req), { waiting: false });
  assert.deepEqual(preview(db, a.id), a);
  assert.deepEqual(preview(db, b.id), b);
  const peer = packet.documents[0] === a.id ? a : b;
  propose(db, peer.id, peer.token, { brief: 'A revised draft.' });
  assert.equal((await host('review_queue', req)).total, 0);
  assert.equal((await host('library_status')).awaitingAudit, 2);
});

test('receipts expire when a path returns to its original bytes, and stale runs cannot overwrite filing', async (t) => {
  const { db, dir, add, pick } = vault(t);
  const first = await add('a.md', 'A known document at time one.');
  const p = auditPacket(db, dir)!;
  saveAudit(db, dir, p, output(p.prompt));
  assert.equal(auditQueue(db, dir).length, 0);
  await add('a.md', 'Replaced with different text.');
  await add('a.md', 'A known document at time one.');
  assert.equal(auditQueue(db, dir)[0].id, first.id);
  assert.throws(() => saveAudit(db, dir, p, output(p.prompt)));
  const again = auditPacket(db, dir)!;
  const plan = [pick(first.id)];
  adjustFiling(db, dir, { items: plan, view: 'working' });
  assert.throws(() => auditPlan(db, dir, plan));
  assert.throws(() => saveAudit(db, dir, again, output(again.prompt)));
  assert.equal(filing(db, dir)[first.id].fold, 'manual');
  adjustFiling(db, dir, { items: [pick(first.id)], view: 'reset' });
  assert.equal(auditQueue(db, dir).length, 1);
});

test('on-demand audit consumes only the selected versions, partitions batches and resumes after cancellation', async (t) => {
  const { db, dir, add, pick } = vault(t);
  const planned = [];
  for (let i = 0; i < 10; i++) {
    const d = await add(
      'note' + i + '.md',
      'Fictional workshop memo for batch ' + i + ' with an example.',
      i < 9 ? 'desk' : 'other',
    );
    planned.push(pick(d.id));
  }
  await add('unselected.md', 'NotInPlan must stay out of the request.');
  const inputs: string[] = [];
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const bot = assistant(
    db,
    dir,
    async (step, prompt, _signal, _progress, web) => {
      assert.equal(step, 'audit');
      assert.equal(web, undefined);
      assert.doesNotMatch(prompt, /NotInPlan/);
      inputs.push(prompt);
      if (inputs.length === 2) await hold;
      return { data: output(prompt), queries: [], visits: [] };
    },
    true,
  );
  const start = { op: 'start', mode: 'audit', items: planned, question: 'Run a quality check' };
  await assert.rejects(bot.post({ ...start, scope: { project: 'other' } }));
  await assert.rejects(bot.post({ ...start, items: [planned[0], planned[0]] }));
  const first = (await bot.post(start)) as { id: string };
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(inputs.length, 2);
  await bot.post({ op: 'stop', id: first.id });
  release();
  await new Promise<void>((resolve) => setImmediate(resolve));
  const stopped = (await bot.post({ op: 'poll', id: first.id })) as { status: string };
  assert.equal(stopped.status, 'stopped');
  assert.equal(auditQueue(db, dir).length, 3);
  const job = (await bot.post({ ...start, items: planned.slice(8) })) as { id: string };
  await new Promise<void>((resolve) => setImmediate(resolve));
  const done = (await bot.post({ op: 'poll', id: job.id })) as { status: string; canSave: boolean };
  assert.equal(done.status, 'done');
  assert.equal(done.canSave, false);
  assert.equal(inputs.length, 4);
  assert.equal(auditQueue(db, dir).length, 1);
  assert.equal(sourceDirectory(db, dir).filter((d) => d.status === 'pending').length, 11);
});

test('bounded multilingual checks do not treat a draft or model finding as evidence', async (t) => {
  const { db, dir, add, tool } = vault(t);
  const d = await add(
    'notes.md',
    Array.from({ length: 28 }, (_, i) => 'Sample paragraph ' + i + ' ' + 'reminder '.repeat(75)).join(
      '\n\n',
    ),
  );
  propose(db, d.id, d.token, { summary: 'An unreviewed interpretation.' });
  const en = withLanguage('en', 'en', () => auditPacket(db, dir)!);
  const zh = withLanguage('zh', 'zh', () => auditPacket(db, dir)!);
  assert.equal(en.token, zh.token);
  assert.match(en.prompt, /Audit the following/);
  assert.match(zh.prompt, /资料质检/);
  assert.ok(en.prompt.length < 3500);
  assert.equal(filing(db, dir)[d.id].check, 'uncited');
  const reply = output(en.prompt);
  const note = reply.findings[0];
  Object.assign(note, { code: 'misfiled', target: '../invalid', reason: 'TentativeReason-Q2' });
  assert.throws(() => saveAudit(db, dir, en, reply));
  note.target = 'Workshop/Metrics';
  saveAudit(db, dir, en, reply);
  const agent = tool({ project: 'desk', readOnly: true });
  assert.equal((await agent('review_queue', { type: 'audit' })).items[0].suggestion.target, note.target);
  assert.equal((await agent('find_knowledge', { query: 'TentativeReason-Q2' })).evidence.length, 0);
  assert.equal((await agent('find_sources', { query: 'TentativeReason-Q2' })).evidence.length, 0);
  assert.deepEqual(preview(db, d.id).content.topics, ['Workshop']);
  assert.equal(preview(db, d.id).revision, 2);
});

test('cross-run checks explicitly opt in to one current same-topic peer and expire together', async (t) => {
  const { db, dir, add, tool, pick } = vault(t);
  const host = tool({ project: 'desk' });
  const base = await add('base.md', 'An earlier report counts four errors.');
  const initial = await host('prepare_draft', { type: 'audit' });
  await host('submit_draft', { type: 'audit', token: initial.token, data: output(initial.prompt) });
  const foreign = await add('else.md', 'A report from a different desk.', 'external');
  const other = await add('misc.md', 'A note on another subject.', 'desk', 'Press');
  const fresh = await add('new.md', 'The new report counts three errors.');
  const args = { type: 'audit', topic: 'Workshop' };
  const normal = await host('prepare_draft', args);
  assert.doesNotMatch(normal.prompt, /earlier report/);
  const full = await host('prepare_draft', { ...args, full: true });
  assert.deepEqual(full.documents, [fresh.id]);
  assert.equal(full.comparison, base.id);
  assert.match(full.prompt, /earlier report/);
  assert.doesNotMatch(full.prompt, /different desk|another subject/);
  assert.throws(() => auditPlan(db, dir, [{ ...pick(fresh.id), compare: pick(foreign.id) }]));
  assert.throws(() => auditPlan(db, dir, [{ ...pick(fresh.id), compare: pick(other.id) }]));
  const approved = auditPlan(db, dir, [{ ...pick(fresh.id), compare: pick(base.id) }]);
  assert.equal(auditPacket(db, dir, {}, approved)?.reference?.id, base.id);
  const data = output(full.prompt);
  const peer = data.findings.pop()!;
  Object.assign(data.findings[0], {
    code: 'conflict',
    other: 2,
    otherPart: peer.part,
    otherQuote: peer.quote,
  });
  await assert.rejects(host('submit_draft', { ...args, token: full.token, data }));
  await host('submit_draft', { ...args, full: true, token: full.token, data });
  assert.equal(filing(db, dir)[fresh.id].flag, 'conflict');
  const before = pick(fresh.id);
  await add('base.md', 'The baseline count is under review.');
  assert.equal(filing(db, dir)[fresh.id].finding, undefined);
  assert.throws(() => adjustFiling(db, dir, { items: [before], view: 'working' }));
});

test('batch classification changes only the view and supports guarded undo', async (t) => {
  const { db, dir, add, pick } = vault(t);
  const first = await add('first.md', 'Check the mock workspace requirements.');
  const second = await add('second.md', 'Pick a mock laboratory sample.');
  const packet = auditPacket(db, dir)!;
  const data = output(packet.prompt);
  for (const f of data.findings)
    Object.assign(f, { code: 'misfiled', target: 'Bench/Project ' + f.document });
  saveAudit(db, dir, packet, data);
  const ops = { items: [pick(first.id), pick(second.id)], view: 'suggested' };
  const changed = adjustFiling(db, dir, ops);
  assert.equal(changed.changed, 2);
  assert.match(filing(db, dir)[first.id].path, /^Bench\/Project/);
  assert.deepEqual(preview(db, first.id), first);
  assert.throws(() => adjustFiling(db, dir, ops));
  adjustFiling(db, dir, { items: changed.undo, view: 'undo' });
  assert.equal(filing(db, dir)[first.id].flag, 'misfiled');
  assert.equal(filing(db, dir)[second.id].path, 'desk/Workshop');
  assert.throws(() => adjustFiling(db, dir, { items: changed.undo, view: 'undo' }));
  const again = adjustFiling(db, dir, { items: [pick(first.id), pick(second.id)], view: 'working' });
  await add('second.md', 'A revised mock laboratory sample.');
  assert.throws(() => adjustFiling(db, dir, { items: again.undo, view: 'undo' }));
  assert.equal(filing(db, dir)[first.id].fold, 'manual');
});

test('a new topic cannot consume a comparison slot previewed for a later item', async (t) => {
  const { db, dir, add } = vault(t);
  const base = await add('baseline.md', 'Collected 12 items.');
  const first = auditPacket(db, dir)!;
  saveAudit(db, dir, first, output(first.prompt));
  const next = await add('followup.md', 'Collected 13 items.');
  const small = await add('short.md', 'TODO', 'desk', 'Other');
  const rows = auditQueue(db, dir);
  const plan = auditPlan(
    db,
    dir,
    [small.id, next.id].map((id) => {
      const { token, compare } = rows.find((r) => r.id === id)!;
      return { id, token, compare };
    }),
  );
  const one = auditPacket(db, dir, {}, plan)!;
  assert.deepEqual(
    one.items.map((item) => item.id),
    [small.id],
  );
  assert.equal(one.reference, undefined);
  assert.equal(saveAudit(db, dir, one, output(one.prompt)).checked, 1);
  const two = auditPacket(db, dir, {}, plan.slice(1))!;
  assert.equal(two.reference?.id, base.id);
  assert.equal(two.items[0].id, next.id);
});

test('audit samples use eligible turns and share channel, episode and template boundaries with comparisons', async (t) => {
  const { db, dir, add, pick } = vault(t);
  const base = 'channels/Alpha/EP1/';
  const first = await add(base + 'notes.md', 'A workshop checklist was submitted.');
  const packet = auditPacket(db, dir)!;
  saveAudit(db, dir, packet, output(packet.prompt));
  const other = await add('channels/Beta/EP1/notes.md', 'AnotherChannel draft.');
  const later = await add('channels/Alpha/EP2/notes.md', 'AnotherEpisode draft.');
  const template = await add(base + 'templates/check.md', 'PlaceholderOnly do not treat as performed.');
  const loose = await add(base + 'a.md', '# Inspection\n\nTime: ____\nSensor: ____\nSignature: ____');
  const here = await add(base + 'followup.md', 'An inspection was performed.');
  const transcript = async (name: string, include: boolean) =>
    stage(db, {
      name: name + '.json',
      topics: ['Workshop'],
      linked: { project: 'desk', path: base + name + '.json' },
      bytes: Buffer.from(
        JSON.stringify([
          { role: 'system', content: 'InternalSystem command' },
          ...(include ? [{ role: 'user', content: 'What happened at inspection?' }] : []),
          { role: 'tool', content: 'PrivateTool output' },
          ...(include ? [{ role: 'assistant', content: 'The serial number was missing.' }] : []),
          { role: 'tool', content: 'EndTrace event' },
        ]),
      ),
    });
  const log = await transcript('chat', true);
  const empty = await transcript('empty', false);
  const queue = auditQueue(db, dir);
  assert.ok(!queue.some((r) => r.id === empty.id));
  for (const d of [other, later, template, loose]) {
    assert.equal(queue.find((r) => r.id === d.id)?.compare, undefined);
    assert.throws(() => auditPlan(db, dir, [{ ...pick(d.id), compare: pick(first.id) }]));
  }
  assert.equal(queue.find((r) => r.id === here.id)?.compare?.id, first.id);
  const selected = auditPlan(
    db,
    dir,
    [here, other, later, template, loose, log].map((d) => pick(d.id)),
  );
  const a = auditPacket(db, dir, {}, selected)!;
  assert.deepEqual(
    a.items.map((r) => r.id),
    [here.id, log.id],
  );
  assert.deepEqual(
    a.items[1].sample.excerpts.map((r) => r.n),
    [2, 4],
  );
  assert.doesNotMatch(
    a.prompt,
    /InternalSystem|PrivateTool|EndTrace|AnotherChannel|AnotherEpisode|PlaceholderOnly/,
  );
  const fake = output(a.prompt);
  fake.findings[1].part = 1;
  fake.findings[1].quote = 'InternalSystem command';
  assert.throws(() => saveAudit(db, dir, a, fake));
  assert.equal(saveAudit(db, dir, a, output(a.prompt)).checked, 2);
  const form = auditPacket(db, dir, { id: template.id })!;
  assert.match(form.prompt, /templateHint/);
  const forms = auditPacket(db, dir, {}, [pick(loose.id), pick(later.id), pick(template.id)])!;
  assert.deepEqual(
    forms.items.map((r) => r.sample.templateHint),
    ['fields', 'folder'],
  );
  assert.doesNotMatch(forms.prompt, /inspection was performed/);
  assert.equal(form.items.length, 1);
});
