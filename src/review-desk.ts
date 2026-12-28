import { tr } from './locale.ts';
// Owner workbench only. A preview never writes. Confirmation can consume only one
// short-lived, server-bound decision and rechecks the pinned state in the transaction.
import type { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { ensure, fields, validText } from './parse.ts';
import { reviewPoint } from './projects.ts';
import { getItem, draft, decide, withdraw, reopen, openVault, parkDraft } from './storage.ts';
import { decideExperience, experienceDetail, experiences, parkedLessons } from './experience.ts';
import { strategyDecision } from './strategies.ts';
import { privateDecision } from './collection.ts';
import { experimentDecision } from './experiments.ts';
import { decideStudy, studyEvidence } from './studies.ts';
import { scopeFor } from './study-index.ts';
import { observations, observationTransition, reviewObservation } from './reflection.ts';

export function reviewHistory(db: DatabaseSync) {
  const parked = db
    .prepare(
      `SELECT id,title,status,
    (SELECT MAX(revision) FROM drafts WHERE item=items.id) AS revision
    FROM items WHERE status IN ('withdrawn','rejected') ORDER BY created DESC`,
    )
    .all()
    .map((row) => ({ type: 'source', ...row }));
  // Deliberately omit draft tokens, notes, and the bodies of rejected documents.
  const log = db
    .prepare(
      `SELECT time, action,
     CASE WHEN item IS NOT NULL THEN 'source' WHEN action='experience' THEN 'experience'
          WHEN action='observation-review' THEN 'observation' ELSE 'study' END AS type,
     coalesce(item,json_extract(data,'$.id'),json_extract(data,'$.path')) AS id,
     coalesce((SELECT title FROM items WHERE id=events.item),json_extract(data,'$.path'),json_extract(data,'$.title')) AS title,
     json_extract(data,'$.status') AS status, json_extract(data,'$.feedback') AS feedback
     FROM events WHERE action IN ('approved','rejected','source','withdrawn','reopen','draft-park','draft-resume',
       'experience','observation-review','study-approved','study-withdrawn','study-discarded','study-restored')
     ORDER BY seq DESC LIMIT 100`,
    )
    .all();
  const lessons = [...parkedLessons(db), ...experiences(db, true)];
  for (const row of log)
    if (row.type === 'experience')
      row.title = lessons.find((l) => l.id === row.id)?.title ?? tr('实践经验');
  return { parked: [...parked, ...lessons.filter((l) => 'type' in l)], log };
}
type Commit = (writer: DatabaseSync, feedback?: string) => unknown;
const stale = '版本或状态已变化，请刷新后重新审阅';
// Count historical links as well. They must remain auditable when a live
// source is withdrawn, even if a later review already disabled a dependency.
function impact(db: DatabaseSync, raw: unknown) {
  const { type, action, id, project } = raw as Record<string, string>;
  if (!['discard', 'withdraw', 'trash'].includes(action)) return '';
  const count = (sql: string, ...args: string[]) => Number(db.prepare(sql).get(...args)?.total);
  if (type === 'source') {
    const lessons = experiences(db, true).filter((r) => r.refs.some((ref) => ref.id === id)).length;
    const labs = count(
      `SELECT count(*) total FROM events WHERE action='experiment-record' AND
      EXISTS(SELECT 1 FROM json_each(events.data,'$.record.evidence') WHERE json_extract(value,'$.item')=?)`,
      id,
    );
    return lessons || labs
      ? tr(
          '直接引用此原件的可见经验有 {0} 条，历史实验有 {1} 条。恢复后会产生新版本，旧引用需要重新核对。',
          lessons,
          labs,
        )
      : '';
  }
  if (type === 'experiment') {
    const refs = count(
      `SELECT count(*) total FROM events WHERE action='experiment-record'
       AND json_extract(data,'$.project')=? AND (json_extract(data,'$.record.baseline')=? OR
       ? IN (SELECT value FROM json_each(events.data,'$.record.parents')))`,
      project,
      id,
      id,
    );
    const policies = count(
      `SELECT count(*) total FROM events WHERE action='strategy-review'
      AND json_extract(data,'$.project')=? AND ? IN (SELECT value FROM json_each(events.data,'$.draft.experiments'))`,
      project,
      id,
    );
    return tr('有 {0} 条历史实验使用本版作为上游或对照，{1} 个策略版本直接引用了它。', refs, policies);
  }
  return '';
}
function plan(db: DatabaseSync, dir: string, input: unknown) {
  if ((input as { type?: unknown })?.type === 'personal')
    return { ...privateDecision(db, input), detail: undefined };
  if ((input as { type?: unknown })?.type === 'strategy') return strategyDecision(db, input);
  if ((input as { type?: unknown })?.type === 'experiment') {
    const plan = experimentDecision(
      db,
      fields(input, ['type', 'project', 'id', 'revision', 'status', 'action', 'token']),
    );
    const row = plan.card;
    return {
      title: row.title,
      commit: plan.commit,
      detail: {
        brief: row.conclusion || row.question,
        summary: [
          row.result,
          row.limitations,
          ...row.warnings,
          tr(
            '本次仅审阅这条研究判断，不影响原件、正式知识或经验。不能作为策略或执行指令，不授予交易权限。',
          ),
        ]
          .filter(Boolean)
          .join('\n'),
        topics: row.topic ? [row.topic] : [],
        quotes: row.independentEvidence,
      },
    };
  }
  const { type, id, revision, status, action } = fields(input, [
    'type',
    'id',
    'revision',
    'status',
    'action',
  ]);
  ensure(
    typeof id === 'string' && id.length > 0 && id.length <= 300 && typeof action === 'string',
    '请指定审阅对象和操作',
  );
  const prepare = (
    title: string,
    commit: Commit,
    detail?: { brief: string; summary?: string; topics?: string[]; quotes?: number; scope?: string },
  ) => ({ title, commit, detail });
  if (type === 'study') {
    // A newer draft may be visible while the previous edition still answers queries.
    const published = action === 'withdraw';
    const scope = scopeFor(db, dir, id, published);
    const { info, token, draft } = scope;
    ensure(info.revision === revision && info.status === status, stale);
    ensure(
      action === 'approve' || action === 'discard' || action === 'withdraw' || action === 'restore',
      '无效专题操作',
    );
    ensure(
      status === (action === 'restore' ? 'withdrawn' : action === 'withdraw' ? 'approved' : 'draft'),
      stale,
    );
    return prepare(
      draft?.guide?.headline || id,
      (w, f) => decideStudy(w, dir, id, token, action, published, f),
      draft
        ? {
            brief: draft.guide?.takeaway || draft.intro,
            topics: [id],
            ...studyEvidence(scope, draft, info.coverage),
            summary: [draft.guide?.scope, ...draft.sections.map((s) => s.heading + ' · ' + s.body)]
              .filter(Boolean)
              .join('\n\n'),
          }
        : undefined,
    );
  }
  ensure(/^[a-f0-9]{20}$/.test(id), '资料编号无效');
  if (type === 'observation') {
    const o = observations(db, true).find(
      (row) => row.id === id && row.status === status && row.revision === revision,
    );
    ensure(o && (action !== 'approve' || !o.recheck), stale);
    observationTransition(o.status, action);
    return prepare(o.title, (w, f) => reviewObservation(w, id, o.revision, action, f), {
      brief: o.body,
      summary: tr('适用范围 · ') + o.limit + tr('\n待验证 · ') + o.check,
      topics: o.topics,
      quotes: o.refs.length,
    });
  }
  const reviewedAt = reviewPoint(db);
  if (type === 'experience') {
    const lesson = (action === 'restore' ? parkedLessons(db) : experiences(db, true)).find(
      (l) => l.id === id,
    );
    ensure(lesson && lesson.status === status, stale);
    if (action === 'approve')
      ensure('refs' in lesson && !lesson.recheck, '引用的原件已换版，请依据当前原件重新提案');
    ensure(
      (status === 'pending' && (action === 'approve' || action === 'discard')) ||
        (status === 'approved' && action === 'withdraw') ||
        ((status === 'rejected' || status === 'withdrawn') && action === 'restore'),
      '经验操作无效',
    );
    const next =
      action === 'approve'
        ? 'approved'
        : action === 'discard'
          ? 'rejected'
          : action === 'withdraw'
            ? 'withdrawn'
            : 'pending';
    return prepare(
      lesson.title,
      (w, f) => decideExperience(w, id, next, f, reviewedAt),
      'refs' in lesson
        ? {
            ...experienceDetail(lesson),
            topics: lesson.topics,
            quotes: lesson.refs.length,
          }
        : undefined,
    );
  }
  ensure(type === 'source', '审阅类型无效');
  const item = getItem(db, id),
    current = draft(db, id);
  ensure(item.status === status && current.revision === revision, stale);
  if (status === 'pending' && (action === 'park' || action === 'resume')) {
    ensure(action === 'park' ? !current.raw : current.parked, stale);
    return prepare(item.title, (w, f) => parkDraft(w, id, current.token, action === 'park', f));
  }
  ensure(action !== 'approve' || !current.parked, stale);
  if (action === 'restore' && (status === 'withdrawn' || status === 'rejected'))
    return prepare(item.title, (w, f) => {
      reopen(w, id, current.token, f);
      return { id, status: 'pending' };
    });
  if (action === 'withdraw' && (status === 'approved' || status === 'source'))
    return prepare(item.title, (w, f) => withdraw(w, id, current.token, f));
  ensure(
    status === 'pending' && (action === 'approve' || action === 'discard' || action === 'source'),
    '资料操作无效',
  );
  const next = action === 'approve' ? 'approved' : action === 'discard' ? 'rejected' : 'source';
  const { brief, summary, topics, claims, practice } = current.content;
  return prepare(
    item.title,
    (w, f) => decide(w, id, current.token, next, f, reviewedAt),
    action === 'approve'
      ? {
          brief,
          topics,
          quotes: claims.length,
          summary: [
            summary,
            practice &&
              tr('实践建议 · ') +
                practice.lesson +
                '\n' +
                practice.action +
                tr('（第 ') +
                practice.part +
                tr(' 段）'),
          ]
            .filter(Boolean)
            .join('\n\n'),
          scope:
            summary && !claims.length
              ? tr('缺少逐字引文。原文已可检索，摘要只供阅读，不进入助手的已审判断。')
              : practice
                ? tr('实践建议有原文依据，仍需实际结果才能沉淀为经验。')
                : undefined,
        }
      : undefined,
  );
}
export function reviewDesk(db: DatabaseSync, dir: string) {
  const tickets = new Map<string, { until: number; commit: Commit; type: unknown }>();
  return (path: string, input: unknown, context = { owner: true, personal: true }) => {
    const checkAccess = (type: unknown) => {
      if (type === 'personal') ensure(context.owner && context.personal, '请在本机阅读界面管理');
      if (type === 'strategy') ensure(context.owner, '请在本机工作台审阅策略');
    };
    const now = Date.now();
    for (const [key, value] of tickets) if (value.until <= now) tickets.delete(key);
    if (path === 'review-preview') {
      const type = (input as { type?: unknown })?.type;
      checkAccess(type);
      const { title, commit, detail } = plan(db, dir, input);
      const ticket = randomBytes(24).toString('hex');
      if (tickets.size >= 64) tickets.delete(tickets.keys().next().value!);
      tickets.set(ticket, { until: now + 5 * 60_000, commit, type });
      const linked = impact(db, input);
      return { ticket, title, detail: linked ? { ...detail, impact: linked } : detail };
    }
    ensure(path === 'review-confirm', '无效确认');
    const { ticket, feedback } = fields(input, ['ticket', 'feedback']);
    ensure(typeof ticket === 'string', '请先预览审阅结果');
    const planned = tickets.get(ticket);
    ensure(planned, '本次确认已用过或过期，请重新审阅');
    checkAccess(planned.type);
    tickets.delete(ticket);
    const note =
      feedback === undefined || feedback === '' ? undefined : validText(feedback, 600, '审阅反馈');
    const writer = openVault(dir);
    try {
      return planned.commit(writer, note);
    } finally {
      writer.close();
    }
  };
}
