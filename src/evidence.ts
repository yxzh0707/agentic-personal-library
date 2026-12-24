// A passage is always attached to its source. Display names, metadata and
// directory positions help find it but are never independent evidence.
import type { DatabaseSync } from 'node:sqlite';
import { codeFilter, recordCodes, fold, searchable, words } from './knowledge.ts';
import type { Card } from './wiki.ts';

export type Pin = { id: string; revision: number; part: number; label: string };
export type Evidence = {
  id: string;
  part: number;
  title: string;
  location: string;
  text: string;
  status: string;
  kind: 'source' | 'experience' | 'project' | 'web' | 'study' | 'observation' | 'annotation' | 'feedback';
  document?: number;
  latestSaved?: boolean;
  via?: 'summary' | 'wiki';
  role?: string;
  author?: string;
  originalTitle?: string;
  revision?: number;
  parts?: number;
  published?: string;
  accessed?: string;
  extent?: string;
  url?: string;
  pins?: Pin[];
};

const cap = 8;
const budget = 5200;

export function overviewRequested(question: string) {
  return /学习路径|学习顺序|从哪(?:里)?开始读|综述|全貌|整体介绍|概览|有哪些资料|概括|总结|梳理|归纳|\boverview\b|\bsummari[zs]e\b|\blearning path\b/iu.test(
    question,
  );
}
function metrics(text: string) {
  return (
    fold(text)
      .match(/[+-]?\d+(?:\.\d+)?\s*(?:%|×|倍|x\b)/gu)
      ?.map((x) => x.replace(/\s/g, '').replace(/x$/, '×')) ?? []
  );
}

// Keep distinctive names even at the end of a long goal. Do not send the goal
// to a different tool or broaden the owner's scope to make up for a miss.
export function retrievalQuery(question: string) {
  if (question.length <= 350) return question;
  const keys = [...new Set(words(question).reverse())];
  const unique = new Set([
    ...recordCodes(question).reverse(),
    ...metrics(question).reverse(),
    ...names(question).reverse(),
    ...keys,
  ]);
  // Do not split a name, a percentage or the last UTF-16 pair at the boundary.
  let query = '';
  for (const word of unique) {
    if (word.length > 350) continue;
    if (query.length + word.length + 1 > 350) break;
    query += (query ? ' ' : '') + word;
  }
  return query || question.slice(-350).replace(/^[\uDC00-\uDFFF]/, '');
}

const key = (s: string) => fold(s).replace(/\s+/gu, ' ').trim();
const names = (s: string) =>
  (s.match(/[A-Za-z][A-Za-z0-9_-]{3,}/g) ?? [])
    .filter((w) => /[a-z][A-Z]|[a-zA-Z]\d|\d[a-zA-Z]/.test(w))
    .map(key);
function identities(title: string, label: string, author: string) {
  const by = author.replace(/(?:\s*等(?:人)?|\s+et al\.?)$/iu, '').trim();
  const organization = by.match(
    /^([A-Z][A-Za-z0-9_-]{4,})\s+(?:AI|Research|Engineering|Team|Labs?)\b/,
  )?.[1];
  const short = title.match(/^([A-Za-z][A-Za-z0-9_-]{3,})\s*[：:]/)?.[1];
  return [
    ...new Set(
      [title, label, author, by, organization || '', short || '']
        .map(key)
        .filter((s) => s.length >= 4)
        .concat(names(title)),
    ),
  ];
}
function mentions(text: string, name: string) {
  if (!text.includes(name)) return false;
  // "Lu" in "Lunar" and "API" in "Capital" do not identify authors or works.
  if (!/^[a-z0-9]|[a-z0-9]$/.test(name)) return true;
  for (let i = text.indexOf(name); i >= 0; i = text.indexOf(name, i + 1)) {
    const before = text[i - 1] ?? '',
      after = text[i + name.length] ?? '';
    if (
      !(/[a-z0-9]/.test(before) && /^[a-z0-9]/.test(name)) &&
      !(/[a-z0-9]/.test(after) && /[a-z0-9]$/.test(name))
    )
      return true;
  }
  return false;
}
function named(d: Card, q: string) {
  return (
    identities(d.title, d.label, d.author).some((k) => mentions(q, k)) ||
    (q.length >= 3 && (key(d.author) === q || key(d.title).startsWith(q + ':')))
  );
}

