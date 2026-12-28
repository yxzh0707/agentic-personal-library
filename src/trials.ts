// One person explicitly offers one reviewed lesson to a second project in
// this vault. Never mount a second source directory or create foreign links.
import type { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { experiences, experienceReviews, withdrawAfterTrial } from './experience.ts';
import type { Report } from './feedback.ts';
import { digest } from './knowledge.ts';
import { tr } from './locale.ts';
import { ensure, fields } from './parse.ts';
import { guardMaterial } from './personal.ts';
import { projectId, projectRows, projectState } from './projects.ts';
import { snapshot } from './read-model.ts';
import { tx, writeEvent } from './storage.ts';
import {
  trialEvidence,
  trialReport,
  trials,
  unavailableTrial,
  type Trial,
  type TrialGrant,
  type TrialVerdict,
} from './trial-state.ts';

const validId = (s: unknown): s is string => typeof s === 'string' && /^[a-f0-9]{32}$/.test(s);
const validReceipt = (s: unknown): s is string => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
const validVerdict = (s: unknown): s is TrialVerdict =>
  s === 'supports' || s === 'challenges' || s === 'unclear' || s === 'considered';

function source(db: DatabaseSync, origin: string, id: string, reviewing = false) {
  const row = experiences(db).find((e) => e.id === id);
  ensure(
    row && row.status === 'approved' && row.recheck !== 'version' && (reviewing || !row.recheck),
    unavailableTrial,
  );
  const generation = experienceReviews(db).get(id);
  const approval =
    generation &&
    db
      .prepare(
        "SELECT time FROM events WHERE seq=? AND action='experience' AND json_extract(data,'$.status')='approved' AND json_extract(data,'$.id')=?",
      )
      .get(generation, id);
  ensure(generation && approval, unavailableTrial);
  const { title, when, action, result, exception } = row;
  const lesson = { title, when, action, result, exception };
  guardMaterial(db, [origin, lesson, id], unavailableTrial);
  const evidence = trialEvidence(db, origin, row.refs);
  // A subsequent local challenge also closes any earlier offer permanently,
  // even if the challenging report itself later becomes historical.
  const challenge = db
    .prepare(
      "SELECT max(e.seq) AS seq FROM events e, json_each(e.data,'$.used') u WHERE e.action='task-feedback' AND json_extract(e.data,'$.project')=? AND json_extract(u.value,'$.id')=? AND json_extract(u.value,'$.verdict')='challenges'",
    )
    .get(origin, id)?.seq;
  const preview = { approvedAt: String(approval.time), lesson, refs: evidence.refs };
  const binding = digest(
    JSON.stringify([origin, id, generation, preview, evidence.binding, challenge, row.trialVersion]),
  );
  return { generation, binding, preview, hashes: evidence.hashes };
}

function live(g: Trial) {
  const now = Date.now();
  return !g.revoked && !g.review && Date.parse(g.issuedAt) <= now && now < Date.parse(g.expiresAt);
}

// A project name can be reused. Do not resurrect an offer if the destination
// has removed a link or withdrawn an item, even when it later restores it.
// Normal additions and updates can still supply new trial observations.
function targetEpoch(db: DatabaseSync, project: string) {
  const row = db
    .prepare(
      `SELECT coalesce(max(seq),0) AS seq FROM events
      WHERE (action='project-current' AND item IS NULL AND json_extract(data,'$.project')=?)
      OR (action IN ('withdrawn','rejected') AND item IN (SELECT item FROM (${projectRows}) WHERE project=?))`,
    )
    .get(project, project);
  return Number(row!.seq);
}

function offer(db: DatabaseSync, project: string, id: unknown, replay = false) {
  ensure(validId(id), unavailableTrial);
  const g = trials(db).get(id);
  ensure(g && g.target === project, unavailableTrial);
  const current = verifyOffer(db, g, replay);
  const receipt = digest(JSON.stringify(['trial-v1', id, project, g.binding, g.expiresAt]));
  return { g, current, receipt };
}

function verifyOffer(db: DatabaseSync, g: Trial, replay: boolean) {
  ensure(live(g) && !!g.result === replay, unavailableTrial);
  guardMaterial(db, [g.target, g.id], unavailableTrial);
  ensure(g.targetEpoch === targetEpoch(db, g.target), unavailableTrial);
  const current = source(db, g.origin, g.lesson, replay);
  ensure(g.binding === current.binding && g.generation === current.generation && live(g), unavailableTrial);
  return current;
}

// Do not expose either the source project or addresses usable to ask for
// adjacent material. Re-read immediately before use to check the same receipt.
export function readTrial(db: DatabaseSync, project: string, id: unknown) {
  return snapshot(db, () => {
    const { g, current, receipt } = offer(db, project, id);
    return { id: g.id, status: 'available' as const, receipt, expiresAt: g.expiresAt, ...current.preview };
  });
}

export function trialUse(value: unknown, refs: unknown) {
  const { id, receipt, verdict } = fields(value, ['id', 'receipt', 'verdict']);
  ensure(validId(id) && validReceipt(receipt) && validVerdict(verdict), unavailableTrial);
  ensure(
    Array.isArray(refs) &&
      refs.every((r) => r && typeof r.role === 'string' && validReceipt(r.sourceVersion)),
    '跨项目试用需要逐条核对本项目原文角色和版本',
  );
  return { id, receipt, verdict };
}

// Called only under feedback's write lock. The source handoff stays out of
// the destination report. A lost response can acknowledge that exact report
// again, without reissuing the offer or showing its contents.
export function linkTrial(
  db: DatabaseSync,
  use: ReturnType<typeof trialUse>,
  report: Report,
  duplicate: boolean,
) {
  ensure(
    db.isTransaction &&
      report.kind === 'observed' &&
      report.trial?.id === use.id &&
      report.trial.verdict === use.verdict,
    unavailableTrial,
  );
  const { g, current, receipt } = offer(db, report.project, use.id, duplicate);
  ensure(receipt === use.receipt, unavailableTrial);
  const evidence = trialEvidence(db, report.project, report.refs);
  if (use.verdict === 'supports' || use.verdict === 'challenges') {
    const distinct = evidence.hashes.some(
      (sha, i) =>
        !current.hashes.includes(sha) &&
        !current.preview.refs.some((r) => r.quote === evidence.refs[i].quote),
    );
    ensure(distinct, '请用目标项目独立记录的试用结果，重复证据只能标记为未确定');
  }
  const binding = digest(JSON.stringify([report, evidence.binding]));
  ensure(live(g), unavailableTrial);
  if (duplicate) {
    ensure(
      g.result?.report === report.id && g.result.binding === binding && trialReport(db, g),
      unavailableTrial,
    );
    return;
  }
  writeEvent(db, null, 'trial-result', { id: g.id, report: report.id, binding, verdict: use.verdict });
}

const instructions =
  '用 review trial grant 来源项目 经验编号 目标项目 小时数，或 list、check 试用编号、revoke 试用编号';
function grantPreview(db: DatabaseSync, args: string[], expiresAt: string) {
  const [, from, id, to] = args;
  const origin = projectId(from),
    target = projectId(to);
  ensure(origin === from && target === to && origin !== target && /^[a-f0-9]{20}$/.test(id), instructions);
  guardMaterial(db, [origin, target, id], unavailableTrial);
  const state = projectState(db, target);
  ensure(
    state.rows.some((r) => state.active(r) && r.status !== 'withdrawn' && r.status !== 'rejected'),
    '目标项目须先有一份当前可用原件，请核对项目名称',
  );
  const { generation, binding, preview } = source(db, origin, id);
  const grant: Omit<TrialGrant, 'id'> = {
    origin,
    target,
    lesson: id,
    generation,
    binding,
    targetEpoch: targetEpoch(db, target),
    expiresAt,
  };
  return { grant, preview: { origin, target, lessonId: id, expiresAt, ...preview } };
}

function status(db: DatabaseSync, g: Trial, current?: ReturnType<typeof source>) {
  const { id, origin, target, lesson, expiresAt } = g;
  let review: string | undefined = g.review?.action;
  let state = g.revoked ? 'revoked' : g.result ? 'used' : !live(g) ? 'expired' : 'available';
  try {
    if (state === 'available') verifyOffer(db, g, false);
    if (g.result && !review) {
      const basis = current ?? source(db, origin, lesson, true);
      review =
        basis.binding !== g.binding
          ? 'source-changed'
          : trialReport(db, g)
            ? 'pending'
            : 'evidence-changed';
    }
  } catch (e) {
    if (!(e instanceof Error && e.message === unavailableTrial)) throw e;
    if (g.result) review = 'source-changed';
    else state = 'stale';
  }
  return { id, origin, target, lesson, expiresAt, state, verdict: g.result?.verdict, review };
}

function reviewPreview(db: DatabaseSync, id: string) {
  const grant = trials(db).get(id);
  ensure(grant && grant.result && !grant.review, unavailableTrial);
  const current = source(db, grant.origin, grant.lesson, true);
  ensure(grant.generation === current.generation, unavailableTrial);
  const details = status(db, grant, current);
  const preview = {
    ...details,
    source: current.preview,
    originalBinding: current.binding === grant.binding,
    observation: details.review === 'pending' ? trialReport(db, grant) : undefined,
  };
  return { grant, preview, binding: digest(JSON.stringify([current.binding, preview])) };
}

type Ask = (question: string) => Promise<string>;
type Print = (text: string) => void;
// Only review.ts calls this after a TTY check. No transport accepts these
// decisions. The preview is revalidated under the write lock after input.
export async function reviewTrial(db: DatabaseSync, args: string[], ask: Ask, print: Print) {
  const [action, id] = args;
  // The terminal normally strips invisible controls. Escape them here so
  // the operator can inspect the exact characters included in the handoff.
  const display = (data: unknown) =>
    print(
      JSON.stringify(data, null, 2).replace(
        /[\x7f-\x9f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g,
        (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'),
      ),
    );
  if (action === 'list' && args.length === 1)
    return snapshot(db, () => [...trials(db).values()].reverse().map((g) => status(db, g)));
  if (action === 'grant') {
    ensure(args.length === 5 && /^[1-9]\d{0,2}$/.test(args[4]) && Number(args[4]) <= 168, instructions);
    const start = Date.now();
    const expiresAt = new Date(start + Number(args[4]) * 3600000).toISOString();
    const plan = snapshot(db, () => grantPreview(db, args, expiresAt));
    display(plan.preview);
    const choice = await ask(
      tr(
        '仅将上述做法和摘录开放给目标项目一次试用。可多次核对，交回一次实测后关闭。反例会暂停复用，等本人核对。确认请输入 grant',
      ),
    );
    if (choice !== 'grant') return;
    return tx(db, () => {
      const checked = grantPreview(db, args, expiresAt);
      const now = Date.now();
      ensure(
        now >= start &&
          now < Date.parse(expiresAt) &&
          JSON.stringify(checked.grant) === JSON.stringify(plan.grant),
        unavailableTrial,
      );
      const id = randomBytes(16).toString('hex');
      writeEvent(db, null, 'trial-grant', { id, ...checked.grant }, new Date(now).toISOString());
      return { id, target: checked.grant.target, expiresAt, state: 'available' };
    });
  }
  ensure(args.length === 2 && validId(id), instructions);
  if (action === 'revoke') {
    const grant = snapshot(db, () => trials(db).get(id));
    ensure(grant && !grant.revoked, unavailableTrial);
    display(snapshot(db, () => status(db, grant)));
    if ((await ask(tr('终止试用和重试。已有实测和待核反例仍保留。确认请输入 revoke'))) !== 'revoke') return;
    return tx(db, () => {
      const current = trials(db).get(id);
      ensure(current && JSON.stringify(current) === JSON.stringify(grant), unavailableTrial);
      writeEvent(db, null, 'trial-revoke', { id });
      return { id, state: 'revoked' };
    });
  }
  ensure(action === 'check', instructions);
  const plan = snapshot(db, () => reviewPreview(db, id));
  display(plan.preview);
  if (!plan.preview.observation || !plan.preview.originalBinding)
    print(tr('原件或审核已变化，旧实测不可用于判断。请只依据当前来源独立核对。'));
  const challenge = plan.grant.result!.verdict === 'challenges';
  const choice = await ask(
    challenge
      ? tr(
          '反例尚未核实。独立核对后保留来源做法请输入 keep，撤回来源做法请输入 withdraw。两者都不采纳目标项目的实测。',
        )
      : tr('本次实测仍未审核。只记录已查阅请输入 note。'),
  );
  if (challenge ? choice !== 'keep' && choice !== 'withdraw' : choice !== 'note') return;
  return tx(db, () => {
    const current = reviewPreview(db, id);
    ensure(current.binding === plan.binding, unavailableTrial);
    if (choice === 'withdraw') withdrawAfterTrial(db, current.grant.lesson);
    writeEvent(db, null, 'trial-review', { id, action: choice });
    return { id, review: choice };
  });
}
