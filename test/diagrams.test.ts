import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { createDesk } from '../src/desk.ts';
import { documentData } from '../src/reading.ts';
import { openVault, stage, viewParts } from '../src/storage.ts';
import { inspectInput, submitInput } from '../src/intake.ts';

// Run the same presentation code used by both readers, without a DOM or browser.
const web = (file: string) => import('../web/' + file + '.js');
const { diagramRanges, diagramText, diagramBlocks } = await web('diagrams');
const { original } = await web('reader');
const { sourceText } = await web('sources');
const code = 'flowchart LR\n  A[Start] --> B[Finish]';
const fenced = '```mermaid\n' + code + '\n```';
function library(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'diagram-test-'));
  const db = openVault(dir, true);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { dir, db };
}

test('parse fenced diagrams without executing prose or confusing nested code', () => {
  const text = 'before\n' + fenced + '\nafter\n~~~ Mermaid\r\nsequenceDiagram\r\n A->>B: Hello\r\n~~~';
  assert.equal(diagramText(undefined), '');
  const markup = diagramText(text);
  assert.equal(markup.match(/<library-diagram/g)?.length, 2);
  assert.ok(markup.startsWith('before\n') && markup.includes('\nafter\n'));
  assert.ok(markup.includes('A-&gt;&gt;B: Hello'));
  assert.equal(diagramRanges('````markdown\n' + fenced + '\n````').length, 0);
  assert.equal(diagramRanges('```mermaid\n' + code).length, 0);
  assert.equal(diagramRanges('before ' + fenced).length, 0);
  assert.equal(diagramRanges(code, true).length, 1);
  assert.equal(diagramRanges('Graph theory and AI', true).length, 0);
  assert.doesNotMatch(diagramText('```mermaid\n</code><a href="x">no</a>\n```'), /<a |<\/code><a/);
});

test('long diagrams retain the exact text and the original paragraph addresses across chunks', async (t) => {
  const { db } = library(t);
  const label = 'very long node '.repeat(36);
  const graph = '```mermaid\nflowchart LR\n  A["' + label + '"] --> B\n\n  B --> C\n```';
  const text =
    '# Heading\n\nBefore\n' + graph + '\nAfter\n\nA second diagram\n' + fenced + '\n\nFinal paragraph';
  const d = await stage(db, { name: 'mixed.md', bytes: Buffer.from(text) });
  const before = viewParts(db, d.id);
  const doc = documentData(db, d.id, {});
  const body = diagramBlocks(doc.card, doc.blocks);
  const graphs = body.filter((b: { diagrams?: unknown }) => b.diagrams);
  assert.equal(graphs.length, 2);
  assert.equal(graphs[0].text, 'Before\n' + graph + '\nAfter');
  assert.ok(graphs[0].positions.length >= 3);
  const markup = original(doc);
  const pane = sourceText(doc);
  for (const html of [markup, pane]) {
    assert.equal(html.match(/<library-diagram/g)?.length, 2);
    assert.ok(html.includes('Final paragraph'));
  }
  for (const p of before) {
    assert.equal(markup.split('id="p-' + p.n + '"').length, 2);
    assert.equal(markup.split('id="block-' + (p.n - 1) + '"').length, 2);
  }
  assert.deepEqual(viewParts(db, d.id), before);
  assert.equal(doc.card.reviewState, 'raw');
});

test('one AI turn can contain a chart, split fences from different turns cannot', async (t) => {
  const { db } = library(t);
  const messages = [
    { role: 'assistant', content: '```mermaid\nflowchart TB\n A --> B' },
    { role: 'assistant', content: 'B --> C\n```' },
    { role: 'user', content: 'My question' },
    { role: 'assistant', content: fenced },
  ];
  const d = await stage(db, { name: 'chat.json', bytes: Buffer.from(JSON.stringify(messages)) });
  const doc = documentData(db, d.id, {});
  assert.equal(original(doc).match(/<library-diagram/g)?.length, 1);
  assert.deepEqual(
    doc.blocks.map((b) => b.role),
    messages.map((m) => m.role),
  );
});

test('direct Mermaid files use the same preview, intake and source controls as text', async (t) => {
  const { db, dir } = library(t);
  for (const ext of ['mmd', 'mermaid']) {
    const data = {
      kind: ext === 'mmd' ? 'code' : 'document',
      name: 'flow.' + ext,
      base64: Buffer.from(code + '\n' + '  B --> ' + ext).toString('base64'),
    };
    const { card } = await inspectInput(db, data);
    const d = await submitInput(db, data, card.fingerprint);
    assert.match(original(documentData(db, d.id, {})), /<library-diagram/);
  }
  const server = createDesk(dir);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const url = 'http://127.0.0.1:' + addr.port;
  const res = await fetch(url + '/diagram-frame');
  const csp = res.headers.get('content-security-policy') || '';
  assert.equal(res.status, 200);
  assert.match(csp, /default-src 'none'; sandbox allow-scripts;/);
  assert.doesNotMatch(csp, /allow-same-origin|allow-popups|allow-forms/);
  assert.match(csp, /script-src 'nonce-/);
  assert.doesNotMatch(await res.text(), /flow\.mmd|flow\.mermaid/);
  assert.equal((await fetch(url + '/node_modules/@mermaid-js/tiny/dist/mermaid.tiny.js')).status, 404);
  assert.equal((await fetch(url + '/')).headers.get('x-frame-options'), 'DENY');
});

test('Markdown table cells survive a passage boundary immediately before a number or ID', async () => {
  const { displayBlocks } = await web('prose');
  const card = { filename: 'records.md', kind: 'document' };
  const runs = [
    '| Item | Amount | Batch |\n| --- | --- | --- |\n| Pin |',
    '28.934 |',
    'AB-735.1 |\n| Nut | 3.1 | AB-822 |',
  ];
  const parts = runs.map((text, i) => ({
    kind: 'paragraph',
    text,
    positions: [{ n: i + 1 }],
    location: 'Line 3 · Parts · ' + (i + 1),
  }));
  const [result] = displayBlocks(card, parts);
  assert.deepEqual(result.table, [
    ['Item', 'Amount', 'Batch'],
    ['Pin', '28.934', 'AB-735.1'],
    ['Nut', '3.1', 'AB-822'],
  ]);
  assert.deepEqual(result.rowNumbers, [0, 1, 1]);
  assert.equal(displayBlocks(card, parts.slice(0, 2))[0].table, undefined);
  assert.equal(displayBlocks({ ...card, citations: [{ part: 2 }] }, parts).length, 3);
});
