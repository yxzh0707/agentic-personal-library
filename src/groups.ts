// Related reading is a projection, not membership. A navigation link never
// broadens an agent's scope, edits a filing path or certifies any claim.
import type { DatabaseSync } from 'node:sqlite';
import { cosine, type Navigation } from './navigation.ts';
import { fold, lineage, words } from './knowledge.ts';
import type { Card } from './reading.ts';

export type Related = {
  kind: 'related' | 'candidate' | 'emerging';
  path: string;
  members: string[];
  similarity: number;
};
type Point = { d: Card; v: Float32Array; sha: string; fixed: boolean };
const round = (n: number) => Number(n.toFixed(4));
const together = (a: Point, b: Point) => a.sha !== b.sha && a.d.linked?.project === b.d.linked?.project;
const terms = (d: Card) =>
  [...new Set(words(d.title + ' ' + (d.parked || d.recheck ? '' : d.brief)))].filter(
    (t) => !/^(\d+|https?|www|com)$/iu.test(t),
  );

export function relatedReading(db: DatabaseSync, nav: Navigation) {
  if (!nav.enabled) return [];
  const origins = new Map(
    db
      .prepare(
        `SELECT i.id,i.sha,i.id IN (SELECT item FROM events
    WHERE action='draft' AND json_array_length(data,'$.requestedTopics')>0) AS fixed
    FROM items i WHERE i.status IN ('pending','approved','source')`,
      )
      .all()
      .map((r) => [r.id, r]),
  );
  const docs = new Map<string, Point>();
  for (const d of nav.docs) {
    if (d.superseded) continue;
    const v = nav.docVector(d),
      row = origins.get(d.id);
    if (v && row)
      docs.set(d.id, { d, v, sha: String(row.sha), fixed: !!row.fixed || d.status === 'approved' });
  }
  // An importer may supply a real topic before review. An automatically
  // generated singleton must not seed a chain of unrelated classifications.
  const anchors = nav.topics().flatMap((s) => {
    const path = s.info.path;
    const members = [...s.docs.keys()].map((id) => docs.get(id)).filter((x): x is Point => !!x);
    const vector = nav.topicVector(s);
    if (
      !vector ||
      !members.length ||
      members.length !== s.docs.size ||
      members.some((x) => x.d.linked?.project !== members[0].d.linked?.project)
    )
      return [];
    const direct = members.filter((m) => m.d.topics.includes(path));
    if (!s.draft && !direct.some((m) => m.fixed) && new Set(direct.map((m) => m.sha)).size < 2) return [];
    return [{ path, vector, members: direct.length ? direct : members }];
  });
  const results: Related[] = [];
  const loose: Point[] = [];
  const existing = new Set(anchors.map((a) => fold(a.path)));
  for (const p of docs.values()) {
    const filed = new Set(p.d.topics.flatMap(lineage));
    let strongest = -1;
    const matches = anchors
      .flatMap((a) => {
        if (filed.has(a.path) || p.d.linked?.project !== a.members[0].d.linked?.project) return [];
        if (a.members.some((x) => x.sha === p.sha)) return [];
        const context = cosine(p.v, a.vector);
        strongest = Math.max(strongest, context);
        let best = -1,
          other = a.members[0];
        for (const b of a.members.slice(0, 8)) {
          const score = cosine(p.v, b.v);
          if (score > best) {
            other = b;
            best = score;
          }
        }
        // Keep candidate discovery separate from the confidence needed for
        // an automatic cross-link. Similarity alone never grants approval.
        const score = best >= 0.74 ? best : 0.66 * context + 0.34 * best;
        // Require evidence from both the member and the topic for weaker
        // matches. A shared word in a generated label is never sufficient.
        const supported = context >= 0.48 && best >= 0.56;
        if (score < 0.55 && !(supported && score >= 0.52)) return [];
        return [{ path: a.path, score, other, context, best }];
      })
      .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
    // Additional links need independent support, e.g. a multi-section
    // document or several strong matches. One vague title is not enough.
    const multi = p.d.parts > 1 || p.d.topics.length > 1;
    const [first, next] = matches;
    // A short note with two plausible but opposing leaders can stay
    // unfiled. Multi-part material may legitimately have several links.
    const ambiguous =
      !multi &&
      first &&
      ((first.score < 0.55 && first.context < strongest - 0.025) ||
        (next &&
          first.score < 0.68 &&
          first.score - next.score < 0.035 &&
          first.path.split('/')[0] !== next.path.split('/')[0] &&
          (first.context - next.context) * (first.best - next.best) < 0));
    const chosen = ambiguous
      ? []
      : matches
          .filter((m, i) => i === 0 || m.score >= Math.max(multi ? 0.56 : 0.66, matches[0].score - 0.055))
          .slice(0, 3);
    for (const [i, m] of chosen.entries()) {
      const gap = m.score - (matches[1]?.score ?? 0);
      const certain = m.score >= 0.73 || (i === 0 && gap >= 0.05 && m.context >= 0.61 && m.best >= 0.6);
      // Filter weak extras only after measuring competition. Hiding a
      // close runner-up must not turn a candidate into a confident match.
      if (p.fixed && !certain && (i > 0 || m.score < 0.62)) continue;
      results.push({
        path: m.path,
        kind: certain ? 'related' : 'candidate',
        members: [p.d.id, m.other.d.id],
        similarity: round(m.score),
      });
    }
    if (!p.fixed && !p.d.topics.some((t) => existing.has(fold(t))) && !chosen.some((m) => m.score >= 0.68))
      loose.push(p);
  }
  // Compare unfiled material only. Each cluster must be coherent with its
  // seed. One ambiguous bridge cannot merge two unrelated groups.
  const used = new Set<string>();
  for (const seed of loose) {
    if (used.has(seed.d.id)) continue;
    const candidates = loose
      .filter((p) => !used.has(p.d.id) && together(seed, p))
      .map((p) => ({ p, score: cosine(seed.v, p.v) }))
      .filter((x) => x.score >= 0.7)
      .sort((a, b) => b.score - a.score);
    const points = [seed];
    let minimum = 1;
    for (const { p, score } of candidates) {
      if (!points.every((q) => together(p, q) && cosine(q.v, p.v) >= 0.62)) continue;
      points.push(p);
      minimum = Math.min(minimum, score);
      if (points.length === 16) break;
    }
    if (points.length < 2) continue;
    const freq = new Map<string, number>();
    for (const p of points) {
      used.add(p.d.id);
      for (const t of terms(p.d)) freq.set(t, (freq.get(t) ?? 0) + 1);
    }
    const shared = [...freq]
      .filter(([term, n]) => n >= Math.max(2, points.length * 0.6) && !existing.has(fold(term)))
      .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
      .map(([t]) => t)
      .slice(0, 2);
    results.push({
      kind: 'emerging',
      path: shared.join(' · ') || seed.d.label.slice(0, 48),
      members: points.map((p) => p.d.id),
      similarity: round(minimum),
    });
  }
  return results.sort((a, b) => b.similarity - a.similarity || a.path.localeCompare(b.path));
}
