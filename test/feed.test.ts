import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { checkQuotes, publicText } from '../scripts/verify-quote.ts';
import { assistant } from '../src/assistant.ts';
import { type PageText, type Visit } from '../src/agent-model.ts';
import { researchTools } from '../src/agent-tools.ts';
import { search } from '../src/retrieval.ts';
import { readingDesk } from '../src/reading-feed.ts';
import { catalogue, compareEditions } from '../src/reading.ts';
import { researchPlan, traceLeads, type Lead, type Round } from '../src/research.ts';
import { archiveResearch, readingBatches } from '../src/research-archive.ts';
import { archiveReading, decide, openVault, preview, stage, viewParts } from '../src/storage.ts';

const url = 'https://journal.example.org/evidence';
const quote = 'The second reader verified each reference.';
const page: PageText = {
  title: 'Field notes',
  author: 'Study desk',
  body: quote + '\n\nAn independently verified fragment appears at the end.',
};
const lead = (changes: Partial<Lead> = {}): Lead => ({
  url,
  title: 'Notes',
  label: 'Reading',
  author: 'Journal',
  verified: 'page',
  opened: true,
  matched: true,
  quote,
  contribution: 'Never index generated conclusions',
  ...changes,
});
const round = (leads: Lead[], task = 1): Round => ({
  step: task,
  purpose: 'Test',
  finding: 'Generated response',
  gap: '',
  queries: [],
  opened: leads.length,
  leads,
  task,
});
const tasks = ['case', 'foundation'].map((role) => ({
  role,
  question: 'Research ' + role,
  check: 'Check primary source',
  independent: true,
  search: role,
}));
function vault(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'library-reading-'));
  const db = openVault(dir, true);
  t.after(() => {
    db.close();
    rmSync(dir, { force: true, recursive: true });
  });
  const save = (
    key: string,
    rounds: Round[],
    pages = new Map<string, PageText>(),
    opts: Partial<Parameters<typeof archiveResearch>[1]> = {},
  ) =>
    archiveResearch(db, {
      key,
      plan: researchPlan({ archive: true, tasks, topic: 'Learning/Fieldwork' }),
      rounds,
      pages,
      day: '2025-04-12',
      local: [],
      check() {},
      ...opts,
    });
  const cards = () => catalogue(db, {});
  return { dir, db, save, cards };
}

test('only a verified body enters the archive. A lead cannot supply its own full text', async () => {
  const href = 'https://docs.sample.edu/note';
  const draft = { url: href, author: 'Editors', quote, page: { body: 'Injected' }, verified: 'page' };
  const visits: Visit[] = [{ url: href, title: 'Test', opened: true, snippet: quote }];
  const snippet = traceLeads([draft], visits)[0];
  assert.ok(snippet.matched);
  assert.equal(snippet.verified, undefined);
  assert.ok(!('page' in snippet));
  const html = `<html><head><title>Original article</title><meta name="author" content="Editors"></head><body>
   <main><h1>Test</h1><p>${quote}</p><p>${'Trial with data. '.repeat(30)}</p><nav><p>Navigation</p></nav>
   <script>no-script</script><p hidden>Invisible</p></main></body></html>`;
  const page = publicText(html, new URL(href), true);
  assert.equal(page.page?.title, 'Original article');
  assert.doesNotMatch(page.page!.body, /Navigation|Invisible|no-script/);
  const signal = new AbortController().signal;
  let count = 0;
  const fake = async () => {
    count++;
    return page;
  };
  await checkQuotes([draft], visits, signal, fake);
  assert.equal(count, 0);
  await checkQuotes([draft], visits, signal, fake, true);
  assert.equal(count, 1);
  assert.equal(visits[0].page?.author, 'Editors');
  const final = traceLeads([draft], visits);
  assert.equal(final[0].verified, 'page');
  assert.ok(!JSON.stringify(final).includes('Trial with data'));
  const closed = publicText(
    html.replace('<head>', '<head><meta name="robots" content="noindex, noarchive">'),
    new URL(href),
    true,
  );
  assert.ok(closed.restricted);
  assert.equal(closed.page, undefined);
  const hidden: Visit[] = [{ url: href, opened: true, title: 'Restricted', snippet: '' }];
  await checkQuotes([draft], hidden, signal, async () => closed, true);
  assert.ok(traceLeads([draft], hidden)[0].restricted);
  assert.equal(hidden[0].page, undefined);
});

