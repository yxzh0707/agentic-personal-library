// One lexical path for the workbench, CLI and agent. This module sees only
// original passages. Navigation hints and approved judgments have other roles.
import type { DatabaseSync } from 'node:sqlite';
import { anchors, fold, searchable } from './knowledge.ts';
import { splitIdentifier } from './identifiers.ts';
import { projection } from './read-model.ts';
import { historyRequested, projectRows, sourceVersions } from './projects.ts';

export const originalTables = ' FROM parts p JOIN items i ON i.id=p.item ';
export type ScopeSQL = { where: string; values: string[]; originals?: boolean; stable?: boolean };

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

// Avoid diluting two independent matches with bigrams that straddle
// question particles. Keep the complete query for literal, code and FTS
// matching. A single coincidental word cannot gain weight this way.
function termCoverage(q: string, keys: string[]) {
  // Preserve negated verbs. Splitting 不可以 into a lone 不 and a filler
  // would give the opposite instruction the same score as the prohibition.
  const parts = q.split(
    /(?:有没有|能不能|是否|怎么|如何|(?<![不没无勿非])(?:应该|还能|可以|需要)|请问|什么|哪些|多少|哪一|为什么|[吗呢嘛][？?]?$)|(?=没有)|(?<=没有)/u,
  );
  const compact = parts.length > 1 ? new Set(parts.flatMap(queryTerms)) : undefined;
  const core = compact ? keys.filter((k) => compact.has(k)) : [];
  return (terms: ReadonlySet<string>) => {
    const fraction = keys.filter((k) => terms.has(k)).length / Math.max(1, keys.length);
    if (core.length < 2 || core.length >= keys.length) return fraction;
    const matched = core.filter((k) => terms.has(k));
    if (
      matched.length < 2 ||
      !matched.some((a) =>
        matched.some(
          (b) => !a.includes(b) && !b.includes(a) && q.indexOf(a) + a.length <= q.lastIndexOf(b),
        ),
      )
    )
      return fraction;
    return Math.max(fraction, matched.length / core.length);
  };
}

// Short reviewed texts can be searched in memory. Avoid ICU segmentation
// on exact hits and on rows without a single possible term. No source or
// judgment gets a relevance boost from a tag or the number of prior clicks.
export function textMatch(query: string, literal = false) {
  const q = fold(query);
  const anchor = !literal && anchors(q);
  const keys = literal || (anchor && !anchor.numeric) ? [] : queryTerms(q);
  const score = termCoverage(q, keys);
  return (body: string) => {
    if (anchor) {
      const exact = anchor.matches(body);
      return { exact, coverage: exact && anchor.numeric ? numericScore(q, body, score) : 0 };
    }
    const text = fold(body);
    const exact = text.includes(q);
    if (exact || !keys.some((k) => text.includes(k))) return { exact, coverage: exact ? 1 : 0 };
    const terms = new Set(searchable(text));
    return { exact, coverage: score(terms) };
  };
}

function numericScore(q: string, body: string, score: ReturnType<typeof termCoverage>) {
  // Prefer a complete question phrase to a matching value in an unrelated
  // context, without demoting equivalent whitespace and multiplier forms to zero.
  if (fold(body).includes(q)) return 1;
  return 0.5 + 0.45 * score(new Set(searchable(body)));
}

