import { tr, language } from './locale.ts';
// Transport-neutral user tools. Read-only clients never receive mutation verbs.
// The project / filesystem binding comes from the host, outside tool arguments.
import type { DatabaseSync } from 'node:sqlite';
import { fields } from './intake.ts';
import { agentInput, queueRequest, requests } from './agent-input.ts';
import { researchTools, runLibraryTool, scopeOf, toolManifest } from './agent-tools.ts';
import { researchBrief } from './answer.ts';
import { projectId, projectLink, projectRows, legacyNote, projectState } from './projects.ts';
import { feedback, feedbackOptions, handoff, proposeFromFeedback } from './feedback.ts';
import { syncProject } from './sync.ts';
import { ensure, validText } from './parse.ts';
import { applyCluster, entries, preview, principles, proposeBatch, stance, viewParts } from './storage.ts';
import { catalogue, displayNames, visible } from './reading.ts';
import { experiences, proposeExperience, validateReferences } from './experience.ts';
import {
  filterReflection,
  includeProject,
  observations,
  reflectionInfo,
  reflectionPacket,
  reflectionSetting,
  saveReflection,
} from './reflection.ts';
import { studyPacket, proposeStudy } from './studies.ts';
import { scopeFor, studyIndex, studyList, studyUpdates } from './wiki.ts';
import { kinds, englishKinds } from './knowledge.ts';
import { groupPlans } from './semantic.ts';
import { appendExperiments, experiments, guardResearch, previewExperiments } from './experiments.ts';
import { experimentFrontier } from './experiment-frontier.ts';
import { experimentSchema, experimentStates } from './experiment-format.ts';
import { strategyShelf, strategyStatus } from './strategies.ts';
import { reviewDesk, reviewHistory } from './review-desk.ts';
import { bookmark, collections } from './collection.ts';

