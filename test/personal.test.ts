import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createDesk } from '../src/desk.ts';
import {
  archiveReading,
  entries,
  memoryVault,
  openVault,
  preview,
  project,
  promoteReading,
  stage,
} from '../src/storage.ts';
import { readingRow, readingShelf, findReadings, readingDocument } from '../src/personal.ts';
import { bookmark, bookmarks, collections, privateDecision } from '../src/collection.ts';
import { reviewDesk } from '../src/review-desk.ts';
import { inspectInput } from '../src/intake.ts';
import { layeredSearch } from '../src/experience.ts';
import { catalogue } from '../src/reading.ts';

const text = '# 个人阅读测试\n\n只读测试短语\n\n|项目|数据|\n|---|---|\n|例子|3|\n';
const input = { name: 'reading.md', bytes: Buffer.from(text) };
test('特殊标记移出后仍隔离，恢复须重验本人视图和版本', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'reading-bin-'));
  const db = openVault(dir, true);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const { id } = archiveReading(db, input);
  const ref = { type: 'personal', id };
  const before = readingRow(db, id)!;
  const review = reviewDesk(db, dir);
  const remove = { ...ref, status: 'personal', action: 'trash' };
  const denied = { owner: true, personal: false };
  assert.throws(() => bookmark(db, { ...ref, saved: true }));
  bookmark(db, { ...ref, saved: true }, true);
  assert.deepEqual(bookmarks(db), []);
  assert.throws(() => review('review-preview', remove, denied));
  const preview = () => (review('review-preview', remove) as { ticket: string }).ticket;
  const invalidated = preview(),
    ticket = preview();
  assert.throws(() => review('review-confirm', { ticket }, denied));
  review('review-confirm', { ticket });
  assert.equal(readingRow(db, id), undefined);
  assert.equal(readingDocument(db, id), undefined);
  assert.deepEqual(readingShelf(db), []);
  assert.deepEqual(findReadings(db, '只读测试短语'), []);
  assert.throws(() => archiveReading(db, input), /回收站/);
  await assert.rejects(stage(db, input), /特殊标记/);
  await assert.rejects(promoteReading(db, id, before.fingerprint), /变化/);
  assert.deepEqual(collections(db), { saved: [], rows: [] });
  const bin = collections(db, true);
  assert.equal(bin.rows[0].id, id);
  assert.doesNotMatch(JSON.stringify(bin), /只读测试短语/);
  privateDecision(db, { ...ref, action: 'restore', status: 'trashed' }).commit(db);
  assert.throws(() => review('review-confirm', { ticket: invalidated }), /状态已变化/);
  assert.deepEqual(readingRow(db, id), before);
  assert.equal(bookmarks(db, true).length, 1);
  assert.equal(db.prepare('SELECT count(*) n FROM events').get()?.n, 0);
});
test('个人阅读不生成普通资料、草稿或索引，重复入库不可绕过限制', async (t) => {
  const db = memoryVault();
  t.after(() => db.close());
  assert.deepEqual(readingShelf(db), []);
  const saved = archiveReading(db, input);
  assert.equal(saved.tag, '特殊标记');
  assert.equal(archiveReading(db, input).duplicate, true);
  assert.equal(readingRow(db, saved.id)?.body, text);
  await assert.rejects(stage(db, { ...input, name: '副本.txt' }), /特殊标记/);
  await assert.rejects(inspectInput(db, { text: text.trim().replaceAll('\n', '\r\n') }), /特殊标记/);
  assert.deepEqual(catalogue(db, {}), []);
  assert.deepEqual(entries(db), []);
  assert.throws(() => preview(db, saved.id));
  for (const table of [
    'items',
    'blobs',
    'parts',
    'drafts',
    'topics',
    'events',
    'idx',
    'stances',
    'vectors',
  ])
    assert.equal(db.prepare('SELECT count(*) n FROM ' + table).get()?.n, 0);
  assert.deepEqual(layeredSearch(db, '只读测试短语', 'both', { semantic: false }).sources, []);
  const row = readingRow(db, saved.id)!;
  await assert.rejects(promoteReading(db, saved.id, 'stale'), /变化/);
  assert.deepEqual(readingRow(db, saved.id), row);
  const moved = await promoteReading(db, saved.id, row.fingerprint);
  assert.equal(moved.status, 'pending');
  assert.equal(preview(db, moved.id).title, saved.title);
  assert.deepEqual(readingShelf(db), []);
  assert.throws(() => archiveReading(db, input), /普通资料/);
  assert.deepEqual(layeredSearch(db, '只读测试短语', 'both', { semantic: false }).sources, []);
});

test('同源个人视图可搜索阅读，默认 API、Wiki、Agent 及非交互升格均不可用', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'personal-library-test-'));
  const db = openVault(dir, true);
  const app = createDesk(dir, true);
  t.after(() => {
    app.close();
    app.closeAllConnections();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  const address = app.address();
  assert.ok(address && typeof address === 'object');
  const base = 'http://127.0.0.1:' + address.port + '/api/';
  const read = (path: string, personal = false) =>
    fetch(base + path, {
      headers: personal ? { 'Sec-Fetch-Site': 'same-origin', 'X-Library-View': 'personal' } : {},
    });
  const { id } = archiveReading(db, input);
  const find = 'find?q=' + encodeURIComponent('只读测试短语');
  assert.deepEqual(await (await read('library')).json(), []);
  assert.deepEqual(await (await read(find)).json(), []);
  assert.equal((await read('items/' + id)).status, 404);
  assert.equal((await read('items/' + id + '/original', true)).status, 404);
  const data = await (await read('library?guides', true)).json();
  assert.equal(data.items[0].status, 'personal');
  assert.deepEqual(data.items[0].tags, ['特殊标记']);
  assert.deepEqual(data.guides, []);
  const hits = await (await read(find, true)).json();
  assert.equal(hits[0].id, id);
  const doc = await (await read('items/' + id, true)).json();
  assert.equal(doc.blocks[hits[0].n - 1].text, '只读测试短语');
  assert.match(doc.card.note, /禁止用于 AI 决策/);
  assert.doesNotMatch(await (await read('wiki', true)).text(), /个人阅读测试|只读测试短语/);
  const cli = (...args: string[]) =>
    spawnSync(join(project, 'library'), args, {
      env: { ...process.env, LIBRARY_HOME: dir },
      encoding: 'utf8',
    });
  const review = cli('review', 'promote', id);
  assert.notEqual(review.status, 0);
  assert.match(review.stderr, /交互终端/);
  for (const cmd of ['read', 'show', 'original', 'outline']) {
    const result = cli('inspect', cmd, id, '--json');
    assert.doesNotMatch(result.stdout + result.stderr, /个人阅读测试|只读测试短语/);
  }
  assert.equal(readingRow(db, id)?.body, text);
});