const token = (word: string) => '"' + word.replaceAll('"', '""') + '"';
type Row = { item: string; n: number; text: string; terms?: string; weight?: number };
// Older imports may have wrapped BR-17-2 just before "-2", or split at
// the dot in BR-17.4. Discard only the ambiguous edge when matching an
// address. Never reflow existing passages, join turns or change citations.
function addressText(db: DatabaseSync, row: Row) {
  const cut = (s: string) => s.length === 420 || (s.length > 210 && s.endsWith('.'));
  if (row.n === 1 && !cut(row.text)) return row.text;
  const neighbors = db
    .prepare('SELECT n,location,text FROM parts WHERE item=? AND n BETWEEN ? AND ?')
    .all(row.item, row.n - 1, row.n + 1);
  const location = neighbors.find((p) => p.n === row.n)?.location;
  const piece = /^(.*) · (\d+)$/.exec(String(location));
  if (!piece) return row.text;
  const sibling = (offset: number) =>
    neighbors.find(
      (p) => p.n === row.n + offset && p.location === piece[1] + ' · ' + (Number(piece[2]) + offset),
    )?.text;
  const previous = sibling(-1);
  const next = sibling(1);
  const start =
    typeof previous === 'string' && cut(previous) ? splitIdentifier(previous, row.text)?.after : 0;
  const end = typeof next === 'string' && cut(row.text) ? splitIdentifier(row.text, next)?.before : 0;
  return row.text.slice(start, row.text.length - (end ?? 0));
}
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
  const score = termCoverage(q, keys);
  const anchor = literal ? undefined : anchors(q);
  const hits = new Map<string, Candidate>();
  const counts = new Map<string, number>();
  const weights = scope.stable && !literal && !anchor ? new Map<string, number>() : undefined;
  const order = scope.stable ? 'p.item,p.n' : 'i.created DESC,p.item,p.n';
  const missing = scope.originals && !literal && !anchor?.numeric ? unindexed(db) : [];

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
      weights?.delete(drop);
    }
    // Full matches precede partial BM25 hits (negative scores), then
    // legacy passages with no index rank. Never expose scores as evidence.
    weights?.set(ref, row.weight ?? (via === 'lexical' ? 0 : -Infinity));
    counts.set(item, (counts.get(item) ?? 0) + 1);
    hits.set(ref, { item, n, text, coverage, via: exact && via !== 'literal' ? ['literal', via] : [via] });
  }

  function matchesAddress(row: Row, required?: string) {
    if (!anchor) return false;
    const matches = (s: string) => (required ? anchor.extract(s).includes(required) : anchor.matches(s));
    if (!matches(row.text)) return false;
    const body = addressText(db, row);
    return body === row.text || matches(body);
  }
  function consider(row: Row, via: string) {
    const exact = anchor ? matchesAddress(row) : fold(row.text).includes(q);
    if (!exact && (literal || anchor)) return;
    if (exact) return accept(row, via, true, 1);
    const terms = new Set(row.terms?.split(' ') ?? searchable(row.text));
    const coverage = score(terms);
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
        ' AND instr(lower(p.text),lower(?))>0 ORDER BY ' +
        order,
    );
    for (const row of rows.iterate(...values, query)) {
      accept(row as Row, 'literal', true, 1);
      if (hits.size >= limit) break;
    }
    return hits;
  }

  if (anchor?.numeric) {
    // ICU drops one-character keys and may fuse the number with its unit.
    // A scoped digit prefilter is independent of the index vintage. Check
    // the entire address and both legacy edges before any result quota.
    const digits = anchor.keys
      .join(' ')
      .match(/\d+/g)!
      .sort((a, b) => b.length - a.length)[0]
      .slice(0, 12);
    const pattern = [...digits]
      .map((n) => '[' + n + String.fromCharCode(n.charCodeAt(0) + 0xfee0) + ']')
      .join('');
    const rows = db.prepare(
      'SELECT p.item,p.n,p.text' +
        originalTables +
        'WHERE ' +
        where +
        ' AND p.text GLOB ? ORDER BY ' +
        order,
    );
    for (const entry of rows.iterate(...values, '*' + pattern + '*')) {
      const row = entry as Row;
      if (!matchesAddress(row)) continue;
      const quality = numericScore(q, row.text, score);
      accept(row, 'lexical', true, quality);
      if (quality === 1 && hits.size >= limit && [...hits.values()].every((h) => h.coverage === 1)) break;
    }
    return hits;
  }

  // Restrict the index BEFORE the window, including on the OR fallback.
  // Full matches can stream directly from the posting list. Use BM25 for
  // partial questions so a frequent word cannot bury a rare clue.
  function collect(match: string, mode: 'phrase' | 'all' | 'some', until = limit, required?: string) {
    if (hits.size >= until) return;
    const phrase = mode === 'phrase';
    const weight = weights && mode === 'some' ? ',idx.rank AS weight' : '';
    const stmt = db.prepare(
      `SELECT p.item,p.n,p.text,idx.text AS terms${weight} FROM idx
      JOIN parts p ON p.item=idx.item AND p.n=idx.n JOIN items i ON i.id=p.item
      WHERE idx MATCH ? AND ${where} ${phrase ? ' AND instr(lower(p.text),?)>0' : ''}
      ORDER BY ${mode === 'some' ? 'rank' : 'idx.rowid DESC'}`,
    );
    for (const r of stmt.iterate('text : (' + match + ')', ...values, ...(phrase ? [q] : []))) {
      const row = r as Row;
      if (required && anchor) {
        if (!matchesAddress(row, required)) continue;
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
      if (parts.length) {
        collect(parts.map(token).join(' AND '), 'all', until, ref);
      } else {
        // e.g. Q-7: ICU omits its one-character tokens.
        const digit = ref.match(/[0-9]/)![0];
        const rows = db.prepare(
          'SELECT p.item,p.n,p.text' + originalTables + 'WHERE ' + where + ' AND p.text GLOB ?',
        );
        for (const row of rows.iterate(
          ...values,
          '*[' + digit + String.fromCharCode(digit.charCodeAt(0) + 0xfee0) + ']*',
        )) {
          if (matchesAddress(row as Row, ref)) accept(row as Row, 'literal', true, 1);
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
  // A second SQL sort key forces SQLite to sort the entire match set.
  // Break ties only inside this scoped, bounded candidate window.
  if (weights && hits.size > 1) {
    return new Map(
      [...hits].sort(([ka, a], [kb, b]) => {
        const x = weights.get(ka)!,
          y = weights.get(kb)!;
        return x === y ? a.item.localeCompare(b.item) || a.n - b.n : x - y;
      }),
    );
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
