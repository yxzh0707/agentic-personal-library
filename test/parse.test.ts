import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pdf, docx } from './text-fixtures.ts';
import { markdownLinks, parse, splitText } from '../src/parse.ts';

test('PDF preserves last page and location', async () => {
  const doc = await parse('a.pdf', pdf());
  assert.equal(doc.parts.length, 2);
  assert.match(doc.parts[1].text, /LAST PAGE 974/);
  assert.equal(doc.parts[1].at, '第 2 页');
});

test('DOCX extracts Chinese paragraphs in order', async () => {
  const doc = await parse('a.docx', await docx());
  assert.deepEqual(
    doc.parts.map((p) => p.text),
    ['设计思考', '最后一条：保留决策历史。'],
  );
});
test('HTML is inert and has a title, no script content', async () => {
  const doc = await parse(
    'page.html',
    Buffer.from(
      "<title>技术文章</title><script>FAKE</script><article><h2>小标题</h2><p>介绍 &amp; 结论</p><img src='https://invalid.invalid/a'></article>",
    ),
  );
  assert.equal(doc.title, '技术文章');
  assert.equal(doc.kind, 'web');
  assert.match(doc.parts.at(-1)!.text, /介绍 & 结论/);
  assert.doesNotMatch(JSON.stringify(doc.parts), /FAKE|https:/);
});
test('JSON, JSONL and markdown conversations preserve speaker changes', async () => {
  const rows = [
    { role: 'assistant', content: '我有一项提案' },
    { role: 'user', content: [{ text: '待定' }], time: '2026-01-10' },
  ];
  const json = await parse('c.json', Buffer.from(JSON.stringify({ messages: rows })));
  const jsonl = await parse('c.jsonl', Buffer.from(rows.map((row) => JSON.stringify(row)).join('\n')));
  assert.deepEqual(json.parts, jsonl.parts);
  assert.equal(json.parts[1].time, '2026-01-10');
  const plain = await parse('c.md', Buffer.from('助手：我有一项提案\n用户：待定'), 'conversation');
  assert.deepEqual(
    plain.parts.map((x) => x.role),
    ['assistant', 'user'],
  );
  const unknown = await parse('z.txt', Buffer.from('一行无署名内容'), 'conversation');
  assert.equal(unknown.parts[0].role, 'unknown');
  assert.ok(unknown.warnings.length);
  const memory = await parse('memory.json', Buffer.from(JSON.stringify(rows)), 'memory');
  assert.ok(memory.parts.every((p) => p.role === 'memory'));
  const data = await parse('d.json', Buffer.from('[{"day":"Monday"}]'));
  assert.equal(data.parts[0].at, '$[0]');
});
test('Invalid or empty sources fail visibly', async () => {
  for (const [file, data] of [
    ['a.json', '{x'],
    ['x.txt', 'undefined'],
    ['x.txt', 'null'],
    ['x.txt', ' '],
    ['x.pdfx', 'invalid'],
    ['x.html', '<script>nothing</script>'],
    ['x.md', 'x\0y'],
  ]) {
    await assert.rejects(parse(file, Buffer.from(data)));
  }
  await assert.rejects(parse('x.json', Buffer.from('[{"role":"user","content":"x"}]'), 'note'));
});
test('long paragraphs retain their ending and do not split emoji', async () => {
  const text = '甲'.repeat(419) + '😀' + '乙'.repeat(12000) + '末尾校验';
  assert.equal(splitText(text).join(''), text);
  assert.ok(splitText(text).every((x) => x.isWellFormed()));
  const p = await parse('long.md', Buffer.from('# 章节一\n\n' + text));
  assert.match(p.parts.at(-1)!.text, /末尾校验/);
  assert.match(p.parts.at(-1)!.at, /章节一/);
});

