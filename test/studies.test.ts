import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { textInput, inspectInput } from '../src/intake.ts';
import { stage, propose, decide, memoryVault, withdraw } from '../src/storage.ts';
import { decideStudy, proposeStudy, studyHistory, studyPacket, type StudyInput } from '../src/studies.ts';
import { reviewTopic, scopeFor, studyList, wikiView } from '../src/wiki.ts';
import { studyChanges } from '../src/study-index.ts';
import { studyPrompt } from '../src/agent-tasks.ts';
import { layeredSearch } from '../src/experience.ts';
const path = '学习/按行阅读';
const snippet = '  {保留注释}\r\n\r\n\tXG: C >= 0.5 AND C < 2;  \r\n';
function library(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'private-study-'));
  const db = memoryVault();
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const add = (text = snippet) =>
    stage(db, { bytes: Buffer.from(text), kind: 'code', name: '公式.txt', topics: [path] });
  const packet = (full = false) => studyPacket(db, dir, path, full);
  const write = (input: unknown, token = packet().token) => proposeStudy(db, dir, path, token, input);
  const scope = (approved = false) => scopeFor(db, dir, path, approved);
  const approve = () => decideStudy(db, dir, path, scope().token, 'approve');
  return { dir, db, add, packet, write, scope, approve };
}
function draft(refs = ['S1#2']): StudyInput {
  return {
    intro: '规则需要按分支分别检查',
    sections: [{ heading: '一个分支', body: '不代表已经执行过。', refs }],
    guide: {
      headline: '单条件能判断什么？',
      takeaway: '保留关键边界。',
      scope: '只讨论这次样本。',
      steps: [
        { kind: '观察', title: '读不等号', body: '看等号在哪边。', decision: '区分边界。', sections: [1] },
      ],
      examples: [{ title: '假设练习', body: '等于下限。', section: 1, picks: [1] }],
      applications: [
        {
          label: '复核',
          title: '判断边界',
          summary: '仅作演示',
          steps: [{ title: '试算', body: '代入数值。' }],
          result: '核对两端。',
        },
      ],
      comparison: {
        title: '比较',
        columns: ['分支', '关系'],
        rows: [{ cells: ['一', '包含下界'], sections: [1] }],
      },
      reading: [{ label: '参考', url: 'https://example.org/test' }],
    },
  };
}

test('code is inert UTF-8, preserving physical lines, tabs, decimal points and roles', async (t) => {
  const { add, db, packet } = library(t);
  await add();
  const parts = packet().documents[0].parts;
  assert.deepEqual(
    parts.map((p) => [p.at, p.text, p.role]),
    [
      ['第 1 行', '  {保留注释}', 'author'],
      ['第 3 行', '\tXG: C >= 0.5 AND C < 2;  ', 'author'],
    ],
  );
  const item = await inspectInput(db, { kind: 'code', text: snippet, topics: [path] });
  assert.equal(item.card.count, 2);
  assert.throws(
    () => textInput({ name: 'script.md', base64: Buffer.from(snippet).toString('base64'), kind: 'code' }),
    /TXT/,
  );
  await assert.rejects(add('x'.repeat(4097)), /4096/);
});

