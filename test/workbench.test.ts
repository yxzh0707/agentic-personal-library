import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDesk } from '../src/desk.ts';
import { runAgentTool } from '../src/agent-actions.ts';
import { contractLimits } from '../src/agent-protocol.ts';
import { sourceDirectory } from '../src/reading.ts';
import type { DatabaseSync } from 'node:sqlite';
import {
  decideExperience,
  embedExperiences,
  experiences,
  layeredSearch,
  proposeExperience,
} from '../src/experience.ts';
import { inspectInput, submitInput, textInput } from '../src/intake.ts';
import {
  memoryVault,
  openVault,
  project,
  withdraw,
  reopen,
  decide,
  stage,
  propose,
  preview,
} from '../src/storage.ts';
import { embed, type Encoder } from '../src/retrieval.ts';
import { docx, pdf } from './text-fixtures.ts';

const topic = '内容创作/选题研究';
async function add(db: DatabaseSync, title: string, text: string, topics: string[], tags: string[]) {
  const doc = await stage(db, { name: title + '.md', bytes: Buffer.from(text) });
  const draft = propose(db, doc.id, doc.token, { tags, topics });
  decide(db, doc.id, draft.token, 'approved');
  return draft;
}

async function fixtures(db: DatabaseSync) {
  const a = await add(
    db,
    '如何筛选高播放作品',
    '作者建议以同一账号近期视频的播放量中位数为基准，先剔除推广内容。',
    [topic],
    ['数据口径'],
  );
  const b = await add(
    db,
    '第一轮选题复盘',
    '这批导出文件只有点赞数和评论数，缺少观看次数。筛选中止，结果留空。',
    [topic, '项目复盘/研究'],
    ['数据口径'],
  );
  const c = await add(
    db,
    '修改封面的时间记录',
    '纸张和屏幕共用同一张封面。更新封面时，两段画面都发生变化。',
    ['内容创作/剪辑'],
    ['画面'],
  );
  const d = await add(
    db,
    '预算复查',
    '每年复查一次家庭预算，并单独记录临时性支出。',
    ['个人财务/预算'],
    ['预算'],
  );
  const base = {
    title: '用播放量筛选前检查字段',
    topics: [topic],
    when: '用播放量筛选高表现作品时',
    action: '核对观看次数的覆盖情况，缺失就停止计算。',
    result: '第一次样本缺少播放量，无法完成筛选。',
    exception: '只比较点赞时可以单独计算点赞指标。',
    refs: [{ id: b.id, revision: b.revision, part: 1, quote: '缺少观看次数。筛选中止，结果留空。' }],
  };
  const card = proposeExperience(db, base);
  decideExperience(db, card.id, 'approved');
  const extra = proposeExperience(db, {
    title: '修改封面前核对共享文件',
    topics: ['内容创作/剪辑'],
    when: '修改共享图像时',
    action: '检查两处引用。',
    result: '两段画面都发生变化。',
    exception: '独立素材另行判断。',
    refs: [{ id: c.id, revision: c.revision, part: 1, quote: '更新封面时，两段画面都发生变化。' }],
  });
  return { a, b, c, d, card, base, extra };
}

