import { tr } from './locale.ts';
import { readFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { clusters, digest, fold, lineage, type Entry } from './knowledge.ts';

export const manifest = JSON.parse(
  readFileSync(new URL('../scripts/model.json', import.meta.url), 'utf8'),
) as {
  revision: string;
  files: [string, number, string][];
};
export const vectorKey = 'bge-m3/cls-int8-v1/' + digest(JSON.stringify(manifest)).slice(0, 24);

type Reference = { id: string; part: number; quote: string; role: string };
type Sample = { ref: Reference; vector: Float32Array };
type Plan = ReturnType<typeof clusters>[number] & { similarity?: number; evidence?: Reference[] };

// Compare the original passages behind reviewed citations. Do not use drafts,
// raw-only records, generated summaries or embeddings produced by another model.
export function groupPlans(db: DatabaseSync, docs: Entry[]): Plan[] {
  const plans: Plan[] = clusters(docs);
  if (docs.length < 2 || !db.prepare('SELECT 1 FROM vectors WHERE model=? LIMIT 1').get(vectorKey))
    return plans;
  const select = db.prepare(
    "SELECT v.v,p.n,p.role,json_extract(c.value,'$.quote') AS quote FROM drafts d " +
      "JOIN json_each(d.data,'$.claims') c JOIN parts p ON p.item=d.item AND p.n=json_extract(c.value,'$.part') " +
      'JOIN vectors v ON v.item=p.item AND v.n=p.n JOIN items i ON i.id=p.item ' +
      'WHERE d.item=? AND d.revision=(SELECT max(revision) FROM drafts WHERE item=d.item) ' +
      "AND i.status='approved' AND v.model=? AND length(v.v)=4096 AND length(p.text)>=12 " +
      "AND p.role NOT IN ('system','tool') ORDER BY c.key LIMIT 4",
  );
  const groups = docs.map((doc) => ({
    doc,
    samples: select.all(doc.id, vectorKey).map((row) => ({
      ref: { id: doc.id, part: Number(row.n), quote: String(row.quote), role: String(row.role) },
      vector: new Float32Array(Uint8Array.from(row.v as Uint8Array).buffer),
    })),
  }));
  // Only suggest attachment to an unambiguous existing path. Latest 32 targets,
  // at most four reviewed passages per item, never mutate existing memberships.
  for (let i = Math.max(1, groups.length - 32); i < groups.length; i++) {
    const target = groups[i];
    if (!target.samples.length) continue;
    const filed = new Set(target.doc.topics.flatMap(lineage).map(fold));
    const candidates = new Map<string, Plan>();
    for (let j = 0; j < i; j++) {
      const anchor = groups[j],
        path = anchor.doc.topics[0];
      if (anchor.doc.sha === target.doc.sha || anchor.doc.topics.length !== 1 || filed.has(fold(path)))
        continue;
      const match = closest(anchor.samples, target.samples);
      if (!match || match.similarity < 0.72) continue;
      if ((candidates.get(path)?.similarity ?? 0) >= match.similarity) continue;
      const members = [anchor.doc, target.doc].map(({ id, title }) => ({ id, title }));
      const data = { path, members, add: [target.doc.id], ...match };
      candidates.set(path, { ...data, token: digest(JSON.stringify([vectorKey, data])).slice(0, 16) });
    }
    plans.push(...[...candidates.values()].sort((a, b) => b.similarity! - a.similarity!).slice(0, 3));
  }
  return plans;
}
function closest(a: Sample[], b: Sample[]) {
  let best = 0,
    evidence: Reference[] = [];
  for (const x of a)
    for (const y of b) {
      let dot = 0;
      for (let k = 0; k < x.vector.length; k++) dot += x.vector[k] * y.vector[k];
      if (Number.isFinite(dot) && dot <= 1.0001 && dot > best) {
        best = dot;
        evidence = [x.ref, y.ref];
      }
    }
  return evidence.length ? { similarity: Math.round(best * 10000) / 10000, evidence } : undefined;
}
export function describePlan(plan: Plan) {
  if (!plan.evidence) return '';
  return (
    tr('\n  原文相似度 ') +
    plan.similarity +
    tr(' · 仅建议归类，立场可能不同') +
    plan.evidence.map((r) => '\n  ' + r.id + '#' + r.part + '  ' + r.role + '  ' + r.quote).join('')
  );
}
