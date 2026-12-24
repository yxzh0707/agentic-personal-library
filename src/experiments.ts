import { tr } from './locale.ts';
// Immutable records and owner decisions share the existing event journal.
// Events have no item id: neither the original-text index nor the reviewed
// knowledge, experience and reflection pipelines consume research notes.
import type { DatabaseSync } from 'node:sqlite';
import {
  compareExperiments,
  experimentBundle,
  experimentId,
  experimentStates,
  type Experiment,
} from './experiment-format.ts';
import { experimentFrontier } from './experiment-frontier.ts';
import { digest, fold, topicLabels } from './knowledge.ts';
import { ensure, validText } from './parse.ts';
import { hasReadings, readingKey } from './personal.ts';
import { projectId, projectRows } from './projects.ts';
import { tx, writeEvent } from './storage.ts';

const hash = (value: unknown) => digest(JSON.stringify(value));
const decisions = {
  approve: 'approved',
  withdraw: 'withdrawn',
  weaken: 'weakened',
  invalidate: 'invalid',
  reopen: 'pending',
  trash: 'trashed',
  restore: 'pending',
} as const;
type Action = keyof typeof decisions;
type Decision = { time: string; action: Action; feedback: string; stamp: string };
type Node = { record: Experiment; created: string; history: Decision[] };
type Journal = { project: string; projectLabel: string; last: number; nodes: Map<string, Node> };
const changed = '实验、证据或审阅状态已发生变化，请重新预览';
export const experimentPolicy = tr(
  '仅供研究。采纳仅代表本人确认这条研究判断，不能作为策略或执行指令，也不授予交易权限。',
);

// Hold a consistent view of the journal and source versions across the reads.
// This also works on connections opened with PRAGMA query_only.
function snapshot<T>(db: DatabaseSync, read: () => T): T {
  if (db.isTransaction) return read();
  db.exec('BEGIN');
  try {
    return read();
  } finally {
    db.exec('ROLLBACK');
  }
}
const reviewOf = (node: Node) => {
  const last = node.history.at(-1);
  // Restoring a file must not adopt a judgment, or remove an earlier restriction.
  if (last?.action === 'restore') {
    const prior = node.history.findLast((e) => e.action !== 'trash' && e.action !== 'restore');
    if (prior && ['invalidate', 'withdraw', 'weaken'].includes(prior.action))
      return decisions[prior.action];
  }
  return last ? decisions[last.action] : 'pending';
};

// Compare only identifiers and normalized fingerprints, never load private text.
function guard(db: DatabaseSync, value: unknown) {
  if (!hasReadings(db)) return;
  const keys = new Set<string>();
  for (const row of db.prepare('SELECT id,fingerprint FROM personal_readings').all()) {
    keys.add(String(row.id));
    keys.add(String(row.fingerprint));
  }
  if (!keys.size) return;
  const checked = new Set<string>();
  function check(v: unknown) {
    if (typeof v === 'string' && v && !checked.has(v)) {
      ensure(!keys.has(v) && !keys.has(readingKey(v)), '特殊标记的个人阅读材料不能用于实验或 Agent 处理');
      checked.add(v);
    } else if (v && typeof v === 'object') {
      for (const [key, entry] of Object.entries(v)) {
        if (key === 'controls' && entry && typeof entry === 'object')
          for (const name of Object.keys(entry)) check(name);
        check(entry);
      }
    }
  }
  check(value);
}

