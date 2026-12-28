// Optional, one-shot local locator. No vault fallback, persistent vectors,
// remote encoding, text in the response or access from ordinary tool calls.
import type { DatabaseSync } from 'node:sqlite';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { researchTools } from '../src/agent-tools.ts';
import { ensure, fields, validText } from '../src/parse.ts';
import { guardMaterial, guardPassages } from '../src/personal.ts';
import { projectId } from '../src/projects.ts';
import { vaultStamp } from '../src/read-model.ts';
import { encoder, type Encoder } from '../src/retrieval.ts';
import { openVault } from '../src/storage.ts';

const protocol = 'related-source/1';
const model = 'bge-m3/cls-int8-v1/dbde2634a2a0906a2171d882';
const unavailable = 'No current source selection';
const valid = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
function questionOnly(query: string) {
  const q = query.normalize('NFKC').trim();
  return (
    !/\p{Nd}|[a-z][a-z0-9]*[._-][a-z0-9]/iu.test(q) &&
    ((q.match(/\p{Script=Han}/gu) ?? []).length >= 4 || (q.match(/[a-z]+/gi) ?? []).length >= 3)
  );
}
function dot(a: Float32Array, b: Float32Array) {
  let n = 0;
  for (let i = 0; i < a.length; i++) n += a[i] * b[i];
  return n;
}

// The binding is supplied by the launcher. The request may only narrow it.
// The injected encoder is for offline tests and is never selected by stdin.
export function relatedSource(
  db: DatabaseSync,
  dir: string,
  project: string,
  request: unknown,
  create: () => Encoder = encoder,
) {
  const scope = { project: projectId(project) };
  const raw = fields(request, ['protocol', 'query', 'refs']);
  const query = validText(raw.query, 180, 'Query');
  ensure(
    raw.protocol === protocol && Array.isArray(raw.refs) && raw.refs.length >= 2 && raw.refs.length <= 96,
    unavailable,
  );
  const keys = new Set<string>();
  const refs = raw.refs.map((ref) => {
    const { id, revision, part } = fields(ref, ['id', 'revision', 'part']);
    ensure(
      typeof id === 'string' && /^[a-f0-9]{20}$/.test(id) && valid(revision) && valid(part),
      unavailable,
    );
    const key = id + '#' + part;
    ensure(!keys.has(key), unavailable);
    keys.add(key);
    return { id, revision, part };
  });
  const stamp = vaultStamp(db);
  guardMaterial(db, { query, project }, unavailable);
  if (!questionOnly(query)) return { protocol, status: 'keyword' } as const;
  const current = researchTools(db, dir, scope, true);
  const sources = refs.map((ref) => {
    const row = current.readPin({ ...ref, label: '' });
    ensure(
      row?.kind === 'source' &&
        row.latestSaved === true &&
        row.revision === ref.revision &&
        row.part === ref.part &&
        row.id === ref.id &&
        row.sourceVersion &&
        row.text.trim() &&
        row.text.length <= 800,
      unavailable,
    );
    return { pin: { ...ref, sourceVersion: row.sourceVersion }, text: row.text };
  });
  ensure(sources.reduce((n, s) => n + s.text.length, 0) <= 48_000, unavailable);
  guardPassages(db, sources);
  ensure(vaultStamp(db) === stamp, unavailable);
  const engine = create();
  // Re-evaluate both cutoffs when changing models. An embedding score is
  // neither a confidence nor a check that the text answers the question.
  ensure(engine.key === model, unavailable);
  const vectors = engine.encode([query, ...sources.map((s) => s.text)], true);
  ensure(
    vectors.length === sources.length + 1 &&
      vectors.every((v) => v.length === 1024 && Math.abs(dot(v, v) - 1) < 0.001),
    unavailable,
  );
  const ranked = sources
    .map((s, i) => ({ pin: s.pin, score: dot(vectors[0], vectors[i + 1]) }))
    .sort((a, b) => b.score - a.score);
  ensure(vaultStamp(db) === stamp, unavailable);
  if (ranked[0].score < 0.62 || ranked[0].score - ranked[1].score < 0.08)
    return { protocol, status: 'none' } as const;
  return { protocol, status: 'candidate', pin: ranked[0].pin } as const;
}

async function run() {
  const dir = process.env.LIBRARY_HOME;
  const [flag, value, ...extra] = process.argv.slice(2);
  ensure(
    dir && isAbsolute(dir) && resolve(dir) === dir && flag === '--project' && !extra.length,
    unavailable,
  );
  const project = projectId(value);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const part of process.stdin) {
    size += part.length;
    ensure(size <= 16_384, unavailable);
    chunks.push(part);
  }
  const wire = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)).trim();
  const request: unknown = JSON.parse(wire);
  // This private pipe uses compact JSON in insertion order. Refuse duplicate
  // keys at either level instead of letting the last one decide the scope.
  ensure(JSON.stringify(request) === wire, unavailable);
  const db = openVault(dir, false, true);
  try {
    process.stdout.write(JSON.stringify(relatedSource(db, dir, project, request)) + '\n');
  } finally {
    db.close();
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run().catch(() => {
    process.stderr.write(
      'Related-source lookup unavailable. Check scope, current originals and the local encoder.\n',
    );
    process.exitCode = 1;
  });
}
