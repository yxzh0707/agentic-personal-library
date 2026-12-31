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
import { continuesBlock, validText } from './parse.ts';
import { historyRequested, latestRequested } from './projects.ts';
import { viewParts } from './storage.ts';
import { markdownMarker, readingStart, projectLinks, type Card } from './reading.ts';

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
  challengeChanged?: true;
  via?: 'summary' | 'wiki';
  match?: 'preview' | 'title' | 'citation';
  linkedFrom?: Pin;
  term?: string;
  fromHeading?: true;
  role?: string;
  author?: string;
  originalTitle?: string;
  templateHint?: Card['templateHint'];
  revision?: number;
  parts?: number;
  published?: string;
  accessed?: string;
  extent?: string;
  url?: string;
  pins?: Pin[];
  challengePins?: Pin[];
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

// Navigation only. No truth or completeness is inferred from word overlap.
// A shared topic alone cannot supply the other half of a question. Ignore
// incidental words in URLs, title previews, templates and older snapshots.
function questionParts(query: string) {
  return clauses(query)
    .map((s) => s.trim())
    .filter((s) => words(s).length >= 2);
}

function leadsFor(questions: string[]) {
  // In "what was required / what actually happened" the same nouns
  // occur on both sides. A plan cannot fill either evidentiary gap.
  const rule = /应由|应当|必须|须由|规定|规范|要求|\b(?:must|shall|required|requires?|policy|should)\b/iu;
  const outcome = /实际|实测|最终|\b(?:actually|observed|measured|in practice)\b/iu;
  const plan = /预计|计划|暂定|拟由|打算|\b(?:scheduled?|plans?|planned|proposed|expected to|will)\b/iu;
  const compare =
    questions.length === 2 &&
    questions.some((s) => rule.test(s) && !outcome.test(s)) &&
    questions.some((s) => outcome.test(s));
  const terms = questions.map((s) => {
    const keys = new Set(queryTerms(s));
    return new Set(
      words(s).filter(
        (t) =>
          keys.has(t) &&
          !/^(?:an|by|at|or|if|we|be|being|when|whose|could|would|should|than|their|before|after|during|used|using|needed|怎样)$/u.test(
            t,
          ),
      ),
    );
  });
  return questions.map((question, i) => {
    const symbols = [...symbolTerms(question)];
    const keys = [...terms[i]];
    // A named component can be the only difference between two procedures.
    // Missing names weaken a suggestion without suppressing the original.
    const mixed = /\p{Script=Han}/u.test(question);
    const names = mixed
      ? keys.filter((t) => /^[a-z][a-z_.-]{2,}$/.test(t))
      : [...question.matchAll(/\b[A-Z][A-Za-z]{2,}\b/g)]
          .filter((m) => m.index > 0)
          .map((m) => fold(m[0]))
          .filter((t) => terms[i].has(t));
    const distinct = new Set(keys.filter((t) => !terms.some((set, j) => i !== j && set.has(t))));
    const quoted = Array.from(question.matchAll(/["“《\x60]([^"”》\x60\n]{2,64})["”》\x60]/gu), (m) =>
      fold(m[1]),
    );
    const shared = keys.filter((t) => !distinct.has(t));
    const paired = compare && shared.length > 0;
    const required = paired && !outcome.test(question);
    const match = (text: string, heading?: string) => {
      const content = body(text);
      if (!content || quoted.some((t) => !fold(content).includes(t))) return [];
      const present = new Set(words(content));
      if (
        paired &&
        (plan.test(content) ||
          required !== rule.test(content) ||
          !shared.every((t) => present.has(t)) ||
          !names.every((t) => present.has(t)))
      )
        return [];
      for (const t of symbols) {
        if (![...present].some((p) => p === t || p.endsWith('.' + t))) {
          // A rule in a list may name its subject only in the original
          // heading. The body still needs two terms of its own.
          if (
            symbols.length !== 1 ||
            !heading ||
            fold(heading) !== t ||
            keys.filter((k) => present.has(k)).length < 2
          )
            return [];
        }
        present.add(t);
      }
      const found = keys.filter((t) => present.has(t));
      // "Required" and "must" need not share a token. An explicit rule
      // for the common subject already distinguishes the two sides.
      if (!required && !(paired && quoted.length) && !found.some((t) => distinct.has(t))) return [];
      if (
        !quoted.length &&
        !symbols.some((t) => distinct.has(t)) &&
        (found.length < 2 || found.length * 3 < keys.length)
      )
        return [];
      return found;
    };
    const direct = (hits: string[]) =>
      hits.length >= 2 &&
      hits.length * 2 >= keys.length &&
      ((!mixed && hits.length >= 3) || names.every((t) => hits.includes(t)));
    return {
      question,
      match,
      distinct,
      direct,
      required,
      symbol: symbols.length === 1 ? symbols[0] : undefined,
    };
  });
}

function leadEligible(e: Evidence) {
  return (
    e.kind === 'source' &&
    e.latestSaved !== false &&
    !e.templateHint &&
    e.role !== 'system' &&
    e.role !== 'tool' &&
    e.match !== 'preview' &&
    e.match !== 'title'
  );
}

function explicitQuestions(query: string) {
  if (query.length > 350 || !/[?？;；]\s*\S/u.test(query) || historyRequested(query)) return [];
  const questions = questionParts(query);
  if (
    questions.length < 2 ||
    questions.length > 3 ||
    questions.length !== query.split(/[?？;；]/u).filter((s) => s.trim()).length
  )
    return [];
  return questions;
}

// Recompute from the actual returned originals, including after budget
// cuts and optional follow-ups. These addresses are local to this packet.
export function questionEvidence(query: string, originals: Evidence[]) {
  const questions = explicitQuestions(query);
  if (!questions.length || anchors(query)) return;
  return leadsFor(questions).map(({ question, match, direct }) => {
    const ranked = originals
      .flatMap((e, i) => {
        const hits = leadEligible(e) ? match(e.text, e.fromHeading ? e.title : undefined) : [];
        return hits.length ? [{ ref: i + 1, id: e.id, hits }] : [];
      })
      .sort((a, b) => b.hits.length - a.hits.length);
    // Keep weak overlap available to readers without suggesting it as a
    // citation to a generator. Even strong overlap is only a reading lead.
    const strong = ranked.filter((r) => direct(r.hits));
    const first = strong[0];
    if (!first) return { question, refs: [], ...(ranked.length ? { related: [ranked[0].ref] } : {}) };
    const second =
      strong.find((r) => r.hits.some((t) => !first.hits.includes(t))) ??
      strong.find((r) => r.id !== first.id);
    return { question, refs: second ? [first.ref, second.ref] : [first.ref] };
  });
}

// In a single project, the order of a sync batch carries no meaning.
// Keep the usual chronology for an explicit time or version request.
function stableProject(docs: Card[], query: string) {
  const project = docs[0]?.linked?.project;
  return (
    !!project &&
    !historyRequested(query) &&
    !latestRequested(query) &&
    docs.every((d) => d.linked?.project === project)
  );
}

// The directory already embodies the owner's exact scope, including any
// requested history. Apply it inside the index query, never after a global cut.
function passageScope(docs: Card[], selected: boolean, query: string): ScopeSQL {
  return {
    stable: stableProject(docs, query),
    where:
      "i.status IN ('pending','source','approved') AND p.item IN (SELECT value FROM json_each(?))" +
      (selected ? " AND p.role NOT IN ('system','tool')" : ''),
    values: [JSON.stringify(docs.map((d) => d.id))],
    originals: docs.some((d) => d.status === 'pending'),
  };
}

// Only supplement a search that stopped at one original. Resolve references
// inside the same already-filtered project. No recursion, disk or network.
function referenced(db: DatabaseSync, docs: Card[], query: string, rows: Evidence[]) {
  const lead = rows[0];
  if (!lead || rows.some((r) => r.id !== lead.id || key(r.text).includes(query))) return [];
  const seed = docs.find((d) => d.id === lead.id);
  if (!seed?.linked || seed.superseded || seed.kind !== 'document') return [];
  const keys = queryTerms(query).filter((t) => !/^(?:when|should|whose|use|would|could)$/.test(t));
  if (keys.length < 2) return [];

  const { project } = seed.linked;
  const paths = new Map<string, Card>();
  for (const d of docs) {
    if (d.linked?.project === project && d.id !== seed.id && !d.superseded && d.kind === 'document')
      paths.set(d.linked.path, d);
  }
  if (!paths.size) return [];
  const from = new Map<string, number>();
  const targets: Card[] = [];
  for (const link of projectLinks(db, seed)) {
    const target = paths.get(link.path);
    if (!target || from.has(target.id)) continue;
    from.set(target.id, link.part);
    targets.push(target);
    if (targets.length === 12) break;
  }
  if (!targets.length) return [];
  const hits = lexical(db, query, passageScope(targets, true, query), { perItem: 8, limit: 48 });
  const candidates = ranked(hits)
    .map((h) => {
      const text = fold(body(h.text));
      return { id: h.item, part: h.n, terms: keys.filter((t) => mentions(text, t)) };
    })
    .sort((a, b) => b.terms.length - a.terms.length);
  // Require two terms in one real passage. Take at most one other strong
  // match or a neighbouring passage that supplies a missing detail.
  const first = candidates[0];
  if (!first || first.terms.length < 2) return [];
  // Old snapshots may cut a matching table row in two. Keep each half
  // independently addressable. Never join two quotes into a synthetic one.
  const [part, tail] = viewParts(db, first.id, first.part, 2);
  const splitRow =
    /(?:^|\n)\|[^\n]*[^|\n]$/.test(part.text) &&
    continuesBlock(part, tail) &&
    tail.text.split('\n', 1)[0].endsWith('|');
  const next = splitRow
    ? { id: first.id, part: tail.n }
    : candidates
        .slice(1)
        .find(
          (h) =>
            h.id === first.id &&
            (h.terms.length === first.terms.length ||
              (Math.abs(h.part - first.part) === 1 && h.terms.some((t) => !first.terms.includes(t)))),
        );
  const linkedFrom = {
    id: seed.id,
    revision: seed.revision,
    part: from.get(first.id)!,
    label: seed.label,
    sourceVersion: seed.sourceVersion,
  };
  return (next ? [first, next] : [first]).map((hit) => ({ ...hit, linkedFrom }));
}

// Resolve a local glossary entry against an explicit mapping in another
// matching section. A shared identifier is a lead, never an alias to store.
function termPair(db: DatabaseSync, docs: Map<string, Card>, query: string, rows: Evidence[]) {
  const keys = queryTerms(query);
  if (keys.length < 3) return;
  const scope = new Set<string>();
  const definitions = new Map<string, Hit | null>();
  const mappings = new Map<string, Hit | null>();
  const record = (table: Map<string, Hit | null>, key: string, hit: Hit) =>
    table.set(key, table.has(key) ? null : hit);
  const section = (at: string) =>
    at
      .replace(/ · \d+$/, '')
      .split(' · ')
      .slice(1)
      .join(' · ');
  const matched = (s: string) => new Set(words(s).filter((word) => keys.includes(word)));
  for (const row of rows) {
    const doc = docs.get(row.id);
    if (
      !doc?.linked ||
      doc.superseded ||
      doc.templateHint ||
      row.role !== 'author' ||
      doc.kind !== 'document' ||
      !/\.(?:md|mdx|markdown)$/iu.test(doc.linked.path)
    )
      continue;
    const start = Math.max(1, row.part - 3);
    const window = viewParts(db, row.id, start, 7);
    const heading = section(window[row.part - start].at);
    const shared = matched(heading);
    if (
      shared.size < 2 ||
      scope.has(row.id + heading) ||
      window.some((p) => /^\s*(?:\x60{3,}|~{3,})/m.test(p.text))
    )
      continue;
    scope.add(row.id + heading);
    for (const p of window) {
      if (p.role !== 'author' || section(p.at) !== heading) continue;
      const hit = { id: doc.id, part: p.n };
      for (const line of p.text.split('\n')) {
        const entry = /^\s*\|\s*\x60([A-Za-z][\w.-]{2,47})\x60\s*\|([^|]+)\|/.exec(line);
        if (entry && [...matched(entry[2])].some((word) => !shared.has(word)))
          record(definitions, doc.linked.project + '/' + entry[1], hit);
        for (const m of line.matchAll(
          /\x60([A-Za-z][\w.-]{2,47})\x60\s*(?:对应|映射到|maps to|corresponds to|→|=>)\s*\x60[\w.-]+\x60/giu,
        ))
          record(mappings, doc.linked.project + '/' + m[1], hit);
      }
    }
    if (scope.size >= 4) break;
  }
  const pairs = [...definitions].flatMap(([key, from]) => {
    const to = mappings.get(key);
    return from && to && from.id !== to.id ? [{ term: key.split('/')[1], from, to }] : [];
  });
  if (pairs.length === 1) return pairs[0];
}

function locate(
  db: DatabaseSync,
  docs: Card[],
  query: string,
  mode: 'single' | 'clause' | 'selected' | 'general',
) {
  const selected = mode === 'clause' || mode === 'selected';
  const scope = passageScope(docs, selected, query);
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
  // A named title can answer only half a compound question. Give each
  // clause the same opportunity within the caller's authorized directory,
  // regardless of how they opened it. All clauses share the original cap.
  // Even inside one long file, a repeated checklist can hide a second
  // answer. Only split an explicit question there, never an overview.
  const questions = exact
    ? []
    : docs.length > 1
      ? questionParts(query).slice(0, 3)
      : overviewRequested(query)
        ? []
        : explicitQuestions(query);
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
  if (targets.length > 1) {
    const stable = stableProject(targets, query);
    targets.sort(
      (a, b) => Number(titleHit(b)) - Number(titleHit(a)) || (stable ? a.id.localeCompare(b.id) : 0),
    );
  }
  const focused =
    !exact &&
    targets.length > 0 &&
    targets.length <= cap &&
    !/其他|别的|相似|类似|另一|另一个|独立来源|反例|\b(?:other|similar|independent|another) sources?\b|counterexamples?/i.test(
      q,
    );
  const pool = focused && !comparing ? targets : docs;
  const byId = new Map(docs.map((d) => [d.id, d]));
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
  function add({ id, part }: Hit, linkedFrom?: Pin) {
    const d = byId.get(id);
    if (!d || rows.length >= limit || rows.some((e) => e.id === id && e.part === part)) return;
    let [e] = read(d, part, 1);
    if (!e || ((guided || selection || compound) && (e.role === 'tool' || e.role === 'system'))) return;
    // Keep literal matches and numerical addresses exact. For a question
    // that matched only a heading, cite its actual body at its own position.
    if (
      !single &&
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
    if (linkedFrom) e.linkedFrom = linkedFrom;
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
  const results = compound ? questions.map((question) => locate(db, docs, question, 'clause')) : [];
  if (compound) {
    if (hits.length) add(hits[0]);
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
  if (
    !single &&
    !guided &&
    !comparing &&
    !exact &&
    !/\d/u.test(q) &&
    !overviewRequested(query) &&
    !historyRequested(query) &&
    rows.length &&
    rows.length < limit
  ) {
    for (const hit of referenced(db, docs, q, rows)) add(hit, hit.linkedFrom);
    if (!compound && rows.length <= limit - 2 && rows.some((r) => r.id !== rows[0].id)) {
      const pair = termPair(db, byId, q, rows);
      if (pair) {
        const matches = [pair.from, pair.to].map((hit) => {
          add(hit);
          return rows.find((r) => r.id === hit.id && r.part === hit.part);
        });
        if (matches.every(Boolean)) for (const row of matches) row!.term = pair.term;
      }
    }
  }
  // Fill a missing lead or check a parallel rule in the same lexical window,
  // keeping the original shared budget and all explicit scope filters.
  if (
    compound &&
    rows.length < limit &&
    !guided &&
    !comparing &&
    !overviewRequested(query) &&
    !historyRequested(query)
  ) {
    const lookups = leadsFor(questions);
    for (const [i, { match, distinct, symbol }] of lookups.entries()) {
      if (rows.length >= limit) break;
      const seen = new Set(
        rows.filter(leadEligible).flatMap((r) => match(r.text, r.fromHeading ? r.title : undefined)),
      );
      const hit = results[i].candidates.find((c) => {
        const d = byId.get(c.item)!;
        if (d.superseded || d.templateHint || !c.text) return false;
        const missing = (t: string) => distinct.has(t) && !seen.has(t);
        if (match(c.text).some(missing)) return true;
        // Confirm that this heading actually governs the passage. An
        // owner alias or a different H1 elsewhere in the file cannot do so.
        return (
          symbol &&
          fold(d.label) === symbol &&
          match(c.text, d.label).some(missing) &&
          read(d, c.n, 1)[0]?.fromHeading
        );
      });
      if (hit) add({ id: hit.item, part: hit.n });
    }
    // Two current policies can match the same words but name different
    // people. Spend one spare slot only after checking both questions.
    const rule = lookups.findIndex((q) => q.required);
    if (rule >= 0 && rows.length < limit) {
      const { match, direct } = lookups[rule];
      const matches = rows.filter((r) => leadEligible(r) && direct(match(r.text)));
      const first = matches[0];
      const project = first && byId.get(first.id)?.linked?.project;
      if (project && matches.length === 1) {
        const other = results[rule].candidates.find((c) => {
          const d = byId.get(c.item)!;
          return (
            d.linked?.project === project &&
            !d.superseded &&
            !d.templateHint &&
            c.item !== first.id &&
            c.text &&
            c.text !== first.text &&
            direct(match(c.text))
          );
        });
        if (other) add({ id: other.item, part: other.n });
      }
    }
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