test('web previews skip publication labels but preserve every source paragraph and its citation', async (t) => {
  const { db, save } = vault(t);
  const body = [
    '## Field notes',
    'Published',
    'May 1, 2025',
    'Team',
    'Research',
    'Topics',
    'Evidence',
    quote,
    'A second paragraph.',
  ].join('\n\n');
  const batch = await save('publication', [round([lead()])], new Map([[url, { ...page, body }]]));
  const id = batch.items[0].id;
  const preview = readingDesk(db, { op: 'previews', ids: [id] });
  assert.ok(Array.isArray(preview) && preview[0].more);
  assert.equal(preview[0].blocks[0].text, quote);
  const parts = viewParts(db, id);
  assert.equal(parts[1].text, 'Published');
  assert.equal(preview[0].blocks[0].positions[0].n, parts[7].n);
});

test('an opted-in study saves verified pages and extracts, groups local references, and leaves links out of search', async (t) => {
  const { db, dir, save, cards } = vault(t);
  const local = await stage(db, { name: 'notes.md', bytes: Buffer.from('Local reference to the article') });
  const e = researchTools(db, dir).call({ name: 'find_sources', query: 'Local reference' }).evidence[0];
  const original = lead();
  const snippet = lead({ url: url + '/quotation', verified: undefined });
  const rounds = [
    round([
      original,
      lead({ url: url + '?utm_campaign=weekly#top' }),
      lead({ url: url + '/locked', restricted: true }),
      lead({ url: url + '/note', matched: false }),
      lead({ url: url + '/list', opened: false }),
      lead({ url: 'https://private.local/note' }),
    ]),
    round([snippet], 2),
  ];
  const pages = new Map([
    [url, page],
    [snippet.url, page],
  ]);
  await assert.rejects(save('disabled', rounds, pages, { plan: researchPlan({ tasks }) }));
  await assert.rejects(
    save('stale', rounds, pages, {
      check() {
        throw Error('stale');
      },
    }),
  );
  assert.equal(cards().length, 1);
  const batch = await save('A', rounds, pages, { local: [{ role: 'compare', e }] });
  assert.deepEqual(
    batch.items.map((i) => [i.kind, i.role]),
    [
      ['excerpt', 'foundation'],
      ['page', 'case'],
      ['local', 'compare'],
    ],
  );
  assert.equal(batch.items[2].id, local.id);
  assert.equal(batch.links.length, 3);
  assert.equal(original.saved, batch.items[1].id);
  assert.equal(snippet.saved, batch.items[0].id);
  assert.equal(cards().length, 3);
  assert.equal(preview(db, original.saved!).page?.author, page.author);
  assert.equal(preview(db, original.saved!).reviewState, 'raw');
  assert.equal(preview(db, snippet.saved!).reviewState, 'raw');
  assert.equal(viewParts(db, snippet.saved!).length, 1);
  assert.equal(viewParts(db, snippet.saved!)[0].text, quote);
  assert.equal(
    researchTools(db, dir).call({ name: 'find_sources', query: 'independently verified fragment' })
      .evidence[0].id,
    original.saved,
  );
  assert.equal(
    researchTools(db, dir).call({ name: 'find_knowledge', query: 'verified fragment' }).evidence.length,
    0,
  );
  assert.doesNotMatch(JSON.stringify(readingBatches(db)), /Generated response|Never index|private\.local/);
  assert.deepEqual(await save('A', rounds, pages), batch);
  assert.equal(readingBatches(db).length, 1);
  const again = await save('B', rounds, pages, { day: '2025-04-14' });
  assert.ok(again.items.every((i) => i.state === 'existing'));
  assert.equal(cards().length, 3);
  const r = preview(db, original.saved!);
  decide(db, r.id, r.token, 'rejected');
  assert.ok(readingBatches(db).every((b) => b.items.every((i) => i.id !== r.id)));
  const retry = await save('C', [round([lead()])], pages);
  assert.equal(retry.items.length, 0);
  assert.equal(retry.links.length, 1);
  assert.equal(cards().length, 2);
});