function journal(db: DatabaseSync, project: string): Journal {
  const state: Journal = { project, projectLabel: '', last: 0, nodes: new Map() };
  const rows = db
    .prepare(
      `
    SELECT seq,time,action,data FROM events
    WHERE action IN ('experiment-record','experiment-review')
      AND json_extract(data,'$.project')=? ORDER BY seq`,
    )
    .all(project);
  for (const row of rows) {
    const v = JSON.parse(String(row.data));
    state.last = Number(row.seq);
    if (row.action === 'experiment-record') {
      if (v.projectLabel) state.projectLabel = v.projectLabel;
      ensure(!state.nodes.has(v.record.id), '实验历史含重复编号');
      state.nodes.set(v.record.id, { record: v.record, created: String(row.time), history: [] });
    } else {
      const node = state.nodes.get(v.id);
      ensure(node, '未找到审阅对应的实验');
      node.history.push({ time: String(row.time), action: v.action, feedback: v.feedback, stamp: v.stamp });
    }
  }
  // Material may have acquired a reading restriction since this was recorded.
  guard(db, [project, state.projectLabel, ...state.nodes.values()]);
  return state;
}
export function experimentProjects(db: DatabaseSync) {
  return db
    .prepare(
      `
    WITH removed AS (
      SELECT json_extract(data,'$.project') project, json_extract(data,'$.id') id,
        json_extract(data,'$.action') change, max(seq)
      FROM events WHERE action='experiment-review' AND json_extract(data,'$.action') IN ('trash','restore')
      GROUP BY project,id
    )
    SELECT json_extract(data,'$.project') project,
      max(json_extract(data,'$.projectLabel')) projectLabel,
      count(*) - count(removed.id) total
    FROM events LEFT JOIN removed ON removed.project=json_extract(data,'$.project')
      AND removed.id=json_extract(data,'$.record.id') AND removed.change='trash'
    WHERE action='experiment-record' GROUP BY json_extract(data,'$.project') ORDER BY max(seq) DESC`,
    )
    .all() as { project: string; projectLabel: string; total: number }[];
}
// A feedback link only explains navigation. It must never join evidence,
// create a study or authorize a wider project scope.
export function experimentLinks(
  db: DatabaseSync,
  paths: Set<string>,
  related: Map<string, Map<string, string>>,
  visible: Set<string>,
) {
  const mentions: { project: string; id: string; path: string; title: string; version: string }[] = [];
  const groups: {
    project: string;
    id: string;
    path: string;
    name: string;
    total: number;
    originals: string[];
  }[] = [];
  if (!paths.size && !related.size) return { mentions, groups };
  const rows = db
    .prepare(
      `SELECT DISTINCT json_extract(data,'$.project') AS project
    FROM events WHERE action='experiment-record' AND instr(data,'#study/')>0`,
    )
    .all();
  for (const project of new Set([...rows.map((row) => String(row.project)), ...related.keys()])) {
    let state: Journal;
    try {
      state = journal(db, project);
    } catch {
      // A restricted or inconsistent journal is not a public map.
      continue;
    }
    const records = new Map<string, Experiment[]>();
    for (const node of state.nodes.values()) {
      const { feedback, id, title, version } = node.record;
      if (reviewOf(node) === 'trashed') continue;
      const name = node.record.group || node.record.question;
      if (related.get(project)?.has(name)) {
        if (!records.has(name)) records.set(name, []);
        records.get(name)!.push(node.record);
      }
      if (!feedback || !paths.size) continue;
      const seen = new Set<string>();
      for (const [, raw] of feedback.matchAll(
        /(?:^|[\s(（\[<「])(?:http:\/\/(?:127\.0\.0\.1|localhost)(?::\d{1,5})?\/|\/)?#study\/([^\s"'<>）)\]」。，；]+)/gu,
      )) {
        try {
          const path = decodeURIComponent(raw);
          if (paths.has(path) && !seen.has(path)) {
            seen.add(path);
            mentions.push({ project, id, path, title, version });
          }
        } catch {
          /* Ignore malformed local references. */
        }
      }
    }
    // These are pointers to the owner's exact group names, never evidence
    // for the study. Use a live record as the existing group URL anchor.
    for (const [name, path] of related.get(project) || []) {
      const items = records.get(name);
      if (!items?.length) continue;
      const originals = new Set<string>();
      for (const r of items)
        for (const e of r.evidence) if (e.item && visible.has(e.item)) originals.add(e.item);
      groups.push({
        project,
        id: items.at(-1)!.id,
        path,
        name,
        total: items.length,
        originals: [...originals],
      });
    }
  }
  return { mentions: mentions.reverse(), groups };
}
function dependencies(r: Experiment) {
  return [...new Set([...r.parents, r.supersedes, r.baseline, ...r.contradicts].filter(Boolean))];
}
// The persisted prefix was validated when appended. Sort the new suffix without
// recursion so a forward reference works even for long chains.
function merge(state: Journal, records: Experiment[]) {
  const duplicates: string[] = [];
  const pending = new Map<string, Experiment>();
  for (const record of records) {
    const prior = state.nodes.get(record.id);
    if (!prior) pending.set(record.id, record);
    else {
      ensure(
        hash(prior.record) === hash(record),
        '编号 ' + record.id + ' 的内容已固定，请换新编号并关联前版',
      );
      duplicates.push(record.id);
    }
  }
  const waiting = new Map<string, string[]>(),
    missing = new Map<string, number>();
  const added: string[] = [];
  for (const record of pending.values()) {
    const refs = dependencies(record).filter((ref) => !state.nodes.has(ref));
    if (!refs.length) added.push(record.id);
    missing.set(record.id, refs.length);
    for (const ref of refs) {
      ensure(pending.has(ref), '关联实验须已在同一项目或本批次中，缺少 ' + ref);
      const children = waiting.get(ref) ?? [];
      children.push(record.id);
      waiting.set(ref, children);
    }
  }
  for (const id of added) {
    state.nodes.set(id, { record: pending.get(id)!, created: '', history: [] });
    for (const child of waiting.get(id) ?? []) {
      const count = missing.get(child)! - 1;
      missing.set(child, count);
      if (!count) added.push(child);
    }
  }
  ensure(added.length === pending.size, '父节点、基线、替代或反证关系存在循环');
  return { added, duplicates };
}

type Link = Experiment['evidence'][number];
type Source = { sha: string; path: string; status: string; parts: number; epoch: number };
function sources(db: DatabaseSync, project: string) {
  const rows = db
    .prepare(
      `
    WITH linked AS (SELECT p.item,p.path FROM (${projectRows}) p WHERE p.project=?),
      changes AS (SELECT item,max(seq) epoch FROM events WHERE item IN (SELECT item FROM linked)
        AND action IN ('draft','approved','source','rejected','withdrawn','reopen') GROUP BY item)
    SELECT i.id,i.sha,i.status,l.path,c.epoch,(SELECT max(n) FROM parts WHERE item=i.id) parts
    FROM linked l JOIN items i ON i.id=l.item JOIN changes c ON c.item=l.item`,
    )
    .all(project);
  const items = new Map(rows.map((r) => [String(r.id), r as Source]));
  return (ref: Link) => {
    if (!ref.item) return { status: 'external', epoch: 0 };
    const item = items.get(ref.item);
    return item && item.path === ref.path && item.sha === ref.sha && ref.part <= item.parts
      ? { status: item.status, epoch: item.epoch }
      : { status: 'missing', epoch: 0 };
  };
}
const unavailable = (status: string) => ['withdrawn', 'rejected', 'missing'].includes(status);
function graph(db: DatabaseSync, state: Journal) {
  const source = sources(db, state.project);
  const reverse = new Map<string, { children: string[]; counteredBy: string[]; supersededBy: string[] }>();
  const edges = (id: string) => {
    if (!reverse.has(id)) reverse.set(id, { children: [], counteredBy: [], supersededBy: [] });
    return reverse.get(id)!;
  };
  for (const { record: r } of state.nodes.values()) {
    for (const ref of r.parents) edges(ref).children.push(r.id);
    for (const ref of r.contradicts) edges(ref).counteredBy.push(r.id);
    if (r.supersedes) edges(r.supersedes).supersededBy.push(r.id);
  }
  const active = (id: string) =>
    !['invalid', 'withdrawn', 'trashed'].includes(reviewOf(state.nodes.get(id)!));
  // A claimed challenge is already a reason to recheck. Approving that challenge
  // does not promote it to a new source. Do track deactivation and reopening so
  // a withdraw + reopen can never silently restore a previous approval.
  const challengeKey = (id: string) => {
    const node = state.nodes.get(id)!;
    const epoch = node.history.findLastIndex((event) => event.action !== 'approve');
    return [id, epoch, node.record.evidence.map(source)];
  };
  type Context = {
    stamp: string;
    token: string;
    blocked: boolean;
    recheck: boolean;
    upstreamBlocked: boolean;
    upstreamChallenge: boolean;
  };
  const contexts = new Map<string, Context>();
  // The event order is topological. Parents and a baseline are positive
  // dependencies. A superseded or disputed record can be cited as history
  // without becoming an unconditionally required premise of its correction.
  for (const [id, node] of state.nodes) {
    const { record: r, history } = node;
    const review = reviewOf(node);
    const { counteredBy, supersededBy } = edges(id);
    const ancestors = [...new Set([...r.parents, r.baseline].filter(Boolean))].map((ref) =>
      contexts.get(ref)!,
    );
    const upstreamBlocked = ancestors.some((v) => v.blocked);
    const upstreamChallenge = ancestors.some((v) => v.recheck);
    const stamp = hash([
      state.project,
      r,
      r.evidence.map(source),
      ancestors.map((v) => v.token),
      counteredBy.map(challengeKey),
      supersededBy.map(challengeKey),
    ]);
    const token = hash([stamp, history.length, review]);
    const blocked =
      upstreamBlocked ||
      !active(id) ||
      review === 'weakened' ||
      r.evidence.some((e) => unavailable(source(e).status));
    const recheck =
      review === 'approved'
        ? history.at(-1)?.stamp !== stamp
        : upstreamChallenge || counteredBy.some(active) || supersededBy.some(active);
    contexts.set(id, { stamp, token, blocked, recheck, upstreamBlocked, upstreamChallenge });
  }
  return (id: string) => {
    const node = state.nodes.get(id);
    ensure(node, '当前项目没有这条实验');
    const { record: r, history, created } = node;
    const { children, counteredBy, supersededBy } = edges(id);
    const review = reviewOf(node);
    const evidence = r.evidence.map((e) => ({ ...e, status: source(e).status }));
    const pinned = evidence.filter((e) => e.item);
    const baseline = state.nodes.get(r.baseline);
    const conflicts = counteredBy.filter(active),
      replacements = supersededBy.filter(active);
    const { stamp, token, upstreamBlocked, upstreamChallenge } = contexts.get(id)!;
    const challenge = !!(conflicts.length || replacements.length || upstreamChallenge);
    const revision = history.length + 1;
    const independentEvidence = new Set(r.evidence.map((e) => e.sha)).size;
    const comparisons = compareExperiments(r, baseline?.record);
    const titles = (refs: string[]) =>
      refs
        .slice(0, 3)
        .map((ref) => '「' + state.nodes.get(ref)!.record.title + '」')
        .join('、') + (refs.length > 3 ? tr('等 ') + refs.length + tr(' 条') : '');
    const warnings: string[] = [];
    if (!pinned.length) warnings.push(tr('尚无可核对的库内原件。'));
    if (pinned.length < evidence.length) warnings.push(tr('外部证据仅保留位置和指纹，内容未核对。'));
    if (pinned.some((e) => unavailable(e.status))) warnings.push(tr('所引原件已撤回、被拒绝或不可用。'));
    if (independentEvidence < evidence.length) warnings.push(tr('同一份材料的不同位置只计一份证据。'));
    if (conflicts.length) warnings.push(tr('出现反证，需核对 ') + titles(conflicts) + '。');
    if (replacements.length)
      warnings.push(tr('有后续替代版本 ') + titles(replacements) + tr('，请复核适用范围。'));
    if (upstreamBlocked)
      warnings.push(tr('上游实验、基线或所引原件已被削弱、撤回或失效，不能沿用原判断。'));
    else if (upstreamChallenge)
      warnings.push(tr('上游实验或基线有新的反证、替代或待复核变化，请检查依据。'));
    if (comparisons.some((c) => !c.comparable)) warnings.push(tr('部分指标不具备比较条件，未计算差额。'));
    const eligible =
      !!r.conclusion &&
      !!r.result &&
      ['completed', 'failed', 'inconclusive'].includes(r.status) &&
      !!pinned.length &&
      pinned.every((e) => ['pending', 'approved', 'source'].includes(e.status)) &&
      !upstreamBlocked;
    const effective = review === 'approved' && eligible && history.at(-1)?.stamp === stamp;
    if (review === 'approved' && !effective)
      warnings.push(tr('依据或关联记录有变化，原决定暂停生效，需本人重新核对。'));
    const actions: Action[] =
      review === 'trashed'
        ? []
        : review === 'pending' || review === 'approved'
          ? [...(eligible && !effective ? ['approve' as const] : []), 'weaken', 'invalidate', 'withdraw']
          : ['reopen'];
    const feedbackRequired = actions.filter(
      (action) => action !== 'reopen' && (action !== 'approve' || challenge || review === 'approved'),
    );
    const card = {
      ...r,
      project: state.project,
      policy: experimentPolicy,
      evidence,
      independentEvidence,
      created,
      revision,
      token,
      review,
      effective,
      // Stable machine-readable guards for research adapters. A completed
      // result can remain readable after a premise becomes unavailable.
      basisBlocked: contexts.get(id)!.blocked,
      basisChanged: contexts.get(id)!.recheck,
      warnings,
      actions,
      feedbackRequired,
      children,
      counteredBy,
      supersededBy,
      comparisons,
      history: history.map(({ time, action, feedback }) => ({ time, action, feedback })),
    };
    return { card, stamp };
  };
}

function prepare(db: DatabaseSync, input: unknown) {
  const bundle = experimentBundle(input);
  guard(db, bundle);
  const { project, projectLabel, records } = bundle;
  const state = journal(db, project);
  ensure(
    !projectLabel || !state.projectLabel || state.projectLabel === projectLabel,
    '同一项目的名称有冲突',
  );
  const { added, duplicates } = merge(state, records);
  for (const id of added) {
    ensure(
      dependencies(state.nodes.get(id)!.record).every(
        (key) => reviewOf(state.nodes.get(key)!) !== 'trashed',
      ),
      '不能引用回收站中的实验，请先恢复该记录',
    );
  }
  const read = graph(db, state);
  const cards = records.map(({ id }) => read(id).card);
  for (const row of cards) {
    if (!row.created)
      ensure(
        !row.evidence.some((e) => unavailable(e.status)),
        '请核对库内原件的项目、路径、编号、指纹、段落及状态',
      );
  }
  const token = hash(bundle) + '.' + hash([state.last, cards.map((c) => c.token)]);
  return {
    state,
    view: {
      project,
      projectLabel: projectLabel || state.projectLabel,
      token,
      added,
      duplicates,
      records: cards,
    },
  };
}
export function previewExperiments(db: DatabaseSync, input: unknown) {
  return snapshot(db, () => ({ ...prepare(db, input).view, committed: false }));
}
export function appendExperiments(db: DatabaseSync, input: unknown, token: unknown) {
  return tx(db, () => {
    const { state, view } = prepare(db, input);
    ensure(
      typeof token === 'string' && /^[a-f0-9]{64}\.[a-f0-9]{64}$/.test(token),
      '请先预览实验并提供令牌',
    );
    // Exact replays may acknowledge a previous commit, never write a second event.
    ensure(
      token === view.token || (!view.added.length && token.slice(0, 64) === view.token.slice(0, 64)),
      changed,
    );
    for (const id of view.added) {
      const node = state.nodes.get(id)!;
      node.created = new Date().toISOString();
      writeEvent(
        db,
        null,
        'experiment-record',
        { project: view.project, projectLabel: view.projectLabel, record: node.record },
        node.created,
      );
    }
    for (const row of view.records) row.created = state.nodes.get(row.id)!.created;
    return { ...view, committed: true };
  });
}
type Filters = {
  id?: string;
  stage?: string;
  branch?: string;
  status?: string;
  topic?: string;
  parent?: string;
  approved?: boolean;
  query?: string;
};
export function experiments(db: DatabaseSync, name?: string, filters: Filters = {}, history = false) {
  return snapshot(db, () => select(db, name, filters, history));
}
function select(db: DatabaseSync, name?: string, filters: Filters = {}, history = false) {
  const project = name === undefined ? '' : projectId(name);
  const index = experimentProjects(db);
  const scoped = project ? index.filter((row) => row.project === project) : index;
  const state = journal(db, project);
  const read = graph(db, state);
  // Resolve dependencies against the immutable graph first. Prune only the public
  // projection, so a missing parent still suspends every dependent decision.
  const removed = new Set(
    history
      ? []
      : [...state.nodes.values()].filter((n) => reviewOf(n) === 'trashed').map((n) => n.record.id),
  );
  const live = (id: string) => !removed.has(id);
  if (filters.id !== undefined) experimentId(filters.id);
  if (filters.parent !== undefined) experimentId(filters.parent);
  if (filters.status !== undefined) ensure(experimentStates.includes(filters.status), '实验状态无效');
  const topic = filters.topic === undefined ? '' : topicLabels([filters.topic])[0];
  const query = filters.query ? fold(validText(filters.query, 350, '实验关键词')) : '';
  guard(db, filters);
  const records = [...state.nodes.values()]
    .reverse()
    .filter(
      ({ record: r }) =>
        live(r.id) &&
        (!filters.id || r.id === filters.id) &&
        (!filters.parent || (live(filters.parent) && r.parents.includes(filters.parent))) &&
        (!filters.stage || r.stage === filters.stage) &&
        (!filters.branch || r.branch === filters.branch) &&
        (!filters.status || r.status === filters.status) &&
        (!topic || r.topic === topic || r.topic.startsWith(topic + '/')) &&
        (!query ||
          fold(
            Object.values(r)
              .map((v) => (typeof v === 'string' ? v : JSON.stringify(v)))
              .join(' '),
          ).includes(query)),
    )
    .map((n) => {
      const row = read(n.record.id).card;
      if (!removed.size) return row;
      if (!live(row.baseline)) {
        row.comparisons = [];
        row.baseline = '';
        row.warnings.push(tr('对照记录已移入回收站，暂停比较。'));
      }
      if (!live(row.supersedes)) row.supersedes = '';
      for (const key of ['parents', 'contradicts', 'children', 'counteredBy', 'supersededBy'] as const)
        row[key] = row[key].filter(live);
      return row;
    })
    .filter((r) => !filters.approved || r.effective);
  return { projects: scoped, project, records, policy: experimentPolicy };
}
export function experimentShelf(db: DatabaseSync, params: URLSearchParams) {
  return snapshot(db, () => shelf(db, params));
}
function shelf(db: DatabaseSync, params: URLSearchParams) {
  const index = experimentProjects(db);
  const name = params.get('project') ?? index[0]?.project;
  const { records, project } = experiments(db, name, {
    id: params.get('id') ?? undefined,
    parent: params.get('parent') ?? undefined,
    topic: params.get('topic') ?? undefined,
    stage: params.get('stage') ?? undefined,
    branch: params.get('branch') ?? undefined,
    status: params.get('status') ?? undefined,
    approved: params.get('approved') === 'true',
  });
  const complete = project && [...params.keys()].every((k) => k === 'project');
  return {
    projects: index,
    project,
    records,
    frontier: complete ? experimentFrontier(project, records) : null,
    policy: experimentPolicy,
  };
}
export function experimentDecision(db: DatabaseSync, input: Record<string, unknown>) {
  const project = projectId(input.project),
    id = experimentId(input.id);
  const read = (connection: DatabaseSync) => graph(connection, journal(connection, project))(id);
  const { card } = snapshot(db, () => read(db));
  ensure(
    card.token === input.token && card.revision === input.revision && card.review === input.status,
    changed,
  );
  const action = input.action as Action;
  const allowed = (r: typeof card) =>
    action === 'trash'
      ? r.review !== 'trashed'
      : action === 'restore'
        ? r.review === 'trashed'
        : r.actions.includes(action);
  ensure(allowed(card), '实验当前不可执行此操作，请检查状态和原件。');
  return {
    card,
    commit: (writer: DatabaseSync, feedback = '') =>
      tx(writer, () => {
        const current = read(writer);
        ensure(current.card.token === card.token && allowed(current.card), changed);
        const note = optionalFeedback(feedback);
        if (current.card.feedbackRequired.includes(action)) ensure(note, '请说明这次判断的依据');
        guard(writer, note);
        writeEvent(writer, null, 'experiment-review', {
          project,
          id,
          action,
          feedback: note,
          stamp: current.stamp,
        });
        return {
          project,
          id,
          status: action === 'restore' ? read(writer).card.review : decisions[action],
          revision: card.revision + 1,
        };
      }),
  };
}
function optionalFeedback(value: string) {
  return value === '' ? '' : validText(value, 600, '审阅反馈');
}

export { guard as guardResearch };
