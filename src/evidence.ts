// A passage is always attached to its source. Display names, metadata and
// directory positions help find it but are never independent evidence.
import type { DatabaseSync } from 'node:sqlite';
import { hasSignal, lexical, queryTerms, ranked, type Candidate, type ScopeSQL } from './lexical.ts';
import {
  anchors,
  codeFilter,
  compactAddress,
  recordCodes,
  metrics,
  fold,
  searchable,
  words,
} from './knowledge.ts';
import { validText } from './parse.ts';
import { markdownMarker, readingStart, type Card } from './reading.ts';

export type Pin = {
  id: string;
  revision: number;
  part: number;
  label: string;
  quote?: string;
  role?: string;
  sourceVersion?: string;
};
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
  sourceVersion?: string;
  reviewVersion?: string;
  approvedAt?: string;
  recheck?: 'version' | 'counterexample';
  via?: 'summary' | 'wiki';
  match?: 'preview' | 'title' | 'citation';
  role?: string;
  author?: string;
  originalTitle?: string;
  templateHint?: 'filename' | 'folder';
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

// A request to compare the selected documents addresses the set itself.
// A comparison of two concepts in a chapter is still a targeted query.
export function compareSelected(question: string) {
  return /(?:对照|对比|比较|辨别|区分|逐一查看)\s*(?:所选|选中|这[些几批两三四五六七八九十]|两[份本篇个])|(?:这[些几批两三四五六七八九十]|所选|选中).{0,16}(?:各自|分别|区别|差异|异同|不同)|逐[份篇]对照|\b(?:compare|contrast|distinguish)\s+(?:these|both|the (?:two|selected)|all (?:of )?these)\b|\b(?:each|both) of (?:these|the selected) (?:sources|documents|files|originals)\b/iu.test(
    question,
  );
}