test('web selections stay attributable and bounded from file preview through a cited application', async (t) => {
  const { db, dir, packet, write } = library(t);
  const web = {
    url: 'https://example.org/paper',
    title: 'Original page',
    label: '目录显示名',
    author: '编辑部',
    published: '2026-02-03',
    accessed: '2026-03-09',
    excerpts: ['第一个独立选段', '第二个独立选段'],
  };
  const file = {
    name: 'source.clip.json',
    topics: [path],
    base64: Buffer.from(JSON.stringify(web)).toString('base64'),
  };
  const { card, prepared } = await inspectInput(db, file);
  assert.equal(card.clipping?.author, web.author);
  assert.throws(() => textInput({ ...file, kind: 'note' }), /身份/);
  assert.throws(() => packet());
  const a = await stage(db, prepared.input);
  assert.equal(a.kind, 'web');
  assert.equal(a.title, web.title);
  assert.equal((await stage(db, prepared.input)).duplicate, true);
  const p = packet(true),
    d = p.documents[0];
  assert.equal(p.coverage, 'complete');
  assert.equal(d.extent, 'web-excerpts');
  assert.equal(d.url, web.url);
  assert.equal(d.published, web.published);
  assert.equal(JSON.stringify(p).includes(web.label), false);
  assert.deepEqual(
    d.parts.map((x) => x.text),
    web.excerpts,
  );
  assert.ok(d.parts.every((x) => x.role === 'author'));
  const i = draft();
  const use = i.guide!.applications[0];
  for (const sections of [[2], [1, 1], []]) {
    use.sections = sections;
    assert.throws(() => write(i), /导读/);
  }
  use.sections = [1];
  write(i);
  const app = reviewTopic(db, dir, path, undefined, '复核');
  assert.ok('application' in app && app.evidence?.[0].part === 1);
  assert.equal(
    app.workbench,
    '/#study/' + encodeURIComponent(path) + '?rev=1&use=' + encodeURIComponent('复核'),
  );
  const part = reviewTopic(db, dir, path, 1);
  assert.ok('refs' in part);
  assert.equal(part.workbench, '/#study/' + encodeURIComponent(path) + '?rev=1&part=1');
  const ref = part.refs[0];
  assert.equal(ref.author, web.author);
  assert.equal(ref.extent, d.extent);
  assert.equal(ref.accessed, web.accessed);
  assert.equal(ref.location, '网页选摘 2');
  assert.equal(ref.text, web.excerpts[1]);
  assert.equal(ref.revision, a.revision);
  assert.equal(ref.url, web.url);
});

test('clippings reject contradictory identity, invalid dates and non-text fields without guessing a publication date', async (t) => {
  const { db, packet } = library(t);
  const raw = {
    url: 'https://example.org/report',
    title: 'Report',
    author: '研究团队',
    accessed: '2026-02-01',
    excerpts: ['正文'],
  };
  const data = (v: object) => ({
    name: 'file.clip.json',
    bytes: Buffer.from(JSON.stringify({ ...raw, ...v })),
    topics: [path],
  });
  const credentials = new URL(raw.url);
  credentials.username = 'fixture';
  credentials.password = 'synthetic';
  for (const bad of [
    { excerpts: [] },
    { excerpts: [''] },
    { excerpts: [{}] },
    { author: '' },
    { url: 'data:text/html,foo' },
    { url: credentials.href },
    { published: '2026-02-02' },
    { accessed: '2026-02-29' },
    { summary: '二次加工' },
  ]) {
    await assert.rejects(stage(db, data(bad)));
  }
  await assert.rejects(stage(db, { ...data({}), title: '另一个标题' }), /标题/);
  await assert.rejects(stage(db, { ...data({}), kind: 'note' }), /外部/);
  await assert.rejects(stage(db, { ...data({}), url: 'https://example.com/test' }), /地址/);
  await stage(db, data({}));
  assert.equal(packet().documents.length, 1);
  assert.equal(packet().documents[0].published, undefined);
});

test('a large study reserves a whole passage per source before spending on longer excerpts', async (t) => {
  const { add, packet } = library(t);
  for (let i = 0; i < 96; i++) {
    const prefix = 'Source ' + i + ' ';
    await add(i < 30 ? prefix + 'x'.repeat(390) : (prefix + 'y'.repeat(95) + '\n').repeat(6));
  }
  const ready = packet();
  assert.equal(ready.documents.length, 96);
  assert.ok(ready.documents.every((d) => d.parts.length && d.parts[0].text.startsWith('Source ')));
  assert.ok(ready.chars <= 30000);
  assert.equal(packet(true).coverage, 'complete');
});

