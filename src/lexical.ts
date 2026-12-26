// One lexical path for the workbench, CLI and agent. This module sees only
// original passages. Navigation hints and approved judgments have other roles.
import type { DatabaseSync } from 'node:sqlite';
import { anchors, fold, searchable } from './knowledge.ts';
import { projection } from './read-model.ts';
import { historyRequested, projectRows, sourceVersions } from './projects.ts';

export const originalTables = ' FROM parts p JOIN items i ON i.id=p.item ';
export type ScopeSQL = { where: string; values: string[]; originals?: boolean };

export type Selection = {
  originals?: boolean;
  id?: string;
  topic?: string;
  project?: string;
  pending?: boolean;
};
export function originalScope(db: DatabaseSync, query: string, opts: Selection): ScopeSQL {
  const { originals, id } = opts;
  let where = originals
    ? "i.status IN ('pending','source','approved')"
    : "i.status IN ('source','approved')";
  const values: string[] = [];
  if (id) {
    where += ' AND p.item=?';
    values.push(id);
  } else if (!historyRequested(query)) {
    const older = [...sourceVersions(db)].filter(([, v]) => v.superseded).map(([id]) => id);
    if (older.length) {
      where += ' AND p.item NOT IN (SELECT value FROM json_each(?))';
      values.push(JSON.stringify(older));
    }
  }
  const filters = [where];
  if (opts.pending) filters.push("i.status='pending'");
  if (opts.project) {
    filters.push(`p.item IN (SELECT item FROM (${projectRows}) WHERE project=?)`);
    values.push(opts.project);
  }
  if (opts.topic) {
    const filed =
      "EXISTS (SELECT 1 FROM topics t WHERE t.item=p.item AND (t.path=? OR instr(t.path,?||'/')=1))";
    // Use the same directory as the shelf. Never return unapproved draft text.
    const intake =
      "i.status='source' AND EXISTS (SELECT 1 FROM json_each((SELECT data FROM drafts WHERE item=i.id AND revision=1),'$.topics') WHERE value=? OR instr(value,?||'/')=1)";
    const proposed =
      "i.status='pending' AND EXISTS (SELECT 1 FROM json_each((SELECT data FROM drafts WHERE item=i.id ORDER BY revision DESC LIMIT 1),'$.topics') WHERE value=? OR instr(value,?||'/')=1)";
    filters.push('(' + [filed, intake, ...(opts.originals ? [proposed] : [])].join(' OR ') + ')');
    values.push(opts.topic, opts.topic);
    values.push(opts.topic, opts.topic);
    if (opts.originals) values.push(opts.topic, opts.topic);
  }

  return { where: filters.join(' AND '), values, originals };
}

// Old vaults only indexed approved documents. Compute the exception list once
// per database state. A read-only request never repairs or approves anything.
const unindexed = projection((db) => {
  if (!db.prepare("SELECT 1 FROM items WHERE status='pending' LIMIT 1").get()) return [];
  // FTS5 keeps one size entry per indexed passage. Use the small row count
  // only as a fast path under the one-entry-per-live-passage invariant.
  // Builds without that optional shadow table take the compatibility path.
  if (
    db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='idx_docsize'").get() &&
    db
      .prepare(
        `SELECT 1 WHERE (SELECT count(*) FROM idx_docsize) =
        (SELECT count(*) FROM parts) - (SELECT count(*) FROM parts WHERE item IN
          (SELECT id FROM items WHERE status IN ('rejected','withdrawn')))`,
      )
      .get()
  )
    return [];
  return db
    .prepare(
      `WITH indexed AS (SELECT item,count(*) n FROM idx GROUP BY item)
    SELECT id FROM items i LEFT JOIN indexed ON i.id=indexed.item
    WHERE status='pending' AND coalesce(indexed.n,0) < (SELECT count(*) FROM parts WHERE item=i.id)`,
    )
    .all()
    .map((r) => String(r.id));
});

export type Candidate = {
  item: string;
  n: number;
  text?: string;
  via: string[];
  coverage: number;
  similarity?: number;
};