export function overviewRequested(question: string) {
  return /学习路径|学习顺序|从哪(?:里)?开始读|综述|全貌|整体介绍|概览|有哪些资料|概括|总结|梳理|归纳|\boverview\b|\bsummari[zs]e\b|\blearning path\b/iu.test(
    question,
  );
}
// Keep distinctive names even at the end of a long goal. Do not send the goal
// to a different tool or broaden the owner's scope to make up for a miss.
export function retrievalQuery(question: string) {
  if (question.length <= 350) return question;
  const exact = compactAddress(question, 350);
  if (exact !== undefined) return validText(exact, 350, '检索词');
  const keys = [...new Set(words(question).reverse())];
  const unique = new Set([...names(question).reverse(), ...keys]);
  // Do not split a name or the last UTF-16 pair at the boundary.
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
function mentions(text: string, name: string, skipMemberAccess = false) {
  if (!text.includes(name)) return false;
  // "Lu" in "Lunar" and "API" in "Capital" do not identify authors or works.
  if (!/^[a-z0-9]|[a-z0-9]$/.test(name)) return true;
  for (let i = text.indexOf(name); i >= 0; i = text.indexOf(name, i + 1)) {
    const before = text[i - 1] ?? '',
      after = text[i + name.length] ?? '';
    // A short file title can also be an identifier. "config.port" does
    // not attribute a claim to the article "Config". Authors, literal
    // title mentions elsewhere in the sentence and measurements still count.
    if (
      skipMemberAccess &&
      after === '.' &&
      /^[a-z_$][\w$]*$/u.test(name) &&
      /[a-z_$]/u.test(text[i + name.length + 1] ?? '')
    )
      continue;
    if (
      !(/[a-z0-9]/.test(before) && /^[a-z0-9]/.test(name)) &&
      !(/[a-z0-9]/.test(after) && /[a-z0-9]$/.test(name))
    )
      return true;
  }
  return false;
}
function named(d: Card, q: string, symbols?: Set<string>) {
  return (
    (q.length >= 2 && q.length < 4 && (key(d.label) === q || key(d.title) === q)) ||
    identities(d.title, d.label, d.author).some((k) => !symbols?.has(k) && mentions(q, k)) ||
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

// Group only the short, already scoped candidate list, never the whole
// vault. A matching file OR a shared URL can connect two groups. Distinct
// groups do not establish that the authors are independent.
export function sourceGroups(db: DatabaseSync, ids: string[]) {
  const group = new Map(ids.map((id) => [id, id]));
  if (group.size < 2) return group;
  const known = new Map<string, string>();
  for (const r of db
    .prepare('SELECT id,sha,url FROM items WHERE id IN (SELECT value FROM json_each(?))')
    .iterate(JSON.stringify([...group.keys()]))) {
    const id = String(r.id);
    const keys = [String(r.sha)];
    if (r.url) keys.push('url:' + String(r.url).split('#')[0]);
    for (const k of keys) {
      const other = known.get(k);
      if (!other) {
        known.set(k, id);
        continue;
      }
      const a = group.get(id)!,
        b = group.get(other)!;
      if (a !== b) for (const [doc, source] of group) if (source === b) group.set(doc, a);
    }
  }
  return group;
}

type Hit = { id: string; part: number };
type Read = (doc: Card, part: number, count: number) => Evidence[];

// Chapters can share most of a question's words. Prefer passages with
// details that distinguish a source within this clause's existing window.
// Count a word once per source, even when it appears in several passages.
function clauseLead(query: string, candidates: Iterable<Candidate>) {
  const keys = new Set(queryTerms(fold(query)));
  const sources = new Map<string, Set<string>>();
  const frequency = new Map<string, number>();
  const parts = Array.from(candidates, (hit) => {
    const terms = new Set(searchable(hit.text ?? '').filter((t) => keys.has(t)));
    const source = sources.get(hit.item) ?? new Set<string>();
    for (const t of terms) {
      if (!source.has(t)) frequency.set(t, (frequency.get(t) ?? 0) + 1);
      source.add(t);
    }
    sources.set(hit.item, source);
    return { hit, terms, source };
  });
  const weight = (terms: Set<string>) =>
    [...terms].reduce((sum, t) => sum + Math.log1p(sources.size / frequency.get(t)!), 0);
  let best = 0,
    lead: Candidate | undefined;
  for (const { hit, terms, source } of parts) {
    if (source.size < 2 || !hasSignal(hit.coverage)) continue;
    const score = weight(terms) + weight(source);
    if (score > best) {
      lead = hit;
      best = score;
    }
  }
  return lead;
}

// Search prose and code, not a link destination or a bare section name.
function body(text = '') {
  if (markdownMarker(text) || /^---\r?\n/.test(text)) return '';
  return text.replace(/!\[[^\]]*\]\([^)]*\)|\]\([^)]*\)|https?:\/\/\S+/giu, ' ');
}

// A qualified member or a file name may account for just one word in a
// long question. Require a complete spelling inside a visible passage.
// A short member can be qualified in the source but not the reverse.
function symbolTerms(query: string) {
  return new Set(
    (body(query).match(/[a-zA-Z][a-zA-Z0-9]*(?:[_.][a-zA-Z0-9]+)*/g) ?? [])
      .filter((s) => s.length >= 4 && s.length <= 48 && /[a-z][A-Z]|[_.]/.test(s))
      .map(fold),
  );
}
function symbolLead(db: DatabaseSync, scope: ScopeSQL, docs: Card[], query: string) {
  const symbols = symbolTerms(query);
  if (symbols.size !== 1) return;
  const [symbol] = symbols;
  const keys = queryTerms(fold(query));
  // Keep the stricter same-passage test for translated questions with
  // multiple named terms. A mention of just one is not sufficient.
  if (/\p{Script=Han}/u.test(query) && keys.some((t) => t !== symbol && /^[a-z][a-z._-]{2,}$/.test(t)))
    return;
  // ICU may index Object.member as a single token in existing libraries.
  const exact = lexical(db, symbol, scope, { literal: true, perItem: 8, limit: 32 });
  const options = [];
  for (const hit of exact.values()) {
    const terms = new Set(words(body(hit.text)));
    if (![...terms].some((t) => t === symbol || t.endsWith('.' + symbol))) continue;
    const doc = docs.find((d) => d.id === hit.item)!;
    const score =
      keys.filter((k) => terms.has(k)).length +
      Number(words(doc.label).includes(symbol)) +
      Number(hit.n <= 2 && terms.has(symbol));
    options.push({ hit, score });
  }
  // For a fixed candidate set, a tie should not depend on sync order.
  return options.sort(
    (a, b) => b.score - a.score || a.hit.n - b.hit.n || a.hit.item.localeCompare(b.hit.item),
  )[0]?.hit;
}

