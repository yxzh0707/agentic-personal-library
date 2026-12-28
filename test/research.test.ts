import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import {
  archiveReading,
  decide,
  openVault,
  parkDraft,
  preview,
  propose,
  reopen,
  stage,
  withdraw,
} from '../src/storage.ts';
import { search } from '../src/retrieval.ts';
import { researchTools } from '../src/agent-tools.ts';
import { runAgentTool } from '../src/agent-actions.ts';
import { assistant } from '../src/assistant.ts';
import { checkQuotes, publication, readingText } from '../scripts/verify-quote.ts';
import { type Generate, type ModelResult, type Visit } from '../src/agent-model.ts';
import { research, researchPlan, supportedLead, traceLeads } from '../src/research.ts';
import { studyList, studyUpdates, scopeFor } from '../src/wiki.ts';
import { studyPacket, studySources, proposeStudy, decideStudy } from '../src/studies.ts';

function library(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'library-evidence-'));
  const db = openVault(dir, true);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const put = (text: string, topic = 'Example/Dispatch') =>
    stage(db, { name: 'record.md', topics: [topic], bytes: Buffer.from(text) });
  return { db, dir, put };
}

test('scoped originals survive a large topic, keep membership and cannot issue a proposal', async (t) => {
  const { db, dir } = library(t);
  const path = 'research/log';
  const add = (text = 'first fixture') =>
    stage(db, { bytes: Buffer.from(text), kind: 'code', name: 'fixture.txt', topics: [path] });
  const packet = (full: boolean) => studyPacket(db, dir, path, full);
  const { id } = await add();
  const first = packet(true).documents[0];
  const big = await add('abcdefghijklmnop\n'.repeat(9500));
  const other = await stage(db, {
    bytes: Buffer.from('cross-topic'),
    name: 'other.txt',
    kind: 'code',
    topics: ['different'],
  });
  const owner = archiveReading(db, { name: 'isolated.txt', bytes: Buffer.from('owner-fixture') });
  assert.throws(() => packet(true));
  const select = (ids: string) => studySources(db, dir, path, ids);
  const data = select([id, other.id, owner.id].join(','));
  assert.equal(data.missing, 2);
  assert.equal(data.documents.length, 1);
  assert.deepEqual(data.documents[0].parts, first.parts);
  assert.equal(data.documents[0].revision, first.revision);
  assert.deepEqual(select(other.id).documents, []);
  assert.doesNotMatch(JSON.stringify(data), /token|owner-fixture|cross-topic|abcdefg/);
  assert.throws(() => select(big.id));
  const run = (...flags: string[]) =>
    spawnSync('./library', ['inspect', 'study', path, '--sources', id, '--json', ...flags], {
      env: { ...process.env, LIBRARY_HOME: dir },
      encoding: 'utf8',
      timeout: 15000,
    });
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), JSON.parse(JSON.stringify(select(id))));
  for (const flag of ['--prepare', '--full', '--updates', '--approved', '--history']) {
    assert.notEqual(run(flag).status, 0);
  }
  for (const bad of [
    '',
    id + ',' + id,
    'unknown',
    '../x',
    id + ',',
    Array.from({ length: 33 }, (_, i) => i.toString().padStart(20, '0')).join(','),
  ]) {
    assert.throws(() => select(bad));
  }
});

const out = (data: unknown): ModelResult => ({ data, queries: [], visits: [] });
async function turn(bot: ReturnType<typeof assistant>, request: Record<string, unknown>) {
  type Result = {
    id: string;
    status: string;
    error?: string;
    result?: import('../src/answer.ts').Reply;
    canRetry?: boolean;
  };
  let job = (await bot.post({ op: 'start', ...request })) as Result;
  for (let n = 0; n < 250 && job.status === 'running'; n++) {
    await new Promise<void>((resolve) => setImmediate(resolve));
    job = (await bot.post({ op: 'poll', id: job.id })) as Result;
  }
  return job;
}