test('a long source passage does not hide a shorter match or lose attribution at retrieval', async (t) => {
  const { db } = library(t);
  const clip = {
    url: 'https://example.org/one',
    title: 'One',
    author: '研究组',
    accessed: '2026-03-08',
    excerpts: ['report ' + '字'.repeat(550), 'report B'],
  };
  const item = await stage(db, { name: 'one.clip.json', bytes: Buffer.from(JSON.stringify(clip)) });
  const find = (budget: number) => layeredSearch(db, 'report', 'source', { literal: true, budget });
  assert.equal(find(420).sources.length, 0);
  decide(db, item.id, item.token, 'source');
  const small = find(420);
  assert.ok(small.gaps.some((g) => g.includes('预算')));
  assert.equal(small.sources.length, 1);
  assert.equal(small.sources[0].text, 'report B');
  assert.equal(small.sources[0].author, clip.author);
  assert.equal(small.sources[0].extent, 'web-excerpts');
  assert.equal(small.sources[0].accessed, clip.accessed);
  assert.equal(small.sources[0].published, undefined);
  assert.equal(find(1000).sources.length, 2);
});

test('invalid or stale drafts fail atomically, references cover every source, no reference laundering', async (t) => {
  const { add, db, packet, write, scope } = library(t);
  const first = await add();
  const outdated = packet();
  await add('a:=7;');
  assert.throws(() => write(draft(), outdated.token), /变化/);
  assert.throws(() => write(draft(['S1#1'])), /每份/);
  for (const refs of [
    ['S1#1', 'S1#1'],
    ['S1#1', 'S2#99'],
    ['S1#0', 'S2#1'],
  ])
    assert.throws(() => write(draft(refs)), /引用|不同/);
  const input = draft(['S1#1', 'S2#1']);
  const invalid = draft(['S1#1', 'S2#1']);
  invalid.guide!.reading![0].url = 'javascript:alert(1)';
  assert.throws(() => write(invalid), /导读/);
  invalid.guide!.reading = [];
  invalid.guide!.comparison!.rows[0].sections = [2];
  assert.throws(() => write(invalid), /导读/);
  assert.throws(() => write({ ...input, status: 'approved' }));
  assert.equal(studyHistory(db, path).length, 0);
  const token = packet().token;
  assert.equal(write(input).revision, 1);
  assert.throws(() => write(input, token), /变化/);
  assert.ok('unchanged' in write(input));
  assert.equal(studyHistory(db, path).length, 1);
  assert.equal(scope().info.status, 'draft');
  assert.equal(JSON.stringify(packet().documents).includes(input.intro), false);
  propose(db, first.id, first.token, { summary: '原文的另一版整理' });
  assert.equal(scope().info.status, 'stale');
  assert.equal(scope().info.changes?.revised, 1);
  assert.equal(scope().draft, undefined);
  assert.equal(JSON.stringify(packet()).includes('另一版整理'), false);
});

test('owner can endorse a synthesis pinned to raw sources without approving their annotations', async (t) => {
  const { add, db, dir, write, scope, approve } = library(t);
  const first = await add();
  write(draft());
  approve();
  assert.equal(scope(true).info.reviewOnly, false);
  assert.equal(scope(true).docs.get(first.id)?.status, 'pending');
  assert.equal(studyList(db, dir, true)[0].pending, 1);
  decide(db, first.id, first.token, 'rejected');
  assert.deepEqual(studyList(db, dir, true), []);
});
test('review of sources and synthesis is independent, a published version survives drafts and can be withdrawn separately', async (t) => {
  const { add, db, dir, write, approve, scope } = library(t);
  const first = await add();
  write(draft());
  const prior = scope().token;
  assert.equal(scope().info.pending, 1);
  assert.equal(scope().info.reviewOnly, true);
  decide(db, first.id, first.token, 'approved');
  assert.throws(() => decideStudy(db, dir, path, prior, 'approve'), /变化/);
  assert.deepEqual(studyList(db, dir, true), []);
  approve();
  const published = scope(true);
  assert.equal(published.info.reviewOnly, false);
  const ref = reviewTopic(db, dir, path, 1, undefined, true);
  assert.ok('refs' in ref && ref.refs[0].location === '第 3 行');
  const use = reviewTopic(db, dir, path, undefined, '复核', true);
  assert.ok('application' in use);
  write({ ...draft(), intro: '另一个解释' });
  assert.equal(scope(true).draft!.intro, draft().intro);
  assert.equal(scope().draft!.intro, '另一个解释');
  assert.throws(() => decideStudy(db, dir, path, scope().token, 'withdraw'));
  decideStudy(db, dir, path, scope(true).token, 'withdraw', true);
  assert.deepEqual(studyList(db, dir, true), []);
  assert.equal(scope().info.status, 'draft');
  approve();
  const more = await add('y:=4;');
  assert.equal(scope().info.changes?.added, 1);
  assert.equal(scope(true).info.revision, 2);
  decide(db, more.id, more.token, 'approved');
  assert.deepEqual(studyList(db, dir, true), []);
  write(draft(['S1#1', 'S2#1']));
  approve();
  withdraw(db, first.id, first.token);
  assert.equal(scope().info.changes?.removed, 1);
  assert.deepEqual(studyList(db, dir, true), []);
  assert.throws(() => reviewTopic(db, dir, path, 1, undefined, true));
});

