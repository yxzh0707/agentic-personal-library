// Trial metadata stays in the local journal. It is never a source, a proposed
// lesson or a project link. Only the owner can join the two records for review.
import type { DatabaseSync } from 'node:sqlite';
import type { Reference } from './experience.ts';
import type { Report } from './feedback.ts';
import { digest } from './knowledge.ts';
import { ensure, roles } from './parse.ts';
import { guardMaterial } from './personal.ts';
import { sourceVersion, sourceVersions } from './projects.ts';

export const unavailableTrial = '试用交接不可用，请由本人重新核对';
export type TrialVerdict = 'considered' | 'supports' | 'challenges' | 'unclear';
export type TrialGrant = {
  id: string;
  origin: string;
  target: string;
  lesson: string;
  generation: number;
  targetEpoch: number;
  binding: string;
  expiresAt: string;
};
export type Trial = TrialGrant & {
  issuedAt: string;
  revoked?: boolean;
  result?: { report: string; verdict: TrialVerdict; binding: string; seq: number };
  review?: { action: 'keep' | 'withdraw' | 'note'; seq: number };
};

export function trials(db: DatabaseSync) {
  const all = new Map<string, Trial>();
  const events = db.prepare(
    "SELECT seq, time, action, data FROM events WHERE action IN ('trial-grant','trial-revoke','trial-result','trial-review') ORDER BY seq",
  );
  for (const r of events.iterate()) {
    const data = JSON.parse(String(r.data));
    const seq = Number(r.seq);
    if (r.action === 'trial-grant') {
      all.set(data.id, { ...data, issuedAt: String(r.time) });
      continue;
    }
    const trial = all.get(data.id);
    if (!trial) continue;
    if (r.action === 'trial-revoke') trial.revoked = true;
    if (r.action === 'trial-result')
      trial.result = { report: data.report, verdict: data.verdict, binding: data.binding, seq };
    if (r.action === 'trial-review') trial.review = { action: data.action, seq };
  }
  return all;
}

// Bind each quote to a single current project head. Revision, approval state,
// owner transitions and A -> B -> A are all significant. Even the owner trial
// preview omits the rest of a cited passage.
export function trialEvidence(db: DatabaseSync, project: string, refs: Reference[]) {
  const versions = sourceVersions(db, project);
  const get = db.prepare(
    'SELECT i.sha,i.created,i.status,p.text,p.role,(SELECT max(revision) FROM drafts WHERE item=i.id) AS revision,' +
      "(SELECT max(seq) FROM events WHERE item=i.id AND action IN ('source','approved','rejected','withdrawn','reopen')) AS decision " +
      "FROM items i JOIN parts p ON i.id=p.item WHERE p.item=? AND p.n=? AND i.status IN ('pending','source','approved')",
  );
  const hashes: string[] = [];
  const quotes = refs.map((ref) => {
    const v = versions.get(ref.id);
    ensure(v?.linked?.project === project && !v.superseded, unavailableTrial);
    const row = get.get(ref.id, ref.part);
    ensure(
      row &&
        row.revision === ref.revision &&
        String(row.text).includes(ref.quote) &&
        roles.some((role) => role === row.role),
      unavailableTrial,
    );
    guardMaterial(db, [ref.id, ref.quote, row.text], unavailableTrial);
    hashes.push(String(row.sha));
    return {
      role: String(row.role),
      quote: ref.quote,
      revision: ref.revision,
      part: ref.part,
      status: String(row.status),
      decision: row.decision,
      version: sourceVersion({ ...ref, created: String(row.created), projectVersion: v.projectVersion }),
    };
  });
  ensure(quotes.length, unavailableTrial);
  const binding = digest(JSON.stringify([project, quotes]));
  return { binding, hashes, refs: quotes.map(({ role, quote }) => ({ role, quote })) };
}

export function trialReport(db: DatabaseSync, trial: Trial) {
  const item = trial.result;
  if (!item) return;
  const row = db
    .prepare(
      "SELECT data FROM events WHERE action='task-feedback' AND json_extract(data,'$.visibility') IS NULL " +
        "AND json_extract(data,'$.project')=? AND json_extract(data,'$.id')=?",
    )
    .get(trial.target, item.report);
  if (!row) return;
  const report = JSON.parse(String(row.data)) as Report;
  if (report.trial?.id !== trial.id || report.kind !== 'observed' || report.trial.verdict !== item.verdict)
    return;
  try {
    guardMaterial(db, report, unavailableTrial);
    const { binding, refs } = trialEvidence(db, trial.target, report.refs);
    if (item.binding !== digest(JSON.stringify([report, binding]))) return;
    const { task, expected, action, result, exception, next } = report;
    return { task, expected, action, result, exception, next, refs };
  } catch (e) {
    if (e instanceof Error && e.message === unavailableTrial) return;
    throw e;
  }
}

export type TrialReview = 'pending' | 'evidence-changed';
// The source project learns only whether its own lesson needs checking.
// Revocation, expiry and later removal of the destination evidence cannot
// silently erase a warning. Keeping a lesson creates a new review generation.
export function trialWarnings(db: DatabaseSync, reviews: ReadonlyMap<string, number>) {
  const flags = new Map<string, { trialReview?: TrialReview; trialVersion?: string }>();
  for (const trial of trials(db).values()) {
    if (trial.result?.verdict !== 'challenges' || reviews.get(trial.lesson) !== trial.generation) continue;
    const flag = flags.get(trial.lesson) ?? {};
    if (trial.review) {
      flag.trialVersion = digest(JSON.stringify([flag.trialVersion, trial.id, trial.review.seq]));
    } else if (flag.trialReview !== 'evidence-changed') {
      flag.trialReview = trialReport(db, trial) ? 'pending' : 'evidence-changed';
    }
    flags.set(trial.lesson, flag);
  }
  return flags;
}