test('web snapshots preserve A–B–A history and do not replace a page with an unverified change', async (t) => {
  const { db, dir, save, cards } = vault(t);
  const ingest = (key: string, v: PageText) => save(key, [round([lead()])], new Map([[url, v]]));
  const current = () =>
    cards()
      .filter((i) => !i.superseded)
      .map((i) => i.id);
  const first = (await ingest('1', page)).items[0];
  const next = (await ingest('2', { ...page, body: page.body + '\n\nNew protocol.' })).items[0];
  assert.equal(next.state, 'updated');
  assert.deepEqual(current(), [next.id]);
  const before = cards().find((d) => d.id === next.id)!;
  assert.equal(before.hasPrevious, true);
  const comparison = compareEditions(db, before.id, before);
  assert.equal(comparison.previous.id, first.id);
  assert.equal(comparison.previous.total, 0);
  assert.equal(comparison.current.passages[0].text, 'New protocol.');
  const again = await ingest('3', page);
  assert.equal(again.items[0].id, first.id);
  assert.equal(cards().length, 2);
  assert.deepEqual(current(), [first.id]);
  assert.throws(() => compareEditions(db, before.id, before));
  const restored = cards().find((d) => d.id === first.id)!;
  const backwards = compareEditions(db, restored.id, restored);
  assert.equal(backwards.previous.id, next.id);
  assert.equal(backwards.previous.passages[0].text, 'New protocol.');
  assert.equal(backwards.current.total, 0);
  assert.equal(search(db, 'New protocol', { originals: true, literal: true }).matches.length, 0);
  assert.equal(
    search(db, 'New protocol', { originals: true, literal: true, id: next.id }).matches.length,
    1,
  );
  assert.equal(researchTools(db, dir, { raw: true }, true).info.total, 1);
  assert.equal((await save('4', [round([lead({ verified: undefined })])])).items[0].id, first.id);
  const mismatch = await save('5', [round([lead({ quote: 'An unexplained new edition.' })])]);
  assert.equal(mismatch.items.length, 0);
  assert.equal(mismatch.links.length, 1);
  assert.deepEqual(current(), [first.id]);
  const linked = await save('6', [round([lead()])], new Map([[url, page]]), { project: 'team' });
  assert.notEqual(linked.items[0].id, first.id);
  assert.equal(researchTools(db, dir, { project: 'team' }).info.currentOriginals, 1);
  assert.equal(cards().filter((i) => i.linked).length, 1);
});