test('originals are searchable by default even alongside a parked or pending interpretation', async (t) => {
  const { db, dir, put } = library(t);
  const original = await put('Dispatch alert WX-890 requires a second signature.');
  await put('Dispatch memo WX-891 lists a separate process.');
  const owner = archiveReading(db, {
    name: 'restricted.md',
    bytes: Buffer.from('HiddenCanary WX-890 for owner'),
  });
  const edited = propose(db, original.id, original.token, {
    summary: 'DraftCanary is unverified',
    tags: ['DraftCanary'],
  });
  const ask = (name: string, query: string) => researchTools(db, dir, undefined).call({ name, query });
  const topics = studyList(db, dir);
  assert.equal(topics.find((r) => r.path === 'Example')?.sourceCount, 2);
  assert.equal(ask('list_sources', '').sources.length, 2);
  assert.equal(
    ask('find_sources', 'WX-890').evidence[0].text,
    'Dispatch alert WX-890 requires a second signature.',
  );
  assert.equal(ask('find_knowledge', 'DraftCanary').evidence.length, 0);
  assert.equal(ask('find_sources', 'DraftCanary').evidence.length, 0);
  assert.equal(ask('find_experience', 'Dispatch').evidence.length, 0);
  assert.throws(() => researchTools(db, dir, { document: owner.id }));
  assert.equal(researchTools(db, dir, {}).info.total, 0);
  const lookup = () => search(db, 'signature', { originals: true, topic: 'Example', semantic: false });
  assert.equal(lookup().matches[0].id, original.id);
  assert.equal(search(db, 'signature', { originals: true, tag: 'DraftCanary' }).matches.length, 0);
  const packet = await runAgentTool(db, dir, { name: 'find_sources', query: 'WX-890' }, { readOnly: true });
  assert.doesNotMatch(JSON.stringify(packet), /HiddenCanary|DraftCanary/);
  const bot = assistant(
    db,
    dir,
    async (step, prompt) => {
      assert.equal(step, 'answer');
      assert.match(prompt, /second signature/);
      assert.doesNotMatch(prompt, /HiddenCanary|DraftCanary|WX-891/);
      return out({
        paragraphs: [{ text: 'The original requires a second signature.', refs: [1] }],
        calls: [],
        action: 'none',
        instruction: '',
      });
    },
    true,
  );
  const job = await turn(bot, { mode: 'ask', question: 'Summarize WX-890' });
  assert.equal(job.status, 'done', job.error);
  assert.equal(job.result?.evidence[0].id, original.id);
  assert.equal(preview(db, original.id).status, 'pending');
  parkDraft(db, original.id, edited.token, true);
  assert.equal(ask('find_sources', 'WX-890').evidence[0].id, original.id);
  assert.equal(ask('find_knowledge', 'signature').evidence.length, 0);
  const token = preview(db, original.id).token;
  decide(db, original.id, token, 'source');
  assert.ok(lookup().matches.some((r) => r.id === original.id));
  assert.equal(studyList(db, dir).find((r) => r.path === 'Example')?.sourceCount, 2);
  assert.equal(db.prepare('SELECT count(*) AS n FROM idx WHERE item=?').get(original.id)?.n, 1);
  withdraw(db, original.id, token);
  assert.equal(ask('find_sources', 'WX-890').evidence.length, 0);
  assert.equal(lookup().matches.length, 0);
  const restored = reopen(db, original.id, token);
  assert.equal(ask('find_sources', 'WX-890').evidence[0].id, original.id);
  decide(db, original.id, restored.token, 'rejected');
  assert.equal(ask('find_sources', 'WX-890').evidence.length, 0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM idx WHERE item=?').get(original.id)?.n, 0);
});

test('a legacy vault works in read-only mode without changing the index or the approval state', async (t) => {
  const { db, dir, put } = library(t);
  const d = await put('violet parcel left at the warehouse');
  db.prepare('DELETE FROM idx WHERE item=?').run(d.id);
  const reader = openVault(dir, false, true);
  try {
    const opts = { originals: true, semantic: false, requireSignal: true };
    assert.equal(search(reader, 'warehouse violet', opts).matches[0].id, d.id);
    assert.equal(search(reader, 'warehouse violet', { ...opts, originals: false }).matches.length, 0);
    assert.equal(search(reader, 'parcel', { ...opts, literal: true, topic: 'Separate' }).matches.length, 0);
    assert.equal(reader.prepare('SELECT total_changes() AS n').get()?.n, 0);
  } finally {
    reader.close();
  }
});

test('public excerpt verification needs an opened page and a continuous quote in visible content', async () => {
  const url = 'https://www.anthropic.com/engineering/research';
  const visits: Visit[] = [{ url, title: 'Demo', snippet: 'Total lines: 12', opened: true }];
  const lead = { url, author: 'Publisher', quote: 'The original sentence on this page.' };
  const read = async () =>
    readingText(
      '<html><body><main><nav>Nav</nav><script>Secret</script><p>The original <b>sentence</b> on this page.</p><aside hidden>hidden</aside></main></body></html>',
    );
  assert.equal(await read(), lead.quote);
  let n = 0;
  const verify = (raw: unknown) =>
    checkQuotes(raw, visits, new AbortController().signal, async () => {
      n++;
      return read();
    });
  await verify([{ ...lead, url: 'https://other.site/' }]);
  assert.equal(n, 0);
  await verify([{ ...lead, quote: 'Only in a generated summary.' }]);
  assert.equal(visits[0].verified, undefined);
  await verify([lead]);
  assert.equal(n, 2);
  assert.equal(visits[0].verified, 'page');
  assert.ok(supportedLead(traceLeads([lead], visits)[0]));
  for (const bad of [
    'http://www.anthropic.com/',
    'https://localhost/',
    'https://127.0.0.1/',
    'https://reader@public.org/',
    'https://public.org:8090/',
    'https://public.org/?token=a',
    'https://lab.local/',
  ])
    assert.equal(publication(bad), undefined);
});
test('a current source can replace, then revert to, the same file without reviving superseded studies', async (t) => {
  const { db, dir } = library(t);
  const topic = 'Work/Shift';
  const save = (text: string) =>
    stage(db, {
      name: 'shift.md',
      bytes: Buffer.from(text),
      linked: { project: 'work', path: 'shift.md' },
      topics: [topic],
    });
  const first = await save('Dispatch codeplate first edition.');
  proposeStudy(db, dir, topic, studyPacket(db, dir, topic).token, {
    intro: 'Study on handover',
    sections: [{ heading: 'Dispatch', body: 'Example overview', refs: ['S1#1'] }],
  });
  decideStudy(db, dir, topic, scopeFor(db, dir, topic).token, 'approve');
  const prepared = researchTools(db, dir, { topic }, true);
  const call = { name: 'find_knowledge', query: 'Dispatch' };
  assert.ok(prepared.call(call).evidence.some((e) => e.text === 'Example overview'));
  await save('Dispatch codeplate first edition.');
  prepared.assertCurrent();
  const next = await save('Dispatch codeplate second edition.');
  assert.throws(() => prepared.assertCurrent(), /变化/);
  const local = researchTools(db, dir);
  const present = local.call({ name: 'find_sources', query: 'Dispatch' });
  assert.deepEqual(
    present.evidence.map((e) => e.id),
    [next.id],
  );
  assert.equal(local.call(call).evidence.length, 0);
  assert.equal(studyUpdates(db, dir, topic).documents.length, 1);
  assert.deepEqual(studyUpdates(db, dir, topic).changes, { added: 1, revised: 0, removed: 1 });
  const restored = await save('Dispatch codeplate first edition.');
  assert.equal(restored.id, first.id);
  const current = researchTools(db, dir, { topic }, true);
  assert.notEqual(current.revision, prepared.revision);
  assert.equal(current.call(call).evidence.length, 0);
  assert.deepEqual(studyUpdates(db, dir, topic).changes, { added: 0, revised: 1, removed: 0 });
  assert.deepEqual(
    studyUpdates(db, dir, topic).documents.map((d) => d.id),
    [first.id],
  );
});

const fixtureTask = (question: string, search = '') => ({
  role: 'verify',
  question,
  check: 'Check the dated original.',
  search,
  independent: true,
});
function researched(url: string, quote: string, gap = ''): ModelResult {
  const data = { finding: 'Observation', gap, leads: [{ author: 'Publisher', url, quote }] };
  return {
    data,
    queries: ['public question'],
    visits: [{ opened: true, url, title: 'Handbook', snippet: quote }],
  };
}
test('workbench and external research briefs read the same sources without a model or a write', async (t) => {
  const { db, dir, put } = library(t);
  await put('Handover outside project');
  const a = await stage(db, {
    name: 'log.md',
    bytes: Buffer.from('Handover in current project.'),
    linked: { project: 'dispatch', path: 'log.md' },
  });
  propose(db, a.id, a.token, { summary: 'Draft private judgment' });
  archiveReading(db, { name: 'personal.txt', bytes: Buffer.from('Handover never expose this') });
  const goal = 'Handover';
  const calls = () => db.prepare('SELECT total_changes() AS n').get()?.n;
  const before = calls();
  const scope = { project: 'dispatch' };
  const tool = { name: 'research_brief', goal };
  const brief = await runAgentTool(db, dir, tool, { ...scope, readOnly: true });
  assert.deepEqual(
    brief,
    await assistant(db, dir, async () => assert.fail(), false).post({ op: 'brief', scope, question: goal }),
  );
  assert.match(JSON.stringify(brief), /in current project/);
  assert.doesNotMatch(JSON.stringify(brief), /outside project|never expose|Draft private/);
  await assert.rejects(
    runAgentTool(db, dir, { ...tool, scope: { raw: true } }, { ...scope, readOnly: true }),
  );
  await assert.rejects(runAgentTool(db, dir, { ...tool, search: goal }));
  await assert.rejects(runAgentTool(db, dir, { ...tool, goal: '' }));
  assert.equal(before, calls());
});

test('the plan is bound to its scope, goal and current evidence before workers can run', async (t) => {
  const { db, dir, put } = library(t);
  const doc = await put('Signature required in the dispatch log.');
  const goal = 'How to verify dispatch?',
    task = fixtureTask('Which signature?', 'Manual for shipping');
  const plan = { tasks: [task], rounds: 1 };
  let count = 0;
  const bot = assistant(
    db,
    dir,
    async (step) => {
      count++;
      assert.equal(step, 'outline');
      return out({
        gap: 'Missing name',
        refs: [1],
        topic: 'Dispatch',
        tasks: [{ ...task, refs: [1] }],
        outcome: 'Know who signs',
      });
    },
    true,
  );
  const req = { mode: 'research', question: goal };
  const outline = await turn(bot, req);
  assert.equal(outline.status, 'done', outline.error);
  const confirmed = { ...req, plan, outlineId: outline.id };
  for (const edit of [{ outlineId: 'old' }, { scope: { document: doc.id } }, { question: 'Another goal' }])
    await assert.rejects(turn(bot, { ...confirmed, ...edit }), /计划/);
  await assert.rejects(turn(bot, { ...confirmed, plan: { tasks: [{ ...task, refs: [1] }] } }));
  await put('Additional dispatch report');
  await assert.rejects(turn(bot, confirmed), /变化/);
  assert.equal(count, 1);
});

test('public checks run only the independent pair together, deduplicate in plan order and keep gaps separate', async () => {
  const tasks = ['A', 'B', 'C'].map((key) => fixtureTask('Private ' + key, 'Public ' + key));
  const plan = { tasks, rounds: 5, parallel: true, topic: 'Private/Team' };
  assert.throws(() => researchPlan({ ...plan, rounds: 2 }));
  assert.throws(() => researchPlan({ ...plan, tasks: [tasks[0], tasks[0]] }));
  assert.throws(() => researchPlan({ ...plan, tasks: [tasks[0], { ...tasks[1], role: 'counter' }] }));
  const url = 'https://example.org/manual';
  let live = 0,
    peak = 0;
  const run: Generate = async (step, prompt) => {
    assert.equal(step, 'web');
    assert.doesNotMatch(prompt, /Private|dated original/);
    const { query, previous } = JSON.parse(prompt.split('\n').at(-1)!);
    peak = Math.max(peak, ++live);
    await new Promise<void>((resolve) => setImmediate(resolve));
    live--;
    if (query === 'Public C') {
      assert.equal(previous.length, 2);
      throw Error('runner failure detail');
    }
    assert.equal(previous.length, 0);
    const reply = researched(
      query === 'Public A' ? url : url + '?utm_campaign=ignored',
      'The exact same quote.',
    );
    if (query === 'Public B') {
      const other = researched('https://example.org/copy', 'The exact same quote.');
      reply.visits.push(...other.visits);
      (reply.data as { leads: unknown[] }).leads.push(...(other.data as { leads: unknown[] }).leads);
    }
    return reply;
  };
  const rounds = await research(researchPlan(plan), run, new AbortController().signal, () => {});
  assert.equal(peak, 2);
  assert.equal(rounds.length, 3);
  assert.equal(rounds[0].leads[0].url, url);
  assert.equal(rounds[1].duplicates, 2);
  assert.ok(rounds[2].problem);
  assert.doesNotMatch(JSON.stringify(rounds), /failure detail/);
});

test('a failed cross-task citation can be repaired without another search, then local-only ignores previous web evidence', async (t) => {
  const { db, dir, put } = library(t);
  await put('Dispatch manual for local verification.');
  const tasks = [
    fixtureTask('What is dispatch?', 'public source'),
    fixtureTask('Can a record be missing?'),
  ];
  const req = { mode: 'research', question: 'Summarize dispatch' };
  const topic = 'Example/Dispatch';
  const webText = 'Verified public source for dispatch.';
  let web = 0,
    reports = 0;
  const bot = assistant(
    db,
    dir,
    async (step, prompt) => {
      if (step === 'outline')
        return out({
          gap: 'Missing example',
          refs: [1],
          tasks: tasks.map((t) => ({ ...t, refs: [1] })),
          topic,
          outcome: 'Audit a record.',
        });
      if (step === 'web') {
        web++;
        const r = researched('https://example.org/verified', webText);
        const missing = researched('https://example.org/missing', 'Not opened by worker.');
        r.visits.push({ ...missing.visits[0], opened: false });
        (r.data as { leads: unknown[] }).leads.push(...(missing.data as { leads: unknown[] }).leads);
        return r;
      }
      assert.equal(step, 'report');
      reports++;
      const payload = JSON.parse(prompt.split('\n').at(-1)!);
      const ev = payload.evidence as { kind: string; text: string }[];
      assert.doesNotMatch(JSON.stringify(ev), /Not opened/);
      const ref = ev.findIndex((e) => e.kind === 'web') + 1;
      const item = { text: 'Check the log.', refs: [1] };
      return out({
        overview: item,
        findings: [
          { task: 1, status: 'supported', text: 'Check dispatch.', refs: [ref || 1] },
          {
            task: 2,
            status: reports > 2 ? 'gap' : 'partial',
            text: 'Look for an exception.',
            refs: reports > 2 ? [] : [ref],
          },
        ],
        application: item,
        boundary: item,
        exercise: 'What if the date changes?',
        next: 'Compare editions?',
      });
    },
    true,
  );
  const outline = await turn(bot, req);
  const attempt = await turn(bot, { ...req, plan: { tasks, topic }, outlineId: outline.id });
  assert.equal(attempt.status, 'failed');
  assert.match(attempt.error!, /另一项/);
  assert.equal(attempt.canRetry, true);
  const done = await turn(bot, { op: 'resynthesize', id: attempt.id });
  assert.equal(done.status, 'done', done.error);
  assert.equal(done.result?.coverage?.web, 1);
  assert.equal(done.result?.paragraphs[2].status, 'gap');
  assert.equal(reports, 3);
  const local = await turn(bot, {
    ...req,
    previous: done.id,
    outlineId: outline.id,
    plan: { topic, tasks: tasks.map((t) => ({ ...t, search: '' })), channels: [] },
  });
  assert.equal(local.status, 'done', local.error);
  assert.equal(local.result?.coverage?.web, 0);
  assert.equal(web, 1);
  assert.equal(researchTools(db, dir).info.total, 1);
  assert.equal(researchTools(db, dir, {}).info.total, 0);
});

test('topic overview samples distinct originals across the directory and reports what was actually read', async (t) => {
  const { db, dir, put } = library(t);
  const ids: string[] = [];
  for (let i = 0; i < 37; i++) ids.push((await put('Handbook entry ' + i + ' about a shipment.')).id);
  await put('Unrelated example about dispatch.', 'Other');
  const query = '请总结 Dispatch 这个主题';
  const context = researchTools(db, dir);
  const hits = context.call({ name: 'find_sources', query }).evidence;
  assert.equal(new Set(hits.map((h) => h.id)).size, 24);
  assert.ok(hits.every((h) => ids.includes(h.id)));
  const all = context.call({ name: 'list_sources' }).sources.filter((r) => ids.includes(r.id));
  assert.ok(hits.some((h) => h.id === all[0].id) && hits.some((h) => h.id === all.at(-1)!.id));
  const bot = assistant(
    db,
    dir,
    async (step) => {
      assert.equal(step, 'answer');
      return out({
        paragraphs: [{ text: 'Check the shipment details.', refs: [1] }],
        calls: [],
        action: 'none',
        instruction: '',
      });
    },
    true,
  );
  const job = await turn(bot, { mode: 'ask', question: query });
  assert.equal(job.status, 'done', job.error);
  assert.equal(job.result?.coverage?.available, 37);
  assert.equal(job.result?.coverage?.originals, 24);
  assert.equal(job.result?.coverage?.passages, 24);
  assert.equal(
    context.call({ name: 'find_sources', query: '请总结 Dispatch 中 QA-12345' }).evidence.length,
    0,
  );
});

test('keeping only an original retains its intake topic and never publishes a later proposed topic', async (t) => {
  const { db, dir, put } = library(t);
  const d = await put('New process for dispatch.');
  const draft = propose(db, d.id, d.token, { topics: ['Proposed/Other'], summary: 'Pending judgment' });
  decide(db, d.id, draft.token, 'source');
  const topics = studyList(db, dir).map((t) => t.path);
  assert.ok(topics.includes('Example/Dispatch'));
  assert.ok(!topics.includes('Proposed/Other'));
  const results = researchTools(db, dir, { topic: 'Example' }).call({
    name: 'find_sources',
    query: 'process',
  });
  assert.equal(results.evidence[0].id, d.id);
  assert.doesNotMatch(JSON.stringify(results), /Pending judgment/);
  assert.equal(search(db, 'process', { originals: true, topic: 'Proposed/Other' }).matches.length, 0);
  assert.equal(search(db, 'process', { originals: true, topic: 'Example' }).matches.length, 1);
});