// Give a subquestion at most one more passage for details its opening
// missed. A weaker match may only supplement a source already represented.
function detail(query: string, candidates: Candidate[], rows: Evidence[]) {
  const keys = queryTerms(fold(query));
  const covered = new Set(rows.flatMap((row) => searchable(row.text)));
  const wanted = keys.filter((k) => !covered.has(k) && !/^[a-z]{1,3}$/.test(k));
  if (!wanted.length) return;
  let best = 0,
    pick: Hit | undefined;
  for (const { item: id, n: part, coverage, text } of candidates) {
    const seen = rows.some((r) => r.id === id);
    if (!seen && !hasSignal(coverage)) continue;
    const terms = new Set(searchable(body(text)));
    const extra = wanted.filter((k) => terms.has(k)).length;
    if (!extra) continue;
    const matched = keys.filter((k) => terms.has(k)).length;
    if (matched < 2) continue;
    const score = extra * 2 + matched + Number(seen);
    if (score > best) {
      pick = { id, part };
      best = score;
    }
  }
  return pick;
}

// The directory already embodies the owner's exact scope, including any
// requested history. Apply it inside the index query, never after a global cut.
function locate(
  db: DatabaseSync,
  docs: Card[],
  query: string,
  mode: 'single' | 'clause' | 'selected' | 'general',
) {
  const selected = mode === 'clause' || mode === 'selected';
  const scope = {
    where:
      "i.status IN ('pending','source','approved') AND p.item IN (SELECT value FROM json_each(?))" +
      (selected ? " AND p.role NOT IN ('system','tool')" : ''),
    values: [JSON.stringify(docs.map((d) => d.id))],
    originals: docs.some((d) => d.status === 'pending'),
  };
  const hits = lexical(db, query, scope, { perItem: mode === 'single' ? cap : 3, limit: 48 });
  const ordered = ranked(hits);
  const rows = ordered.filter((h) => hasSignal(h.coverage));
  // A long Chinese question may dilute two explicit technical terms.
  // Only use this fallback when every named term is in one scoped passage.
  if (selected && !rows.length && /\p{Script=Han}/u.test(query) && !anchors(query)) {
    const terms = queryTerms(fold(query)).filter((t) => /^[a-z][a-z._-]{2,}$/.test(t));
    if (terms.length >= 2) {
      const exact = lexical(db, terms.join(' '), scope, { perItem: 12, limit: 48 });
      const match = ranked(exact).find((hit) => {
        const present = new Set(words(body(hit.text)));
        return terms.every((t) => present.has(t));
      });
      if (match) rows.push(match);
    }
  }
  if (mode === 'clause' && rows.length > 1 && !rows[0].via.includes('literal')) {
    const lead = clauseLead(query, hits.values());
    const index = lead ? rows.indexOf(lead) : -1;
    if (index > 0) rows.unshift(...rows.splice(index, 1));
  }
  if (selected && !anchors(query) && !rows[0]?.via.includes('literal')) {
    const hit = symbolLead(db, scope, docs, query);
    if (hit) {
      const i = rows.findIndex((h) => h.item === hit.item && h.n === hit.n);
      if (i >= 0) rows.splice(i, 1);
      rows.unshift(hit);
    }
  }
  // Spend the first slots on distinct sources. Repeated imports must
  // not bury a different account or displace another cited passage.
  const groups = sourceGroups(
    db,
    rows.map((h) => h.item),
  );
  const seen = new Set<string>(),
    copies = new Set<string>();
  const leads: Hit[] = [],
    more: Hit[] = [],
    repeated: Hit[] = [];
  for (const { item: id, n: part } of rows) {
    const source = groups.get(id)!;
    const key = source + '#' + part;
    (copies.has(key) ? repeated : seen.has(source) ? more : leads).push({ id, part });
    seen.add(source);
    copies.add(key);
  }
  return { hits: [...leads, ...more, ...repeated], candidates: ordered };
}

