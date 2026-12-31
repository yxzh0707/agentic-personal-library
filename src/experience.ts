import { contractLimits } from './agent-protocol.ts';
import { tr } from './locale.ts';
import { guardReading } from './personal.ts';
import type { DatabaseSync } from 'node:sqlite';
import {
  verifyReviewedSources,
  historyRequested,
  currentAt,
  sourceVersion,
  sourceVersions,
} from './projects.ts';
import { projection, immutable } from './read-model.ts';
import { hasSignal, textMatch } from './lexical.ts';
import { anchors, checkDraft, digest } from './knowledge.ts';
import { checkBudget, ensure, fields, validText } from './parse.ts';
import { tx, writeEvent } from './storage.ts';
import { trialWarnings, type TrialReview } from './trial-state.ts';
import { encoder, search, type Encoder, type Filters } from './retrieval.ts';

export type Reference = { id: string; revision: number; part: number; quote: string };
type Lesson = {
  title: string;
  when: string;
  action: string;
  result: string;
  exception: string;
  topics: string[];
  refs: Reference[];
};
export type Experience = Omit<Lesson, 'refs'> & {
  id: string;
  status: 'pending' | 'approved';
  created: string;
  recheck?: 'version' | 'counterexample';
  challengeChanged?: true;
  trialReview?: TrialReview;
  trialVersion?: string;
  refs: (Reference & { role: string; title: string; location: string; time?: string })[];
};

// The owner reviews a recommendation for next time. Approval is not evidence
// that the recommendation was already tried or that it caused the outcome.
export function experienceDetail(e: Experience) {
  return {
    scope: tr('适用条件 · ') + e.when,
    brief: tr('观察结果 · ') + e.result,
    summary: tr('下次建议 · ') + e.action + tr('\n例外与限制 · ') + e.exception,
  };
}