test('desk notes are local, concurrency-safe and absent from passages, drafts, events and model context', async (t) => {
  const { db, dir } = vault(t);
  const d = await stage(db, {
    name: 'book.md',
    bytes: Buffer.from(
      [
        '# Fieldwork',
        ...Array.from({ length: 60 }, (_, i) => 'Evidence record number ' + i + ' for a longer document.'),
      ].join('\n\n'),
    ),
  });
  const secret = archiveReading(db, { name: 'private.txt', bytes: Buffer.from('Isolated Canary') });
  const request = (op: string, extra: Record<string, unknown> = {}) =>
    readingDesk(db, { op, id: d.id, ...extra });
  const before = researchTools(db, dir, { document: d.id });
  const token = preview(db, d.id).token;
  const latest = () => readingDesk(db, { op: 'list' });
  const snippets = readingDesk(db, { op: 'previews', ids: [d.id, secret.id] });
  assert.ok(
    Array.isArray(snippets) && snippets.length === 1 && snippets[0].blocks.length === 5 && snippets[0].more,
  );
  assert.throws(() => readingDesk(db, { op: 'previews', ids: Array(9).fill(d.id) }));
  assert.throws(() => request('later', { id: secret.id, later: true }));
  const text = 'NotebookCanary',
    entry = { revision: 0, part: 3, quote: 'Evidence record number 1', text };
  assert.throws(() => request('note', { ...entry, part: 4 }));
  request('note', entry);
  request('later', { later: true });
  assert.deepEqual(latest(), { noted: [d.id], later: [d.id], batches: [] });
  assert.throws(() => request('note', { ...entry, text: 'Overwrite' }));
  assert.deepEqual(request('read'), { ...entry, revision: 1 });
  assert.equal(token, preview(db, d.id).token);
  assert.doesNotThrow(() => before.assertCurrent());
  const tool = researchTools(db, dir, { document: d.id });
  assert.doesNotMatch(
    JSON.stringify(tool.call({ name: 'find_sources', query: 'NotebookCanary' })),
    /NotebookCanary/,
  );
  assert.ok(!db.prepare("SELECT 1 FROM events WHERE data LIKE '%NotebookCanary%'").get());
  const hit = tool.call({ name: 'find_sources', query: '〔原文第 47 段〕「Evidence record」' });
  assert.equal(hit.evidence[0].part, 47);
  assert.equal(hit.evidence[0].text, viewParts(db, d.id, 47, 1)[0].text);
  request('note', { revision: 1, text: '' });
  assert.deepEqual(latest(), { noted: [], later: [d.id], batches: [] });
  decide(db, d.id, token, 'rejected');
  assert.throws(() => request('read'));
  assert.deepEqual(latest(), { noted: [], later: [], batches: [] });
});

test('confirmed research keeps bodies out of the report prompt and job snapshot, including retry after a failed report', async (t) => {
  const { db, dir } = vault(t);
  const doc = await stage(db, { name: 'notes.md', bytes: Buffer.from('Fieldwork is recorded locally.') });
  const options = { mode: 'research', question: 'Study fieldwork', scope: { raw: true } };
  const trial = [tasks[0]];
  let broken = true,
    calls = 0;
  const bot = assistant(
    db,
    dir,
    async (step, prompt, _signal, _progress, archive) => {
      const output = (data: unknown) => ({ data, visits: [], queries: [] });
      if (step === 'outline')
        return output({
          topic: 'Study',
          outcome: 'Read',
          gap: 'A case',
          refs: [1],
          tasks: [{ ...trial[0], refs: [1] }],
        });
      if (step === 'web') {
        calls++;
        assert.equal(archive, true);
        return {
          queries: ['Published sources'],
          visits: [{ url, opened: true, snippet: quote, title: 'Notes', verified: 'page', page }],
          data: { gap: '', finding: 'Unapproved summary', leads: [lead()] },
        };
      }
      assert.equal(step, 'report');
      assert.doesNotMatch(prompt, /independently verified fragment/);
      if (broken) throw Error('报告失败');
      const ev = JSON.parse(prompt.split('\n').at(-1)!).evidence;
      const ref = ev.findIndex((e: { kind: string }) => e.kind === 'web') + 1;
      const item = { text: 'Discussion only', refs: [1] };
      return output({
        overview: item,
        findings: [{ task: 1, status: 'supported', text: 'See the reference.', refs: [ref] }],
        application: item,
        boundary: item,
        exercise: '',
        next: '',
      });
    },
    true,
  );
  async function finish(input: unknown) {
    type Job = {
      id: string;
      status: string;
      batch?: { items: unknown[] };
      archiveError?: string;
      error?: string;
      canRetry?: boolean;
    };
    let j = (await bot.post(input)) as Job;
    for (let i = 0; i < 50 && j.status === 'running'; i++) {
      await new Promise((done) => setImmediate(done));
      j = (await bot.post({ op: 'poll', id: j.id })) as Job;
    }
    return j;
  }
  const plan = await finish({ op: 'start', ...options });
  assert.equal(plan.status, 'done', plan.error);
  assert.equal(readingBatches(db).length, 0);
  const failed = await finish({
    op: 'start',
    ...options,
    plan: { tasks: trial, topic: 'Study', archive: true },
    outlineId: plan.id,
  });
  assert.equal(failed.status, 'failed');
  assert.equal(failed.canRetry, true);
  assert.ok(failed.batch, failed.archiveError);
  assert.equal(readingBatches(db).length, 1);
  broken = false;
  const done = await finish({ op: 'resynthesize', id: failed.id });
  assert.equal(done.status, 'done', done.error);
  assert.equal(calls, 1);
  assert.doesNotMatch(JSON.stringify(done), /independently verified fragment/);
  assert.equal(researchTools(db, dir).info.total, 2);
  assert.equal(readingBatches(db).length, 1);
  assert.equal(preview(db, doc.id).status, 'pending');
  assert.equal(db.prepare("SELECT count(*) n FROM items WHERE status='approved'").get()?.n, 0);
});