test('additions retain an inspection copy, updates resample old pins from the original and drop stale text', async (t) => {
  const { add, db, dir, write, scope, packet, approve } = library(t);
  const old = await add(
    [
      'Opening line',
      ...Array(26).fill('SKIP_LINE_' + 'u'.repeat(540)),
      'Attribution: check overflow.',
    ].join('\n'),
  );
  const oldDraft = draft(['S1#28']);
  oldDraft.intro = 'PriorDraftNeverPresentedAsFact';
  write(oldDraft);
  assert.equal(scope().info.status, 'draft');
  const second = await add(
    'A competing explanation for overflow.\nNew evidence contradicts the earlier example.',
  );
  const provisional = scope();
  assert.equal(provisional.info.status, 'stale');
  assert.equal(provisional.draft, undefined);
  assert.deepEqual(provisional.info.maintenance, { mode: 'supplement', retained: 1, affectedSections: [] });
  const report = studyChanges(db, dir);
  assert.equal(report.items.length, 1);
  assert.equal(report.items[0].first?.id, second.id);
  assert.doesNotMatch(JSON.stringify(report), /PriorDraft|Attribution|SKIP_LINE_/);
  assert.equal(provisional.prior?.intro, oldDraft.intro);
  for (const view of [wikiView(db, dir, path), wikiView(db, dir, null, true), wikiView(db, dir, '', true)])
    assert.doesNotMatch(JSON.stringify(view), /PriorDraft/);
  assert.match(JSON.stringify(wikiView(db, dir, path, true)), /PriorDraft/);
  assert.throws(approve);
  const bundle = packet();
  assert.deepEqual(bundle.delta?.changes, { added: 1, revised: 0, removed: 0 });
  assert.equal(bundle.coverage, 'selected');
  assert.ok(bundle.chars < packet(true).chars / 20);
  const retained = bundle.documents.find((x) => x.id === old.id)!;
  const added = bundle.documents.find((x) => x.id === second.id)!;
  assert.equal(retained.change, 'retained');
  assert.deepEqual(retained.previousPins, [28]);
  assert.deepEqual(
    retained.parts.map((p) => p.n),
    [1, 28],
  );
  assert.equal(added.change, 'added');
  assert.equal(added.parts.length, 2);
  assert.doesNotMatch(JSON.stringify(bundle), /PriorDraft|SKIP_LINE_/);
  const prompt = studyPrompt(bundle);
  assert.match(prompt, /Attribution/);
  assert.match(prompt, /competing explanation/);
  assert.doesNotMatch(prompt, new RegExp('PriorDraft|SKIP_LINE_|' + old.id + '|' + bundle.token));
  assert.throws(() => write(draft([retained.key + '#14', added.key + '#2']), bundle.token));
  const proposed = draft([retained.key + '#28', added.key + '#2']);
  assert.equal(write(proposed, bundle.token).revision, 2);
  assert.deepEqual(scope().info.update, {
    added: 1,
    revised: 0,
    removed: 0,
    sections: [{ section: 1, picks: [2] }],
  });
  assert.equal(studyChanges(db, dir).items.length, 0);
  assert.equal(studyList(db, dir, true).length, 0);
  assert.throws(() => write(proposed, bundle.token));
  approve();
  assert.equal(scope(true).draft?.sections[0].refs.length, 2);
  assert.equal(db.prepare('SELECT count(*) n FROM items').get()?.n, 2);
  decide(db, old.id, old.token, 'rejected');
  assert.equal(scope().prior, undefined);
  const removed = studyChanges(db, dir).items[0];
  assert.deepEqual(removed.affectedSections, [1]);
  assert.equal(removed.mode, 'recheck');
  assert.equal(removed.changes.removed, 1);
  assert.equal(studyList(db, dir, true).length, 0);
  for (const value of [removed, wikiView(db, dir, path, true), packet(), studyPrompt(packet())])
    assert.doesNotMatch(JSON.stringify(value), new RegExp(old.id + '|Attribution|PriorDraft|SKIP_LINE_'));
});