export function studyOverview(query: string, path: string, selected?: string, headline?: string) {
  const q = key(query);
  const named = [path, path.split('/').at(-1)!, headline || ''].some(
    (label) => label.length >= 2 && mentions(q, key(label)),
  );
  return (
    (named &&
      /入门|是什么|什么是|做什么|怎么学|\b(?:what (?:is|are|does)|introduction to|how (?:can|do) I (?:learn|start))\b/iu.test(
        query,
      )) ||
    ((named || selected === path) && overviewRequested(q))
  );
}

type Hit = { id: string; part: number };
type Read = (doc: Card, part: number, count: number) => Evidence[];
// Scope first, then keep only the best passages of each selected original.
// Older read-only vaults may lack an FTS index for these records.
function scan(db: DatabaseSync, docs: Card[], query: string, single: boolean) {
  const q = key(query);
  const code = codeFilter(q);
  const figures = new Set(metrics(q));
  const keys = [...new Set(searchable(query))]
    .filter((k) => !figures.size || !/^[-+.\d]+$/.test(k))
    .slice(0, 60);
  const score = (s: string) => {
    const t = fold(s);
    const points = figures.size && metrics(t).some((x) => figures.has(x)) ? 80 : 0;
    return (
      points +
      (!figures.size && t.includes(q) ? 100 : 0) +
      keys.reduce((n, k) => n + Number(t.includes(k)), 0)
    );
  };
  const stmt = db.prepare('SELECT n,text FROM parts WHERE item=? ORDER BY n');
  const ranked: (Hit & { weight: number })[] = [];
  for (const d of docs) {
    const heading = [d.label, d.title, d.author].join(' ');
    const title = score(heading);
    const namedRecord = code?.(heading);
    const top: typeof ranked = [];
    let matched = false;
    for (const p of stmt.iterate(d.id)) {
      const text = String(p.text);
      const here = code?.(text);
      if (here) matched = true;
      // Never use another line item's differing number as support. A named
      // record or a selected conversation can still supply the surrounding turns.
      if (code && !here && ((!namedRecord && !single) || recordCodes(text).length)) continue;
      const weight = (here ? 500 : 0) + score(text) + (p.n === 1 ? Math.min(title, 2) : 0);
      if (!weight) continue;
      const limit = single ? cap : 3;
      if (top.length === limit && top[limit - 1].weight >= weight) continue;
      top.push({ id: d.id, part: Number(p.n), weight });
      top.sort((a, b) => b.weight - a.weight);
      if (top.length > limit) top.pop();
    }
    if (!code || namedRecord || matched) ranked.push(...top);
  }
  return ranked.sort((a, b) => b.weight - a.weight);
}

