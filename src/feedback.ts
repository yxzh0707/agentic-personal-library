import { tr } from './locale.ts';
import { guardMaterial } from './personal.ts';
// A task report is an event, never a source, an approval, or a training example.
// Only explicit task records in this local project participate in handoff.
import type { DatabaseSync } from 'node:sqlite';
import { codeFilter, digest, fold, searchable } from './knowledge.ts';
import { ensure, fields, validText } from './parse.ts';
import { projectState } from './projects.ts';
import { memoryVault, stage, tx, writeEvent } from './storage.ts';
import { linkTrial, trialUse } from './trials.ts';
import type { TrialVerdict } from './trial-state.ts';
import {
  decideExperience,
  reviewedLessons,
  insertExperience,
  experienceReviews,
  unavailableReference,
  validateReferences,
  type Reference,
} from './experience.ts';

export type Report = {
  id: string;
  project: string;
  task: string;
  kind: 'observed' | 'suggestion';
  expected?: string;
  action?: string;
  result?: string;
  exception?: string;
  next: string;
  refs: Reference[];
  considered: string[];
  used: { id: string; verdict: 'supports' | 'challenges' | 'unclear' }[];
  replyTo?: string;
  trial?: { id: string; verdict: TrialVerdict };
};
type Delivery = { id: string; lesson: string };
function records(db: DatabaseSync, project: string) {
  return db
    .prepare(
      "SELECT seq,time,data FROM events WHERE action='task-feedback' AND json_extract(data,'$.project')=? AND json_extract(data,'$.visibility') IS NULL ORDER BY seq DESC",
    )
    .all(project)
    .map((r) => ({ ...(JSON.parse(String(r.data)) as Report), at: String(r.time), seq: Number(r.seq) }));
}
export function projectContext(db: DatabaseSync, project: string) {
  const { heads, rows, active } = projectState(db, project);
  const sources = rows
    .filter((r) => !['withdrawn', 'rejected'].includes(r.status))
    .map((r) => ({
      ...r,
      current: active(r),
      at: heads.get(r.path)?.at,
    }));
  const all = new Map(sources.map((s) => [s.id, s]));
  const current = (ref: Pick<Reference, 'id' | 'revision'>) =>
    !!all.get(ref.id)?.current && all.get(ref.id)?.revision === ref.revision;
  const since = (ref: Reference) => heads.get(all.get(ref.id)?.path ?? '')?.seq ?? 0;
  const reviewed = reviewedLessons(db);
  const related = reviewed.lessons.filter((e) => e.refs.every((r) => all.has(r.id)));
  const challenge = (id: string) => {
    const entry = reviewed.challenge(project, id);
    return entry?.refs.every(current) ? entry : undefined;
  };
  const events = experienceReviews(db);
  const reviews = related.map((e) => [
    e.id,
    events.get(e.id) ?? 0,
    ...(e.recheck ? [e.recheck, challenge(e.id)?.report] : []),
    ...(e.trialReview || e.trialVersion ? [e.trialReview, e.trialVersion] : []),
  ]);
  const lessons = new Map(related.filter((e) => e.recheck !== 'version').map((e) => [e.id, e]));
  const context = digest(JSON.stringify([project, [...heads], sources, reviews]));
  return {
    sources,
    heads,
    all,
    current,
    challenge,
    since,
    reviews: events,
    related: new Map(related.map((e) => [e.id, e])),
    lessons,
    context,
  };
}

function reportStatus(state: ReturnType<typeof projectContext>, r: Report & { seq: number }) {
  if (
    r.refs.some((ref) => state.all.get(ref.id)?.revision !== ref.revision) ||
    r.considered.some((id) => !state.related.has(id))
  )
    return 'unavailable';
  if (
    !r.refs.every((ref) => state.current(ref) && r.seq >= state.since(ref)) ||
    // A separate lost challenge can suspend reuse without changing the
    // reviewed basis of a lesson that was considered in this report.
    r.considered.some(
      (id) =>
        (!state.lessons.has(id) && !state.related.get(id)?.challengeChanged) ||
        r.seq < (state.reviews.get(id) ?? 0),
    )
  )
    return 'historical';
  return 'current';
}

