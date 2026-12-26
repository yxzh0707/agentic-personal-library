// A disposable index of descriptions. It holds no passages, decisions or permissions.
// Always reconstruct visibility, versions and the addresses of the originals first.
import type { DatabaseSync } from 'node:sqlite';
import { digest, outlineTerms } from './knowledge.ts';
import { ensure } from './parse.ts';
import { sourceDirectory, readingStart, type Card } from './reading.ts';
import type { Encoder } from './retrieval.ts';
import { vectorKey } from './semantic.ts';
import { tx } from './storage.ts';
import { readingAnchors, studyIndex } from './study-index.ts';

type Topic = NonNullable<ReturnType<ReturnType<typeof studyIndex>['view']>>;
type Description = { key: string; version: string; text: string; outline?: Card };
const compact = (s: string, n: number) => Array.from(s.replace(/\s+/gu, ' ').trim()).slice(0, n).join('');

function description(key: string, identity: unknown, title: string, body: string): Description {
  const text = compact(title, 180) + (body ? '。' + compact(body, 240) : '');
  return { key, text, version: digest(JSON.stringify([1, key, identity, text])) };
}

function documentCard(d: Card): Description {
  const raw = d.status !== 'approved' || d.parked || d.recheck || !d.summary;
  const base = description('d:' + d.id, [3, d.revision, d.status, d.parked], d.title, raw ? '' : d.summary);
  // Only compute a local extractive outline when the immutable source or
  // version changes. Neither personal notes nor rejected commentary is used.
  return raw ? { ...base, outline: d } : base;
}
function encodeText(db: DatabaseSync, c: Description) {
  if (!c.outline) return c.text;
  const d = c.outline;
  const n = d.parts;
  const positions = new Set([1, 2, 3, ...[0.25, 0.5, 0.75, 1].map((f) => Math.ceil(n * f))]);
  const samples = db
    .prepare(
      `SELECT text FROM parts WHERE item=? AND role NOT IN ('system','tool')
    AND n IN (SELECT value FROM json_each(?)) ORDER BY n`,
    )
    .all(d.id, JSON.stringify([...positions]));
  const groups = samples.map((r) => outlineTerms(String(r.text))).filter((g) => g.length);
  const cap = Math.max(5, Math.floor(36 / Math.max(1, groups.length)));
  const outline = groups.map((g) => g.slice(0, cap).join(' ')).join('；');
  return compact(c.text + (outline ? '。' + outline : ''), 380);
}
function topicCard(s: Topic) {
  // compile() has already rejected stale, withdrawn or incomplete guides.
  return description(
    't:' + s.info.path,
    s.token,
    s.info.path,
    s.draft?.guide?.takeaway || s.draft?.intro || '',
  );
}
function directory(db: DatabaseSync, dir: string) {
  // A history request can navigate earlier originals. The scope excludes
  // them from current lookups and a stale approval cannot supply a summary.
  const docs = sourceDirectory(db, dir);
  return [...docs.map(documentCard), ...studyIndex(db, dir, docs).list(false).map(topicCard)];
}

export function hasNavigation(db: DatabaseSync) {
  return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='navigation_vectors'").get();
}
export function navigationStatus(db: DatabaseSync) {
  const enabled = hasNavigation(db);
  const row =
    enabled &&
    db
      .prepare(
        `SELECT count(*) FILTER(WHERE key LIKE 'd:%') documents,
    count(*) FILTER(WHERE key LIKE 't:%') topics FROM navigation_vectors WHERE model=?`,
      )
      .get(vectorKey);
  return { enabled, documents: Number(row && row.documents), topics: Number(row && row.topics) };
}
export function refreshNavigation(db: DatabaseSync, dir: string, engine: Encoder) {
  const list = directory(db, dir);
  const existing = new Map(
    hasNavigation(db)
      ? db
          .prepare('SELECT key,version,model,length(vector) AS size FROM navigation_vectors')
          .all()
          .map((r) => [String(r.key), r])
      : [],
  );
  const changed = list.filter((d) => {
    const r = existing.get(d.key);
    return !r || r.model !== engine.key || r.version !== d.version || r.size !== 4096;
  });
  const keep = new Set(list.map((d) => d.key));
  const remove = [...existing.keys()].filter((k) => !keep.has(k));
  const encoded: Buffer[] = [];
  // No write lock during inference. Failed or stale batches never replace a usable index.
  for (let i = 0; i < changed.length; i += 128) {
    const batch = changed.slice(i, i + 128);
    const values = engine.encode(
      batch.map((t) => encodeText(db, t)),
      false,
    );
    ensure(values.length === batch.length, '导航向量数量不符');
    for (const v of values) {
      ensure(v.length === 1024 && Math.abs(Math.hypot(...v) - 1) < 0.01, '导航向量格式无效');
      encoded.push(Buffer.from(v.buffer, v.byteOffset, v.byteLength));
    }
  }
  if (changed.length || remove.length || !hasNavigation(db))
    tx(db, () => {
      const current = directory(db, dir);
      const expected = new Map(list.map((d) => [d.key, d.version]));
      ensure(
        current.length === list.length && current.every((d) => expected.get(d.key) === d.version),
        '索引期间资料发生变化，请重新执行 ./library embed',
      );
      db.exec(`CREATE TABLE IF NOT EXISTS navigation_vectors (
      key TEXT PRIMARY KEY,version TEXT NOT NULL,model TEXT NOT NULL,vector BLOB NOT NULL
    ) STRICT`);
      const drop = db.prepare('DELETE FROM navigation_vectors WHERE key=?');
      for (const k of remove) drop.run(k);
      const put = db.prepare('INSERT OR REPLACE INTO navigation_vectors VALUES(?,?,?,?)');
      changed.forEach((d, i) => put.run(d.key, d.version, engine.key, encoded[i]));
    });
  return {
    model: engine.key,
    indexed: changed.length,
    removed: remove.length,
    reused: list.length - changed.length,
    documents: list.filter((d) => d.key.startsWith('d:')).length,
    topics: list.filter((d) => d.key.startsWith('t:')).length,
  };
}