// Existing vaults, including read-only workspaces, need no migration to browse.
const exists = (db: DatabaseSync) =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='experiences'").get();
function evidence(db: DatabaseSync) {
  const get = db.prepare(
    "SELECT p.text,p.role,p.location,p.time,i.title FROM parts p JOIN items i ON p.item=i.id WHERE p.item=? AND p.n=? AND i.status IN ('approved','source','pending') AND (SELECT max(revision) FROM drafts WHERE item=i.id)=?",
  );
  return (ref: Reference) => {
    const row = get.get(ref.id, ref.part, ref.revision);
    if (!row || !String(row.text).includes(ref.quote)) return null;
    return {
      ...ref,
      role: String(row.role),
      title: String(row.title),
      location: String(row.location),
      ...(row.time ? { time: String(row.time) } : {}),
    };
  };
}
export const unavailableReference = '依据不可用、已变化或原文不匹配，请重新选择';
export function validateReferences(
  db: DatabaseSync,
  input: unknown,
  included?: (ref: Reference) => boolean,
  checkBinding = false,
) {
  ensure(
    Array.isArray(input) && input.length > 0 && input.length <= contractLimits.feedbackReferences,
    '请提供 1 至 4 条已收录的原文依据',
  );
  const pinned = evidence(db);
  let versions: ReturnType<typeof sourceVersions> | undefined;
  const refs = input.map((item): Reference => {
    const r = fields(item, [
      'id',
      'revision',
      'part',
      'quote',
      ...(checkBinding ? ['role', 'sourceVersion'] : []),
    ]);
    ensure(
      typeof r.id === 'string' &&
        /^[a-f0-9]{20}$/.test(r.id) &&
        typeof r.revision === 'number' &&
        Number.isSafeInteger(r.revision) &&
        typeof r.part === 'number' &&
        Number.isSafeInteger(r.part),
      '请核对原文版本及段落编号',
    );
    const ref = {
      id: r.id,
      revision: r.revision,
      part: r.part,
      quote: validText(r.quote, contractLimits.feedbackQuoteUnits, '原话'),
    };
    // Role and binding are assertions about the original. Save only canonical
    // addresses, never a caller-supplied attribution or approval.
    if (r.role !== undefined || r.sourceVersion !== undefined) ref.quote = String(r.quote);
    const row = (!included || included(ref)) && pinned(ref);
    ensure(row && (r.role === undefined || row.role === r.role), unavailableReference);
    if (r.sourceVersion !== undefined) {
      versions ??= sourceVersions(db);
      const created = String(db.prepare('SELECT created FROM items WHERE id=?').get(ref.id)!.created);
      ensure(
        sourceVersion({ ...ref, created, projectVersion: versions.get(ref.id)?.projectVersion }) ===
          r.sourceVersion,
        unavailableReference,
      );
    }
    return ref;
  });
  ensure(new Set(refs.map((r) => r.id + '#' + r.part)).size === refs.length, '请勿重复引用同一段');
  return refs;
}
function lesson(db: DatabaseSync, value: unknown) {
  const v = fields(value, ['title', 'when', 'action', 'result', 'exception', 'topics', 'refs']);
  const refs = validateReferences(db, v.refs);
  const title = validText(v.title, 120, '经验标题');
  const { topics } = checkDraft({ brief: title, summary: '', claims: [], topics: v.topics, tags: [] }, []);
  ensure(topics.length > 0 && topics.length <= 6, '请给经验指定 1 至 6 个主题');
  return {
    title,
    when: validText(v.when, 240, '适用条件'),
    action: validText(v.action, 360, '行动建议'),
    result: validText(v.result, 360, '观察结果'),
    exception: validText(v.exception, 240, '例外或未知'),
    topics,
    refs,
  };
}
export function proposeExperience(db: DatabaseSync, value: unknown) {
  return tx(db, () => insertExperience(db, value));
}
export function insertExperience(db: DatabaseSync, value: unknown) {
  ensure(db.isTransaction, '须在经验事务内写入');
  const body = lesson(db, value);
  const content = JSON.stringify(body),
    id = digest('experience\n' + content).slice(0, 20);
  db.exec(
    "CREATE TABLE IF NOT EXISTS experiences(id TEXT PRIMARY KEY, status TEXT NOT NULL CHECK(status IN ('pending','approved','withdrawn','rejected')), created TEXT NOT NULL, body TEXT NOT NULL, model TEXT, vector BLOB) STRICT",
  );
  const change = db
    .prepare("INSERT OR IGNORE INTO experiences(id,status,created,body) VALUES(?,'pending',?,?)")
    .run(id, new Date().toISOString(), content);
  const status = String(db.prepare('SELECT status FROM experiences WHERE id=?').get(id)!.status);
  ensure(status === 'approved' || status === 'pending', '相同经验已撤回或搁置，请核实后提出修订内容');
  return { id, status, duplicate: !change.changes };
}
function readExperience(
  pinned: ReturnType<typeof evidence>,
  row: Record<string, unknown>,
): Experience | null {
  const detail = JSON.parse(String(row.body)) as Lesson;
  const refs: Experience['refs'] = [];
  for (const ref of detail.refs) {
    const source = pinned(ref);
    if (!source) return null;
    refs.push(source);
  }
  return {
    ...detail,
    refs,
    id: String(row.id),
    status: row.status as Experience['status'],
    created: String(row.created),
  };
}
type Challenge = { project: string; report: string; refs: Omit<Reference, 'quote'>[] };