export function hasSignal(coverage: number, similarity = 0) {
  return coverage >= 0.25 || similarity >= 0.6;
}

const filler =
  /^(?:what|which|who|where|why|how|do|does|did|will|was|has|had|have|is|it|to|as|of|my|me|in|on|about|please|show|find|tell|latest|current|version|是什|么是|的是|的吗|一下|请问|在哪|哪里|是否|怎么|有关|最新|当前|目前|比较|什么|有哪|如何|哪些|的原|原因是)$/u;
export function queryTerms(query: string) {
  return [...new Set(searchable(query))].filter((k) => !filler.test(k)).slice(0, 60);
}

// Short reviewed texts can be searched in memory. Avoid ICU segmentation
// on exact hits and on rows without a single possible term. No source or
// judgment gets a relevance boost from a tag or the number of prior clicks.
export function textMatch(query: string, literal = false) {
  const q = fold(query);
  const anchor = !literal && anchors(q);
  const keys = literal || anchor ? [] : queryTerms(q);
  return (body: string) => {
    if (anchor) return { exact: anchor.matches(body), coverage: 0 };
    const text = fold(body);
    const exact = text.includes(q);
    if (exact || !keys.some((k) => text.includes(k))) return { exact, coverage: exact ? 1 : 0 };
    const terms = new Set(searchable(text));
    return { exact, coverage: keys.filter((k) => terms.has(k)).length / keys.length };
  };
}