function asFile(name: string, bytes: Buffer | string) {
  return { name, base64: Buffer.from(bytes).toString('base64') };
}
async function client(base: string) {
  const init = await fetch(base + '/api/workbench');
  assert.equal(init.status, 200);
  const { token } = await init.json();
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(base + '/api/workbench/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base, 'X-Library-Token': token, ...headers },
      body: JSON.stringify(body),
    });
  return { base, post, token };
}
async function run(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'workbench-'));
  const db = openVault(dir, true);
  const server = createDesk(dir, true);
  t.after(async () => {
    server.close();
    server.closeAllConnections();
    await once(server, 'close');
    db.close();
    rmSync(dir, { force: true, recursive: true });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  return { dir, db, ...(await client('http://127.0.0.1:' + addr.port)) };
}

test('HTTP accepts a full version selection and document filter without widening a stale selection', async (t) => {
  const { db, dir, post } = await run(t);
  const files = Array.from({ length: contractLimits.selectionSources }, (_, i) => ({
    path: 'reports/' + i + '.md',
    text: 'QA-' + (5000 + i) + ' was inspected.',
  }));
  const sync = async (files: { path: string; text: string }[]) => {
    const args = { name: 'sync_project', files, topics: ['Work'] };
    const binding = { project: 'Desk' };
    const plan = await runAgentTool(db, dir, args, binding);
    assert.ok(plan && typeof plan === 'object' && 'token' in plan);
    await runAgentTool(db, dir, { ...args, token: plan.token }, binding);
  };
  await sync(files);
  const docs = sourceDirectory(db, dir);
  const selection = docs.map((d) => d.sourceVersion);
  assert.equal(selection.length, files.length);
  const question = { op: 'brief', question: 'Which report mentions QA-5001?', scope: { selection } };
  const result = await post('agent', question);
  assert.equal(result.status, 200);
  const brief = await result.json();
  assert.equal(brief.total, files.length);
  assert.match(brief.originals[0].text, /QA-5001/);
  const documentIds = Array.from({ length: contractLimits.searchDocuments }, (_, i) =>
    i ? i.toString(16).padStart(20, '0') : brief.originals[0].id,
  );
  const search = {
    name: 'find_sources',
    query: 'QA-5001',
    currentOnly: true,
    documentIds,
    scope: { selection },
  };
  assert.equal((await post('tool', search)).status, 200);
  assert.equal(
    (await post('tool', { ...search, documentIds: [...documentIds, 'e'.repeat(20)] })).status,
    400,
  );
  assert.equal(
    (await post('agent', { ...question, scope: { selection: [...selection, 'f'.repeat(64)] } })).status,
    400,
  );
  await sync([{ path: files[0].path, text: 'QA-5000 was updated.' }]);
  assert.equal((await post('agent', question)).status, 400);
  assert.equal((await post('tool', search)).status, 400);
});

test('workbench, reader, Wiki, study and APIs share one origin and reject unconfirmed or cross-site review', async (t) => {
  const { dir, base, post } = await run(t);
  const bytes = () => readFileSync(join(dir, 'library.sqlite'));
  const original = bytes();
  for (const path of [
    '/',
    '/reader',
    '/wiki',
    '/api/library',
    '/api/wiki',
    '/workbench.js',
    '/theme.js',
    '/intake.js',
    '/study.js',
  ]) {
    const r = await fetch(base + path);
    assert.equal(r.status, 200, path);
    assert.match(r.headers.get('content-security-policy') ?? '', /connect-src 'self'/);
    if (['/', '/reader', '/wiki'].includes(path)) {
      const html = await r.text();
      if (path !== '/') assert.match(html, /data-reader-base="\/reader"/);
      assert.match(html, /<html [^>]*data-theme="dark"/);
      assert.match(html, /<script src="\/theme.js"><\/script>[\s\S]*<link rel="stylesheet"/);
      assert.match(html, /id="theme"/);
    }
  }
  assert.equal((await fetch(base + '/lab.js')).status, 404);
  const badHeaders: Record<string, string>[] = [
    { 'X-Library-Token': 'wrong' },
    { Origin: 'http://localhost:1' },
    { 'Content-Type': 'text/plain' },
  ];
  for (const headers of badHeaders) {
    assert.equal((await post('stage', {}, headers)).status, 403);
  }
  assert.equal((await post('review', { status: 'approved' })).status, 405);
  assert.equal((await post('check', {})).status, 405);
  const actual = await (await post('search', { layer: 'both', query: '播放量' })).json();
  assert.deepEqual([actual.sources, actual.experiences], [[], []]);
  assert.deepEqual(bytes(), original);
});

test('the restricted read-only CLI serves the loopback reader without exposing write routes', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'library-desk-'));
  openVault(dir, true).close();
  const proc = spawn(join(project, 'library'), ['desk', '--port', '0'], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, LIBRARY_HOME: dir },
  });
  const exit = once(proc, 'exit');
  let errors = '';
  proc.stderr.on('data', (chunk) => {
    errors += String(chunk);
  });
  t.after(async () => {
    if (proc.exitCode === null) proc.kill('SIGTERM');
    await exit;
    rmSync(dir, { recursive: true, force: true });
  });
  const url = await Promise.race([
    once(proc.stdout, 'data', { signal: AbortSignal.timeout(12000) }).then(
      ([chunk]) => String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0],
    ),
    exit.then(() => undefined),
  ]);
  assert.ok(url, errors);
  assert.equal((await fetch(url + '/')).status, 200);
  assert.equal((await fetch(url + '/api/workbench')).status, 404);
  assert.deepEqual(await (await fetch(url + '/api/library')).json(), []);
});

