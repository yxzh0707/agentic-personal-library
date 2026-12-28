import { tr } from './locale.ts';
import {
  guardPassages,
  guardReading,
  readingKey,
  readingRow,
  readingLabel,
  readingPolicy,
  readingRemoved,
  hasMarks,
} from './personal.ts';
import { DatabaseSync } from 'node:sqlite';
import { lstatSync, existsSync, mkdirSync, readdirSync, realpathSync, chmodSync } from 'node:fs';
import { resolve, join, basename, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensure, parse, validText, type Kind, type Part } from './parse.ts';
import { parseXText } from './twitter.ts';
import { parseArticle, mediaList, fileType, type Snapshot, type Asset, type Clue } from './x.ts';
import {
  checkDraft,
  digest,
  firstDraft,
  filingGuide,
  searchable,
  topicLabels,
  type Draft,
  type Entry,
} from './knowledge.ts';
import { groupPlans } from './semantic.ts';
import {
  verifyReviewedSources,
  approvalEvents,
  currentAt,
  sourceVersions,
  legacyNote,
  legacyProject,
  projectLink,
  projectRows,
  projectState,
} from './projects.ts';
import { parseVideo } from './video.ts';
import { parseClipping } from './clipping.ts';

export const project = fileURLToPath(new URL('../', import.meta.url));
export const home = () => resolve(process.env.LIBRARY_HOME || join(project, 'vault'));
const appId = 0x504c3031;

const schema = [
  'CREATE TABLE IF NOT EXISTS blobs (sha TEXT PRIMARY KEY, bytes BLOB NOT NULL) STRICT',
  "CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, sha TEXT NOT NULL REFERENCES blobs, filename TEXT NOT NULL, title TEXT NOT NULL, kind TEXT NOT NULL, url TEXT NOT NULL, note TEXT NOT NULL, warnings TEXT NOT NULL, created TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','approved','source','rejected','withdrawn'))) STRICT",
  'CREATE TABLE IF NOT EXISTS parts (item TEXT REFERENCES items, n INTEGER, role TEXT NOT NULL, location TEXT NOT NULL, time TEXT, text TEXT NOT NULL, PRIMARY KEY(item,n)) STRICT',
  'CREATE TABLE IF NOT EXISTS drafts (item TEXT REFERENCES items, revision INTEGER NOT NULL, token TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(item,revision)) STRICT',
  'CREATE TABLE IF NOT EXISTS topics (item TEXT REFERENCES items, path TEXT NOT NULL, origin TEXT NOT NULL, PRIMARY KEY(item,path)) STRICT',
  'CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY, time TEXT NOT NULL, item TEXT, action TEXT NOT NULL, data TEXT NOT NULL) STRICT',
  'CREATE TABLE IF NOT EXISTS stances (item TEXT REFERENCES items, claim INTEGER NOT NULL, scope TEXT NOT NULL, status TEXT NOT NULL, PRIMARY KEY(item,claim,scope)) STRICT',
  "CREATE VIRTUAL TABLE IF NOT EXISTS idx USING fts5(item UNINDEXED,n UNINDEXED,title,text,tokenize='unicode61')",
  'CREATE TABLE IF NOT EXISTS vectors (item TEXT NOT NULL,n INTEGER NOT NULL,model TEXT NOT NULL,v BLOB NOT NULL,PRIMARY KEY(item,n,model),FOREIGN KEY(item,n) REFERENCES parts(item,n)) STRICT',
  'CREATE INDEX IF NOT EXISTS items_by_status ON items(status)',
].join(';\n');

// A rehearsal has its own SQLite connection and never resolves LIBRARY_HOME.
export function memoryVault() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON; PRAGMA temp_store=MEMORY; PRAGMA trusted_schema=OFF;' + schema);
  return db;
}