// Search eligible reports before taking a page. Keep chronology as the
// tie-breaker and never substitute a similar task number for a missing one.
function reportScore(query: string) {
  const matches = codeFilter(query);
  const subject = query.replace(
    /交接|接手|回传|反馈|复盘|进展|上次|这项|工作|项目|任务|下一步|执行结果|最新|目前|当前|现在|最近|情况|有哪些|怎么样|帮我|一下|总结|汇总|\b(?:handoff|feedback|retrospective|progress|latest|recent|project|summary)\b/giu,
    ' ',
  );
  const terms = [...new Set(searchable(subject))].slice(0, 32);
  return (r: Report) => {
    const title = fold(r.task);
    const body = fold(
      [r.expected, r.action, r.result, r.exception, r.next, ...r.refs.map((p) => p.quote)].join(' '),
    );
    if (matches && !matches(title + ' ' + body)) return 0;
    return terms.reduce(
      (n, term) => n + (title.includes(term) ? 3 : body.includes(term) ? 1 : 0),
      !terms.length || matches ? 1 : 0,
    );
  };
}

export function handoff(db: DatabaseSync, project: string, input: unknown) {
  const { task, query, reportId, part = 1 } = fields(input, ['task', 'query', 'reportId', 'part']);
  if (reportId !== undefined)
    ensure(typeof reportId === 'string' && /^[a-f0-9]{20}$/.test(reportId), '回传编号无效');
  ensure(typeof part === 'number' && Number.isSafeInteger(part) && part > 0, '交接页起点无效');
  const filter = task === undefined ? '' : fold(validText(task, 160, '任务'));
  const state = projectContext(db, project);
  const proposals = new Map<string, string>();
  for (const r of db
    .prepare(
      "SELECT data FROM events WHERE action='feedback-proposal' AND json_extract(data,'$.project')=?",
    )
    .all(project)) {
    const { id, lesson } = JSON.parse(String(r.data)) as Delivery;
    proposals.set(id, lesson);
  }
  const visible = records(db, project).map((row) => {
    const basis = reportStatus(state, row);
    const { seq: _, ...r } = row;
    if (basis === 'unavailable') return { id: r.id, at: r.at, basis };
    const proposal = proposals.get(r.id);
    return { ...r, basis, proposal, adopted: !!proposal && state.lessons.has(proposal) };
  });
  const taskCode = codeFilter(filter);
  let reports = visible.filter((r) => {
    if (reportId !== undefined && (r.id !== reportId || r.basis !== 'current')) return false;
    return !filter || ('task' in r && fold(r.task).includes(filter) && (!taskCode || taskCode(r.task)));
  });
  if (query !== undefined) {
    const score = reportScore(validText(query, 350, '回传关键词'));
    const ranked = reports.flatMap((r) =>
      'task' in r && r.basis === 'current' ? [{ r, n: score(r) }] : [],
    );
    reports = ranked
      .filter((row) => row.n > 0)
      .sort((a, b) => b.n - a.n)
      .map(({ r }) => r);
  }
  const active = state.sources.filter((s) => s.current);
  // Do not turn the handoff into a directory of withdrawn file names.
  // A missing file may still have visible historical copies.
  const visiblePaths = new Set(state.sources.map((s) => s.path));
  const unavailable = [...state.heads]
    .filter(([, h]) => !h.id || !state.all.has(h.id))
    .map(([path, h]) =>
      !h.id && visiblePaths.has(path)
        ? { path, at: h.at, reason: 'missing' }
        : { reason: h.id ? 'blocked' : 'missing' },
    );
  const page = <T>(rows: T[]) => rows.slice(part - 1, part + 9);
  const followUps = new Map<string, { report: string; verdict: Report['used'][number]['verdict'] }[]>();
  for (const r of visible) {
    if (!('used' in r) || r.basis !== 'current') continue;
    for (const { id, verdict } of r.used) {
      const last = followUps.get(id) ?? [];
      if (last.length < 5) last.push({ report: r.id, verdict });
      followUps.set(id, last);
    }
  }
  const lessons = page([...state.lessons.values()]).map((e) => ({
    ...(e.recheck ? { recheck: e.recheck } : {}),
    reusable: !e.recheck,
    ...(e.trialReview ? { trialReview: e.trialReview } : {}),
    id: e.id,
    title: e.title,
    when: e.when,
    result: e.result,
    action: e.action,
    exception: e.exception,
    refs: e.refs.map(({ id, part, revision }) => ({ id, part, revision })),
    followUps: followUps.get(e.id) ?? [],
  }));
  const recheckItems = [...state.related.values()]
    .filter((e) => e.recheck)
    .map((e) => ({
      id: e.id,
      title: e.title,
      recheck: e.recheck,
      ...(e.challengeChanged ? { challengeChanged: true } : {}),
      challenge: state.challenge(e.id),
      ...(e.trialReview ? { trialReview: e.trialReview } : {}),
      refs: e.refs.map(({ id, part, revision }) => ({ id, part, revision, path: state.all.get(id)?.path })),
    }));
  return {
    project,
    context: state.context,
    recheck: recheckItems.length,
    recheckItems: page(recheckItems),
    policy: tr('文件为上次同步状态。经验已审，反馈和效果判断仅供复核。历史依据不要沿用，缺失不代表删除。'),
    total: {
      files: active.length,
      unavailable: unavailable.length,
      lessons: state.lessons.size,
      reports: reports.length,
    },
    files: page(active),
    unavailable: page(unavailable),
    lessons,
    reports: page(reports),
    previous: part > 1 ? Math.max(1, part - 10) : undefined,
    next:
      Math.max(
        active.length,
        unavailable.length,
        state.lessons.size,
        reports.length,
        recheckItems.length,
      ) >=
      part + 10
        ? part + 10
        : undefined,
  };
}

