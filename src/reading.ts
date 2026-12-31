import { projection, immutable, snapshot } from './read-model.ts';
import { tr, sourceLocation, sourceWarning, language } from './locale.ts';
import type { DatabaseSync } from 'node:sqlite';
import { hasSignal, lexical, originalScope, ranked, type Selection } from './lexical.ts';
import { compactAddress } from './knowledge.ts';
import { localData } from './local.ts';
import { sourceReview, sourceVersion, sourceHistory } from './projects.ts';
import { readingMeta, readingCopy } from './reading-copy.ts';
import { preview, previews, viewParts } from './storage.ts';
import { ensure, markdownLinks, type Part } from './parse.ts';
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
// A project page can open with YAML or a script before its actual heading.
// Never evaluate markup. Only skip an introductory block when a heading follows.
function pageHeading(rows: Record<string, unknown>[]) {
  const first = String(rows[0]?.text ?? '').trim();
  const preface = /^(?:---\r?\n|<(?:script|style)\b|<!--)/iu.test(first);
  const at = rows.slice(0, preface ? 4 : 1).findIndex((r) => /^#\s/u.test(String(r.text)));
  if (at < 0) return;
  const label = String(rows[at].text)
    .split('\n', 1)[0]
    .slice(1)
    .replace(/\s+(?:\{#[\w.-]+\}|#+)\s*$/u, '')
    .trim();
  if (label && label.length <= 180 && !/[<>\u0000-\u001f]/u.test(label)) return { at, label };
}

// A standalone heading or image can locate a section but rarely explains it.
// Keep mixed paragraphs (e.g. a callout followed by text) eligible.
export function markdownMarker(text: string) {
  return /^(?:#{1,6}\s+[^\n]+|!?\[[^\n]*\]\([^\n]*\)|:::[^\n]*|(?:\x60{3}|~{3})[\w.-]*|<\/?[\w-]+[^>\n]*>|<!--.*-->)$/u.test(
    text.trim(),
  );
}

// Link to a readable passage, skipping headings and system/tool turns.
// Explicit verbatim searches can still open every turn.
export function readingStart(db: DatabaseSync) {
  const eligible = db.prepare(
    "SELECT n,text,role,filename FROM parts JOIN items ON items.id=item WHERE item=? AND role NOT IN ('system','tool') ORDER BY n LIMIT 12",
  );
  return (id: string) => {
    const rows = eligible.all(id);
    const md = rows[0]?.role === 'author' && /\.(?:md|markdown|mdx)$/iu.test(String(rows[0].filename));
    const from = md ? (pageHeading(rows)?.at ?? 0) : 0;
    const body = rows.slice(from).filter((r) => !/^#{1,6}\s+[^\n]+$/.test(String(r.text)));
    const row =
      (md &&
        body.find(
          (r) =>
            !markdownMarker(String(r.text)) &&
            !/^(?:<(?:script|style|iframe|!--)|\x60{3}|---\r?\n)/iu.test(String(r.text).trim()),
        )) ||
      body[0] ||
      rows[from];
    return row ? Number(row.n) : undefined;
  };
}
// Pick positions in the eligible turns, not the raw transcript. Preserve
// the original passage numbers so every quote remains directly checkable.
export function sampleReader(db: DatabaseSync) {
  const select = db.prepare(`
    WITH eligible AS (
      SELECT n,row_number() OVER (ORDER BY n) AS pos,count(*) OVER () AS total
      FROM parts WHERE item=? AND n>=? AND role NOT IN ('system','tool') AND trim(text)<>''
    )
    SELECT n,role,substr(text,1,?) AS text FROM parts
    WHERE item=? AND n IN (SELECT n FROM eligible WHERE pos IN (1,total/2+1,total) OR n=?) ORDER BY n`);
  return (id: string, size: number, start = 1, pin = 0) =>
    select
      .all(id, start, size, id, pin)
      .map((p) => ({ n: Number(p.n), role: String(p.role), text: String(p.text) }));
}

// Compare two already authorized originals by verbatim turn and role.
// Pair repeated paragraphs in order. Inserting an introduction must not
// make every subsequent paragraph look changed. No normalized text or
// summary is stored, and order alone is reported separately.
export function passageDelta(
  db: DatabaseSync,
  current: string,
  prior: string,
  onMatch?: (before: number, now: number) => void,
) {
  const select = db.prepare(
    "SELECT n,role,text FROM parts WHERE item=? AND role NOT IN ('system','tool') ORDER BY n",
  );
  const remaining = new Map<string, number[]>();
  const added: number[] = [];
  let last = 0,
    reordered = false,
    shared = 0;
  for (const row of select.iterate(prior)) {
    const key = row.role + '\0' + row.text;
    const ns = remaining.get(key) ?? [];
    ns.push(Number(row.n));
    remaining.set(key, ns);
  }
  for (const ns of remaining.values()) ns.reverse();
  for (const row of select.iterate(current)) {
    const before = remaining.get(row.role + '\0' + row.text)?.pop();
    if (before === undefined) {
      added.push(Number(row.n));
      continue;
    }
    onMatch?.(before, Number(row.n));
    if (before < last) reordered = true;
    last = before;
    shared++;
  }
  const removed = [...remaining.values()].flat().sort((a, b) => a - b);
  return { added, removed, shared, reordered };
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
// A file name or a nearby structural folder is a caution about use,
// not a judgment about the text. Never inspect an absolute host path.
export function templateHint(path: string): 'filename' | 'folder' | undefined {
  const dirs = path.split('/');
  const stem = dirs.pop()!.replace(/\.[^.]+$/, '');
  if (/(?:模板|范本|(?:^|[. _-])template)(?:[. _-]v?\d+)?$/iu.test(stem)) return 'filename';
  const folder = dirs.at(-1) || '';
  const container = /^(?:templates?|模板(?:库)?|范本)$/iu;
  if (container.test(folder)) return 'folder';
  // Allow one level for a template family. Output and task directories
  // begin a different context even if a template tree contains them.
  if (
    container.test(dirs.at(-2) || '') &&
    !/^(?:outputs?|exports?|deliver(?:y|ies)|records?|runs?|examples?|demos?|projects?|channels?|tasks?|final|episodes?|ep[-_ ]?\d+|成稿|实例|示例|发布|输出|交付|任务|项目|频道|第.{1,7}[期集])(?:$|[ _.-])/iu.test(
      folder,
    )
  )
    return 'folder';
}

// Inspect a bounded opening of linked Markdown only. The cues are for
// navigation and caution. Neither markup nor metadata is interpreted as an instruction.
function blankForm(body: string) {
  let blanks = 0;
  const labels = new Set<string>();
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*(?:\x60{3}|~{3}|<!--|<script\b|<style\b)/i.test(line)) break;
    if (/^(?: {4}|\t|>)/.test(line) || !/[:：|]/.test(line)) continue;
    const plain = line.replace(/\x60[^\x60]*\x60|https?:\/\/\S+/gu, '');
    blanks += plain.match(/(?<=[:：\s|])_{4,}(?![\p{L}\p{N}_])/gu)?.length ?? 0;
    for (const m of plain.matchAll(
      /(?:[:：|])\s*\{([\p{L}][\p{L}\p{N} _-]{0,23})\}(?=\s*(?:[|,，;；]|$))/gu,
    ))
      labels.add(m[1]);
    if (blanks >= 3 || labels.size >= 3) return true;
  }
  return false;
}
export function instructionFile(path: string) {
  return /^(?:agents?|claude|skill)\.md$/iu.test(path.split('/').at(-1)!);
}
type SourceHints = {
  heading?: string;
  templateHint?: 'filename' | 'folder' | 'fields';
  descriptor?: true;
};
export function sourceHints(db: DatabaseSync) {
  const opening = db.prepare(
    "SELECT substr(text,1,480) AS text FROM parts WHERE item=? AND n<=4 AND role='author' ORDER BY n",
  );
  return (id: string, filename: string, path?: string): SourceHints => {
    const hint = templateHint(path || filename);
    if (!path || !/\.(?:md|markdown|mdx)$/iu.test(path)) return { templateHint: hint };
    const rows = opening.all(id);
    const heading = pageHeading(rows)?.label;
    if (hint || instructionFile(path)) return { heading, templateHint: hint };
    const text = rows.map((r) => r.text).join('\n\n');
    const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(text);
    const descriptor =
      !!header &&
      /^name:[ \t]+[a-z][a-z0-9-]{1,63}[ \t]*$/mu.test(header[1]) &&
      /^description:[ \t]+\S/mu.test(header[1]);
    if (blankForm(text.slice(header?.[0].length ?? 0))) return { heading, templateHint: 'fields' };
    return { heading, ...(descriptor ? { descriptor: true } : {}) };
  };
}

// Resolve both sides under the same project and binding, before reading
// any passage. Do not advertise a hidden, withdrawn or unrelated earlier id.
export function priorEdition(db: DatabaseSync, { versions, earlier } = sourceHistory(db)) {
  const available = db.prepare('SELECT 1 FROM items WHERE id=? AND ' + live);
  return (id: string) => {
    const now = versions.get(id);
    if (!now || now.superseded) return;
    const old = earlier.get(now.projectVersion);
    if (!old) return;
    const prior = versions.get(old.id);
    if (prior?.superseded && prior.projectVersion === now.projectVersion && available.get(old.id))
      return { ...old, projectVersion: now.projectVersion };
  };
}

type ChangeRequest = { sourceVersion?: unknown; priorVersion?: unknown; part?: unknown };
export function compareEditions(db: DatabaseSync, id: string, request: ChangeRequest, project?: string) {
  return snapshot(db, () => {
    const missing = '无法对照这两个版本，请刷新后重试。';
    const old = priorEdition(db, sourceHistory(db, project))(id);
    ensure(old && visible(db, id), missing);
    const projectVersion = old.projectVersion;
    const info = db.prepare(
      'SELECT created,(SELECT max(revision) FROM drafts WHERE item=i.id) AS revision FROM items i WHERE id=?',
    );
    function metadata(id: string, captured: string, historical: boolean) {
      const r = info.get(id)!;
      const item = { id, created: String(r.created), revision: Number(r.revision) };
      return {
        id,
        revision: item.revision,
        sourceVersion: sourceVersion({ ...item, projectVersion }),
        captured,
        historical,
      };
    }
    const current = metadata(id, old.at, false);
    const previous = metadata(old.id, old.before, true);
    const start = request.part ?? 1;
    ensure(
      typeof start === 'number' &&
        Number.isSafeInteger(start) &&
        start >= 1 &&
        request.sourceVersion === current.sourceVersion &&
        ((start === 1 && request.priorVersion === undefined) ||
          request.priorVersion === previous.sourceVersion),
      missing,
    );
    const { added, removed, shared, reordered } = passageDelta(db, id, old.id);
    const total = Math.max(added.length, removed.length);
    ensure(start === 1 || start <= total, missing);
    const limit = 4;
    const page = (doc: typeof current, parts: number[]) => ({
      ...doc,
      total: parts.length,
      passages: parts.slice(start - 1, start - 1 + limit).map((part) => {
        const { role, text } = viewParts(db, doc.id, part, 1)[0];
        return { part, role, text };
      }),
    });
    return {
      navigationOnly: true,
      shared,
      reordered,
      part: start,
      current: page(current, added),
      previous: page(previous, removed),
      next: start + limit <= total ? start + limit : undefined,
    };
  });
}

function cards(db: DatabaseSync, labels: Labels) {
  const previous = priorEdition(db);
  const review = sourceReview(db);
  // Markdown imports often supply only "README" or the slug. Use the first
  // real heading for display, keeping citation titles and bytes intact.
  const read = sourceHints(db);
  return (item: ReturnType<typeof preview>, copy: ReturnType<typeof readingMeta>) => {
    const card = { ...cardData(item, labels, copy), ...review(item) };
    const {
      heading: label,
      templateHint: hint,
      descriptor,
    } = read(card.id, card.filename, card.clipping ? undefined : card.linked?.path);
    const heading =
      !labels[card.id]?.title && card.title === card.filename.replace(/\.[^.]+$/, '') && label;
    if (heading) card.label = heading;
    return {
      ...card,
      ...(descriptor ? { descriptor } : {}),
      ...(heading ? { fromHeading: true as const } : {}),
      ...(hint ? { templateHint: hint } : {}),
      sourceVersion: sourceVersion(card),
      ...(previous(card.id) ? { hasPrevious: true as const } : {}),
    };
  };
}
export type Card = ReturnType<typeof catalogue>[number];

// Comparisons never span projects or pull in material outside the request.
export function comparisonGroup(d: Card, topic?: string) {
  if (d.superseded || d.templateHint || (d.kind !== 'document' && d.kind !== 'web')) return;
  if (d.linked) return 'project/' + d.linked.project;
  const path = topic ?? d.topics[0];
  if (path) return 'topic/' + path;
}

// Resolve only the current project's own Markdown. Consumers decide which
// of the referenced paths are in scope. Never read a path from the document.
export const linkWindow = 96;
export function projectLinks(db: DatabaseSync, doc: Card) {
  if (
    !doc.linked ||
    doc.superseded ||
    doc.kind !== 'document' ||
    !/\.(md|mdx|markdown)$/iu.test(doc.linked.path)
  )
    return [];
  const parts = viewParts(db, doc.id, 1, linkWindow).filter((p) => p.role === 'author');
  return markdownLinks(doc.linked.path, parts);
}
export function catalogue(db: DatabaseSync, labels: Labels) {
  const card = cards(db, labels);
  const list = db.prepare('SELECT id FROM items WHERE ' + live + ' ORDER BY created DESC,id').all();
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
    .map((r) => card(load(String(r.id)), copies.get(String(r.id))))
    .sort((a, b) => b.published.localeCompare(a.published));
}
// Share only the ordinary read model. Scope, navigation, review permissions
// and personal items are resolved separately for each reader.
const directory = projection((db, labels: Labels, _language: string) => immutable(catalogue(db, labels)));
export function sourceDirectory(db: DatabaseSync, dir: string) {
  return directory(db, displayNames(dir), language());
}
// A file restored after replacement may have the same id and revision.
// Match the project head assignment as well, without exposing a missing id.
export function selectedSources(docs: readonly Card[], versions: readonly string[], project?: string) {
  const wanted = new Set(versions);
  const selected = docs.filter(
    (d) => !d.superseded && (!project || d.linked?.project === project) && wanted.has(d.sourceVersion),
  );
  if (selected.length === versions.length) return selected;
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
  const item = preview(db, id);
  const card = cards(db, names)(item, item.clipping ? readingMeta(db, id) : undefined),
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

// The shelf and the assistant read the same originals. An owner-only reading
// is joined separately by the desk and is never part of this search.
export function findPassages(db: DatabaseSync, query: string, selection: Selection = {}) {
  const text = query.trim();
  const prefix = text.slice(0, 160);
  const q = text.length > 160 ? (compactAddress(text, 160) ?? prefix) : prefix;
  if (!q) return [];
  const hits = lexical(db, q, originalScope(db, prefix, { originals: true, ...selection }), {
    perItem: 4,
    limit: 120,
  });
  return ranked(hits)
    .filter((h) => hasSignal(h.coverage))
    .slice(0, 120)
    .map(({ item, n, text }) => ({ id: item, n, text: text! }));
}
