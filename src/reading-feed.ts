// The desk is the only caller. Reading position markers and private notes
// stay out of document metadata, the event stream, search and agent tools.
import type { DatabaseSync } from 'node:sqlite';
import { fields } from './intake.ts';
import { ensure, type Part } from './parse.ts';
import { visible, generic, live } from './reading.ts';
import { readingBatches } from './research-archive.ts';
import { tx, viewParts } from './storage.ts';

// Some sites put several rows of publication data before the article.
// Move only the preview window, keeping the original parts and citations.
function articleStart(parts: Part[]) {
  const byline =
    /^(?:published(?: on)?|last updated|author|by|team|topics|发布(?:时间|日期)?|作者|更新日期|分类|标签)(?:$|[：:]\s*.{0,42}$)/iu;
  const header = parts.findIndex((p, i) => i < 4 && byline.test(p.text.trim()));
  if (
    header < 0 ||
    parts.slice(0, header).some((p) => !p.text.startsWith('#') && /[。！？.!?]$/u.test(p.text.trim()))
  )
    return 0;
  const prose = parts.findIndex(
    (p, i) =>
      i > header &&
      !p.text.startsWith('#') &&
      !byline.test(p.text.trim()) &&
      (p.text.length >= 120 || /[。！？]|[.!?](?:\s|$)/u.test(p.text)),
  );
  return Math.max(0, prose);
}
const hasReading = (db: DatabaseSync) =>
  !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='desk_reading'").get();
const active = (db: DatabaseSync, id: unknown) => {
  ensure(
    typeof id === 'string' && /^[0-9a-f]{20}$/.test(id) && visible(db, id),
    '原件已移出资料库或无法查阅',
  );
  return id;
};
function noteOf(db: DatabaseSync, id: string) {
  const row = hasReading(db)
    ? db.prepare('SELECT note,quote,part,revision FROM desk_reading WHERE id=?').get(id)
    : null;
  return {
    text: String(row?.note ?? ''),
    quote: String(row?.quote ?? ''),
    part: Number(row?.part ?? 0),
    revision: Number(row?.revision ?? 0),
  };
}
export function readingDesk(db: DatabaseSync, input: unknown) {
  const { op } = fields(input, ['op', 'id', 'ids', 'text', 'quote', 'part', 'revision', 'later']);
  if (op === 'list') {
    fields(input, ['op']);
    const saved = hasReading(db)
      ? db
          .prepare(
            `SELECT id,later,desk_reading.note<>'' AS noted FROM desk_reading
      JOIN items USING(id) WHERE ${live} AND (later<>'' OR desk_reading.note<>'') ORDER BY later DESC`,
          )
          .all()
      : [];
    return {
      later: saved.filter((s) => s.later).map((s) => s.id),
      noted: saved.filter((s) => s.noted).map((s) => s.id),
      batches: readingBatches(db),
    };
  }
  if (op === 'previews') {
    const { ids } = fields(input, ['op', 'ids']);
    ensure(
      Array.isArray(ids) &&
        ids.length <= 8 &&
        ids.every((id) => typeof id === 'string' && /^[a-f0-9]{20}$/.test(id)),
      '每次最多预读 8 份原文',
    );
    const kind = db.prepare('SELECT kind,filename FROM items WHERE id=? AND ' + live);
    const headings = db.prepare(`SELECT n,substr(text,1,140) AS text FROM parts
      WHERE item=? AND (text GLOB '#*' OR (role='user' AND ?)) ORDER BY n LIMIT 15`);
    return [...new Set(ids)].flatMap((id) => {
      const row = kind.get(id);
      if (!row) return [];
      // Bound every page of the feed, even for very long conversations.
      const web = row.kind === 'web' && String(row.filename).endsWith('.md');
      const parts = viewParts(db, id, 1, web ? 20 : 6);
      const start = web ? articleStart(parts) : 0;
      const first = parts.slice(start, start + 5).map((p) => ({ ...p, text: p.text.slice(0, 760) }));
      const outline =
        row.kind === 'code'
          ? []
          : headings
              .all(id, Number(row.kind === 'conversation'))
              .map((h) => ({ part: Number(h.n), text: String(h.text) }))
              .filter((h) => row.kind === 'conversation' || /^#{1,6}\s/.test(h.text));
      return [
        {
          id,
          blocks: generic(first, String(row.kind)),
          outline,
          more: start > 0 || parts.length > 5 || first.some((p, i) => p.text !== parts[start + i].text),
        },
      ];
    });
  }
  if (op === 'read') {
    const { id } = fields(input, ['op', 'id']);
    return noteOf(db, active(db, id));
  }
  ensure(op === 'later' || op === 'note', '请选择阅读操作');
  return tx(db, () => {
    const params = fields(
      input,
      op === 'later' ? ['op', 'id', 'later'] : ['op', 'id', 'text', 'revision', 'quote', 'part'],
    );
    const id = active(db, params.id);
    db.exec(`CREATE TABLE IF NOT EXISTS desk_reading(
      id TEXT PRIMARY KEY, later TEXT NOT NULL DEFAULT '',note TEXT NOT NULL DEFAULT '',
      quote TEXT NOT NULL DEFAULT '',part INTEGER NOT NULL DEFAULT 0,revision INTEGER NOT NULL DEFAULT 0
    ) STRICT`);
    db.prepare('INSERT OR IGNORE INTO desk_reading(id) VALUES(?)').run(id);
    if (op === 'later') {
      ensure(typeof params.later === 'boolean', '请选择是否加入稍后读');
      db.prepare('UPDATE desk_reading SET later=? WHERE id=?').run(
        params.later ? new Date().toISOString() : '',
        id,
      );
      return { id, later: params.later };
    }
    const { revision, text, quote = '', part = 0 } = params;
    ensure(revision === noteOf(db, id).revision, '笔记已在其他窗口修改。请复制当前文字后重新打开。');
    ensure(typeof text === 'string' && text.length <= 4000 && !text.includes('\0'), '笔记最多 4000 字');
    ensure(
      typeof quote === 'string' &&
        quote.length <= 600 &&
        typeof part === 'number' &&
        Number.isSafeInteger(part) &&
        part >= 0,
      '请选择不超过 600 字的原句',
    );
    if (quote) {
      const clean = (s: string) => s.replace(/\s+/g, '');
      const parts = viewParts(db, id, part, 6);
      ensure(
        part > 0 &&
          parts[0]?.n === part &&
          clean(quote) &&
          clean(parts.map((p) => p.text).join('')).includes(clean(quote)),
        '选句与原文不符，请重新选择或移除引文。',
      );
    }
    const note = text.trim();
    db.prepare('UPDATE desk_reading SET note=?,quote=?,part=?,revision=revision+1 WHERE id=?').run(
      note,
      note ? quote : '',
      note && quote ? part : 0,
      id,
    );
    return noteOf(db, id);
  });
}