test('real restricted launcher can preview PDF and DOCX, reject changed previews and save a pending source once', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'library-launch-'));
  openVault(dir, true).close();
  const proc = spawn(join(project, 'library'), ['workbench', '--port', '0'], {
    env: { ...process.env, LIBRARY_HOME: dir },
  });
  let stderr = '';
  proc.stderr.on('data', (data) => {
    stderr += String(data);
  });
  const exit = once(proc, 'exit');
  t.after(async () => {
    if (proc.exitCode === null) proc.kill('SIGTERM');
    await exit;
    rmSync(dir, { recursive: true, force: true });
  });
  const url = await Promise.race([
    once(proc.stdout, 'data', { signal: AbortSignal.timeout(12000) }).then(
      ([data]) => String(data).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0],
    ),
    exit.then(() => undefined),
  ]);
  assert.ok(url, stderr);
  const { post } = await client(url);
  const file = join(dir, 'library.sqlite'),
    before = readFileSync(file);
  for (const [data, part] of [
    [asFile('阅读.pdf', pdf()), 'LAST PAGE 974'],
    [asFile('复盘.docx', await docx()), '保留决策历史'],
    [asFile('来源.html', '<article>核对网页</article>'), '核对网页'],
    [
      asFile('记录.jsonl', '{"role":"user","content":"我的问题"}\n{"role":"tool","content":"执行输出"}'),
      '执行输出',
    ],
  ] as const) {
    const reply = await post('preview', data);
    assert.equal(reply.status, 200, data.name + ' ' + stderr);
    const parts = (await reply.json()).parts;
    assert.ok(JSON.stringify(parts).includes(part));
    if (data.name.endsWith('.pdf')) assert.equal(parts.at(-1).at, '第 2 页');
  }
  const data = { text: '我：还没决定用哪一种。\nAI：建议暂缓。', kind: 'conversation', note: '仅查阅' };
  const card = await (await post('preview', data)).json();
  assert.deepEqual(card.roles, { user: 1, assistant: 1 });
  const input = { data, fingerprint: card.fingerprint };
  for (const detail of [
    { text: '替换正文' },
    { topics: ['新主题'] },
    { note: '替换说明' },
    { status: 'approved' },
  ]) {
    assert.equal((await post('stage', { ...input, data: { ...data, ...detail } })).status, 400);
  }
  assert.deepEqual(readFileSync(file), before);
  const replies = await Promise.all([post('stage', input), post('stage', input)]);
  const events = await Promise.all(replies.map((r) => r.json()));
  assert.ok(
    events.every((e) => e.status === 'pending' && e.id === card.id),
    JSON.stringify(events),
  );
  assert.deepEqual(events.map((e) => e.duplicate).sort(), [false, true]);
  assert.equal(await (await fetch(url + '/api/items/' + card.id + '/original')).text(), data.text);
  assert.equal((await (await fetch(url + '/api/library')).json()).length, 1);
  const live = await (await post('search', { query: '建议暂缓', layer: 'both' })).json();
  assert.equal(live.sources[0].id, card.id);
  assert.equal(live.sources[0].role, 'assistant');
  assert.deepEqual(live.experiences, []);
  const strict = await (await post('search', { query: '建议暂缓', layer: 'both', approved: true })).json();
  assert.deepEqual(strict.sources, []);
});