export function passages(
  db: DatabaseSync,
  docs: Card[],
  query: string,
  read: Read,
  approved: (() => Hit[]) | undefined,
  single: boolean,
  readingOrder: Hit[] = [],
  related: (Hit & { via: 'summary' | 'wiki' })[] = [],
) {
  if (!docs.length) return [];
  const q = key(query);
  const code = codeFilter(q);
  const targets = code ? [] : docs.filter((d) => named(d, q));
  const focused =
    targets.length > 0 &&
    targets.length <= cap &&
    !/其他|别的|相似|类似|另一|另一个|独立来源|反例|\b(?:other|similar|independent|another) sources?\b|counterexamples?/i.test(
      q,
    );
  const pool = focused ? targets : docs;
  const byId = new Map(pool.map((d) => [d.id, d]));
  // A scoped learning path can navigate by chapter without sending the
  // draft's wording to a model or taking a lead paragraph from every source.
  const guided = !code && readingOrder.length && (!targets.length || single) && overviewRequested(query);
  const hits = guided
    ? readingOrder
    : approved && !code
      ? approved().filter((h) => byId.has(h.id))
      : scan(db, pool, query, single);
  // When a title is the only match, the first passage anchors the source.
  // Give each named work one position before spending budget on neighbours.
  const leads = targets.slice(0, cap).map((d) => hits.find((h) => h.id === d.id) ?? { id: d.id, part: 1 });
  const rows: Evidence[] = [];
  const limit = guided ? 24 : cap;
  let left = guided ? 7800 : budget;
  function add({ id, part }: Hit) {
    const d = byId.get(id);
    if (!d || rows.length >= limit || rows.some((e) => e.id === id && e.part === part)) return;
    const [e] = read(d, part, 1);
    if (!e || e.text.length > left) return;
    rows.push(e);
    left -= e.text.length;
  }
  // A selection is an address, never evidence by itself. Re-read only
  // from the explicitly scoped original and include its neighbours.
  const selected =
    single &&
    docs.length === 1 &&
    (/〔原文第 (\d{1,7}) 段〕/u.exec(query) ?? /\[Passage (\d{1,7})\]/iu.exec(query));
  if (selected) {
    const d = docs[0],
      part = Number(selected[1]);
    if (part >= 1 && part <= d.parts) {
      add({ id: d.id, part });
      if (part < d.parts) add({ id: d.id, part: part + 1 });
      if (part > 1) add({ id: d.id, part: part - 1 });
    }
  }
  for (const hit of leads) add(hit);
  for (const d of targets.slice(0, cap)) {
    if (d.clipping && d.parts <= 3) for (let part = 1; part <= d.parts; part++) add({ id: d.id, part });
  }
  // Exact text, numbers and explicit reading order take priority. A
  // semantic hint is an address only. Never put its wording in the packet.
  if (!guided && !focused && related.length && !metrics(q).length && !/\d/u.test(q)) {
    const first = hits.slice(0, cap).filter((h) => {
      const t = read(byId.get(h.id)!, h.part, 1)[0]?.text;
      return t && key(t).includes(q);
    });
    for (const h of first) add(h);
    for (const h of related.slice(0, 3)) {
      if (!byId.has(h.id)) continue;
      const pin = h.via === 'wiki' ? undefined : hits.find((p) => p.id === h.id);
      const before = rows.length;
      add(pin ?? h);
      if (rows.length > before) rows[before].via = h.via;
    }
  }
  for (const hit of hits) {
    if (rows.length >= limit) break;
    add(hit);
  }
  return rows;
}

// Check only observable conflicts. A valid number alone cannot establish that
// the cited author, named work or exact metric is the one in the sentence.
// An absent anchor is not proof of error. Semantic review remains human.
export function attributionConflict(text: string, refs: number[], evidence: Evidence[]) {
  if (
    !evidence.length ||
    (!refs.length &&
      /无法|不确定|无依据|缺少|待核对|未知|没有|不能确认|\b(?:cannot (?:confirm|verify)|unknown|unclear|no (?:direct )?evidence|insufficient evidence|not enough evidence)\b/i.test(
        text,
      ))
  )
    return false;
  const sentence = key(text);
  const cited = refs.map((n) => evidence[n - 1]);
  const contains = (e: Evidence, anchor: string) =>
    [e.title, e.originalTitle, e.author, e.text, ...(e.pins || []).map((p) => p.label)].some(
      (v) => v && mentions(key(v), anchor),
    );
  for (const e of evidence) {
    if (e.kind !== 'source' && e.kind !== 'web') continue;
    for (const name of identities(e.originalTitle || e.title, e.title, e.author || '')) {
      if (mentions(sentence, name) && !cited.some((c) => contains(c, name))) return true;
    }
  }
  for (const metric of metrics(sentence)) {
    if (
      evidence.some((e) => metrics(e.text).includes(metric)) &&
      !cited.some((e) => metrics(e.text).includes(metric))
    )
      return true;
  }
  return false;
}