export function cosine(a: Float32Array, b: Float32Array) {
  let dot = 0;
  if (b.length !== a.length) return -1;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return Number.isFinite(dot) ? Math.min(1, dot) : -1;
}
export type Navigation = ReturnType<typeof navigation>;
export function navigation(
  db: DatabaseSync,
  dir: string,
  all = sourceDirectory(db, dir),
  index = studyIndex(db, dir, all),
) {
  const get =
    hasNavigation(db) &&
    db.prepare('SELECT vector FROM navigation_vectors WHERE key=? AND version=? AND model=?');
  const cached = new Map<string, Float32Array | undefined>();
  function load(d: Description) {
    if (!get) return;
    if (!cached.has(d.key)) {
      const bytes = get.get(d.key, d.version, vectorKey)?.vector;
      cached.set(
        d.key,
        bytes instanceof Uint8Array && bytes.byteLength === 4096
          ? new Float32Array(Uint8Array.from(bytes).buffer)
          : undefined,
      );
    }
    return cached.get(d.key);
  }
  const docVector = (d: Card) => load(documentCard(d));
  const topicVector = (s: Topic) => load(topicCard(s));
  let pages: Topic[] | undefined;
  const topics = () => (pages ??= index.list(false));
  return { docs: all, topics, docVector, topicVector, first: readingStart(db), enabled: !!get };
}

export type Address = { id: string; part: number; similarity: number; via: 'summary' | 'wiki' };
export function route(nav: Navigation, docs: Card[], q: Float32Array, formal: boolean) {
  const allowed = new Map(docs.map((d) => [d.id, d]));
  // Use a relative lead within the visible topics. A finely named Wiki
  // section and a document outline have different score distributions.
  const ranked = new Map<string, Address>();
  const add = (id: string, part: number, similarity: number, via: Address['via']) => {
    const d = allowed.get(id);
    const prior = ranked.get(id);
    if (
      !d ||
      part < 1 ||
      part > d.parts ||
      similarity < 0.46 ||
      (prior && (prior.similarity > similarity || (prior.similarity === similarity && via !== 'wiki')))
    )
      return;
    ranked.set(id, { id, part, similarity, via });
  };
  const scores = new Map<string, number>();
  for (const d of docs) {
    const v = nav.docVector(d);
    if (!v) continue;
    const n =
      d.status === 'approved' && !d.recheck
        ? d.citations.find((c) => c.role !== 'system' && c.role !== 'tool')?.part
        : undefined;
    const sim = cosine(q, v);
    scores.set(d.id, sim);
    if (sim >= 0.54) add(d.id, n ?? nav.first(d.id) ?? 0, sim, 'summary');
  }
  const guides = nav.topics().flatMap((s) => {
    if (
      (formal && s.info.reviewOnly) ||
      s.docs.size > docs.length ||
      ![...s.docs.keys()].every((id) => allowed.has(id))
    )
      return [];
    const v = nav.topicVector(s);
    return v ? [{ s, sim: cosine(q, v) }] : [];
  });
  const baseline = guides.reduce((sum, g) => sum + g.sim, 0) / Math.max(1, guides.length);
  for (const { s, sim } of guides) {
    if (!s.draft) {
      // A bare directory name needs support from the document itself.
      const first = [...s.docs.keys()].sort((a, b) => (scores.get(b) ?? 0) - (scores.get(a) ?? 0))[0];
      if (sim >= 0.56 && (scores.get(first) ?? 0) >= 0.48)
        add(first, ranked.get(first)?.part ?? nav.first(first) ?? 0, sim, 'wiki');
      continue;
    }
    if (sim < 0.55 && (formal || guides.length < 3 || sim < 0.47 || sim < baseline + 0.045)) continue;
    // A weak Wiki-only match is not sufficient evidence of relevance.
    // Check the cited member as well, especially for out-of-domain queries.
    const parent = s.info.path.split('/').slice(0, -1).join('/');
    const supported = parent && guides.some((g) => g.s.info.path === parent && g.sim >= 0.47);
    const seen = new Set<string>();
    // Reading order breaks ties. On a large topic, the most relevant
    // source may sit well past the opening two chapters.
    const pins = [...readingAnchors(s.draft), ...s.draft.sections.flatMap((x) => x.refs)].sort(
      (a, b) => (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0),
    );
    for (const r of pins) {
      if (seen.has(r.id) || r.role === 'system' || r.role === 'tool') continue;
      if (sim < 0.55 && sim + (scores.get(r.id) ?? 0) < (supported ? 0.9 : 0.96)) continue;
      if (s.docs.size > 1 && (scores.get(r.id) ?? 0) < 0.4) continue;
      add(r.id, r.part, sim, 'wiki');
      seen.add(r.id);
      if (seen.size === 2) break;
    }
  }
  return [...ranked.values()]
    .sort(
      (a, b) =>
        b.similarity - a.similarity ||
        (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0) ||
        a.id.localeCompare(b.id),
    )
    .filter(
      (h, i) =>
        h.similarity >= 0.6 ||
        (!formal && i < 2 && h.via === 'wiki') ||
        (i === 0 && h.similarity >= 0.55 && h.similarity - baseline >= 0.055),
    )
    .slice(0, 8);
}