test('text intake separates file eligibility, speaker labels and author notes', async () => {
  const db = memoryVault();
  try {
    for (const ext of [
      '.blend',
      '.mp4',
      '.wav',
      '.jpg',
      '.srt',
      '.vtt',
      '.ass',
      '.csv',
      '.tsv',
      '.xlsx',
      '.log',
      '.zip',
    ]) {
      assert.throws(() => textInput(asFile('跳过' + ext, '无关')), /只收文字/);
    }
    for (const data of [
      asFile('行.json', '[{"text":"a","time":3}]'),
      asFile('列.jsonl', '{"unit":2}'),
      asFile('嵌套.json', '{"text":"表格","rows":[1]}'),
      { text: 'https://example.org/only-url' },
      { text: '不是外部文章', kind: 'note', url: 'https://example.org/' },
      { ...asFile('../escape.txt', '路径无效') },
      { ...asFile('聊天.json', '[{"role":"assistant","content":"建议"}]'), kind: 'note' },
      { name: 'fake.md', base64: '***' },
    ])
      assert.throws(() => textInput(data));
    const { card } = await inspectInput(
      db,
      asFile(
        '对话.json',
        JSON.stringify({
          messages: [
            { role: 'user', content: '暂不修改' },
            { role: 'assistant', content: '我的建议' },
            { role: 'tool', content: '执行日志' },
          ],
        }),
      ),
    );
    assert.deepEqual(card.roles, { user: 1, assistant: 1, tool: 1 });
    const entry = { ...asFile('单篇.json', '{"title":"导读","body":"文章观点"}'), note: '我不认可' };
    const p = await inspectInput(db, entry);
    assert.equal(p.card.kind, 'document');
    assert.doesNotMatch(JSON.stringify(p.card.parts), /我不认可/);
    assert.equal((await submitInput(db, entry, p.card.fingerprint)).status, 'pending');
  } finally {
    db.close();
  }
});

test('web proposals cannot choose their status or fake a reference, and withdrawal invalidates the whole chain', async (t) => {
  const { db, base: url, post } = await run(t);
  const { base, extra, b, d, card } = await fixtures(db);
  const ref = { id: d.id, revision: d.revision, part: 1, quote: '每年复查一次家庭预算' };
  const item = { ...base, title: '联合复盘', refs: [...base.refs, ref] };
  for (const bad of [
    { status: 'approved' },
    { refs: [ref, ref] },
    { refs: [{ ...ref, quote: '每周' }] },
    { refs: [{ ...ref, role: 'user' }] },
    { refs: [{ ...ref, revision: ref.revision + 1 }] },
    { exception: '' },
  ]) {
    assert.equal((await post('experience', { ...item, ...bad })).status, 400);
  }
  const proposal = await (await post('experience', item)).json();
  assert.equal(proposal.status, 'pending');
  assert.equal(proposeExperience(db, item).duplicate, true);
  assert.deepEqual(
    experiences(db).map((x) => x.id),
    [card.id],
  );
  assert.ok(
    (await (await fetch(url + '/api/workbench')).json()).experiences.some(
      (e: { id: string }) => e.id === proposal.id,
    ),
  );
  decideExperience(db, proposal.id, 'approved');
  assert.equal(experiences(db).find((x) => x.id === proposal.id)!.refs[1].role, 'author');
  decideExperience(db, extra.id, 'rejected');
  assert.throws(() => decideExperience(db, extra.id, 'approved'));
  withdraw(db, d.id, d.token);
  assert.deepEqual(
    experiences(db, true).map((x) => x.id),
    [card.id],
  );
  const newer = reopen(db, d.id, d.token);
  decide(db, d.id, newer.token, 'approved');
  assert.deepEqual(
    experiences(db).map((x) => x.id),
    [card.id],
  );
  withdraw(db, b.id, b.token);
  assert.deepEqual((await (await fetch(url + '/api/workbench')).json()).experiences, []);
});