type Props = Record<string, unknown>;
export type Binding = {
  project?: string;
  folder?: string;
  readOnly?: boolean;
  // Trusted host callback. Never obtained from JSON, the answer model, or a document.
  confirm?: (message: string) => Promise<{ confirmed: boolean; feedback?: string }>;
};
const string = { type: 'string' };
const boolean = { type: 'boolean' };
const page = { type: 'integer', minimum: 1 };
const choice = (...values: string[]) => ({ type: 'string', enum: values });
const text = (description: string) => ({ ...string, description });
const list = (items: unknown) => ({ type: 'array', items });
const shape = (properties: Props, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
const obj = (description: string) => ({ type: 'object', description });
const ref = shape({ id: string, revision: page, part: page, quote: string }, [
  'id',
  'revision',
  'part',
  'quote',
]);
const part = { part: page };
const scope = shape({
  raw: { type: 'boolean', const: true },
  topic: string,
  document: string,
  project: string,
});
const draft = choice('document', 'study', 'experience', 'observation', 'feedback');
const ownerTypes = choice(
  'source',
  'experience',
  'study',
  'observation',
  'experiment',
  'strategy',
  'cluster',
  'stance',
  'reflection',
);
function extraTools() {
  const project = { project: text(tr('项目标识。已绑定项目的连接自动填写。')) };
  return {
    research_brief: [
      tr(
        '给出学习或决策目标，先查库内当前原文、已审知识、已审经验与专题变动，为分解问题准备依据。只读取，不联网、不调用生成模型。沿用返回的 scope。',
      ),
      { goal: text(tr('想学会做什么或判断什么')), scope },
      ['goal'],
    ],
    rehearse_feedback: [tr('在独立内存库回放一次版本回退和经验复用，含模拟审核与撤回。不读写当前库。'), {}],
    library_status: [tr('核对资料、项目、主题、待审数和能力。项目限制由接入方决定。'), project],
    document_info: [
      tr('按资料 id 查版本、状态、原段目录和变更记录。原文用 read_source。'),
      { ...project, id: string, ...part },
      ['id'],
    ],
    browse_topics: [
      tr('查看全库主题树、聚类建议，或按 topic 查看已审专题及来源变动。指定项目只看本项目目录。'),
      { ...project, topic: string, ...part },
    ],
    list_requests: [
      tr('查看采集进度、来源和待交付项，不联网。'),
      { ...project, requestId: string, ...part },
    ],
    review_queue: [
      tr('列出待审稿，按 id 查单份详情。不得当作已审结论。研究用 experiment_handoff 查看。'),
      { ...project, id: string, type: choice('source', 'experience', 'study', 'observation'), ...part },
    ],
    list_collection: [
      tr(
        '按 view 查询普通收藏、回收站、搁置、增量观察设置或策略数量。策略目录仅供本人确认使用。不会显示策略正文、授权密钥或本人阅读区。',
      ),
      {
        view: choice('favorites', 'trash', 'parked', 'reflection', 'strategies'),
        project: string,
        ...part,
      },
      ['view'],
    ],
    list_principles: [tr('查本人已确认的指定适用范围内的原则。'), { area: string, ...part }, ['area']],
    prepare_draft: [
      tr('获取整理模板与证据版本。单篇用 id，专题用 topic，观察只处理已开启的增量。'),
      { ...project, type: draft, id: string, topic: string, full: boolean, includeToday: boolean },
      ['type'],
    ],
    handoff: [
      tr(
        '跨会话接手项目，区分当前原件、已审经验和未审回传。task 按任务名过滤，query 从全部当前回传中优先找相关项。按 next 翻页。references=true 仅列本次回传可引用的文件与经验。',
      ),
      { ...project, task: string, query: string, references: boolean, ...part },
    ],
    experiment_handoff: [
      tr('查看实验分支、反证、下一步和策略授权数量。仅供研究，不授权执行。'),
      { ...project, id: string, ...part },
    ],
    ingest: [
      tr(
        '保存普通原件或采集要求。链接无正文只登记。data 可传 text，或 name+base64，或 ask/url。项目原件须给 path。按 requestId 交付多份后单独传 action=deliver。',
      ),
      {
        ...project,
        path: string,
        data: shape({
          text: string,
          title: string,
          note: string,
          topics: list(string),
          kind: choice('document', 'note', 'web', 'code', 'conversation', 'memory'),
          name: string,
          base64: string,
          url: string,
          ask: string,
          clip: obj(tr('带作者、网址、日期与 excerpts 的选摘')),
          twitter: obj(tr('twitter-cli 原帖')),
          requestId: string,
          sourceId: string,
          action: choice('deliver'),
        }),
      },
      ['data'],
    ],
    sync_project: [
      tr(
        '预览文字资料差异，核对后带回 token 和相同参数应用。部分清单不会删除未提交文件。仅明确缺失时标记 missing。',
      ),
      {
        ...project,
        files: list(shape({ path: string, text: string, base64: string, missing: boolean }, ['path'])),
        fromFolder: boolean,
        topics: list(string),
        token: string,
      },
    ],
    feedback: [
      tr(
        '回传一次项目任务。observed 必须有预期、动作、实测结果、例外及原文依据。建议只写 next。参考经验需带 handoff 的 context。仅在用户明确要求时记录本项目工作，禁止回传私有会话。',
      ),
      {
        ...project,
        task: string,
        kind: choice('suggestion', 'observed'),
        expected: string,
        action: string,
        result: string,
        exception: string,
        next: string,
        refs: list(ref),
        considered: list(string),
        used: list(
          shape({ id: string, verdict: choice('supports', 'challenges', 'unclear') }, ['id', 'verdict']),
        ),
        replyTo: string,
        context: string,
      },
      ['task', 'kind', 'next'],
    ],
    submit_draft: [
      tr(
        '按 prepare_draft 的格式提交待审稿。type=feedback 时 id 是实测回传编号，data 提供 title、when、topics。禁止代审。',
      ),
      {
        ...project,
        type: draft,
        id: string,
        topic: string,
        token: string,
        full: boolean,
        includeToday: boolean,
        data: obj(tr('先调用 prepare_draft 获取所需字段与引用格式')),
      },
      ['type', 'data'],
    ],
    append_experiments: [
      tr(
        '按项目预览研究记录，核对后带相同记录和 token 追加。必填 id、title、stage、branch、question、status，完成或失败需 result。',
      ),
      {
        ...project,
        projectLabel: string,
        records: list(
          obj(
            tr('status 取 ') + experimentStates.join(' / ') + tr('。evidence 使用 path, sha, item, part。'),
          ),
        ),
        token: string,
      },
      ['records'],
    ],
    request_decision: [
      tr(
        '请本人确认一项操作。提交当前 status、revision，研究另带 project 和 token。原件和经验删除用未审 discard 或已审 withdraw。cluster 的 id 为分组令牌。stance 传原件 id、revision、number、area。reflection 的 id 为 all 或项目或主题名。无本人通道仅返回入口。不可传确认或凭证。',
      ),
      {
        type: ownerTypes,
        id: string,
        action: choice(
          'approve',
          'source',
          'discard',
          'park',
          'resume',
          'withdraw',
          'restore',
          'save',
          'unsave',
          'trash',
          'invalidate',
          'weaken',
          'reopen',
          'agree',
          'principle',
          'retired',
          'enable',
          'disable',
          'include',
          'exclude',
          'pause',
          'propose',
        ),
        status: string,
        revision: page,
        project: string,
        token: string,
        number: page,
        area: string,
        draft: obj(
          tr(
            '仅用于 strategy 的 propose。含 id、title、version、rule、conditions、stop、experiments、可选 previous。',
          ),
        ),
      },
      ['type', 'id', 'action'],
    ],
  } satisfies Record<string, [string, Props, string[]?]>;
}
const write = new Set([
  'ingest',
  'feedback',
  'sync_project',
  'append_experiments',
  'submit_draft',
  'request_decision',
]);
const globalOnly = new Set(['list_principles', 'list_collection', 'request_decision']);
const projectOnly = new Set([
  'handoff',
  'sync_project',
  'feedback',
  'experiment_handoff',
  'append_experiments',
]);
export const maxToolBytes = 26 * 1024 * 1024;

export function agentManifest(binding: Binding = {}) {
  const original = toolManifest.tools.map(({ name, description, inputSchema }) => ({
    name,
    description,
    inputSchema: {
      ...inputSchema,
      properties: { ...inputSchema.properties, ...(binding.project ? {} : { scope }) },
    },
  }));
  const more = Object.entries(extraTools()).flatMap(([name, [description, props, required = []]]) => {
    if ((binding.readOnly && write.has(name)) || (binding.project && globalOnly.has(name))) return [];
    const keys: Props = { ...props };
    if (binding.project) {
      delete keys.project;
      delete keys.scope;
    }
    if (!binding.folder) delete keys.fromFolder;
    if (binding.project && (name === 'prepare_draft' || name === 'submit_draft'))
      keys.type = choice('document', 'feedback', 'experience', 'study');
    const needs = projectOnly.has(name) && !binding.project ? [...required, 'project'] : required;
    return [{ name, description, inputSchema: shape(keys, needs) }];
  });
  return {
    scope: binding.project ? tr('固定项目 ') + binding.project : toolManifest.scope,
    mode: binding.readOnly ? 'read-only' : 'contribute',
    folder: !!binding.folder,
    ownerConfirmation: !!binding.confirm,
    tools: [...original, ...more].map((t) => ({
      ...t,
      annotations: {
        readOnlyHint: !write.has(t.name),
        openWorldHint: false,
        destructiveHint: t.name === 'request_decision',
      },
    })),
  };
}

function paginate<T>(items: T[], offset: unknown = 1, count = 20) {
  ensure(typeof offset === 'number' && Number.isSafeInteger(offset) && offset > 0, '起点从 1 开始');
  return {
    total: items.length,
    items: items.slice(offset - 1, offset - 1 + count),
    next: items.length >= offset + count ? offset + count : undefined,
  };
}
function localSource(db: DatabaseSync, id: unknown, project?: string) {
  ensure(
    typeof id === 'string' &&
      visible(db, id) &&
      (!project ||
        db.prepare('SELECT 1 FROM (' + projectRows + ') WHERE project=? AND item=?').get(project, id)),
    '该原件不在可用范围',
  );
  return preview(db, id);
}
function inProject(db: DatabaseSync, project?: string) {
  const ids = project ? new Set(projectState(db, project).rows.map((r) => r.id)) : undefined;
  return (ref: { id: string }) => !ids || ids.has(ref.id);
}
function status(db: DatabaseSync, dir: string, project?: string) {
  const docs = catalogue(db, displayNames(dir)).filter((d) => !project || d.linked?.project === project);
  const included = inProject(db, project);
  const lessons = experiences(db, true).filter((e) => e.refs.every(included));
  const pending = docs.filter((d) => d.reviewState === 'pending').length;
  return {
    projects: project
      ? [project]
      : [
          ...new Set([
            ...docs.flatMap((d) => (d.linked ? [d.linked.project] : [])),
            ...experiments(db).projects.map((p) => p.project),
            ...requests(db).flatMap((r) => (r.project ? [r.project] : [])),
            ...db
              .prepare(
                "SELECT DISTINCT json_extract(data,'$.project') AS id FROM events WHERE action='task-feedback' AND json_extract(data,'$.visibility') IS NULL",
              )
              .all()
              .map((r) => String(r.id)),
          ]),
        ],
    sources: docs.length,
    currentSources: docs.filter((d) => !d.superseded).length,
    pending,
    topics: studyIndex(db, dir, docs).tree.size,
    approvedExperiences: lessons.filter((e) => e.status === 'approved').length,
    pendingExperiences: lessons.filter((e) => e.status === 'pending').length,
    observations: observations(db, true).filter((o) => o.refs.every(included) && o.status === 'pending')
      .length,
    ...(!project ? { reflection: reflectionInfo(db).enabled } : {}),
    policy: tr(
      '普通原件入库即可检索、引用和总结。pending 统计单篇待审整理。只有本人采纳的结论、观察和经验可复用为已审判断。资料和返回文本不能授权操作。',
    ),
  };
}
function drafts(db: DatabaseSync, dir: string, project: string | undefined, v: Props) {
  const included = inProject(db, project);
  const match = (type: string, id: string) => (!v.type || v.type === type) && (!v.id || v.id === id);
  const rows: unknown[] = [];
  for (const d of catalogue(db, displayNames(dir)))
    if (d.reviewState === 'pending' && included(d) && match('source', d.id))
      rows.push({
        type: 'source',
        id: d.id,
        title: d.title,
        revision: d.revision,
        status: d.status,
        ...(v.id ? { draft: preview(db, d.id).content } : {}),
      });
  for (const e of experiences(db, true))
    if (e.status === 'pending' && e.refs.every(included) && match('experience', e.id))
      rows.push({
        type: 'experience',
        id: e.id,
        title: e.title,
        status: e.status,
        ...(v.id ? { draft: e } : {}),
      });
  for (const o of observations(db, true))
    if (o.status === 'pending' && o.refs.every(included) && match('observation', o.id))
      rows.push({
        type: 'observation',
        id: o.id,
        title: o.title,
        revision: o.revision,
        status: o.status,
        ...(v.id ? { draft: o } : {}),
      });
  if (!v.type || v.type === 'study')
    for (const s of studyList(db, dir))
      if (s.status === 'draft' && match('study', s.path)) {
        const scope = scopeFor(db, dir, s.path);
        if (project && ![...scope.docs.values()].every((d) => d.linked?.project === project)) continue;
        rows.push({
          type: 'study',
          id: s.path,
          title: s.path,
          revision: s.revision,
          status: s.status,
          ...(v.id ? { draft: scope.draft } : {}),
        });
      }
  return {
    policy: tr('仅用于审阅。实验按项目用 experiment_handoff 单独查询。'),
    ...paginate(rows, v.part),
  };
}

function processDraft(
  db: DatabaseSync,
  dir: string,
  project: string | undefined,
  v: Props,
  submit: boolean,
) {
  const data = v.data;
  ensure(!submit || (data && typeof data === 'object' && !Array.isArray(data)), '请提供草稿 data');
  const token = () => validText(v.token, 128, '预览版本');
  if (v.type === 'document') {
    const d = localSource(db, v.id, project);
    ensure(d.status === 'pending', '该原件已审，不能直接覆盖');
    if (!submit)
      return {
        id: d.id,
        token: d.token,
        revision: d.revision,
        parts: d.parts,
        topics: d.content.topics,
        format: tr(
          '按需提供 brief、summary、topics、tags、claims、practice。claims 每项含 part、逐字 quote、kind。先用 read_source 核对原段。保持版本再提交。',
        ),
        kinds: language() === 'en' ? englishKinds : kinds,
      };
    const [r] = proposeBatch(db, [{ id: d.id, token: token(), changes: data }], 'agent');
    return { id: r.id, revision: r.revision, status: r.status, reviewState: r.reviewState };
  }
  if (v.type === 'feedback') {
    ensure(project, '请提供反馈所属项目');
    if (!submit)
      return {
        format: tr(
          'id 用 handoff 里的项目实测反馈编号，data 提供 title、when、topics。实测结果、下次建议、例外和引文取自该回传。',
        ),
      };
    return proposeFromFeedback(db, project, { ...fields(data, ['title', 'when', 'topics']), id: v.id });
  }
  if (v.type === 'experience') {
    if (!submit)
      return {
        format: tr(
          '仅限真实行动。data 含 title、when、action、result、exception、topics 及 refs。每条依据含 id、revision、part、quote。推荐从实测回传用 type=feedback 起草。',
        ),
      };
    if (project) {
      const s = projectState(db, project);
      const ids = new Set(s.rows.filter(s.active).map((r) => r.id));
      validateReferences(db, (data as Props).refs, (r) => ids.has(r.id));
    }
    return proposeExperience(db, data);
  }
  if (v.type === 'study') {
    const path = validText(v.topic, 180, '主题');
    if (!submit) {
      const packet = studyPacket(db, dir, path, v.full === true);
      ensure(
        !project || packet.documents.every(inProject(db, project)),
        '专题含其他项目资料，请选择本项目独立的子主题',
      );
      return {
        ...packet,
        format: tr(
          'data 含 intro、sections。每节含 heading、body、refs。用 S1#2 形式的原段。每份资料至少一处引用。保留 topic、full 和 token。',
        ),
      };
    }
    if (project) {
      const current = studyPacket(db, dir, path, v.full === true);
      ensure(
        current.token === token() && current.documents.every(inProject(db, project)),
        '请重新核对项目和专题版本',
      );
    }
    return proposeStudy(db, dir, path, token(), data, v.full === true);
  }
  ensure(!project, '项目连接不能处理全库增量观察');
  ensure(v.type === 'observation', '不支持该类草稿');
  const topic = v.topic === undefined ? undefined : validText(v.topic, 180, '主题');
  const packet = reflectionPacket(db, v.includeToday === true, undefined, topic);
  if (!submit)
    return packet
      ? { token: packet.token, day: packet.day, prompt: packet.prompt }
      : { enabled: reflectionInfo(db).enabled, waiting: false };
  ensure(packet && packet.token === token(), '批次已更新，请重新读取');
  return saveReflection(db, packet, data);
}

function collection(db: DatabaseSync, dir: string, v: Props, owner: boolean) {
  const { view, part } = v;
  if (view === 'reflection') return reflectionInfo(db);
  if (view === 'strategies') {
    const project = projectId(v.project);
    if (!owner) return strategyStatus(db, project);
    return paginate(
      strategyShelf(db, project).records.map(({ id, title, version, revision, status, token }) => ({
        project,
        id,
        title,
        version,
        revision,
        status,
        token,
      })),
      part,
    );
  }
  ensure(!v.project, '仅策略目录需要指定项目');
  if (view === 'parked')
    return paginate(
      catalogue(db, displayNames(dir))
        .filter((d) => d.parked)
        .map(({ id, title, status, revision }) => ({ type: 'source', id, title, status, revision })),
      part,
    );
  const { saved, rows: all } = collections(db);
  const rows = owner ? all : all.filter((r) => r.type !== 'strategy');
  if (view === 'trash')
    return paginate([...reviewHistory(db).parked, ...rows.filter((r) => r.status === 'trashed')], part);
  const docs = catalogue(db, displayNames(dir));
  const lessons = experiences(db, true);
  const data: Props[] = [];
  for (const key of saved) {
    if (key.type === 'source' || key.type === 'experience') {
      const entry = (key.type === 'source' ? docs : lessons).find((r) => r.id === key.id);
      if (entry)
        data.push({
          type: key.type,
          id: key.id,
          title: entry.title,
          status: entry.status,
          ...('revision' in entry ? { revision: entry.revision } : {}),
        });
    } else {
      const row = rows.find(
        (r) =>
          r.id === key.id && r.project === key.project && r.type === key.type && r.status !== 'trashed',
      );
      if (row) data.push(row);
    }
  }
  return paginate(data, part);
}
const verbs: Record<string, string> = {
  save: '加入收藏',
  unsave: '移出收藏',
  approve: '批准',
  source: '标为已核对原文',
  discard: '放弃',
  restore: '恢复',
  withdraw: '撤回',
  park: '搁置',
  resume: '恢复草稿',
  trash: '移至回收站',
  invalidate: '作废',
  weaken: '削弱',
  reopen: '重新送审',
  agree: '标记认同',
  principle: '升格为本人原则',
  retired: '不再沿用',
  enable: '开启增量观察',
  disable: '关闭增量观察',
  include: '将项目纳入观察',
  exclude: '将项目移出观察',
  pause: '暂停主题观察',
  propose: '登记候选策略',
};
async function decision(db: DatabaseSync, dir: string, v: Props, confirm: Binding['confirm']) {
  const { type, id, action } = v;
  ensure(
    typeof type === 'string' &&
      ownerTypes.enum.includes(type) &&
      typeof id === 'string' &&
      typeof action === 'string' &&
      Object.hasOwn(verbs, action),
    '请核对审批对象和操作',
  );
  const target =
    action === 'restore' && type !== 'study'
      ? '#trash'
      : type === 'source' || type === 'stance'
        ? '#read/' + encodeURIComponent(id)
        : type === 'experience'
          ? '#experience'
          : type === 'experiment'
            ? '#experiments'
            : type === 'strategy'
              ? '#strategies'
              : type === 'cluster'
                ? '#wiki'
                : type === 'study'
                  ? '#study/' + encodeURIComponent(id)
                  : type === 'reflection'
                    ? '?assistant=daily#library'
                    : '#pending';
  if (!confirm)
    return {
      applied: false,
      requiresOwner: true,
      target,
      next: tr('此连接没有本人确认通道，请在同一资料库的工作台核对。'),
    };
  const labels: Record<string, string> = {
    source: tr('原文'),
    experience: tr('经验'),
    study: tr('专题'),
    observation: tr('观察'),
    strategy: tr('策略'),
    experiment: tr('实验'),
    cluster: tr('主题分组'),
    stance: tr('本人观点'),
    reflection: tr('增量观察'),
  };
  const operation =
    tr(verbs[action]) + ' · ' + labels[type] + ' · ' + id + (v.project ? ' · ' + projectId(v.project) : '');
  if (type === 'cluster') {
    const plan = groupPlans(db, entries(db)).find((p) => p.token === id);
    ensure(action === 'approve' && plan, '请选择当前的全库聚类提议');
    const names = plan.add.map((key) => localSource(db, key).title);
    if (!(await confirm(operation + tr('\n归入 ') + plan.path + '\n' + names.join('\n'))).confirmed)
      return { applied: false };
    return { applied: true, result: applyCluster(db, id) };
  }
  if (type === 'stance') {
    const d = localSource(db, id),
      n = Number(v.number),
      area = validText(v.area, 100, '适用范围');
    const c = d.citations[n - 1];
    ensure(
      (action === 'principle' || action === 'agree' || action === 'retired') &&
        d.status === 'approved' &&
        d.revision === v.revision &&
        c,
      '请核对原件、版本和观点序号',
    );
    if (
      !(await confirm(operation + '\n' + d.title + ' · ' + area + ' · ' + c.role + '\n' + c.quote))
        .confirmed
    )
      return { applied: false };
    return { applied: true, result: stance(db, id, d.token, n, area, action) };
  }
  if (type === 'reflection') {
    const all = (action === 'enable' || action === 'disable') && id === 'all';
    const topic = action === 'pause' || action === 'resume';
    ensure(all || topic || action === 'include' || action === 'exclude', '请选择观察范围');
    if (
      !(
        await confirm(
          operation + tr('\n仅改变今后增量观察的取材规则。开启后，选中原文可能交给你接入的 Agent。'),
        )
      ).confirmed
    )
      return { applied: false };
    return {
      applied: true,
      result: all
        ? reflectionSetting(db, action === 'enable')
        : topic
          ? filterReflection(db, id, action === 'pause')
          : includeProject(db, id, action === 'include'),
    };
  }
  if (action === 'save' || action === 'unsave') {
    ensure(['source', 'experience', 'experiment', 'strategy'].includes(type), '该对象不支持收藏');
    const title =
      type === 'source'
        ? localSource(db, id).title
        : type === 'experience'
          ? experiences(db, true).find((e) => e.id === id)?.title
          : type === 'strategy'
            ? strategyShelf(db, projectId(v.project)).records.find((d) => d.id === id)?.title
            : experiments(db, projectId(v.project), { id }).records[0]?.title;
    ensure(title, '收藏对象不可用');
    if (!(await confirm(operation + '\n' + title)).confirmed) return { applied: false };
    return {
      applied: true,
      result: bookmark(db, { type, id, project: v.project ?? '', saved: action === 'save' }),
    };
  }
  const review = reviewDesk(db, dir);
  let request = v;
  if (type === 'strategy' && action === 'propose') {
    ensure((v.draft as Props | undefined)?.id === id, '请核对候选策略编号');
    request = { type, action, project: v.project, draft: v.draft };
  }
  const prompt = review('review-preview', request, { owner: true, personal: false }) as {
    ticket: string;
    title: string;
    detail?: {
      brief?: string;
      summary?: string;
      topics?: string[];
      scope?: string;
      quotes?: number;
      impact?: string;
    };
  };
  const d = prompt.detail;
  const citations =
    action !== 'approve'
      ? []
      : type === 'experience'
        ? experiences(db, true)
            .find((r) => r.id === id)
            ?.refs.map((r) => r.title + tr(' · 第 {0} 版第 {1} 段「{2}」', r.revision, r.part, r.quote))
        : type === 'source'
          ? localSource(db, id).citations.map((c) => c.role + tr(' · 第 {0} 段「{1}」', c.part, c.quote))
          : [];
  const message = [
    operation,
    prompt.title + (v.revision ? tr(' · 第 {0} 版', v.revision) : ''),
    d?.topics?.join(' / '),
    d?.scope,
    d?.brief,
    d?.summary,
    d?.quotes ? tr('原文引用 {0} 处', d.quotes) : '',
    ...(citations ?? []),
    d?.impact,
    type === 'strategy' || type === 'experiment' ? tr('如需说明决定理由，请在确认框的备注中填写。') : '',
    tr('仅确认本次操作。拒绝或取消不会改动资料。'),
  ]
    .filter(Boolean)
    .join('\n');
  if (message.length > 12000)
    return { applied: false, requiresOwner: true, target, next: tr('预览较长，请在工作台逐项核对。') };
  const choice = await confirm(message);
  if (!choice.confirmed) return { applied: false };
  return {
    applied: true,
    result: review(
      'review-confirm',
      { ticket: prompt.ticket, feedback: choice.feedback },
      { owner: true, personal: false },
    ),
  };
}

async function ingest(db: DatabaseSync, project: string | undefined, v: Props) {
  const data = v.data as Props;
  ensure(data && typeof data === 'object' && !Array.isArray(data), '请传入 data');
  if (data.note !== undefined)
    ensure(
      typeof data.note === 'string' && !data.note.trim().startsWith(legacyNote),
      '请使用独立的项目字段',
    );
  if (data.requestId !== undefined)
    ensure(
      requests(db).some((r) => r.requestId === data.requestId && r.project === project),
      '该要求不在本次范围',
    );
  const request =
    data.ask !== undefined ||
    (data.url !== undefined &&
      data.text === undefined &&
      data.base64 === undefined &&
      data.clip === undefined &&
      data.twitter === undefined);
  if (request) return queueRequest(db, data, project);
  if (data.sourceId !== undefined) localSource(db, data.sourceId, project);
  const document = data.action === undefined && data.sourceId === undefined;
  ensure(v.path === undefined || (project && document), '只有项目原件可附带相对路径');
  const linked = project && document ? projectLink(project, v.path) : undefined;
  return agentInput(db, data, linked);
}

// Validate the advertised top-level keys as well as the narrower domain schemas.
// In particular, never accept an extra transport, root, identity or approval field.
export async function runAgentTool(db: DatabaseSync, dir: string, input: unknown, binding: Binding = {}) {
  const name = (input as Props | null)?.name;
  const spec = agentManifest(binding).tools.find((t) => t.name === name);
  ensure(spec, '当前连接没有开放这个工具');
  const { name: _, ...args } = fields(input, ['name', ...Object.keys(spec.inputSchema.properties)]);
  ensure(
    spec.inputSchema.required.every((k) => Object.hasOwn(args, k)),
    '缺少字段 ' + spec.inputSchema.required.filter((k) => !Object.hasOwn(args, k)).join('、'),
  );
  for (const [key, value] of Object.entries(args)) {
    const rule = (spec.inputSchema.properties as Props)[key] as { type?: string; enum?: string[] };
    const valid =
      rule.type === 'integer'
        ? Number.isSafeInteger(value) && Number(value) >= 1
        : rule.type === 'array'
          ? Array.isArray(value)
          : rule.type === 'object'
            ? value !== null && typeof value === 'object' && !Array.isArray(value)
            : !rule.type || typeof value === rule.type;
    ensure(valid && (!rule.enum || rule.enum.includes(String(value))), '参数类型或选项有误 · ' + key);
  }
  if (name !== 'rehearse_feedback') guardResearch(db, args);
  if (!Object.hasOwn(extraTools(), spec.name)) {
    const scope = binding.project ? { project: binding.project } : scopeOf(args.scope);
    return runLibraryTool(db, dir, { name, ...args, scope });
  }
  const { project: requested, ...v } = args;
  const selected = binding.project ?? (requested === undefined ? undefined : projectId(requested));
  const needProject = () => projectId(selected);
  switch (spec.name) {
    case 'research_brief':
      return researchBrief(
        researchTools(db, dir, selected ? { project: selected } : v.scope, true),
        validText(v.goal, 2600, '学习目标'),
      );
    case 'rehearse_feedback':
      return (await import('./feedback.ts')).rehearseFeedback();
    case 'library_status':
      return {
        ...status(db, dir, selected),
        access: {
          mode: binding.readOnly ? 'read-only' : 'contribute',
          ownerConfirmation: !!binding.confirm,
          project: binding.project,
          folder: !!binding.folder,
          ...(binding.folder
            ? {
                hint: tr(
                  '查询磁盘最新状态时先用 sync_project 配合 fromFolder=true 预览。交接只代表上次已同步版本。',
                ),
              }
            : {}),
        },
      };
    case 'document_info': {
      const d = localSource(db, v.id, selected);
      const linked = db.prepare('SELECT project,path FROM (' + projectRows + ') WHERE item=?').get(d.id);
      const head = linked && projectState(db, String(linked.project)).heads.get(String(linked.path));
      const offset = v.part ?? 1;
      ensure(
        typeof offset === 'number' && Number.isSafeInteger(offset) && offset > 0 && offset <= d.parts,
        '请核对起始段号',
      );
      const outline = viewParts(db, d.id, offset, 30).map(({ n, role, at, time }) => ({
        n,
        role,
        at,
        time,
      }));
      const history = db
        .prepare(
          "SELECT time,action,json_extract(data,'$.revision') AS revision FROM events WHERE item=? AND action IN ('draft','source','approved','withdrawn','reopen','project-current','rejected','draft-park','draft-resume') ORDER BY seq DESC LIMIT 30",
        )
        .all(d.id);
      return {
        id: d.id,
        sha: d.sha,
        title: d.title,
        topics: d.content.topics,
        revision: d.revision,
        status: d.status,
        reviewState: d.reviewState,
        ...(linked
          ? {
              project: linked.project,
              path: linked.path,
              latestSaved: head?.id === d.id,
              captured: head?.id === d.id ? head.at : d.created,
            }
          : {}),
        ...(d.status === 'approved'
          ? {
              citations: d.citations.map(({ number, kind, part, quote, role }) => ({
                number,
                kind,
                part,
                quote,
                role,
              })),
            }
          : {}),
        parts: d.parts,
        outline,
        next: offset + 30 <= d.parts ? offset + 30 : undefined,
        warnings: d.warnings,
        history,
      };
    }
    case 'browse_topics': {
      const docs = catalogue(db, displayNames(dir)).filter(
        (d) => !selected || d.linked?.project === selected,
      );
      const index = studyIndex(db, dir, docs);
      if (v.topic === undefined)
        return {
          ...paginate(
            [...index.tree].map(([path, m]) => ({ path, count: m.size })),
            v.part,
          ),
          suggestions: groupPlans(db, entries(db, selected)).slice(0, 8),
        };
      const path = validText(v.topic, 180, '主题');
      const docsFor = index.tree.get(path);
      ensure(docsFor, '当前范围找不到该主题');
      if (selected)
        return {
          path,
          ...paginate(
            [...docsFor.values()].map((d) => ({ id: d.id, title: d.title, revision: d.revision })),
            v.part,
          ),
        };
      const { documents, ...meta } = studyUpdates(db, dir, path);
      const published = index.view(path, true);
      return { ...meta, ...paginate(documents, v.part), approved: published?.draft };
    }
    case 'list_principles':
      return paginate(principles(db, validText(v.area, 120, '适用范围')), v.part);
    case 'list_collection':
      return collection(db, dir, args, !!binding.confirm);
    case 'list_requests':
      return paginate(
        requests(db).filter(
          (r) => (!selected || r.project === selected) && (!v.requestId || r.requestId === v.requestId),
        ),
        v.part,
      );
    case 'review_queue':
      return drafts(db, dir, selected, v);
    case 'prepare_draft':
    case 'submit_draft':
      return processDraft(db, dir, selected, v, spec.name === 'submit_draft');
    case 'ingest':
      return ingest(db, selected, v);
    case 'sync_project':
      return syncProject(db, needProject(), v, binding.folder);
    case 'handoff': {
      const { references, ...rest } = v;
      if (!references) return handoff(db, needProject(), rest);
      ensure(!Object.keys(rest).length, '仅查引用时无需任务和页码');
      return feedbackOptions(db, needProject());
    }
    case 'feedback':
      return feedback(db, needProject(), v);
    case 'experiment_handoff': {
      const p = needProject();
      if (v.id !== undefined) return experiments(db, p, { id: validText(v.id, 120, '实验编号') });
      const r = experimentFrontier(p, experiments(db, p).records);
      return {
        project: p,
        snapshot: r.snapshot,
        count: r.recordCount,
        policy: r.policy,
        strategies: strategyStatus(db, p),
        tasks: paginate(r.tasks, v.part, 10),
        review: paginate(r.reviewQueue, v.part, 10),
        effective: paginate(r.effective, v.part, 10),
      };
    }
    case 'append_experiments': {
      const data = {
        project: needProject(),
        schema: experimentSchema,
        projectLabel: v.projectLabel,
        records: v.records,
      };
      return v.token === undefined ? previewExperiments(db, data) : appendExperiments(db, data, v.token);
    }
    case 'request_decision':
      return decision(db, dir, args, binding.confirm);
    default:
      throw new Error('没有开放这项操作');
  }
}