export function openVault(dir: string, init = false, readOnly = false) {
  ensure(!(readOnly && init), '只读模式不允许初始化');
  if (!existsSync(dir)) {
    ensure(init, '没有初始化资料库。请在项目目录运行 ./library init');
    mkdirSync(dir, { mode: 0o700, recursive: true });
  }
  const info = lstatSync(dir);
  ensure(info.isDirectory() && !info.isSymbolicLink(), '资料库必须是独立目录');
  ensure(
    info.uid === process.getuid?.() && (info.mode & 0o077) === 0,
    '资料库必须是当前用户独有的 0700 目录',
  );
  const root = realpathSync(dir);
  const file = join(root, 'library.sqlite');
  const fresh = !existsSync(file);
  if (fresh) ensure(init && readdirSync(dir).length === 0, '仅允许在全新空目录初始化，不会迁移其他库');
  for (const name of [
    'library.sqlite',
    'library.sqlite-wal',
    'library.sqlite-shm',
    'library.sqlite-journal',
  ]) {
    const path = join(root, name);
    try {
      const st = lstatSync(path);
      ensure(st.isFile() && st.nlink === 1, '不接受链接或特殊数据库文件');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
  }
  const db = new DatabaseSync(file, { timeout: 4000, readOnly });
  try {
    db.exec('PRAGMA foreign_keys=ON; PRAGMA temp_store=MEMORY; PRAGMA trusted_schema=OFF');
    if (fresh) {
      chmodSync(file, 0o600);
      tx(db, () => db.exec(schema + '; PRAGMA application_id=' + appId + '; PRAGMA user_version=1;'));
    }
    ensure(
      db.prepare('PRAGMA application_id').get()?.application_id === appId &&
        db.prepare('PRAGMA user_version').get()?.user_version === 1,
      '不兼容的数据库，拒绝使用。',
    );
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}

export function tx<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const data = fn();
    db.exec('COMMIT');
    return data;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
export function writeEvent(
  db: DatabaseSync,
  item: string | null,
  action: string,
  data: unknown,
  at = new Date().toISOString(),
) {
  db.prepare('INSERT INTO events(time,item,action,data) VALUES(?,?,?,?)').run(
    at,
    item,
    action,
    JSON.stringify(data),
  );
}

export type Item = {
  id: string;
  title: string;
  filename: string;
  kind: Kind;
  sha: string;
  url: string;
  note: string;
  warnings: string;
  status: string;
  created: string;
};
export function getItem(db: DatabaseSync, id: string) {
  const item = db.prepare('SELECT * FROM items WHERE id=?').get(id) as Item | undefined;
  ensure(item, '找不到该资料');
  return item;
}
export function viewParts(db: DatabaseSync, id: string, from = 1, count = 50000): Part[] {
  return db
    .prepare('SELECT n,location AS at,role,time,text FROM parts WHERE item=? AND n>=? ORDER BY n LIMIT ?')
    .all(id, from, count) as Part[];
}
// Park only the generated commentary. A new review token invalidates open
// approval dialogs while the source revision used by other works stays intact.
// Prepare one bounded metadata projection for a directory or a single item.
// Do not read blobs, passage text or other projects' events to build the cards.
const members = ' IN (SELECT value FROM json_each(?))';
function latestDrafts(db: DatabaseSync, ids: string[]) {
  const selected = JSON.stringify(ids);
  const rows = db
    .prepare(
      `WITH choices AS (
    SELECT item, json_extract(data,'$.revision') AS rev, max(seq) AS seq
    FROM events WHERE action IN ('draft-park','draft-resume')
      AND item${members} GROUP BY item,rev
  )
  SELECT d.item,d.revision,d.token,d.data,first.data AS initial,
    CASE e.action WHEN 'draft-park' THEN -c.seq ELSE c.seq END AS choice
  FROM drafts d JOIN drafts first ON first.item=d.item AND first.revision=1
  LEFT JOIN choices c ON c.item=d.item AND c.rev=d.revision
  LEFT JOIN events e ON e.seq=c.seq
  WHERE d.item${members} AND d.revision=(SELECT max(revision) FROM drafts WHERE item=d.item)`,
    )
    .all(selected, selected);
  const byId = new Map(rows.map((r) => [String(r.item), r]));
  return (id: string, originalOnly = false) => {
    const row = byId.get(id);
    ensure(row, '找不到提案');
    const parked = Number(row.choice) < 0;
    const actual = JSON.parse(String(row.data)) as Draft;
    // Keeping only the original must not detach it from its intake folder
    // or publish a later reclassification proposed by a model.
    const content: Draft = originalOnly
      ? { brief: '', summary: '', tags: [], claims: [], topics: JSON.parse(String(row.initial)).topics }
      : parked
        ? { ...JSON.parse(String(row.initial)), topics: actual.topics }
        : actual;
    return {
      revision: row.revision as number,
      token: row.choice ? digest(JSON.stringify([row.token, row.choice])).slice(0, 20) : String(row.token),
      parked,
      raw:
        parked ||
        (row.data === row.initial && !content.summary && !content.claims.length && !content.practice),
      content,
    };
  };
}
export function draft(db: DatabaseSync, id: string) {
  return latestDrafts(db, [id])(id);
}
type Origin = {
  page?: { author: string; accessed: string; published?: string };
  source?: ReturnType<typeof parseArticle>['info'] | ReturnType<typeof parseXText>['info'];
  video?: ReturnType<typeof parseVideo>['info'];
  clipping?: ReturnType<typeof parseClipping>['info'];
};
export function origin(db: DatabaseSync, id: string): Origin {
  const row = db
    .prepare(
      "SELECT action,data FROM events WHERE item=? AND action IN ('download','video','clipping','web-page') ORDER BY seq LIMIT 1",
    )
    .get(id);
  return originOf(row);
}
function originOf(row: Record<string, unknown> | undefined): Origin {
  if (!row) return {};
  const data = JSON.parse(String(row.data));
  if (row.action === 'web-page') return { page: data };
  if (row.action === 'download') return { source: data };
  if (row.action === 'video') return { video: data };
  return { clipping: data };
}
// No directory aliases, owner notes, or dates inferred from import time.
export function provenance({ source, video, clipping, page }: Origin) {
  return {
    author:
      page?.author || clipping?.author || video?.creator || source?.author || source?.handle || undefined,
    published: page?.published || clipping?.published || video?.published || source?.published || undefined,
    accessed: page?.accessed || clipping?.accessed,
    extent: page
      ? 'article-text'
      : clipping
        ? 'web-excerpts'
        : video
          ? 'video-excerpts'
          : source
            ? 'textType' in source && source.textType === 'post'
              ? 'post-text'
              : 'article-text'
            : undefined,
  };
}
// A first-lines preview is part of intake. The older on-disk "pending" state
// includes both that preview and later proposals that actually merit review.
export function pendingItems(db: DatabaseSync) {
  const list = db
    .prepare("SELECT id,title,kind,created,status FROM items WHERE status='pending' ORDER BY created,id")
    .all();
  const current = latestDrafts(
    db,
    list.map((r) => String(r.id)),
  );
  return list.map((r) => ({
    id: String(r.id),
    title: String(r.title),
    kind: String(r.kind),
    created: String(r.created),
    status: 'pending',
    reviewState: current(String(r.id)).raw ? 'raw' : 'pending',
  }));
}
export function preview(db: DatabaseSync, id: string) {
  return previews(db, [id])(id);
}
export function previews(db: DatabaseSync, ids: string[]) {
  const selected = JSON.stringify(ids);
  const items = new Map(
    (db.prepare('SELECT * FROM items WHERE id' + members).all(selected) as Item[]).map((i) => [i.id, i]),
  );
  const latest = latestDrafts(db, ids);
  const counts = new Map(
    db
      .prepare('SELECT item,count(*) AS n FROM parts WHERE item' + members + ' GROUP BY item')
      .all(selected)
      .map((r) => [String(r.item), Number(r.n)]),
  );
  const location = db.prepare('SELECT n,role,location,time FROM parts WHERE item=? AND n=?');
  const events = Map.groupBy(
    db
      .prepare(
        `SELECT item,action,data FROM events WHERE item ${members}
    AND action IN ('download','video','clipping','web-page','attachment') ORDER BY seq`,
      )
      .all(selected),
    (r) => String(r.item),
  );
  const topics = Map.groupBy(
    db.prepare('SELECT item,path FROM topics WHERE item' + members + ' ORDER BY path').all(selected),
    (r) => String(r.item),
  );
  const positions = Map.groupBy(
    db
      .prepare('SELECT item,claim,scope,status FROM stances WHERE item' + members + ' ORDER BY claim,scope')
      .all(selected),
    (r) => String(r.item),
  );
  return (id: string) => {
    const row = items.get(id);
    ensure(row, '找不到该资料');
    const { warnings, ...item } = row;
    const current = latest(id, item.status === 'source');
    if (!['approved', 'pending', 'source'].includes(item.status)) {
      current.content = { brief: '', summary: '', tags: [], topics: [], claims: [] };
    }
    const citations = current.content.claims.map((c, i) => ({
      number: i + 1,
      ...c,
      ...(location.get(id, c.part) as { n: number; role: string; location: string; time: string | null }),
    }));
    const filed = (topics.get(id) ?? []).map((r) => r.path);
    const stances = (positions.get(id) ?? []).map(({ item, ...r }) => r);
    const history = events.get(id) ?? [];
    const event = history.find((r) => r.action !== 'attachment');
    const { source, video, clipping, page } = originOf(event);
    const assets = history
      .filter((r) => r.action === 'attachment')
      .map((row, i) => ({
        number: i + 1,
        ...(JSON.parse(String(row.data)) as { name: string; sha: string; url: string; size: number }),
      }));
    const notices = JSON.parse(warnings) as string[];
    if (source) {
      const included = assets.filter((a) => a.url).length;
      const total = source.embedded + Number(source.cover);
      if (total)
        notices.push(
          '媒体已下载 ' + included + '/' + total + '（含封面）。提案以文字为准，未分析图片或视频。',
        );
    }
    return {
      ...item,
      reviewState: item.status === 'pending' && current.raw ? 'raw' : item.status,
      warnings: notices,
      ...(source ? { source, assets } : {}),
      ...(video ? { video } : {}),
      ...(clipping ? { clipping } : {}),
      ...(page ? { page } : {}),
      parts: counts.get(id) ?? 0,
      ...current,
      citations,
      filed,
      stances,
    };
  };
}
export function entries(db: DatabaseSync, project?: string | null, versions = sourceVersions(db)): Entry[] {
  const approved = versions.size ? approvalEvents(db) : undefined;
  // Load only the directory attributes used by grouping. Reading all review
  // bodies and doing a query per file is unnecessary here.
  const rows = db
    .prepare(
      `SELECT i.id,i.title,i.sha,json_extract(d.data,'$.tags') tags,
        (SELECT json_group_array(path ORDER BY path) FROM topics WHERE item=i.id) paths
      FROM items i LEFT JOIN (${projectRows}) p ON p.item=i.id
      JOIN drafts d ON d.item=i.id AND d.revision=(SELECT max(revision) FROM drafts WHERE item=i.id)
      WHERE i.status='approved' AND (? OR p.project IS ?) ORDER BY i.created,i.id`,
    )
    .all(Number(project === undefined), project ?? null);
  return rows
    .filter((r) => currentAt(versions, String(r.id), approved?.get(String(r.id)) ?? 0))
    .map((r) => ({
      sha: String(r.sha),
      id: String(r.id),
      title: String(r.title),
      topics: JSON.parse(String(r.paths)),
      tags: JSON.parse(String(r.tags)),
    }));
}
function save(
  db: DatabaseSync,
  id: string,
  revision: number,
  data: Draft,
  generator?: string,
  requestedTopics?: string[],
) {
  const token = digest(JSON.stringify([id, revision, data])).slice(0, 20);
  db.prepare('INSERT INTO drafts VALUES(?,?,?,?)').run(id, revision, token, JSON.stringify(data));
  writeEvent(db, id, 'draft', { revision, token, generator, requestedTopics });
}
export type Input = {
  name: string;
  bytes: Buffer;
  kind?: Kind;
  url?: string;
  title?: string;
  note?: string;
  topics?: string[];
  linked?: { project: string; path: string };
  capture?: { expected?: Clue; files: Asset[] };
};
function attach(db: DatabaseSync, id: string, files: Asset[]) {
  const exists = db.prepare(
    "SELECT 1 FROM events WHERE item=? AND action='attachment' AND json_extract(data,'$.sha')=? AND json_extract(data,'$.url')=?",
  );
  let added = false;
  for (const f of files) {
    const sha = digest(f.bytes);
    if (exists.get(id, sha, f.url)) continue;
    db.prepare('INSERT OR IGNORE INTO blobs VALUES(?,?)').run(sha, f.bytes);
    writeEvent(db, id, 'attachment', { sha, name: f.name, url: f.url, size: f.bytes.length });
    added = true;
  }
  return added;
}
export function captureInput(payload: unknown): Input {
  const p = payload as {
    source: Snapshot;
    expected?: Clue;
    files: { name: string; url: string; base64: string }[];
    note?: string;
  };
  ensure(Array.isArray(p?.files) && p.files.length <= 32, '附件数量过多');
  const parsed = parseArticle(p.source, p.expected);
  const allowed = mediaList(p.source);
  let total = 0;
  const files = p.files.map((f) => {
    ensure(typeof f?.base64 === 'string', '附件内容无效');
    const bytes = Buffer.from(f.base64, 'base64');
    total += bytes.length;
    const kind = fileType(bytes);
    ensure(bytes.length <= 12 * 1024 * 1024 && total <= 32 * 1024 * 1024, '附件过大');
    const shot = f.url === '' && p.expected && kind !== 'mp4' && f.name === 'screenshot.' + kind;
    ensure(
      shot ||
        (allowed.some((a) => a.name === f.name && a.url === f.url) &&
          f.name.replace(/\.jpeg$/, '.jpg').endsWith('.' + kind)),
      '附件与原文不符',
    );
    return { name: f.name, url: f.url, bytes };
  });
  ensure(files.filter((f) => !f.url).length === Number(!!p.expected), '截图与核验信息须一并提供');
  return {
    bytes: Buffer.from(JSON.stringify(p.source)),
    name: 'x-' + p.source.status + '.xarticle.json',
    kind: 'web',
    url: parsed.url,
    note: p.note,
    capture: { expected: p.expected, files },
  };
}
export async function prepareInput(input: Input) {
  const name = validText(basename(input.name), 400, '文件名');
  const note = input.note === undefined ? '' : validText(input.note, 3000, '随附说明');
  let url = '';
  if (input.url) {
    const parsed = new URL(input.url);
    ensure(
      ['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password,
      '来源仅支持 http(s) 地址',
    );
    url = parsed.href;
  }
  const sha = digest(input.bytes);
  ensure(input.bytes.length <= 32 * 1024 * 1024, '文件超过 32 MiB');
  const x = name.endsWith('.xtext.json')
    ? parseXText(input.bytes)
    : name.endsWith('.xarticle.json')
      ? parseArticle(JSON.parse(input.bytes.toString('utf8')), input.capture?.expected)
      : undefined;
  ensure(!input.capture || (x && name.endsWith('.xarticle.json')), '附件必须关联文章快照');
  if (x) {
    ensure(!input.kind || input.kind === 'web', 'X 文章只能作为外部资料');
    ensure((!url || url === x.url) && (!input.title || input.title === x.title), '快照与来源或标题不一致');
    url = x.url;
  }
  const video = name.endsWith('.bili.json') ? parseVideo(input.bytes) : undefined;
  if (video) {
    ensure(!input.kind || input.kind === 'web', '视频摘录必须保留发布者身份');
    ensure(
      (!url || url === video.url) && (!input.title || input.title === video.title),
      '来源地址或标题与视频摘录不符',
    );
    url = video.url;
  }
  const clip = name.endsWith('.clip.json') ? parseClipping(input.bytes) : undefined;
  if (clip) {
    ensure(!input.kind || input.kind === 'web', '网页选摘只能作为外部资料');
    ensure(
      (!url || url === clip.url) && (!input.title || input.title === clip.title),
      '来源地址或标题与网页选摘不符',
    );
    url = clip.url;
  }
  const parsed =
    x ?? video ?? clip ?? (await parse(name, input.bytes, input.kind ?? (url ? 'web' : undefined)));
  const title = validText(input.title ?? (parsed.title || basename(name, extname(name))), 220, '标题');
  // An additional note or a different source may represent a separate encounter.
  // Identical bytes still share a single source digest.
  const linked = input.linked && projectLink(input.linked.project, input.linked.path);
  ensure(!linked || !note.startsWith(legacyNote), '不能同时指定两种项目来源');
  const id = digest(
    JSON.stringify([
      x?.fingerprint ?? sha,
      parsed.kind,
      url,
      note,
      extname(name).toLowerCase(),
      ...(linked ? [linked] : []),
    ]),
  ).slice(0, 20);
  return { id, name, note, url, sha, title, parsed, x, video, clip, linked, input };
}

// The human preview and every intake adapter share exactly the same filing
// policy. Explicitly supplied paths may be reused before any item is approved.
type Prepared = Awaited<ReturnType<typeof prepareInput>>;

function filing(db: DatabaseSync, project: string | null) {
  const versions = sourceVersions(db);
  const paths = db
    .prepare(
      `SELECT i.id,t.value AS path
    FROM events e JOIN items i ON i.id=e.item
    JOIN json_each(e.data,'$.requestedTopics') t
    JOIN drafts d ON d.item=i.id AND d.revision=CASE i.status WHEN 'source' THEN 1
        ELSE (SELECT max(revision) FROM drafts WHERE item=i.id) END
    LEFT JOIN (${projectRows}) p ON p.item=i.id
    WHERE i.status IN ('pending','source') AND e.action='draft' AND p.project IS ?
      AND EXISTS (SELECT 1 FROM json_each(d.data,'$.topics') WHERE value=t.value)
    ORDER BY path`,
    )
    .all(project)
    .filter((r) => !versions.get(String(r.id))?.superseded)
    .map((r) => String(r.path));
  return filingGuide(entries(db, project, versions), paths);
}

export function intakeDraft(db: DatabaseSync, prepared: Prepared) {
  const { input, title, parsed, linked, note } = prepared;
  const project = linked?.project ?? (note.startsWith(legacyNote) ? legacyProject : null);
  return firstDraft(
    title,
    parsed.parts,
    input.topics,
    input.topics?.length ? undefined : filing(db, project),
  );
}

// A batch learns only from the pre-existing project. Its inferred labels
// never depend on which other member happened to be inserted first.
export function insertBatch(db: DatabaseSync, project: string, batch: Iterable<Prepared>) {
  let guide: ReturnType<typeof filing> | undefined;
  for (const item of batch) {
    ensure(item.linked?.project === project, '项目范围或记录不完整');
    if (!item.input.topics?.length) guide ??= filing(db, project);
    insertPrepared(db, item, firstDraft(item.title, item.parsed.parts, item.input.topics, guide));
  }
}

export function saveInput(db: DatabaseSync, prepared: Prepared, after?: (id: string) => void) {
  return tx(db, () => {
    const result = insertPrepared(db, prepared);
    const saved = { ...result, ...preview(db, result.id) };
    after?.(result.id);
    return saved;
  });
}
// Used by normal intake and by atomic multi-file sync. Never called outside a write transaction.
export function insertPrepared(db: DatabaseSync, prepared: Prepared, draftCopy?: Draft) {
  ensure(db.isTransaction, '请在原件事务内写入');
  const { id, name, note, url, sha, title, parsed, x, input } = prepared;
  guardReading(db, input.bytes);
  guardPassages(db, parsed.parts);
  if (db.prepare('SELECT id FROM items WHERE id=?').get(id)) {
    const link =
      prepared.linked ??
      (note.startsWith(legacyNote)
        ? { project: legacyProject, path: note.slice(legacyNote.length) }
        : undefined);
    if (link) {
      const { project, path } = link;
      const head = projectState(db, project).heads.get(path);
      if (head?.id !== id && !['withdrawn', 'rejected'].includes(getItem(db, id).status))
        writeEvent(db, id, 'project-current', link);
    }
    if (input.capture && getItem(db, id).status === 'pending' && attach(db, id, input.capture.files)) {
      const d = draft(db, id);
      save(db, id, d.revision + 1, d.content);
    }
    return { duplicate: true, id, status: getItem(db, id).status };
  }
  const initial = draftCopy ?? intakeDraft(db, prepared);
  db.prepare('INSERT OR IGNORE INTO blobs VALUES(?,?)').run(sha, input.bytes);
  db.prepare("INSERT INTO items VALUES(?,?,?,?,?,?,?,?,?,'pending')").run(
    id,
    sha,
    name,
    title,
    parsed.kind,
    url,
    note,
    JSON.stringify(parsed.warnings),
    new Date().toISOString(),
  );
  const ins = db.prepare('INSERT INTO parts VALUES(?,?,?,?,?,?)');
  for (const p of parsed.parts) ins.run(id, p.n, p.role, p.at, p.time ?? null, p.text);
  indexOriginal(db, id, title, parsed.parts);
  save(db, id, 1, initial, undefined, input.topics?.length ? initial.topics : undefined);
  if (prepared.linked) writeEvent(db, id, 'project-link', prepared.linked);
  else if (note.startsWith(legacyNote))
    writeEvent(db, id, 'project-current', { project: legacyProject, path: note.slice(legacyNote.length) });
  if (x) writeEvent(db, id, 'download', x.info);
  if (prepared.video) writeEvent(db, id, 'video', prepared.video.info);
  if (prepared.clip) writeEvent(db, id, 'clipping', prepared.clip.info);
  if (input.capture) attach(db, id, input.capture.files);
  return { duplicate: false, id, status: 'pending' };
}

// The original is preserved verbatim. Do not prepare drafts, extract topics,
// log text to the general history, or index even individual paragraphs.
export function archiveReading(db: DatabaseSync, input: Pick<Input, 'name' | 'bytes' | 'title'>) {
  const name = validText(basename(input.name), 400, '文件名');
  ensure(/\.(md|txt)$/i.test(name), '个人阅读仅接受 Markdown 或 TXT');
  ensure(input.bytes.length <= 32 * 1024 * 1024, '文件超过 32 MiB');
  const body = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(input.bytes);
  validText(body, 32 * 1024 * 1024, '正文');
  const title = validText(
    input.title ?? (body.match(/^#\s+([^\r\n]+)/)?.[1] || basename(name, extname(name))),
    220,
    '标题',
  );
  const fingerprint = readingKey(body);
  const id = digest('personal:' + fingerprint).slice(0, 20);
  return tx(db, () => {
    db.exec(`CREATE TABLE IF NOT EXISTS personal_readings (
      id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL UNIQUE,
      filename TEXT NOT NULL, title TEXT NOT NULL, created TEXT NOT NULL, body TEXT NOT NULL
    ) STRICT`);
    ensure(
      !db.prepare('SELECT 1 FROM items WHERE id=? OR sha=?').get(id, digest(input.bytes)),
      '原文已在普通资料中，不能把已有副本视为隔离。',
    );
    const prior = readingRow(db, id);
    ensure(!readingRemoved(db, id).removed, '这份阅读原件已在回收站，请先恢复');
    if (!prior)
      db.prepare('INSERT INTO personal_readings VALUES(?,?,?,?,?,?)').run(
        id,
        fingerprint,
        name,
        title,
        new Date().toISOString(),
        body,
      );
    return {
      id,
      title: prior?.title ?? title,
      status: 'personal',
      tag: tr(readingLabel),
      policy: tr(readingPolicy),
      duplicate: !!prior,
    };
  });
}

// Invoked only by the separate owner review command. Roll back the removal
// if the ordinary pending record cannot be created.
export async function promoteReading(db: DatabaseSync, id: string, fingerprint: string) {
  const row = readingRow(db, id);
  ensure(row && fingerprint === row.fingerprint, '阅读原文已发生变化');
  const prepared = await prepareInput({
    name: row.filename,
    title: row.title,
    bytes: Buffer.from(row.body),
  });
  return tx(db, () => {
    ensure(!readingRemoved(db, id).removed, '阅读原件已移入回收站');
    ensure(
      db.prepare('DELETE FROM personal_readings WHERE id=? AND fingerprint=?').run(id, fingerprint)
        .changes === 1,
      '阅读原文已发生变化',
    );
    const saved = insertPrepared(db, prepared);
    ensure(!saved.duplicate && saved.status === 'pending', '该原文已存在，保留特殊标记');
    if (hasMarks(db)) db.prepare("DELETE FROM desk_marks WHERE id=? AND type='personal'").run(id);
    writeEvent(db, saved.id, 'promote-reading', { from: id, archived: row.created });
    return { id: saved.id, status: saved.status };
  });
}

export async function stage(db: DatabaseSync, input: Input) {
  return saveInput(db, await prepareInput(input));
}

function pending(db: DatabaseSync, id: string, token: string) {
  const item = getItem(db, id);
  ensure(item.status === 'pending', '只能处理待审资料');
  const current = draft(db, id);
  ensure(token === current.token, '提案已变动，请重新查看并审核');
  return { item, ...current };
}
export function propose(db: DatabaseSync, id: string, token: string, changes: unknown) {
  return proposeBatch(db, [{ id, token, changes }])[0];
}
type Change = { id: string; token: string; changes: unknown };
// The first automatic guess is replaceable. Explicit assignments stay ahead
// of model suggestions while the owner has kept them on this item.
export function proposedTopics(db: DatabaseSync, id: string, current: string[], proposed: string[]) {
  const first = db
    .prepare(
      "SELECT json_extract(data,'$.requestedTopics') AS requested FROM events WHERE action='draft' AND item=? ORDER BY seq LIMIT 1",
    )
    .get(id);
  if (!first?.requested) return proposed;
  const supplied = topicLabels(JSON.parse(String(first.requested))).filter((path) =>
    current.includes(path),
  );
  return topicLabels([...new Set([...supplied, ...proposed])].slice(0, 20));
}
export function proposeBatch(db: DatabaseSync, updates: Change[], generator?: string) {
  ensure(Array.isArray(updates) && updates.length >= 1 && updates.length <= 8, '需要一至八份待审提案');
  ensure(new Set(updates.map((u) => u.id)).size === updates.length, '同一批提案不得重复资料');
  if (generator !== undefined) validText(generator, 100, '整理方式');
  return tx(db, () =>
    updates.map(({ id, token, changes }) => {
      const prior = pending(db, id, token);
      ensure(changes && typeof changes === 'object' && !Array.isArray(changes), '提案必须是 JSON 对象');
      const next = checkDraft({ ...prior.content, ...changes }, viewParts(db, id));
      if (generator && 'topics' in changes)
        next.topics = proposedTopics(db, id, prior.content.topics, next.topics);
      if (JSON.stringify(next) !== JSON.stringify(prior.content))
        save(db, id, prior.revision + 1, next, generator);
      return preview(db, id);
    }),
  );
}

// Owner actions are deliberately not available from the JSON agent interface.
export function parkDraft(db: DatabaseSync, id: string, token: string, park: boolean, feedback?: string) {
  return tx(db, () => {
    const current = pending(db, id, token);
    ensure(park ? !current.raw : current.parked, '本版整理稿的状态已变化');
    writeEvent(db, id, park ? 'draft-park' : 'draft-resume', { revision: current.revision, feedback });
    return { id, status: 'pending', reviewState: park ? 'raw' : 'pending' };
  });
}
// Only immutable source text belongs in the full-text index. Approval of a
// separate draft neither adds its wording nor duplicates the original.
function indexOriginal(db: DatabaseSync, id: string, title: string, parts: { n: number; text: string }[]) {
  const insert = db.prepare('INSERT INTO idx VALUES(?,?,?,?)');
  const heading = searchable(title).join(' ');
  for (const p of parts) insert.run(id, p.n, heading, searchable(p.text).join(' '));
}
export function decide(
  db: DatabaseSync,
  id: string,
  token: string,
  status: 'approved' | 'source' | 'rejected',
  feedback?: string,
  reviewedAt?: number,
) {
  return tx(db, () => {
    verifyReviewedSources(db, [id], reviewedAt);
    const { item, content, revision, parked } = pending(db, id, token);
    ensure(!parked || status !== 'approved', '请先恢复这版整理再审核。');
    ensure(['approved', 'source', 'rejected'].includes(status), '无效审批动作');
    if (status === 'rejected') db.prepare('DELETE FROM idx WHERE item=?').run(id);
    else if (!db.prepare('SELECT 1 FROM idx WHERE item=? LIMIT 1').get(id))
      indexOriginal(db, id, item.title, viewParts(db, id));
    if (status === 'approved') {
      const link = db.prepare("INSERT INTO topics VALUES(?,?,'draft')");
      for (const path of content.topics) link.run(id, path);
    }
    db.prepare('UPDATE items SET status=? WHERE id=?').run(status, id);
    writeEvent(db, id, status, { revision, token, feedback });
    return { id, status, revision };
  });
}

export function withdraw(db: DatabaseSync, id: string, token: string, feedback?: string) {
  return tx(db, () => {
    const item = getItem(db, id);
    ensure(
      ['approved', 'source'].includes(item.status) && draft(db, id).token === token,
      '只能撤回当前已收录版本',
    );
    db.prepare('DELETE FROM idx WHERE item=?').run(id);
    db.prepare('DELETE FROM vectors WHERE item=?').run(id);
    db.prepare('DELETE FROM topics WHERE item=?').run(id);
    db.prepare('DELETE FROM stances WHERE item=?').run(id);
    db.prepare("UPDATE items SET status='withdrawn' WHERE id=?").run(id);
    writeEvent(db, id, 'withdrawn', { token, feedback });
    return { id, status: 'withdrawn' };
  });
}
export function reopen(db: DatabaseSync, id: string, token: string, feedback?: string) {
  return tx(db, () => {
    const item = getItem(db, id),
      prior = draft(db, id);
    ensure(
      ['rejected', 'withdrawn'].includes(item.status) && prior.token === token,
      '仅支持重新审阅搁置或已撤回的资料',
    );
    db.prepare("UPDATE items SET status='pending' WHERE id=?").run(id);
    indexOriginal(db, id, item.title, viewParts(db, id));
    save(db, id, prior.revision + 1, prior.content);
    writeEvent(db, id, 'reopen', { token, feedback });
    return preview(db, id);
  });
}
export function applyCluster(db: DatabaseSync, token: string) {
  return tx(db, () => {
    const plan = groupPlans(db, entries(db)).find((c) => c.token === token);
    ensure(plan, '分组已改变，请重新查看');
    const insert = db.prepare("INSERT OR IGNORE INTO topics VALUES(?,?,'group')");
    for (const id of plan.add) insert.run(id, plan.path);
    writeEvent(db, null, 'group', plan);
    return plan;
  });
}
export function stance(
  db: DatabaseSync,
  id: string,
  token: string,
  number: number,
  scope: string,
  status: 'agree' | 'principle' | 'retired',
) {
  return tx(db, () => {
    const item = preview(db, id);
    const claim = item.citations[number - 1];
    ensure(
      item.status === 'approved' && item.token === token && claim,
      '需要已批准的提案、当前版本和有效摘录编号',
    );
    const area = validText(scope, 100, '适用范围');
    ensure(['agree', 'principle', 'retired'].includes(status), '无效状态');
    if (status === 'principle')
      ensure(
        claim.role === 'user' && ['决策', '偏好', '观点', '修正'].includes(claim.kind),
        '只可升格本人明确的判断或决策。外部建议请先用自己的话写一份笔记。',
      );
    db.prepare('INSERT OR REPLACE INTO stances VALUES(?,?,?,?)').run(id, number, area, status);
    writeEvent(db, id, 'stance', { number, scope: area, status, token });
    return { id, number, scope: area, status };
  });
}
export function principles(db: DatabaseSync, scope: string) {
  const rows = db
    .prepare(
      "SELECT s.item,s.claim FROM stances s JOIN items i ON i.id=s.item WHERE s.status='principle' AND s.scope=? AND i.status='approved'",
    )
    .all(validText(scope, 100, '适用范围'));
  return rows.map((r) => {
    const item = preview(db, String(r.item));
    return { id: item.id, title: item.title, scope, ...item.citations[Number(r.claim) - 1] };
  });
}