test('layered retrieval shares a single encoding, respects exact words and drops weak or outdated vectors', async () => {
  const db = memoryVault();
  try {
    const { base, b, card } = await fixtures(db);
    let queryRuns = 0;
    const engine: Encoder = {
      key: 'local-test',
      encode: (items, q) => {
        if (q) queryRuns++;
        return items.map((s) => Float32Array.from(s === 'absent' ? [0.2, 0.98] : [1, 0]));
      },
    };
    embed(db, engine);
    assert.equal(embedExperiences(db, engine), 1);
    assert.equal(embedExperiences(db, engine), 0);
    const result = layeredSearch(db, 'rank signals', 'both', { limit: 1, budget: 420 }, () => engine);
    assert.equal(queryRuns, 1);
    assert.deepEqual(
      result.experiences.map((e) => e.id),
      [card.id],
    );
    assert.equal(result.sources.length, 1);
    assert.ok(result.characters.source <= 420 && result.characters.experience <= 420);
    assert.equal(
      layeredSearch(db, '播放量', 'experience', { literal: true }, () => engine).sources.length,
      0,
    );
    assert.equal(queryRuns, 1);
    const none = layeredSearch(db, 'absent', 'both', {}, () => engine);
    assert.equal(none.gaps.length, 2);
    assert.equal(none.experiences.length + none.sources.length, 0);
    const noIndex = layeredSearch(db, '播放量', 'both', {}, () => ({ ...engine, key: 'other' }));
    assert.deepEqual([noIndex.sourceMode, noIndex.experienceMode], ['lexical', 'lexical']);
    const failure = layeredSearch(db, '播放量', 'both', {}, () => {
      throw new Error('unavailable');
    });
    assert.equal(failure.experiences[0].id, card.id);
    assert.equal(failure.experiences[0].refs[0].quote, base.refs[0].quote);
    assert.throws(() => layeredSearch(db, '播放量', 'both', { role: 'user' }));
    withdraw(db, b.id, b.token);
    const withdrawn = layeredSearch(db, 'rank signals', 'both', {}, () => engine);
    assert.equal(withdrawn.experiences.length, 0);
    assert.ok(withdrawn.sources.every((s) => s.id !== b.id));
  } finally {
    db.close();
  }
});