test('a revised source invalidates only the original section numbers and forces a fresh read', async (t) => {
  const { add, db, dir, packet, scope, write } = library(t);
  const a = await add('source a\nsecond pin\nthird pin');
  const b = await add('source b\nindependent\nextra');
  const docs = packet().documents;
  const key = (id: string) => docs.find((d) => d.id === id)!.key;
  write({
    intro: 'Separate sections',
    sections: [
      { heading: 'Unchanged', body: 'Read b', refs: [key(b.id) + '#2'] },
      { heading: 'DoNotReuse', body: 'Read a', refs: [key(a.id) + '#2'] },
    ],
  });
  propose(db, a.id, a.token, { summary: 'Obsolete context' });
  assert.deepEqual(scope().info.maintenance, { mode: 'recheck', affectedSections: [2], retained: 1 });
  const p = packet();
  assert.equal(p.documents.find((d) => d.id === a.id)?.parts.length, 3);
  assert.equal(p.documents.find((d) => d.id === b.id)?.parts.length, 2);
  assert.doesNotMatch(JSON.stringify(wikiView(db, dir, path, true)), /DoNotReuse/);
  assert.doesNotMatch(JSON.stringify(p), /Obsolete context|DoNotReuse/);
  assert.throws(() => write(draft([key(a.id) + '#1']), p.token));
  assert.throws(() => write(draft([key(a.id) + '#1', key(b.id) + '#2']), packet(true).token));
});

test('a selected packet cannot reference skipped lines, full mode rejects oversize input', async (t) => {
  const { add, packet, write } = library(t);
  await add(Array.from({ length: 40 }, (_, i) => String(i) + ' ' + '_'.repeat(995)).join('\n'));
  const small = packet();
  assert.equal(small.coverage, 'selected');
  assert.ok(small.chars <= 30000);
  const full = packet(true);
  assert.equal(full.coverage, 'complete');
  const skipped = full.documents[0].parts.find((p) => !small.documents[0].parts.some((s) => s.n === p.n))!;
  assert.throws(() => write(draft(['S1#' + skipped.n])), /引用/);
  await add(Array(28).fill('Z'.repeat(4000)).join('\n'));
  assert.throws(() => packet(true), /全文超出/);
});