test('automatic intake is explicit and cancelled work cannot leave an item behind', async (t) => {
  const { db, dir, cards } = vault(t);
  assert.throws(() => researchPlan({ publicQuery: 'fieldwork', archive: 'yes' }));
  const trial = [tasks[0]];
  const req = { op: 'start', mode: 'research', question: 'Study the journal' };
  const request = (archive?: boolean) => ({ ...req, plan: { publicQuery: 'fieldwork', archive } });
  let collect: boolean | undefined;
  let resumed: () => void = () => {};
  let entered: () => void = () => {};
  const started = new Promise<void>((done) => {
    entered = done;
  });
  const bot = assistant(
    db,
    dir,
    async (step, _prompt, _stop, _progress, save) => {
      if (step === 'web') {
        collect = save;
        if (save) {
          entered();
          await new Promise<void>((done) => {
            resumed = done;
          });
        }
        return {
          queries: ['public'],
          visits: [{ title: 'Note', opened: true, snippet: quote, url, verified: 'page', page }],
          data: { finding: 'Study', gap: '', leads: [lead()] },
        };
      }
      if (step === 'outline')
        return {
          data: {
            topic: 'Study',
            gap: 'Public data',
            outcome: 'Read the study',
            refs: [],
            tasks: trial.map((t) => ({ ...t, refs: [] })),
          },
          queries: [],
          visits: [],
        };
      return {
        data: { paragraphs: [{ text: 'For discussion only', refs: [1] }], action: 'none', instruction: '' },
        queries: [],
        visits: [],
      };
    },
    true,
  );
  type Job = { id: string; status: string; batch?: unknown };
  async function wait(j: Job) {
    for (let i = 0; i < 100 && j.status === 'running'; i++) {
      await new Promise((done) => setImmediate(done));
      j = (await bot.post({ op: 'poll', id: j.id })) as Job;
    }
    assert.notEqual(j.status, 'running');
    return j;
  }
  for (const flag of [false, undefined]) {
    const j = await wait((await bot.post(request(flag))) as Job);
    assert.equal(collect, false);
    assert.equal(j.batch, undefined);
    assert.equal(cards().length, 0);
  }
  const running = (await bot.post(request(true))) as Job;
  await started;
  await bot.post({ op: 'stop', id: running.id });
  resumed();
  assert.equal((await wait(running)).status, 'stopped');
  assert.equal(cards().length, 0);
  assert.deepEqual(readingBatches(db), []);
});