// Folder headings provide navigation only. Spend the normal search budget
// on different originals, keeping their real source positions and roles.
export function folderPreview(db: DatabaseSync, docs: Card[], read: Read) {
  const first = readingStart(db);
  const found: Evidence[] = [];
  let left = budget;
  for (const d of docs) {
    const part = first(d.id);
    if (!part) continue;
    const [row] = read(d, part, 1);
    if (!row || row.text.length > left) continue;
    found.push({ ...row, match: 'preview' });
    left -= row.text.length;
    if (found.length === cap) break;
  }
  return found;
}

export function passages(
  db: DatabaseSync,
  docs: Card[],
  query: string,
  read: Read,
  single: boolean,
  readingOrder: Hit[] = [],
  related: (Hit & { via: 'summary' | 'wiki' })[] = [],
  selection = false,
) {
  if (!docs.length) return [];
  const q = key(query);
  const code = codeFilter(q);
  const exact = anchors(query);
  // In a selected collection the first named title can answer only half
  // of a compound question. Give each specific clause a chance to locate
  // evidence inside that same set, sharing one result and character cap.
  const questions =
    selection && !exact && docs.length > 1
      ? clauses(query)
          .map((s) => s.trim())
          .filter((s) => words(s).length >= 2)
          .slice(0, 3)
      : [];
  const compound = questions.length > 1;
  const comparing = selection && !exact && compareSelected(query);
  // A symbol in a pasted heading can occur in many titles. In a selected
  // question it locates the original passage, not every matching preface.
  const symbols =
    selection && !exact && !overviewRequested(query) && words(q).length > 1
      ? symbolTerms(query)
      : undefined;
  const targets = docs.filter((d) =>
    code ? code([d.title, d.label].join(' ')) : !exact && named(d, q, symbols),
  );
  const titleHit = (d: Card) => key(d.title) === q || key(d.label) === q;
  if (targets.length > 1) targets.sort((a, b) => Number(titleHit(b)) - Number(titleHit(a)));
  const focused =
    !exact &&
    targets.length > 0 &&
    targets.length <= cap &&
    !/其他|别的|相似|类似|另一|另一个|独立来源|反例|\b(?:other|similar|independent|another) sources?\b|counterexamples?/i.test(
      q,
    );
  const pool = focused && !comparing ? targets : docs;
  const byId = new Map((compound ? docs : pool).map((d) => [d.id, d]));
  // A scoped learning path can navigate by chapter without sending the
  // draft's wording to a model or taking a lead paragraph from every source.
  const guided =
    readingOrder.length &&
    (comparing || (!compound && !exact && (!targets.length || single) && overviewRequested(query)));
  const mode = single ? 'single' : selection && !compound ? 'selected' : 'general';
  const hits = guided ? readingOrder : locate(db, pool, query, mode).hits;
  // A title-only match should open on readable text, not a heading or the
  // system prompt at the start of an exported conversation.
  let first: ReturnType<typeof readingStart> | undefined;
  const leads = targets.slice(0, cap).flatMap((d) => {
    const hit = hits.find((h) => h.id === d.id);
    if (hit) return [hit];
    const part = (first ??= readingStart(db))(d.id);
    return part ? [{ id: d.id, part }] : [];
  });
  const rows: Evidence[] = [];
  const limit = guided ? 24 : cap;
  let left = guided ? 7800 : budget;
  function add({ id, part }: Hit) {
    const d = byId.get(id);
    if (!d || rows.length >= limit || rows.some((e) => e.id === id && e.part === part)) return;
    let [e] = read(d, part, 1);
    if (!e || ((guided || selection) && (e.role === 'tool' || e.role === 'system'))) return;
    // Keep literal matches and numerical addresses exact. For a question
    // that matched only a heading, cite its actual body at its own position.
    if (
      selection &&
      !exact &&
      part < d.parts &&
      e.role === 'author' &&
      /\.(md|mdx|markdown)$/iu.test(d.filename) &&
      markdownMarker(e.text) &&
      !key(e.text).includes(q)
    ) {
      const level = e.text.match(/^#+/)?.[0].length;
      for (const next of read(d, part + 1, 3)) {
        const heading = next.text.match(/^#+/)?.[0].length;
        if (next.role !== e.role || (heading && (!level || heading <= level))) break;
        if (markdownMarker(next.text)) continue;
        e = next;
        break;
      }
    }
    if (e.text.length > left || rows.some((r) => r.id === id && r.part === e.part)) return;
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
  for (const hit of leads) {
    if (code && !hits.some((h) => h.id === hit.id)) {
      const d = byId.get(hit.id)!;
      const first = read(d, hit.part, 1)[0];
      if (!first || recordCodes(first.text).length) continue;
    }
    const before = rows.length;
    add(hit);
    if (rows.length > before && !hits.some((h) => h.id === hit.id)) rows[before].match = 'title';
  }
  for (const d of targets.slice(0, cap)) {
    if (!exact && d.clipping && d.parts <= 3)
      for (let part = 1; part <= d.parts; part++) add({ id: d.id, part });
  }
  if (comparing) {
    const seen = new Set(rows.map((r) => r.id));
    for (const hit of readingOrder) {
      if (seen.has(hit.id)) continue;
      add(hit);
      seen.add(hit.id);
    }
  }
  if (compound) {
    if (hits.length) add(hits[0]);
    const results = questions.map((question) => locate(db, docs, question, 'clause'));
    for (const { hits } of results) if (hits[0]) add(hits[0]);
    if (rows.length && rows.every((e) => e.id === rows[0].id))
      for (const { hits: result } of results) {
        const hit = result.find((h) => h.id !== rows[0].id);
        if (hit) add(hit);
      }
    for (const [i, result] of results.entries()) {
      if (rows.length >= limit) break;
      if (!result.hits.length) continue;
      const hit = detail(questions[i], result.candidates, rows);
      if (hit) add(hit);
    }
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

// Keep decimal points intact. For a table or comparison, check each
// unambiguously paired ID and value as well as the complete statement.
const clauses = (text: string) =>
  text.split(
    /[\n;；。!?！？]|(?<=\.)\s+|(?<=[%％×x倍])\s*(?:[,，]|and\b|but\b|while\b|vs\b|和|与|而|对比)/iu,
  );

export function missingAnchors(text: string, rows: Evidence[]) {
  const missing = new Set(anchorGaps(text, rows));
  if (recordCodes(text).length > 1 && metrics(text).length) {
    for (const clause of clauses(text)) {
      if (recordCodes(clause).length !== 1 || !metrics(clause).length) continue;
      for (const gap of anchorGaps(clause, rows)) missing.add(gap);
    }
  }
  return [...missing];
}

function anchorGaps(text: string, rows: Evidence[]) {
  const ids = recordCodes(text);
  const values = [...new Set(metrics(text))];
  if (!ids.length && !values.length) return [];
  const found = new Set<string>();
  for (const e of rows) {
    const codes = recordCodes(e.text);
    const labels = recordCodes([e.title, e.originalTitle].join(' '));
    for (const code of codes.length ? codes : labels) found.add(code);
    if (!values.length) continue;
    if (ids.length === 1 && !(codes.length ? codes : labels).includes(ids[0])) continue;
    // A table may contain several records in one passage.
    const spans =
      ids.length === 1 && codes.length > 1
        ? clauses(e.text).filter((s) => recordCodes(s).includes(ids[0]))
        : [e.text];
    for (const span of spans) for (const v of metrics(span)) found.add(v);
  }
  return [...ids, ...values].filter((k) => !found.has(k));
}

// Check only observable conflicts. A valid number alone cannot establish that
// the cited author, named work or exact metric is the one in the sentence.
// Exact measurements and identifiers in a cited claim must actually occur
// there. This does not settle causality, arithmetic or semantic entailment.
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
    const authors = identities('', '', e.author || '');
    for (const name of identities(e.originalTitle || e.title, e.title, e.author || '')) {
      if (mentions(sentence, name, !authors.includes(name)) && !cited.some((c) => contains(c, name)))
        return true;
    }
  }
  return missingAnchors(text, cited).length > 0;
}
