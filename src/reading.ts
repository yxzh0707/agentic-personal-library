import { tr, sourceLocation, sourceWarning } from './locale.ts';
import type { DatabaseSync } from 'node:sqlite';
import { codeFilter } from './knowledge.ts';
import { localData } from './local.ts';
import { projectRows, projectState, webVersions, type Head } from './projects.ts';
import { readingMeta, readingCopy } from './reading-copy.ts';
import { preview, previews, viewParts } from './storage.ts';
import type { Part } from './parse.ts';
import type { Snapshot } from './x.ts';

export const live = "status IN ('pending','approved','source')";
type Labels = Record<string, { title: string; focus?: 'left' | 'right' }>;
export function displayNames(dir: string): Labels {
  const names = localData<Record<string, unknown>>(dir, 'display-names') ?? {};
  const result: Labels = {};
  for (const [id, value] of Object.entries(names)) {
    const { title, focus } =
      typeof value === 'string'
        ? { title: value, focus: undefined }
        : ((value ?? {}) as { title?: unknown; focus?: unknown });
    if (!/^[a-f0-9]{20}$/.test(id) || typeof title !== 'string' || !title.trim() || title.length > 160)
      continue;
    result[id] = {
      title: title.trim(),
      focus: focus === 'left' || focus === 'right' ? focus : undefined,
    };
  }
  return result;
}
export function external(value: unknown) {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value)) return '';
  try {
    const u = new URL(value);
    return !u.username && !u.password && ['http:', 'https:'].includes(u.protocol) ? u.href : '';
  } catch {
    return '';
  }
}
// Link to a readable passage, skipping headings and system/tool turns.
// Explicit verbatim searches can still open every turn.
export function readingStart(db: DatabaseSync) {
  const eligible = db.prepare(
    "SELECT n,text FROM parts WHERE item=? AND role NOT IN ('system','tool') ORDER BY n LIMIT 8",
  );
  return (id: string) => {
    const rows = eligible.all(id);
    const row = rows.find((r) => !/^#{1,6}\s+[^\n]+$/.test(String(r.text))) ?? rows[0];
    return row ? Number(row.n) : undefined;
  };
}
export function visible(db: DatabaseSync, id: string) {
  return !!db.prepare('SELECT 1 FROM items WHERE ' + live + ' AND id=?').get(id);
}
function cardData(p: ReturnType<typeof preview>, names: Labels, reading: ReturnType<typeof readingMeta>) {
  const { id } = p;
  const { summary, brief, tags, practice } = p.content;
  const assets = (p.assets ?? []).map((x) => {
    const kind = x.name.startsWith('screenshot.')
      ? 'shot'
      : x.name.startsWith('cover.')
        ? 'cover'
        : x.name.endsWith('.mp4')
          ? 'video'
          : 'image';
    return { kind, n: x.number, name: x.name, size: x.size };
  });
  return {
    id,
    title: p.title,
    label: names[id]?.title || p.clipping?.label || p.title,
    coverFocus: names[id]?.focus,
    kind: p.kind,
    status: p.status,
    reviewState: p.reviewState,
    parked: p.parked,
    author: p.page?.author ?? p.video?.creator ?? p.source?.author ?? p.clipping?.author ?? '',
    page: p.page,
    clipping: p.clipping,
    reading,
    video: p.video,
    handle: p.source?.handle ?? '',
    created: p.created,
    published: p.clipping
      ? p.clipping.published
        ? p.clipping.published + 'T12:00:00'
        : ''
      : p.video
        ? p.video.published + 'T12:00:00'
        : p.page?.published
          ? p.page.published + 'T12:00:00'
          : p.source?.published || p.created,
    href: external(p.url),
    assets,
    topics: p.status === 'approved' ? p.filed.map(String) : p.content.topics,
    summary,
    brief,
    practice,
    tags,
    note: p.note,
    citations: p.citations.map((c) => ({
      part: c.part,
      quote: c.quote,
      role: c.role,
      kind: c.kind,
      location: sourceLocation(c.location),
      time: c.time,
    })),
    revision: p.revision,
    parts: p.parts,
    filename: p.filename,
    source: p.source,
    warnings: reading
      ? p.warnings.map((w) =>
          w.startsWith('仅收录网页选摘')
            ? tr('本机留有网页文字副本，供核对上下文。审核和检索范围限于选摘。')
            : sourceWarning(w),
        )
      : p.warnings.map(sourceWarning),
  };
}
export function catalogue(db: DatabaseSync, labels: Labels) {
  const heads = new Map<string, Map<string, Head>>();
  const { versions } = webVersions(db);
  function binding(project: string, path: string, id: string) {
    if (!heads.has(project)) heads.set(project, projectState(db, project).heads);
    const head = heads.get(project)!.get(path);
    return {
      linked: { project, path },
      projectVersion: head?.seq,
      ...(head?.id !== id ? { superseded: true as const } : {}),
    };
  }
  const list = db
    .prepare(
      `SELECT id,p.project,p.path FROM items LEFT JOIN (${projectRows}) p ON p.item=id WHERE ${live} ORDER BY created DESC,id`,
    )
    .all();
  const load = previews(
    db,
    list.map((r) => String(r.id)),
  );
  const copies = new Map(
    db
      .prepare("SELECT item,data FROM events WHERE action='reading-copy'")
      .all()
      .map((r) => [String(r.item), JSON.parse(String(r.data)) as ReturnType<typeof readingMeta>]),
  );
  return list
    .map((r) => ({
      ...cardData(load(String(r.id)), labels, copies.get(String(r.id))),
      ...versions.get(String(r.id)),
      ...(r.project ? binding(String(r.project), String(r.path), String(r.id)) : {}),
    }))
    .sort((a, b) => b.published.localeCompare(a.published));
}
type Run = { start: number; end: number; kind: 'bold' | 'italic' | 'link'; href?: string };
type Block = {
  kind: string;
  text: string;
  positions: { n: number; start: number; end: number }[];
  runs: Run[];
  media?: number;
  width?: number;
  height?: number;
  role?: string;
  time?: string;
  location?: string;
  missing?: boolean;
  before?: string;
};
function block(kind: string, text: string): Block {
  return { kind, text, positions: [], runs: [] };
}
export function generic(parts: Part[], kind: string) {
  return parts.map((p) => {
    const b = block('paragraph', p.text);
    b.positions.push({ n: p.n, start: 0, end: p.text.length });
    b.role = p.role;
    b.time = p.time;
    b.location = sourceLocation(p.at);
    if (kind === 'code') b.kind = 'code';
    else if (kind === 'conversation' || kind === 'memory') b.kind = 'turn';
    else if (/^#{1,6} /.test(p.text)) b.kind = 'header-two';
    return b;
  });
}
// X uses Draft.js entity keys, not array positions. Reattach each original
// paragraph to its searchable part(s), keeping the original spaces and formatting.
function xBlocks(s: Snapshot, parts: Part[], assets: ReturnType<typeof cardData>['assets']) {
  const art = s.article;
  const entities = new Map((art.content.entityMap ?? []).map((e) => [String(e.key), e.value]));
  const media = new Map(
    (art.media_entities ?? []).map((m, i) => {
      const n = assets.find((a) => a.name.startsWith('media-' + (i + 1) + '.'))?.n;
      const info = m.media_info as
        { original_img_width?: number; original_img_height?: number } | undefined;
      const w = info?.original_img_width,
        h = info?.original_img_height;
      const sized =
        w && h && Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0 && w <= 32768 && h <= 32768;
      return [m.media_id, { media: n, ...(sized ? { width: w, height: h } : {}) }];
    }),
  );
  const positions = new Map<number, Part[]>();
  for (const part of parts) {
    const n = Number(part.at.match(/区块 (\d+)/)?.[1]);
    if (!positions.has(n)) positions.set(n, []);
    positions.get(n)!.push(part);
  }
  const out: Block[] = [];
  for (const [i, raw] of art.content.blocks.entries()) {
    const b = block(raw.type, raw.text);
    const embedded: Block[] = [];
    type Range = { offset: number; length: number };
    const runs = (raw as { inlineStyleRanges?: (Range & { style: string })[] }).inlineStyleRanges ?? [];
    const run = (r: Range, kind: Run['kind'], href?: string) => {
      if (
        Number.isInteger(r.offset) &&
        Number.isInteger(r.length) &&
        r.offset >= 0 &&
        r.length > 0 &&
        r.offset + r.length <= b.text.length
      )
        b.runs.push({ kind, start: r.offset, end: r.offset + r.length, href });
    };
    for (const r of runs) {
      const style = String(r.style).toLowerCase();
      if (style === 'bold' || style === 'italic') run(r, style);
    }
    for (const r of raw.entityRanges ?? []) {
      const entity = entities.get(String(r.key));
      if (entity?.type === 'MEDIA') {
        for (const m of entity.data?.mediaItems ?? []) {
          const item = media.get(m.mediaId);
          embedded.push({ ...block('media', ''), ...item, missing: !item?.media });
        }
      } else if (entity?.type === 'MARKDOWN' && entity.data?.markdown) {
        embedded.push(block('code', entity.data.markdown));
      } else if (entity?.type === 'LINK') {
        const href = external(entity.data?.url);
        if (href) run(r as typeof r & Range, 'link', href);
      }
    }
    const group = b.text.trim() ? [b, ...embedded] : embedded;
    let j = 0,
      cursor = 0;
    for (const p of positions.get(i + 1) ?? []) {
      while (j < group.length) {
        const g = group[j],
          start = g.text.indexOf(p.text, cursor);
        if (start >= 0) {
          cursor = start + p.text.length;
          g.positions.push({ n: p.n, start, end: cursor });
          break;
        }
        j++;
        cursor = 0;
      }
      if (j === group.length) return generic(parts, 'web');
    }
    out.push(...group);
  }
  if (out.reduce((n, b) => n + b.positions.length, 0) !== parts.length) return generic(parts, 'web');
  return out;
}

export function documentData(db: DatabaseSync, id: string, names: Labels) {
  const linked = db.prepare(`SELECT project,path FROM (${projectRows}) WHERE item=?`).get(id) as
    { project: string; path: string } | undefined;
  const item = preview(db, id);
  const card = { ...cardData(item, names, item.clipping ? readingMeta(db, id) : undefined), linked },
    parts = viewParts(db, id);
  let blocks: Block[];
  if (card.source && !('textType' in card.source)) {
    const raw = db
      .prepare('SELECT bytes FROM blobs JOIN items ON items.sha=blobs.sha WHERE items.id=?')
      .get(id)!;
    const s = JSON.parse(Buffer.from(raw.bytes as Uint8Array).toString('utf8')) as Snapshot;
    blocks = xBlocks(s, parts, card.assets);
  } else blocks = generic(parts, card.kind);
  // Retrieval trims whitespace at chunk boundaries. Recover just those gaps
  // for multi-part diagrams, without changing quotes, part IDs or the index.
  if (
    blocks.length > 1 &&
    card.kind !== 'code' &&
    /\.(?:md|mdx|markdown|txt|mermaid|mmd)$/i.test(card.filename) &&
    (blocks.some((b) => /(?:`{3,}|~{3,})[ \t]*mermaid/i.test(b.text)) ||
      /^(?:graph |flowchart |[a-z]+Diagram\b|gantt\b|pie\b|journey\b|timeline\b)/i.test(blocks[0].text))
  ) {
    const row = db
      .prepare('SELECT bytes FROM blobs JOIN items ON items.sha=blobs.sha WHERE items.id=?')
      .get(id)!;
    const raw = Buffer.from(row.bytes as Uint8Array)
      .toString('utf8')
      .replace(/\r\n?/g, '\n');
    let at = 0;
    for (const b of blocks) {
      const from = at;
      while (at < raw.length && /\s/.test(raw[at])) at++;
      if (!raw.startsWith(b.text, at)) break;
      if (from && at - from <= 1024) b.before = raw.slice(from, at);
      at += b.text.length;
    }
  }
  const text = blocks.map((b) => b.text).join('\n');
  const han = (text.match(/\p{Script=Han}/gu) ?? []).length;
  const words = (text.replace(/\p{Script=Han}/gu, ' ').match(/[\p{L}\p{N}][\p{L}\p{N}’'-]*/gu) ?? [])
    .length;
  const reading = card.reading ? readingCopy(db, id) : undefined;
  if (reading) {
    const raw = reading.map((r) => r.text).join(' ');
    return {
      card,
      blocks,
      reading,
      minutes: Math.max(
        1,
        Math.round((raw.match(/[\u4e00-\u9fff]/gu)?.length || 0) / 380 + raw.split(/\s+/u).length / 230),
      ),
    };
  }
  return { card, blocks, minutes: Math.max(1, Math.round(han / 380 + words / 230)) };
}

// The desk explicitly includes pending previews. This never touches the formal
// full-text index or vectors and is not an answer endpoint for the agent.
export function findPassages(db: DatabaseSync, query: string) {
  const q = query.trim().slice(0, 160);
  if (!q) return [];
  const code = codeFilter(q);
  if (code) {
    const counts = new Map<string, number>();
    const hits = [];
    // Check the boundary before the result cap. Even a long table full of
    // neighbouring numbers must not hide the matching row.
    const rows = db.prepare(
      'SELECT p.item AS id,p.n,p.text FROM parts p JOIN items i ON p.item=i.id WHERE i.' +
        live +
        ' AND instr(lower(p.text),lower(?))>0 ORDER BY i.created DESC,id,n',
    );
    for (const row of rows.iterate(q)) {
      const id = String(row.id),
        n = counts.get(id) ?? 0;
      if (n >= 4 || !code(String(row.text))) continue;
      counts.set(id, n + 1);
      hits.push(row);
      if (hits.length === 120) break;
    }
    return hits;
  }
  // A long article with many hits must not crowd other sources out of the preview.
  return db
    .prepare(
      'SELECT id,n,text FROM (SELECT p.item AS id,p.n,p.text,i.created,' +
        'row_number() OVER (PARTITION BY p.item ORDER BY p.n) AS hit FROM parts p JOIN items i ON p.item=i.id WHERE i.' +
        live +
        ' AND instr(lower(p.text),lower(?))>0) WHERE hit<=4 ORDER BY created DESC,id,n LIMIT 120',
    )
    .all(q);
}