// Minimal picker for a human entering a result. It never transfers report
// bodies or obsolete evidence to the form and works across pages of history.
export function feedbackOptions(db: DatabaseSync, project: string) {
  const state = projectContext(db, project);
  return {
    project,
    context: state.context,
    files: state.sources.filter((r) => r.current).map(({ id, revision, path }) => ({ id, revision, path })),
    lessons: Array.from(state.lessons.values())
      .filter((e) => !e.trialReview)
      .map(({ id, title, recheck }) => ({
        id,
        title,
        reusable: !recheck,
        ...(recheck ? { recheck } : {}),
      })),
  };
}

export function feedback(db: DatabaseSync, project: string, input: unknown, allowTrial = false) {
  const v = fields(input, [
    'task',
    'kind',
    'expected',
    'action',
    'result',
    'exception',
    'next',
    'refs',
    'considered',
    'used',
    'replyTo',
    'context',
    ...(allowTrial ? ['trial'] : []),
  ]);
  const task = validText(v.task, 160, '任务');
  const kind = v.kind;
  ensure(
    kind === 'observed' || kind === 'suggestion',
    '模拟不写入实际反馈，请用隔离演练。实测用 observed，建议用 suggestion',
  );
  const next = validText(v.next, 360, '下一步');
  if (kind === 'suggestion') fields(v, ['kind', 'task', 'next', 'refs', 'replyTo', 'context']);
  return tx(db, () => {
    // Check again under the write lock. Private, unavailable and wrong-project
    // references must be indistinguishable, including through error responses.
    guardMaterial(db, [project, v], unavailableReference);
    const state = projectContext(db, project);
    const refs =
      kind === 'suggestion' && v.refs === undefined
        ? []
        : validateReferences(db, v.refs, state.current, true);
    const trial = v.trial === undefined ? undefined : trialUse(v.trial, v.refs);
    const considered = v.considered ?? [];
    ensure(
      Array.isArray(considered) &&
        considered.length <= 12 &&
        new Set(considered).size === considered.length &&
        considered.every((x) => state.lessons.has(x)),
      '只可参考当前项目仍有效的已审经验',
    );
    const use = v.used ?? [];
    ensure(Array.isArray(use) && use.length <= considered.length, '请区分参考和实际采纳');
    if (trial)
      ensure(
        kind === 'observed' &&
          v.context === state.context &&
          !considered.length &&
          !use.length &&
          v.replyTo === undefined,
        '试用仅可在目标项目用当前交接单独记录一次实测',
      );
    const used = use.map((value): Report['used'][number] => {
      const { id, verdict } = fields(value, ['id', 'verdict']);
      ensure(typeof id === 'string' && considered.includes(id), '只能采纳本次参考过的经验');
      ensure(
        verdict === 'supports' || verdict === 'challenges' || verdict === 'unclear',
        '请说明结果支持、挑战或尚不能判断',
      );
      const old = state.lessons.get(id)!;
      ensure(!old.trialReview, '该经验有待核对的试用反例，请由本人处理');
      const prior = new Set(old.refs.map((r) => state.all.get(r.id)!.sha));
      ensure(
        verdict === 'unclear' || refs.some((r) => !prior.has(state.all.get(r.id)!.sha)),
        '验证旧经验需要新依据，重复引用请标为 unclear',
      );
      return { id, verdict };
    });
    ensure(new Set(used.map((u) => u.id)).size === used.length, '请勿重复采纳同一条经验');
    const prior = records(db, project);
    const replyTo = v.replyTo === undefined ? undefined : validText(v.replyTo, 20, '前一次回传');
    if (replyTo)
      ensure(
        prior.some((p) => p.id === replyTo && reportStatus(state, p) !== 'unavailable'),
        '前一条反馈不可见或已失效',
      );
    const body: Omit<Report, 'id'> = {
      project,
      task,
      kind,
      next,
      refs,
      considered,
      used,
      replyTo,
      ...(trial ? { trial: { id: trial.id, verdict: trial.verdict } } : {}),
      ...(kind === 'observed'
        ? {
            expected: validText(v.expected, 360, '原预期'),
            action: validText(v.action, 360, '实际动作'),
            result: validText(v.result, 360, '实测结果'),
            exception: validText(v.exception, 240, '例外或限制'),
          }
        : {}),
    };
    const id = digest('task-feedback\n' + JSON.stringify([body, refs.map(state.since)])).slice(0, 20);
    const duplicate = prior.some((r) => r.id === id);
    if (trial) linkTrial(db, trial, { id, ...body }, duplicate);
    if (!duplicate) {
      ensure(
        (v.context === undefined && !considered.length) || v.context === state.context,
        '请在更新项目原件后重新交接，核对本轮经验与版本',
      );
      writeEvent(db, null, 'task-feedback', { id, ...body });
    }
    return {
      id,
      project,
      kind,
      duplicate,
      canPropose: kind === 'observed',
      ...(body.trial ? { trial: body.trial } : {}),
      status: 'unreviewed',
      next: tr('回传可供交接。仅有实测依据的项目回传可以另行提交经验草稿。'),
    };
  });
}