const token = (word: string) => '"' + word.replaceAll('"', '""') + '"';
type Row = { item: string; n: number; text: string; terms?: string };
export function lexical(
  db: DatabaseSync,
  query: string,
  scope: ScopeSQL,
  options: { literal?: boolean; perItem?: number; limit?: number } = {},
) {
  const { where, values } = scope;
  const { literal, perItem, limit = 160 } = options;
  const q = fold(query);
  const keys = queryTerms(q);
  const anchor = !literal && anchors(q);
  const hits = new Map<string, Candidate>();
  const counts = new Map<string, number>();
  const missing = scope.originals && !literal ? unindexed(db) : [];

  function accept(row: Row, via: string, exact: boolean, coverage: number) {
    const { item, n, text } = row;
    const ref = item + '#' + n;
    if (hits.has(ref)) return;
    const full = perItem && (counts.get(item) ?? 0) >= perItem;
    if (full || hits.size >= limit) {
      // Legacy rows have no index order. Keep the same bounded window and
      // let a strong late hit displace a weaker one, even in a single file.
      if (via !== 'lexical') return;
      let min = (exact ? 2 : 0) + coverage;
      let drop: string | undefined;
      for (const [k, h] of hits) {
        if (full && h.item !== item) continue;
        const score = lexicalScore(h);
        if (score < min) {
          min = score;
          drop = k;
        }
      }
      if (!drop) return;
      const prior = hits.get(drop)!.item;
      counts.set(prior, counts.get(prior)! - 1);
      hits.delete(drop);
    }
    counts.set(item, (counts.get(item) ?? 0) + 1);
    hits.set(ref, { item, n, text, coverage, via: exact && via !== 'literal' ? ['literal', via] : [via] });
  }

  function consider(row: Row, via: string) {
    const exact = anchor ? anchor.matches(row.text) : fold(row.text).includes(q);
    if (!exact && (literal || anchor)) return;
    if (exact) return accept(row, via, true, 1);
    const terms = new Set(row.terms?.split(' ') ?? searchable(row.text));
    const coverage = keys.filter((k) => terms.has(k)).length / Math.max(keys.length, 1);
    if (coverage) accept(row, via, exact, coverage);
  }

  // Literal mode preserves substring semantics, including punctuation and
  // symbols that aren't tokenized. It never loads an encoder.
  if (literal || (!keys.length && !anchor)) {
    const rows = db.prepare(
      'SELECT p.item,p.n,p.text' +
        originalTables +
        'WHERE ' +
        where +
        ' AND instr(lower(p.text),lower(?))>0 ORDER BY i.created DESC,p.item,p.n',
    );
    for (const row of rows.iterate(...values, query)) {
      accept(row as Row, 'literal', true, 1);
      if (hits.size >= limit) break;
    }
    return hits;
  }

  // Restrict the index BEFORE the window, including on the OR fallback.
  // Full matches can stream directly from the posting list. Use BM25 for
  // partial questions so a frequent word cannot bury a rare clue.
  function collect(match: string, mode: 'phrase' | 'all' | 'some', until = limit, required?: string) {
    if (hits.size >= until) return;
    const phrase = mode === 'phrase';
    const stmt = db.prepare(
      `SELECT p.item,p.n,p.text,idx.text AS terms FROM idx
      JOIN parts p ON p.item=idx.item AND p.n=idx.n JOIN items i ON i.id=p.item
      WHERE idx MATCH ? AND ${where} ${phrase ? ' AND instr(lower(p.text),?)>0' : ''}
      ORDER BY ${mode === 'some' ? 'rank' : 'idx.rowid DESC'}`,
    );
    for (const r of stmt.iterate('text : (' + match + ')', ...values, ...(phrase ? [q] : []))) {
      const row = r as Row;
      if (required && anchor) {
        if (!anchor.extract(row.text).includes(required)) continue;
        accept(row, 'fts', true, 1);
      } else consider(row, 'fts');
      if (hits.size >= until) break;
    }
  }

  if (anchor) {
    // Split the window among named records. Validate the complete identifier
    // before counting it, even if there are thousands of similar numbers.
    const wanted = anchor.keys.slice(0, 12);
    for (const [i, ref] of wanted.entries()) {
      const until = hits.size + Math.ceil((limit - hits.size) / (wanted.length - i));
      const parts = searchable(ref);
      // The tokenizer keeps the x in 15x and splits it off in 15 ×.
      if (parts.length) {
        const match = parts.map(token).join(' AND ');
        collect(
          ref.endsWith('×') ? match + ' OR ' + token(ref.slice(0, -1) + 'x') : match,
          'all',
          until,
          ref,
        );
      } else {
        // e.g. Q-7 or 5%: ICU omits their one-character tokens.
        const digit = ref.match(/[0-9]/)![0];
        const rows = db.prepare(
          'SELECT p.item,p.n,p.text' + originalTables + 'WHERE ' + where + ' AND p.text GLOB ?',
        );
        for (const row of rows.iterate(
          ...values,
          '*[' + digit + String.fromCharCode(digit.charCodeAt(0) + 0xfee0) + ']*',
        )) {
          if (anchor.extract(String(row.text)).includes(ref)) accept(row as Row, 'literal', true, 1);
          if (hits.size >= until) break;
        }
      }
    }
  } else {
    const tokens = keys.map(token);
    const all = tokens.join(' AND ');
    // The contiguous phrase outranks a bag of words, even when newer
    // near-misses would fill the entire budget or a document's quota.
    if (tokens.length > 1) collect(all, 'phrase');
    collect(all, 'all');
    if (tokens.length > 1) collect(tokens.join(' OR '), 'some');
  }

  if (missing.length) {
    const rows = db.prepare(
      'SELECT p.item,p.n,p.text' +
        originalTables +
        'WHERE ' +
        where +
        ' AND p.item IN (SELECT value FROM json_each(?))',
    );
    for (const row of rows.iterate(...values, JSON.stringify(missing))) consider(row as Row, 'lexical');
  }
  return hits;
}

function lexicalScore(hit: Candidate) {
  return (hit.via.includes('literal') ? 2 : 0) + hit.coverage;
}

// A semantic match is an address. Explicit text or a record number wins,
// and within each tier equal hits preserve the index rank.
export function ranked(hits: Map<string, Candidate>, hybrid = false) {
  const score = (h: Candidate) => lexicalScore(h) + (hybrid ? 0.8 * ((h.similarity ?? 0) - h.coverage) : 0);
  // Preserve the original order of equally relevant turns from one exchange.
  const order = new Map<string, number>();
  for (const h of hits.values()) if (!order.has(h.item)) order.set(h.item, order.size);
  return [...hits.values()].sort(
    (a, b) => score(b) - score(a) || order.get(a.item)! - order.get(b.item)! || a.n - b.n,
  );
}
