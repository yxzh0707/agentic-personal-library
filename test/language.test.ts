// Synthetic material only. These tests need neither a model nor a user vault.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { agentManifest } from '../src/agent-actions.ts';
import { queueRequest } from '../src/agent-input.ts';
import { organizePrompt } from '../src/agent-tasks.ts';
import { assistant } from '../src/assistant.ts';
import { createDesk } from '../src/desk.ts';
import { english } from '../src/en.ts';
import {
  questionLanguage,
  replyLanguage,
  sourceLocation,
  tr,
  withLanguage,
  withQuestion,
} from '../src/locale.ts';
import { search } from '../src/retrieval.ts';
import { openVault, preview, project, propose, stage } from '../src/storage.ts';

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'library-language-'));
  const db = openVault(dir, true);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { dir, db };
}

test('both catalogs preserve parameters and keep literal values intact', async () => {
  const browser = await import(new URL('../web/en.js', import.meta.url).href);
  for (const catalog of [english, browser.english as typeof english]) {
    for (const [key, value] of Object.entries(catalog)) {
      const slots = (s: string) => [...new Set(s.match(/\{\d+\}/g))].sort();
      assert.deepEqual(slots(value), slots(key), key);
    }
  }
  const original = '行 8 · 个人笔记 $& {0}';
  withLanguage('en', 'auto', () => {
    assert.equal(sourceLocation(original), 'Line 8 · 个人笔记 $& {0}');
    assert.ok(tr('“{0}”缺少可定位的引用', original).includes(original));
  });
});

test('language selection ignores quoted passages and never changes the display of another request', async () => {
  const cases = [
    ['[Passage 4] “Release, verify and repeat.”\n为什么这样做？', 'zh'],
    ['〔原文第 3 段〕「这句话应该保留」\nWhat does this establish?', 'en'],
    ['请解释 API、SQL 和 JSON 的区别', 'zh'],
    ['Can you summarize the 交接记录?', 'en'],
    ['What changed in 《公司知识库》?', 'en'],
  ];
  for (const [question, language] of cases) assert.equal(questionLanguage(question), language);
  const read = (display: string, reply: string) =>
    withLanguage(display, reply, () =>
      withQuestion('Explain this', async () => {
        await new Promise<void>((resolve) => setImmediate(resolve));
        return [replyLanguage(), tr('原文')];
      }),
    );
  assert.deepEqual(await Promise.all([read('zh', 'auto'), read('en', 'zh')]), [
    ['en', '原文'],
    ['zh', english['原文']],
  ]);
});

test('automatic requests deduplicate across languages and explicit notes are verbatim', (t) => {
  const { db } = fixture(t);
  const url = 'https://example.org/article';
  const first = withLanguage('zh', 'auto', () => queueRequest(db, { url }));
  const second = withLanguage('en', 'auto', () => queueRequest(db, { url }));
  assert.equal(first.requestId, second.requestId);
  assert.ok(second.duplicate);
  assert.match(first.ask, /查阅/);
  assert.match(second.ask, /Check the page/);
  const explicit = withLanguage('en', 'auto', () =>
    queueRequest(db, { ask: '查阅该网页并整理有出处的原文资料' }),
  );
  assert.equal(explicit.ask, first.ask);
});

test('answer and organization prompts follow the chosen language, never the language of the evidence', async (t) => {
  const { db, dir } = fixture(t);
  const quote = 'Keep the original checksum intact. 保留原文。';
  const doc = await stage(db, { name: 'check.md', bytes: Buffer.from(quote) });
  for (const [display, reply, question, expectEnglish] of [
    ['zh', 'auto', 'What should we preserve?', true],
    ['en', 'auto', '应该保留什么？', false],
    ['en', 'zh', 'What should we preserve?', false],
    ['zh', 'en', '应该保留什么？', true],
  ] as const) {
    let prompt = '';
    const bot = assistant(
      db,
      dir,
      async (_, text) => {
        prompt = text;
        return {
          visits: [],
          queries: [],
          data: { paragraphs: [{ text: quote, refs: [1] }], calls: [], action: 'none', instruction: '' },
        };
      },
      true,
    );
    const input = { op: 'start', mode: 'ask', question, scope: { document: doc.id } };
    type Job = {
      id: string;
      status: string;
      error?: string;
      result?: { evidence: { id: string; text: string }[] };
    };
    let job = (await withLanguage(display, reply, () => bot.post(input))) as Job;
    for (let i = 0; i < 200 && job.status === 'running'; i++) {
      await new Promise<void>((resolve) => setImmediate(resolve));
      job = (await bot.post({ op: 'poll', id: job.id })) as Job;
    }
    assert.equal(job.status, 'done', job.error);
    assert.match(prompt, expectEnglish ? /Answer directly in English/ : /用中文直接回答/);
    assert.equal(job.result?.evidence[0].id, doc.id);
    assert.equal(job.result?.evidence[0].text, quote);
    const organize = withLanguage(display, reply, () =>
      withQuestion(question, () =>
        organizePrompt(
          [
            {
              id: doc.id,
              title: '标题',
              kind: 'document',
              warnings: [],
              note: '',
              parts: [{ n: 1, at: '行 1', role: 'author', text: quote }],
            },
          ],
          [],
        ),
      ),
    );
    assert.match(organize, expectEnglish ? /Write in English/ : /自然中文/);
    assert.ok(organize.includes(quote));
    assert.equal(preview(db, doc.id).reviewState, 'raw');
  }
});