function loadLessons(db: DatabaseSync, includePending: boolean, challenges?: Map<string, Challenge>) {
  if (!exists(db)) return [];
  const pinned = evidence(db);
  const lessons = db
    .prepare(
      "SELECT id,status,body,created FROM experiences WHERE status='approved' OR (status='pending' AND ?=1) ORDER BY created DESC,id",
    )
    .all(Number(includePending))
    .map((row) => readExperience(pinned, row))
    .filter((r): r is Experience => !!r);
  if (!lessons.length) return lessons;
  const versions = sourceVersions(db);
  const reviews = experienceReviews(db);
  const approved = new Map<string, Experience>();
  for (const e of lessons) {
    if (e.status !== 'approved') {
      // A verbatim quote can still be readable after its source has been replaced.
      if (e.refs.some((r) => versions.get(r.id)?.superseded)) e.recheck = 'version';
      continue;
    }
    if (e.refs.every((r) => currentAt(versions, r.id, reviews.get(e.id) ?? 0))) approved.set(e.id, e);
    else e.recheck = 'version';
  }

  // A report never becomes evidence. Keep just the newest qualifying
  // pointer separately so only its own project can reopen the original.
  if (approved.size && versions.size) {
    const changed = new Set<Experience>();
    for (const r of db
      .prepare(
        `SELECT e.seq, json_extract(u.value,'$.id') AS lesson,
       json_extract(e.data,'$.id') AS report, json_extract(e.data,'$.project') AS project,
       json_extract(e.data,'$.refs') AS refs, json_extract(e.data,'$.considered') AS considered
      FROM events e, json_each(e.data,'$.used') u
      WHERE e.action='task-feedback' AND json_extract(e.data,'$.visibility') IS NULL
        AND json_extract(u.value,'$.verdict')='challenges' ORDER BY e.seq DESC`,
      )
      .iterate()) {
      const lesson = approved.get(String(r.lesson));
      if (!lesson || lesson.recheck || Number(r.seq) < (reviews.get(lesson.id) ?? 0)) continue;
      const considered = JSON.parse(String(r.considered)) as string[];
      const refs = JSON.parse(String(r.refs)) as Reference[];
      if (
        considered.every((id) => approved.has(id) && Number(r.seq) >= (reviews.get(id) ?? 0)) &&
        refs.every((ref) => currentAt(versions, ref.id, Number(r.seq)) && pinned(ref))
      ) {
        lesson.recheck = 'counterexample';
        challenges?.set(
          lesson.id,
          immutable({
            project: String(r.project),
            report: String(r.report),
            refs: refs.map(({ id, revision, part }) => ({ id, revision, part })),
          }),
        );
      } else changed.add(lesson);
    }
    // Losing the basis for a challenge is not a positive result. Prefer
    // another still-verifiable report, else keep the hold without its pins.
    for (const lesson of changed)
      if (!lesson.recheck) {
        lesson.recheck = 'version';
        lesson.challengeChanged = true;
      }
  }
  for (const [id, flag] of trialWarnings(db, reviews)) {
    const entry = approved.get(id);
    if (!entry) continue;
    Object.assign(entry, flag);
    if (flag.trialReview) entry.recheck = 'counterexample';
  }
  return lessons;
}
// Read an approved lesson and its checked references once per snapshot.
// The review queue and all in-flight writes still read through to SQLite.
export const reviewedLessons = projection((db) => {
  const challenges = new Map<string, Challenge>();
  const lessons = immutable(loadLessons(db, false, challenges));
  function challenge(project: string, id: string) {
    const entry = challenges.get(id);
    if (entry?.project === project) return { report: entry.report, refs: entry.refs };
  }
  return { lessons, challenge };
});
export function experiences(db: DatabaseSync, includePending = false) {
  return includePending ? loadLessons(db, true) : reviewedLessons(db).lessons;
}
// The owner may restore a parked lesson only with its original evidence still available.
export function parkedLessons(db: DatabaseSync) {
  if (!exists(db)) return [];
  const pinned = evidence(db);
  return db
    .prepare(
      "SELECT id,status,body,created FROM experiences WHERE status IN ('rejected','withdrawn') ORDER BY created DESC",
    )
    .all()
    .flatMap((row) => {
      const lesson = readExperience(pinned, row);
      return lesson
        ? [{ type: 'experience', id: lesson.id, title: lesson.title, status: String(row.status) }]
        : [];
    });
}