export function proposeFromFeedback(db: DatabaseSync, project: string, input: unknown) {
  const { id, title, when, topics } = fields(input, ['id', 'title', 'when', 'topics']);
  return tx(db, () => {
    const r = records(db, project).find((p) => p.id === id);
    ensure(
      r && r.kind === 'observed' && reportStatus(projectContext(db, project), r) === 'current',
      '只能从当前、实测且可核对的项目反馈起草经验',
    );
    const draft = insertExperience(db, {
      title,
      when,
      topics,
      result: r.result,
      action: r.next,
      exception: r.exception,
      refs: r.refs,
    });
    const old = db
      .prepare(
        "SELECT json_extract(data,'$.lesson') AS lesson FROM events WHERE action='feedback-proposal' AND json_extract(data,'$.id')=?",
      )
      .get(r.id);
    ensure(!old || old.lesson === draft.id, '这条反馈已提交经验，更新结果请追加新的回传');
    if (!old) writeEvent(db, null, 'feedback-proposal', { project, id: r.id, lesson: draft.id });
    return { ...draft, report: r.id };
  });
}

// The rehearsal has no vault argument and consumes no supplied data. The observed
// file ordering is measured here. Review decisions and tasks are fixtures.
export async function rehearseFeedback() {
  const db = memoryVault();
  try {
    const project = 'demo';
    const put = (path: string, text: string) =>
      stage(db, { name: path, bytes: Buffer.from(text), linked: { project, path } });
    const a = await put('brief.md', 'A');
    await put('brief.md', 'B');
    await put('brief.md', 'A');
    const first = handoff(db, project, {});
    const inserted = db.prepare('SELECT id FROM items ORDER BY rowid DESC LIMIT 1').get()!;
    const recovered = first.files[0]?.id === a.id;
    ensure(inserted.id !== a.id && recovered && first.total.files === 1, '回退校验失败');
    const step = async (n: number, line: string) => {
      const item = await put('check-' + n + '.txt', line);
      return [{ id: item.id, revision: item.revision, part: 1, quote: line }];
    };
    const report = feedback(db, project, {
      task: tr('版本回退'),
      kind: 'observed',
      expected: tr('恢复 A 后交接 A'),
      action: tr('比较入库顺序和项目交接'),
      result: tr('按首次入库取到 B，项目实际恢复到 A。'),
      exception: tr('只检查了同一路径的回退'),
      next: tr('交接时核对当前文件绑定。'),
      refs: await step(1, tr('按首次入库取到 B，项目实际恢复到 A。')),
    });
    const draft = proposeFromFeedback(db, project, {
      id: report.id,
      title: tr('版本核对'),
      when: tr('回退后交接'),
      topics: [tr('交接')],
    });
    ensure(!handoff(db, project, {}).lessons.length, '待审隔离失败');
    decideExperience(db, draft.id, 'approved');
    const lesson = handoff(db, project, {}).lessons[0];
    ensure(lesson?.id === draft.id, '经验交接失败');
    const x = await put('note.md', 'X');
    await put('note.md', 'Y');
    await put('note.md', 'X');
    ensure(
      handoff(db, project, {}).files.some((f) => f.id === x.id),
      '复测失败',
    );
    const refs = await step(2, tr('第二份文件恢复到 X，交接也指向 X。'));
    feedback(db, project, {
      task: tr('另一份文件复测'),
      kind: 'observed',
      replyTo: report.id,
      expected: tr('恢复到 X'),
      action: lesson.action,
      result: refs[0].quote,
      exception: tr('未验证实际业务效果'),
      next: tr('继续测缺失和移动'),
      context: handoff(db, project, {}).context,
      refs,
      considered: [lesson.id],
      used: [{ id: lesson.id, verdict: 'supports' }],
    });
    ensure(handoff(db, project, {}).lessons[0].followUps.length === 1, '复测关联失败');
    decideExperience(db, lesson.id, 'withdrawn');
    ensure(!handoff(db, project, {}).lessons.length, '撤回失效测试失败');
    return {
      simulation: true,
      persisted: false,
      steps: [
        tr('稿件 A 改成 B 再恢复 A，按首次入库时间会误取 B，交接正确返回 A。'),
        tr('第一个 Agent 回传差异，提交的经验在待审期不可调用。'),
        tr('模拟本人批准后，第二个 Agent 取得该经验，换另一份文件复测。'),
        tr('第二份文件恢复到 X，交接指向 X。已记录实际采纳和新证据。'),
        tr('模拟撤回后，下次交接不再提供这条经验。'),
      ],
      limit: tr('仅验证软件流程。没有读取当前项目记录，也没有向正式库写入反馈或审核结果。'),
    };
  } finally {
    db.close();
  }
}