test('the online adapter passes originals only, reuses the draft and cannot review from a pipe', (t) => {
  const { dir } = library(t);
  const vault = join(dir, 'vault');
  // A stub executable in the fixture PATH, never a real network request.
  const mock = join(dir, 'studio');
  writeFileSync(
    mock,
    '#!/bin/sh\nset -eu\ncat >> "' + join(dir, 'prompt') + '"\ncat "' + join(dir, 'fake.json') + '"\n',
    { mode: 0o700 },
  );
  writeFileSync(join(dir, 'fake.json'), JSON.stringify({type:'result',data:draft()}));
  const run = (args: string[], input = '') =>
    spawnSync('./library', args, {
      env: {
        ...process.env,
        PATH: dir + ':' + process.env.PATH,
        LIBRARY_HOME: vault,
        LIBRARY_AGENT: mock,
      },
      encoding: 'utf8',
      timeout: 15000,
      input,
    });
  const ok = (args: string[], input = '') => {
    const p = run([...args, '--json'], input);
    assert.equal(p.status, 0, p.stderr);
    return JSON.parse(p.stdout);
  };
  ok(['init']);
  const source = ok(['stage', '-', '--kind', 'code', '--topic', path, '--note', '不得发出的备注'], snippet);
  ok(['propose', source.id, '--token', source.token], JSON.stringify({ summary: '不应重复消化的摘要' }));
  const result = ok(['synthesize', path, '--full']);
  assert.equal(result.status, 'draft');
  const sent = () => JSON.parse(readFileSync(join(dir, 'prompt'), 'utf8')).prompt;
  const prompt = sent();
  assert.ok(
    prompt.includes('XG: C >= 0.5') &&
      !prompt.includes(source.id) &&
      !prompt.includes('不得发出的备注') &&
      !prompt.includes('不应重复消化的摘要'),
  );
  assert.ok(ok(['synthesize', path]).unchanged);
  assert.equal(sent(), prompt);
  assert.notEqual(run(['review', 'study', path]).status, 0);
  assert.deepEqual(ok(['inspect', 'study', '--approved']), []);
  assert.equal(ok(['inspect', 'study', path, '--history']).length, 1);
  assert.deepEqual(ok(['inspect', 'study', '--updates']).items, []);
  const addition = ok(['stage', '-', '--kind', 'code', '--topic', path], 'MINIMUM: C > 0.5');
  const changes = ok(['inspect', 'study', '--updates']);
  assert.equal(changes.items[0].first.id, addition.id);
  assert.equal(changes.items[0].mode, 'supplement');
  const next = ok(['inspect', 'study', path, '--prepare']);
  const refs = next.documents.map(
    (doc: { id: string; key: string }) => doc.key + (doc.id === source.id ? '#2' : '#1'),
  );
  writeFileSync(join(dir, 'prompt'), '');
  writeFileSync(join(dir, 'fake.json'), JSON.stringify({ type: 'result', data: draft(refs) }));
  const update = ok(['synthesize', path]);
  assert.equal(update.status, 'draft');
  assert.deepEqual(update.update, {
    added: 1,
    revised: 0,
    removed: 0,
    sections: [
      { section: 1, picks: [next.documents.findIndex((d: { id: string }) => d.id === addition.id) + 1] },
    ],
  });
  assert.match(sent(), /MINIMUM: C > 0.5/);
  assert.match(sent(), /XG: C >= 0.5/);
  assert.doesNotMatch(
    sent(),
    new RegExp(draft().intro + '|' + addition.id + '|' + source.id + '|不应重复消化的摘要'),
  );
  assert.deepEqual(ok(['inspect', 'study', '--updates']).items, []);
  assert.deepEqual(ok(['inspect', 'study', '--approved']), []);
});

test('study reading order is pinned to an existing chapter and citation in every step', async (t) => {
  const { db, dir, add, write } = library(t);
  const item = await add();
  const proposal = draft();
  proposal.sections.push({ heading: '第二步', body: '查看原始注释', refs: ['S1#1'] });
  const opening = { section: 1, pick: 1, label: '岗位' };
  const next = { section: 2, pick: 1, label: '实践' };
  for (const invalid of [
    [opening],
    [opening, opening],
    [opening, { ...next, pick: 2 }],
    [opening, { ...next, section: 3 }],
  ]) {
    proposal.guide!.course = invalid;
    assert.throws(() => write(proposal), /导读/);
  }
  proposal.guide!.course = [opening, next];
  write(proposal);
  const guide = reviewTopic(db, dir, path, undefined, undefined, false, true);
  assert.ok('course' in guide && guide.course);
  assert.deepEqual(
    guide.course.map((o) => [o.label, o.id, o.part]),
    [
      ['岗位', item.id, 2],
      ['实践', item.id, 1],
    ],
  );
});