// Approval is an interactive owner action. Identifiers cover the full proposal,
// including immutable source IDs, source revisions and verbatim evidence.
export function decideExperience(
  db: DatabaseSync,
  id: string,
  status: 'approved' | 'rejected' | 'withdrawn' | 'pending',
  feedback?: string,
  reviewedAt?: number,
) {
  return tx(db, () => changeDecision(db, id, status, feedback, reviewedAt));
}

// The owner may withdraw from the same transaction that confirms a trial
// review. All ordinary checks are shared with the original review command.
export function withdrawAfterTrial(db: DatabaseSync, id: string) {
  ensure(db.isTransaction, '请先核对试用交接');
  return changeDecision(db, id, 'withdrawn');
}

function changeDecision(
  db: DatabaseSync,
  id: string,
  status: 'approved' | 'rejected' | 'withdrawn' | 'pending',
  feedback?: string,
  reviewedAt?: number,
) {
  ensure(['approved', 'rejected', 'withdrawn', 'pending'].includes(status) && exists(db), '找不到经验');
  if (reviewedAt !== undefined)
    ensure((experienceReviews(db).get(id) ?? 0) <= reviewedAt, '经验状态已变化，请重新审阅');
  const old =
    status === 'pending'
      ? parkedLessons(db).find((r) => r.id === id)
      : experiences(db, true).find((r) => r.id === id);
  ensure(
    old && (status === 'pending' || old.status === (status === 'withdrawn' ? 'approved' : 'pending')),
    '经验状态或原文已变化，请重新检查',
  );
  if (status === 'approved')
    ensure('refs' in old && !old.recheck, '引用的原件已换版，请依据当前原件重新提案');
  if ('refs' in old)
    verifyReviewedSources(
      db,
      old.refs.map((r) => r.id),
      reviewedAt,
    );
  db.prepare('UPDATE experiences SET status=?,model=null,vector=null WHERE id=?').run(status, id);
  writeEvent(db, null, 'experience', { id, status, feedback });
  return { id, status };
}

export const experienceReviews = projection(
  (db): ReadonlyMap<string, number> =>
    new Map(
      db
        .prepare(
          "SELECT json_extract(data,'$.id') id,max(seq) seq FROM events WHERE action='experience' GROUP BY id",
        )
        .all()
        .map((r) => [String(r.id), Number(r.seq)]),
    ),
);