test('CLI imports PDF and DOCX, keeps them pending, and exports exact bytes', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'library-cli-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const call = (...args: string[]) => {
    const result = spawnSync('./library', args, {
      env: { ...process.env, LIBRARY_HOME: join(dir, 'private') },
      timeout: 15000,
    });
    assert.equal(result.status, 0, result.stderr?.toString() || result.error?.message);
    return result.stdout;
  };
  call('init');
  for (const [filename, data, ending] of [
    ['外部 报告.pdf', pdf(), 'LAST PAGE 974'],
    ['讨论 记录.docx', await docx(), '保留决策历史'],
  ] as const) {
    const file = join(dir, filename);
    writeFileSync(file, data);
    const { id, status } = JSON.parse(call('stage', file, '--json').toString());
    assert.equal(status, 'pending');
    const detail = JSON.parse(call('read', id, '--json').toString());
    assert.ok(detail.parts.at(-1).text.includes(ending));
    assert.equal(JSON.parse(call('search', ending, '--json').toString()).matches[0].id, id);
    assert.deepEqual(JSON.parse(call('search', ending, '--approved','--json').toString()).matches, []);
    assert.deepEqual(call('original', id), data);
  }
  const counts = JSON.parse(call('status', '--json').toString());
  assert.deepEqual([counts.pending, counts.raw, counts.pendingReview], [2, 2, 0]);
  assert.ok(
    JSON.parse(call('pending', '--json').toString()).every(
      (r: { reviewState: string }) => r.reviewState === 'raw',
    ),
  );
  assert.match(call('inbox', '--html').toString(), /其中 0 份整理稿待审/);
});

test('Markdown tables keep short rows and their punctuation intact without inventing headers', async () => {
  const header = '| State | Constraint |\n| :--- | ---: |';
  const rows = [
    '| Start | ' + 'x'.repeat(213) + ' |',
    '| Ready | ' +
      'y'.repeat(70) +
      ' `stage.confirm` must follow the previous transition by at least 3.25 seconds. |',
    '| 渲染 | 等待确认后再进行。' + '文'.repeat(185) + ' |',
    '| End | no further actions |',
  ];
  const table = [header, ...rows].join('\n');
  for (const name of ['spec.md', 'spec.mdx', 'spec.markdown']) {
    const { parts } = await parse(name, Buffer.from('# Rules\r\n\r\n' + table.replaceAll('\n', '\r\n')));
    const pieces = parts.slice(1);
    assert.ok(pieces.length > 1);
    assert.equal(pieces.map((p) => p.text).join('\n'), table);
    assert.ok(pieces.every((p, i) => p.text.length <= 420 && p.at === '行 3 · Rules · ' + (i + 1)));
    for (const row of rows) assert.ok(pieces.some((p) => p.text.includes(row)));
  }
  const wide = '| Warning | ' + '警告📝'.repeat(150) + ' |';
  const long = await parse('wide.md', Buffer.from([header, wide, rows[0]].join('\n')));
  assert.ok(long.parts.every((p) => p.text.isWellFormed() && p.text.length <= 420));
  assert.ok(long.parts.some((p) => p.text.includes(rows[0])));
  assert.equal(
    long.parts
      .map((p) => p.text)
      .join('')
      .replace(/\s/g, ''),
    [header, wide, rows[0]].join('').replace(/\s/g, ''),
  );
  const prose = await parse('spec.txt', Buffer.from(table));
  assert.deepEqual(
    prose.parts.map((p) => p.text),
    splitText(table),
  );
});

test('project navigation follows a local Markdown link even across a saved block boundary', () => {
  const samples = [
    ['Line 1 · 1', 'See [release.'],
    ['Line 1 · 2', 'md](../rules/release.md#checks) and [second](./verify.markdown).'],
    ['Line 2', '[separate'],
    ['Line 3', 'block](fake.md)'],
    [
      'Line 4',
      '![image](image.md) [home](/home.md) [url](https://invalid.local/a.md) [escape](../../escape.md)',
    ],
    ['Line 5', '[script](file:foo.md) [net](//server/endpoint.md) [query](search.md?q=x) [tab](data.csv)'],
    ['Line 6', '~~~text\n[example](unwanted.md)'],
    ['Line 8', '[sample](bad.md)\n~~~'],
    ['Line 10', '\x60[example](inline.md)\x60 [text](proof.mdx)'],
  ];
  const parts = samples.map(([at, text], i) => ({ at, text, n: i + 1 }));
  assert.deepEqual(
    [...markdownLinks('docs/source.md', parts)],
    [
      { path: 'rules/release.md', part: 1 },
      { path: 'docs/verify.markdown', part: 2 },
      { path: 'docs/proof.mdx', part: 9 },
    ],
  );
});
