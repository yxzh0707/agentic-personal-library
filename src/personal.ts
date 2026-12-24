import type { DatabaseSync } from 'node:sqlite';
import { tr } from './locale.ts';
import { codeFilter, digest } from './knowledge.ts';
import { ensure } from './parse.ts';

// Separate from items, parts, events and semantic indexes. Only the local reading
// UI opts in to these rows. Old read-only vaults need no migration.
export const readingLabel = '特殊标记';
export const readingPolicy = '仅供本人阅读和检索。禁止用于 AI 决策、问答、知识整理或其他用途。';
export function hasReadings(db: DatabaseSync) {
  return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='personal_readings'").get();
}
export function hasMarks(db: DatabaseSync) {
  return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='desk_marks'").get();
}
export function readingRemoved(db: DatabaseSync, id: string) {
  const row = hasMarks(db)
    ? db.prepare("SELECT removed,revision FROM desk_marks WHERE type='personal' AND id=?").get(id)
    : undefined;
  return { removed: !!row?.removed, revision: Number(row?.revision ?? 0) };
}
const visibleReading = (db: DatabaseSync) =>
  hasMarks(db) ? "id NOT IN (SELECT id FROM desk_marks WHERE type='personal' AND removed=1)" : '1';
export const readingKey = (text: string) => digest(text.replaceAll('\r\n', '\n').trim());
export function guardReading(db: DatabaseSync, bytes: Buffer) {
  if (!hasReadings(db)) return;
  ensure(
    !db
      .prepare('SELECT 1 FROM personal_readings WHERE fingerprint=?')
      .get(readingKey(bytes.toString('utf8'))),
    '这份原文有特殊标记，仅供本人阅读和检索。须由本人明确升格后才能送审。',
  );
}
type Meta = { id: string; title: string; filename: string; created: string };
type Reading = Meta & { body: string; fingerprint: string };
export function readingRow(db: DatabaseSync, id: string) {
  if (!hasReadings(db)) return;
  return db.prepare('SELECT * FROM personal_readings WHERE id=? AND ' + visibleReading(db)).get(id) as
    Reading | undefined;
}
function card({ id, title, filename, created }: Meta) {
  return {
    id,
    title,
    label: title,
    created,
    published: created,
    filename,
    status: 'personal',
    kind: 'document',
    author: tr('个人阅读'),
    tags: [tr(readingLabel)],
    note: tr(readingPolicy),
    assets: [],
    topics: [],
    citations: [],
  };
}
export function readingShelf(db: DatabaseSync) {
  if (!hasReadings(db)) return [];
  return (
    db
      .prepare(
        'SELECT id,title,filename,created FROM personal_readings WHERE ' +
          visibleReading(db) +
          ' ORDER BY created DESC',
      )
      .all() as Meta[]
  ).map(card);
}
function blocks(row: Reading) {
  const md = /\.md$/i.test(row.filename);
  const paragraphs = row.body.trim().split(/\r?\n\s*\r?\n/);
  if (md && paragraphs[0] === '# ' + row.title) paragraphs.shift();
  return paragraphs.map((text, i) => ({
    text,
    kind: md && /^#{1,6} /.test(text) ? 'header-two' : 'paragraph',
    positions: [{ n: i + 1, start: 0, end: text.length }],
    runs: [],
  }));
}
export function readingDocument(db: DatabaseSync, id: string) {
  const row = readingRow(db, id);
  if (!row) return;
  return { card: card(row), blocks: blocks(row), minutes: Math.max(1, Math.round(row.body.length / 450)) };
}
export function findReadings(db: DatabaseSync, query: string) {
  const q = query.trim().slice(0, 160);
  if (!q || !hasReadings(db)) return [];
  const code = codeFilter(q);
  const rows = db
    .prepare(
      'SELECT * FROM personal_readings WHERE ' +
        visibleReading(db) +
        ' AND instr(lower(body),lower(?))>0 ORDER BY created DESC LIMIT 120',
    )
    .all(q) as Reading[];
  return rows.flatMap((row) =>
    blocks(row)
      .filter((b) => b.text.toLowerCase().includes(q.toLowerCase()) && (!code || code(b.text)))
      .slice(0, 4)
      .map((b) => ({ id: row.id, n: b.positions[0].n, text: b.text, status: 'personal' })),
  );
}