const searchableLesson = (e: Experience) => [e.title, e.when, e.action, e.result, e.exception].join('\n');
export function embedExperiences(db: DatabaseSync, engine: Encoder) {
  if (!exists(db)) return 0;
  const missing = db.prepare(
    'SELECT id FROM experiences WHERE model IS NULL OR model<>? OR vector IS NULL',
  );
  const ids = new Set(missing.all(engine.key).map((r) => String(r.id)));
  const waiting = experiences(db).filter((e) => ids.has(e.id));
  let indexed = 0;
  for (let i = 0; i < waiting.length; i += 64) {
    const batch = waiting.slice(i, i + 64);
    const vectors = engine.encode(batch.map(searchableLesson), false);
    ensure(vectors.length === batch.length, '经验编码数量不符');
    tx(db, () => {
      const update = db.prepare("UPDATE experiences SET model=?,vector=? WHERE id=? AND status='approved'");
      batch.forEach((e, j) => {
        const v = vectors[j];
        indexed += Number(
          update.run(engine.key, Buffer.from(v.buffer, v.byteOffset, v.byteLength), e.id).changes,
        );
      });
    });
  }
  return indexed;
}
export type Layer = 'source' | 'experience' | 'both';
export function layeredSearch(
  db: DatabaseSync,
  raw: string,
  layer: Layer,
  opts: Filters & {
    evidenceIds?: ReadonlySet<string>;
    history?: boolean;
    excludeChallenged?: boolean;
  } = {},
  makeEncoder = encoder,
) {
  const query = validText(raw, 350, '检索词');
  ensure(['both', 'experience', 'source'].includes(layer), '请选择 source、experience 或 both');
  ensure(
    layer === 'source' || !(opts.tag || opts.claim || opts.role || opts.id),
    '原文专用筛选请配合 --layer source',
  );
  const limit = opts.limit ?? 3,
    budget = opts.budget ?? 2100;
  checkBudget(budget);
  ensure(Number.isSafeInteger(limit) && limit >= 1 && limit <= 50, 'limit 需为 1 到 50');
  let base: Encoder | undefined, cached: Float32Array | undefined;
  function shared(): Encoder {
    const engine = (base ??= makeEncoder());
    return {
      key: engine.key,
      encode: (t, q) => {
        if (!q || t.length !== 1 || t[0] !== query) return engine.encode(t, q);
        cached ??= engine.encode(t, q)[0];
        return [cached];
      },
    };
  }
  const sources =
    layer === 'experience'
      ? null
      : search(db, query, { ...opts, limit, budget, requireSignal: true }, shared);
  const gaps: string[] = [];
  const anchor = !opts.literal && anchors(query);
  const history = opts.history ?? historyRequested(query);
  const lessons =
    layer === 'source'
      ? []
      : experiences(db).filter(
          (e) =>
            (history || e.recheck !== 'version') &&
            (!opts.excludeChallenged || !e.recheck) &&
            (!opts.topic || e.topics.some((t) => t === opts.topic || t.startsWith(opts.topic + '/'))) &&
            (!opts.evidenceIds || e.refs.every((r) => opts.evidenceIds!.has(r.id))),
        );
  let vector: Float32Array | undefined,
    key = '';
  if (lessons.length && !opts.literal && !anchor && opts.semantic !== false) {
    try {
      const e = shared();
      key = e.key;
      const indexed = db.prepare(
        "SELECT 1 FROM experiences WHERE id=? AND status='approved' AND model=? AND vector IS NOT NULL",
      );
      if (lessons.some((l) => indexed.get(l.id, key))) {
        guardReading(db, Buffer.from(query));
        vector = e.encode([query], true)[0];
      }
    } catch {
      gaps.push(tr('经验语义检索不可用，改用词项匹配。'));
    }
  }
  const score = textMatch(query, opts.literal);
  const readVector = vector && db.prepare('SELECT vector FROM experiences WHERE id=? AND model=?');
  const candidates = lessons
    .map((e) => {
      const { exact, coverage } = score(searchableLesson(e));
      let similarity = 0;
      const bytes = readVector?.get(e.id, key)?.vector;
      if (vector && bytes instanceof Uint8Array && bytes.byteLength === vector.byteLength) {
        const v = new Float32Array(Uint8Array.from(bytes).buffer);
        for (let i = 0; i < v.length; i++) similarity += v[i] * vector[i];
      }
      return {
        e,
        eligible: exact || (!opts.literal && hasSignal(coverage, similarity)),
        score: (exact ? 2 : 0) + 0.8 * similarity + 0.2 * coverage,
      };
    })
    .filter((c) => c.eligible)
    .sort((a, b) => b.score - a.score);
  const selected: Experience[] = [];
  let characters = 0;
  for (const { e } of candidates) {
    const size = searchableLesson(e).length + e.refs.reduce((n, r) => n + r.quote.length, 0);
    if (characters + size > budget) continue;
    selected.push(e);
    characters += size;
    if (selected.length >= Math.min(limit, 2)) break;
  }
  if (sources?.overBudget) gaps.push(tr('部分原文超出预算，可提高 --budget 后再核对。'));
  else if (sources && !sources.matches.length) gaps.push(tr('没有匹配的已收录原文。'));
  if (layer !== 'source' && !selected.length) gaps.push(tr('没有匹配且在预算内的已审经验。'));
  return {
    query,
    layer,
    sources: sources?.matches ?? [],
    experiences: selected,
    gaps,
    sourceMode: sources?.mode,
    experienceMode: layer === 'source' ? undefined : opts.literal ? 'grep' : vector ? 'hybrid' : 'lexical',
    characters: { source: sources?.characters ?? 0, experience: characters },
  };
}