test('HTTP sessions share sources and review tickets, with localized tools, errors and stable citations', async (t) => {
  const { db, dir } = fixture(t);
  const quote = '同意先核对 release record RX-235。';
  const doc = await stage(db, {
    name: 'notes.md',
    title: '原文',
    kind: 'note',
    bytes: Buffer.from(quote),
    topics: ['Ops/交接'],
  });
  const draft = propose(db, doc.id, doc.token, {
    brief: '摘要',
    summary: 'Release review',
    claims: [{ part: 1, kind: 'decision', quote }],
  });
  assert.equal(draft.content.claims[0].kind, '决策');
  const server = createDesk(dir, true);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const origin = 'http://127.0.0.1:' + address.port;
    const endpoint = origin + '/api/workbench';
    const get = async (lang: string) =>
      (await fetch(endpoint, { headers: { 'x-library-language': lang } })).json();
    const [en, zh] = await Promise.all([get('en'), get('zh')]);
    assert.match(en.agent.channels.official, /documentation/);
    assert.match(zh.agent.channels.official, /文档/);
    assert.equal(en.token, zh.token);
    assert.doesNotMatch(JSON.stringify(en.agent.tools), /\p{Script=Han}/u);
    const post = async (lang: string, path: string, data: unknown) => {
      const r = await fetch(endpoint + '/' + path, {
        method: 'POST',
        headers: {
          origin,
          'content-type': 'application/json',
          'x-library-token': en.token,
          'x-library-language': lang,
        },
        body: JSON.stringify(data),
      });
      return r.json();
    };
    const [a, b] = await Promise.all([
      post('zh', 'search', { layer: 'wrong' }),
      post('en', 'search', { layer: 'wrong' }),
    ]);
    assert.match(a.error, /检索层/);
    assert.match(b.error, /search layer/i);
    const results = await post('en', 'tool', {
      name: 'find_sources',
      scope: { raw: true },
      query: 'RX-235',
    });
    const hit = results.evidence[0];
    assert.equal(hit.id, doc.id);
    assert.equal(hit.text, quote);
    assert.equal(hit.title, '原文');
    assert.equal(hit.revision, draft.revision);
    assert.equal(
      (await post('zh', 'tool', { name: 'find_knowledge', scope: { raw: true }, query: 'release' }))
        .evidence.length,
      0,
    );
    const review = await post('en', 'review-preview', {
      type: 'source',
      action: 'approve',
      id: doc.id,
      status: 'pending',
      revision: draft.revision,
    });
    assert.ok(review.ticket);
    assert.equal(preview(db, doc.id).status, 'pending');
    await post('zh', 'review-confirm', { ticket: review.ticket });
    assert.equal(preview(db, doc.id).status, 'approved');
    assert.match((await post('en', 'review-confirm', { ticket: review.ticket })).error, /expired/);
    for (const claim of ['decision', '决策'])
      assert.equal(search(db, 'RX-235', { claim, literal: true }).matches[0].text, quote);
  } finally {
    server.close();
    server.closeAllConnections();
    await once(server, 'close');
  }
});

test('the CLI and MCP localize descriptions without changing tool identities or granting extra access', (t) => {
  const { dir } = fixture(t);
  const run = (args: string[], input = '') =>
    execFileSync(join(project, 'library'), args, {
      encoding: 'utf8',
      input,
      env: { PATH: process.env.PATH, HOME: process.env.HOME, LIBRARY_HOME: dir },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  assert.doesNotMatch(run(['--lang', 'en', '--help']), /\p{Script=Han}/u);
  assert.match(run(['--lang', 'zh', '--help']), /知识工作台/);
  const wire =
    [
      { id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {} } },
      { method: 'notifications/initialized' },
      { id: 2, method: 'tools/list' },
      { id: 3, method: 'tools/call', params: { name: 'request_decision', arguments: {} } },
    ]
      .map((msg) => JSON.stringify({ jsonrpc: '2.0', ...msg }))
      .join('\n') + '\n';
  // Use an opposite host locale to exercise the configuration used by a real client.
  for (const lang of ['zh', 'en']) {
    const { command, args, env } = JSON.parse(run(['--lang', lang, 'agent', '--read-only', '--json']))
      .mcpServers.library;
    assert.equal(env.LIBRARY_LANG, lang);
    const listing = execFileSync(command, args, {
      input: wire,
      encoding: 'utf8',
      env: { LANG: lang === 'zh' ? 'en_US.UTF-8' : 'zh_CN.UTF-8', ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const tools = JSON.parse(listing.trim().split('\n')[1]).result.tools;
    assert.equal(/\p{Script=Han}/u.test(tools[0].description), lang === 'zh');
    assert.equal(
      tools.some((tool: { name: string }) => tool.name === 'request_decision'),
      false,
    );
  }
  const response = run(['--lang', 'en', 'mcp', '--read-only'], wire);
  assert.doesNotMatch(response, /\p{Script=Han}/u);
  const results = response
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s).result);
  const names = (tools: Array<{ name: string }>) => tools.map((t) => t.name);
  assert.deepEqual(names(results[1].tools), names(agentManifest({ readOnly: true }).tools));
  assert.equal(results[2].isError, true);
  assert.doesNotMatch(
    JSON.stringify(withLanguage('en', 'auto', () => JSON.parse(JSON.stringify(agentManifest())))),
    /\p{Script=Han}/u,
  );
});