test('inspect CLI defaults to original sources and keeps pending proposals outside both search layers', async (t) => {
  const { db, dir } = await run(t);
  const { card, extra } = await fixtures(db);
  const cli = (...args: string[]) =>
    spawnSync(join(project, 'library'), args, {
      encoding: 'utf8',
      env: { ...process.env, LIBRARY_HOME: dir },
      input: '',
    });
  const inspect = (...args: string[]) => {
    const r = cli('inspect', ...args, '--json');
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  assert.ok(inspect('search', '播放量', '--lexical').matches.length);
  const dual = inspect('search', '播放量', '--layer', 'both', '--lexical', '--topic', '内容创作');
  assert.equal(dual.experiences[0].id, card.id);
  assert.equal(dual.sources.length, 1);
  assert.equal(inspect('experiences').length, 1);
  assert.equal(cli('inspect', 'experience').status, 1);
  assert.equal(cli('review', 'experience', extra.id).status, 1);
  assert.equal(inspect('experiences').length, 1);
});

test('video evidence stays tied to its creator, time and live source throughout review', async (t) => {
  const { db, dir, post, base } = await run(t);
  const record = {
    bvid: 'BV1234567890',
    title: '一次图表讲解',
    creator: '外部讲者',
    published: '2026-10-15',
    duration: 89,
    cues: [
      { second: 5, channel: 'screen', text: '当日标记 15' },
      { second: 40, channel: 'speech', text: '补充一个反例' },
    ],
  };
  const asVideo = (v: unknown) => asFile('记录.bili.json', JSON.stringify(v));
  for (const invalid of [
    { ...record, summary: '不允许写入' },
    { ...record, cues: record.cues.toReversed() },
    { ...record, duration: 40 },
    { ...record, bvid: '无效' },
  ]) {
    assert.equal((await post('preview', asVideo(invalid))).status, 400);
  }
  assert.equal((await post('preview', { ...asVideo(record), kind: 'note' })).status, 400);
  const data = { ...asVideo(record), note: '我只是了解', topics: ['课件/复核'] };
  const input = await (await post('preview', data)).json();
  assert.equal(input.kind, 'web');
  assert.equal(input.count, 2);
  const saved = await (await post('stage', { data, fingerprint: input.fingerprint })).json();
  const id = saved.id;
  assert.equal(saved.status, 'pending');
  const frameDir = join(dir, 'frames');
  mkdirSync(frameDir);
  writeFileSync(join(frameDir, id + '-1.jpg'), Buffer.from('ffd8ffe0ffd9', 'hex'));
  symlinkSync(join(frameDir, id + '-1.jpg'), join(frameDir, id + '-2.jpg'));
  const endpoint = base + '/api/items/' + id;
  const item = await (await fetch(endpoint)).json();
  assert.equal(item.card.author, record.creator);
  assert.equal(item.card.video.bvid, record.bvid);
  assert.deepEqual(item.card.frames, [1]);
  assert.equal((await fetch(endpoint + '/frames/1')).status, 200);
  assert.equal((await fetch(endpoint + '/frames/2')).status, 404);
  assert.deepEqual(
    item.blocks.map((b: { time: string; role: string }) => [b.time, b.role]),
    [
      ['00:05', 'author'],
      ['00:40', 'author'],
    ],
  );
  assert.deepEqual(await (await fetch(endpoint + '/original')).json(), record);
  assert.doesNotMatch(JSON.stringify(item.blocks), /我只是了解/);
  const p = preview(db, id);
  decide(db, id, p.token, 'source');
  const result = layeredSearch(db, '补充一个反例', 'both', { semantic: false });
  assert.equal(result.sources[0].time, '00:40');
  assert.equal(result.sources[0].role, 'author');
  assert.equal(result.experiences.length, 0);
  withdraw(db, id, p.token);
  assert.equal((await fetch(endpoint + '/frames/1')).status, 404);
  assert.equal((await fetch(endpoint + '/original')).status, 404);
  assert.equal((await fetch(endpoint)).status, 404);
});
test('owner review is pinned, has a single-use confirmation, and keeps feedback outside search', async (t) => {
  const { post, base, db } = await run(t);
  const item = await stage(db, {
    name: 'article.md',
    bytes: Buffer.from('有一行新的原文。'),
    topics: [topic],
  });
  const args = {
    type: 'source',
    id: item.id,
    revision: item.revision,
    status: 'pending',
    action: 'approve',
  };
  const ticket = async (input: unknown) => {
    const r = await post('review-preview', input);
    assert.equal(r.status, 200);
    const v = await r.json();
    assert.equal(v.token, undefined);
    return v.ticket;
  };
  const send = (ticket: string, feedback = '') => post('review-confirm', { ticket, feedback });
  assert.equal((await post('review-preview', args, { Origin: 'https://invalid.test' })).status, 403);
  assert.equal((await post('review-preview', { ...args, other: 'ignore' })).status, 400);
  assert.equal((await post('review-confirm', args)).status, 400);
  const old = await ticket(args);
  assert.equal(preview(db, item.id).status, 'pending');
  const updated = propose(db, item.id, item.token, { summary: '待审的说明。' });
  assert.equal((await send(old)).status, 400);
  assert.equal((await post('review-preview', args)).status, 400);
  args.revision = updated.revision;
  const reject = await ticket({ ...args, action: 'discard' });
  assert.equal((await post('review-confirm', { ticket: reject, action: 'approve' })).status, 400);
  assert.equal((await send(reject, '暂时搁置')).status, 200);
  assert.equal((await send(reject)).status, 400);
  assert.equal((await fetch(base + '/api/items/' + item.id)).status, 404);
  let h = (await (await fetch(base + '/api/workbench')).json()).history;
  assert.equal(h.log[0].feedback, '暂时搁置');
  assert.equal(h.parked[0].id, item.id);
  assert.equal((await send(await ticket({ ...args, status: 'rejected', action: 'restore' }))).status, 200);
  assert.equal(preview(db, item.id).status, 'pending');
  assert.equal((await post('review-preview', args)).status, 400);
  args.revision++;
  const a = await ticket(args),
    b = await ticket(args);
  assert.equal((await send(a, '独立的反馈内容')).status, 200);
  assert.equal((await send(b)).status, 400);
  assert.equal(preview(db, item.id).status, 'approved');
  assert.equal(db.prepare('SELECT count(*) n FROM idx WHERE item=?').get(item.id)?.n, 1);
  assert.equal(JSON.stringify(preview(db, item.id)).includes('独立的反馈内容'), false);
  assert.equal((await send(await ticket({ ...args, status: 'approved', action: 'withdraw' }))).status, 200);
  assert.equal(db.prepare('SELECT count(*) n FROM idx WHERE item=?').get(item.id)?.n, 0);
  args.status = 'withdrawn';
  await send(await ticket({ ...args, action: 'restore' }));
  args.revision++;
  await send(await ticket({ ...args, action: 'source', status: 'pending' }));
  assert.equal(preview(db, item.id).status, 'source');
  assert.equal(preview(db, item.id).content.summary, '');
  h = (await (await fetch(base + '/api/workbench')).json()).history;
  assert.deepEqual(h.parked, []);
  assert.equal(h.log[0].action, 'source');
});
test('owner study discard is reversible, no source approvals cascade, changed sources invalidate the ticket', async (t) => {
  const { post, db, dir } = await run(t);
  const { studyPacket, proposeStudy } = await import('../src/studies.ts');
  const { scopeFor, studyList } = await import('../src/wiki.ts');
  const item = await stage(db, { name: 'a.md', bytes: Buffer.from('未核实的假设。'), topics: [topic] });
  const body = {
    intro: '假设与结果',
    sections: [{ heading: '区分证据', body: '这里缺少结果。', refs: ['S1#1'] }],
  };
  const write = () => proposeStudy(db, dir, topic, studyPacket(db, dir, topic).token, body);
  write();
  const ask = async (action: string) => {
    const { status, revision } = scopeFor(db, dir, topic).info;
    return post('review-preview', { type: 'study', id: topic, status, revision, action });
  };
  const confirm = async (response: Response) => {
    const { ticket } = await response.json();
    return post('review-confirm', { ticket, feedback: '我的审核说明' });
  };
  const approveTicket = await ask('approve');
  assert.equal(approveTicket.status, 200);
  assert.equal(preview(db, item.id).status, 'pending');
  assert.equal((await confirm(await ask('discard'))).status, 200);
  assert.equal(scopeFor(db, dir, topic).info.status, 'withdrawn');
  assert.equal((await confirm(approveTicket)).status, 400);
  assert.equal((await confirm(await ask('restore'))).status, 200);
  assert.equal(scopeFor(db, dir, topic).info.status, 'draft');
  assert.equal(preview(db, item.id).status, 'pending');
  const stale = await ask('discard');
  decide(db, item.id, item.token, 'approved');
  assert.equal((await confirm(stale)).status, 400);
  assert.deepEqual(studyList(db, dir, true), []);
  assert.equal((await confirm(await ask('approve'))).status, 200);
  assert.equal(scopeFor(db, dir, topic, true).draft?.intro, body.intro);
  assert.equal((await confirm(await ask('withdraw'))).status, 200);
  assert.deepEqual(studyList(db, dir, true), []);
  assert.equal(preview(db, item.id).status, 'approved');
});

test('wiki projections keep directory, atlas and selected detail separate with the same review state', async (t) => {
  const { db, dir, base } = await run(t);
  const { proposeStudy, studyPacket } = await import('../src/studies.ts');
  const paths = ['交付/签收', '交付/验收'];
  const { archiveReading } = await import('../src/storage.ts');
  archiveReading(db, { name: 'private.md', bytes: Buffer.from('本人独享材料。') });
  for (const [n, path] of paths.entries()) {
    await stage(db, { name: '佐证' + n + '.txt', topics: [path], bytes: Buffer.from('证据原话' + n) });
    proposeStudy(db, dir, path, studyPacket(db, dir, path).token, {
      intro: '提要' + n,
      sections: [{ heading: '核实', body: '详细内容' + n, refs: ['S1#1'] }],
    });
  }
  const get = async (view: string) => (await fetch(base + '/api/' + view)).json();
  const all = await get('wiki');
  const directory = await get('wiki?study=');
  const atlas = await get('wiki?atlas');
  const one = await get('wiki?study=' + encodeURIComponent(paths[0]));
  const selected = one.pages.find((p: { path: string }) => p.path === paths[0]);
  assert.deepEqual(
    selected,
    all.pages.find((p: { path: string }) => p.path === paths[0]),
  );
  assert.equal(directory.docs.length, 0);
  assert.equal(one.docs.length, 1);
  assert.deepEqual(Object.keys(one.docs[0]).sort(), ['id', 'revision', 'status']);
  assert.equal((await get('library?guides')).pendingStudies, 2);
  assert.doesNotMatch(JSON.stringify(directory), /证据原话|详细内容/);
  assert.match(JSON.stringify(directory), /提要1/);
  assert.doesNotMatch(JSON.stringify(atlas), /证据原话/);
  assert.match(JSON.stringify(atlas), /详细内容1/);
  assert.doesNotMatch(JSON.stringify(one), /证据原话1|详细内容1/);
  assert.match(JSON.stringify(one), /证据原话0/);
  for (const view of [all, one, atlas, directory]) {
    assert.doesNotMatch(JSON.stringify(view), /本人独享材料/);
    assert.deepEqual(
      view.pages.map((p: { info: object }) => p.info),
      all.pages.map((p: { info: object }) => p.info),
    );
  }
});
