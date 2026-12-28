// Discovery and invocation share one contract. The host supplies access,
// the caller supplies only the fields visible in that contract.
import { tr } from './locale.ts';
import { ensure, fields, evidenceBounds } from './parse.ts';
import { projectId } from './projects.ts';
import { experimentStates } from './experiment-format.ts';

export const tools = {
  list_sources:
    '列出当前范围的原件。可用 query 筛选标题、作者或指定项目内的路径，项目内可用“最新”限定当前版本。part 为起始序号。',
  find_sources:
    '按 query 查普通原件，可直接阅读、引用和总结。只代表来源说法。整理稿须本人采纳后才会出现在 find_knowledge。项目内问“最新”时只查最近保存的依据。',
  read_source: '读取本次目录中 document 序号对应的原文，从 part 段起最多三段。序号从 1 开始。',
  find_experience:
    '查已审经验，区分观察结果与下次建议。选中单篇时只看引用本篇的经验。若未命中且 experienceCount 大于零，可用任务对象和动作两个短词补查。',
  find_knowledge:
    '按 query 找已审单篇整理、专题和观察。询问主题概览时优先返回生效总览（part 为 0）与适用范围。实践建议不等于经验。',
  prepare_request: '根据 query 准备待本人检查的采集要求，不写入、不联网。',
};
// A project-scoped research handoff is available to explicit tool callers.
// Never give unreviewed experiment notes to the answer generator as evidence.
export const inspectTools = {
  ...tools,
  find_experiments:
    '必须指定 scope.project。按 query（可省略）查项目内的实验版本、反证、失败和下一步。part 从 1 开始。experiments 仅供研究，不能作为策略或执行指令，也不授予交易权限。',
};
export const toolManifest = {
  get scope() {
    return tr(
      '省略 scope 或选 {raw:true} 可查全部普通原件、已审知识和已审经验。显式传 {} 限定为仅已审。{project: 项目标识}、{topic: 主题路径} 或 {document: 资料 ID} 可限定范围，四者互斥。特殊标记资料始终排除。',
    );
  },
  tools: Object.entries(inspectTools).map(([name, description]) => ({
    name,
    get description() {
      return (
        tr(description) +
        (name === 'list_sources'
          ? tr(' 项目范围可用 query 筛选浏览分组 shelf，working 标记过程资料。')
          : '') +
        (name === 'read_source' ? tr(' 分次调用请用 document 传资料 ID，并提供 revision 核对版本。') : '')
      );
    },
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      ...(name === 'read_source'
        ? { if: { properties: { document: { type: 'string' } } }, then: { required: ['revision'] } }
        : {}),
      properties:
        name === 'read_source'
          ? {
              document: {
                anyOf: [
                  { type: 'integer', minimum: 1 },
                  { type: 'string', pattern: '^[a-f0-9]{20}$' },
                ],
              },
              revision: { type: 'integer', minimum: 1 },
              part: { type: 'integer', minimum: 1 },
            }
          : ['list_sources', 'find_experiments'].includes(name)
            ? { query: { type: 'string' }, part: { type: 'integer', minimum: 1 } }
            : { query: { type: 'string' } },
      required:
        name === 'read_source'
          ? ['document', 'part']
          : ['list_sources', 'find_experiments'].includes(name)
            ? []
            : ['query'],
    },
  })),
};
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
const draft = choice('document', 'study', 'experience', 'observation', 'feedback', 'audit');
export const ownerTypes = choice(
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

function tool(
  effect: 'read' | 'write' | 'confirm',
  target: 'any' | 'library' | 'project',
  description: string,
  properties: Props,
  required: string[] = [],
) {
  return { effect, target, description, properties, required };
}

function operations() {
  const project = { project: text(tr('项目标识。已绑定项目的连接自动填写。')) };
  return {
    research_brief: tool(
      'read',
      'any',
      tr(
        '给出学习或决策目标，先查库内当前原文、已审知识、已审经验与专题变动，为分解问题准备依据。只读取，不联网、不调用生成模型。沿用返回的 scope。',
      ),
      {
        goal: text(tr('想学会做什么或判断什么')),
        scope,
        budget: {
          type: 'integer',
          ...evidenceBounds,
          description: tr('各层证据正文合计的字符上限，默认 8700。'),
        },
      },
      ['goal'],
    ),
    rehearse_feedback: tool(
      'read',
      'any',
      tr('在独立内存库回放一次版本回退和经验复用，含模拟审核与撤回。不读写当前库。'),
      {},
    ),
    library_status: tool(
      'read',
      'any',
      tr('核对资料、项目、主题、待审数和能力。项目限制由接入方决定。'),
      project,
    ),
    document_info: tool(
      'read',
      'any',
      tr('按资料 id 查版本、状态、原段目录和变更记录。原文用 read_source。'),
      { ...project, id: string, ...part },
      ['id'],
    ),
    browse_topics: tool(
      'read',
      'any',
      tr('查看全库主题树、聚类建议，或按 topic 查看已审专题及来源变动。指定项目只看本项目目录。'),
      { ...project, topic: string, ...part },
    ),
    list_requests: tool('read', 'any', tr('查看采集进度、来源和待交付项，不联网。'), {
      ...project,
      requestId: string,
      ...part,
    }),
    review_queue: tool(
      'read',
      'any',
      tr('列出待审稿，按 id 查单份详情。不得当作已审结论。研究用 experiment_handoff 查看。'),
      {
        ...project,
        id: string,
        type: choice('source', 'experience', 'study', 'observation', 'audit'),
        ...part,
      },
    ),
    list_collection: tool(
      'read',
      'library',
      tr(
        '按 view 查询普通收藏、回收站、搁置、增量观察设置或策略数量。策略目录仅供本人确认使用。不会显示策略正文、授权密钥或本人阅读区。',
      ),
      {
        view: choice('favorites', 'trash', 'parked', 'reflection', 'strategies'),
        project: string,
        ...part,
      },
      ['view'],
    ),
    list_principles: tool(
      'read',
      'library',
      tr('查本人已确认的指定适用范围内的原则。'),
      { area: string, ...part },
      ['area'],
    ),
    prepare_draft: tool(
      'read',
      'any',
      tr('获取整理模板与证据版本。单篇用 id，专题用 topic，观察只处理已开启的增量。') +
        tr(' type=audit 按项目分批质检未整理原件，保存后用 review_queue(type=audit) 查看疑点。'),
      { ...project, type: draft, id: string, topic: string, full: boolean, includeToday: boolean },
      ['type'],
    ),
    handoff: tool(
      'read',
      'project',
      tr(
        '跨会话接手项目，区分当前原件、已审经验和未审回传。task 按任务名过滤，query 从全部当前回传中优先找相关项。按 next 翻页。references=true 仅列本次回传可引用的文件与经验。',
      ),
      { ...project, task: string, query: string, references: boolean, ...part },
    ),
    experiment_handoff: tool(
      'read',
      'project',
      tr('查看实验分支、反证、下一步和策略授权数量。仅供研究，不授权执行。'),
      { ...project, id: string, ...part },
    ),
    ingest: tool(
      'write',
      'any',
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
    ),
    sync_project: tool(
      'write',
      'project',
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
    ),
    feedback: tool(
      'write',
      'project',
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
    ),
    submit_draft: tool(
      'write',
      'any',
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
    ),
    append_experiments: tool(
      'write',
      'project',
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
    ),
    request_decision: tool(
      'confirm',
      'library',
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
    ),
  };
}
export const maxToolBytes = 26 * 1024 * 1024;

export function agentManifest(binding: Binding = {}) {
  // Invalid bindings cannot turn a restricted client into a library-wide one.
  if (binding.project !== undefined)
    ensure(projectId(binding.project) === binding.project, '项目范围或记录不完整');
  const original = toolManifest.tools.map(({ name, description, inputSchema }) => ({
    name,
    description,
    effect: 'read' as const,
    inputSchema: {
      ...inputSchema,
      properties: { ...inputSchema.properties, ...(binding.project ? {} : { scope }) },
    },
  }));
  const more = Object.entries(operations()).flatMap(
    ([name, { description, properties, required, effect, target }]) => {
      if ((binding.readOnly && effect !== 'read') || (binding.project && target === 'library')) return [];
      const keys: Props = { ...properties };
      if (binding.project) {
        delete keys.project;
        delete keys.scope;
      }
      if (!binding.folder) delete keys.fromFolder;
      if (binding.project && (name === 'prepare_draft' || name === 'submit_draft'))
        keys.type = choice('document', 'feedback', 'experience', 'study', 'audit');
      const needs = target === 'project' && !binding.project ? [...required, 'project'] : required;
      return [{ name, description, effect, inputSchema: shape(keys, needs) }];
    },
  );
  return {
    scope: binding.project ? tr('固定项目 ') + binding.project : toolManifest.scope,
    mode: binding.readOnly ? 'read-only' : 'contribute',
    folder: !!binding.folder,
    ownerConfirmation: !!binding.confirm,
    tools: [...original, ...more].map(({ effect, ...t }) => ({
      ...t,
      annotations: {
        readOnlyHint: effect === 'read',
        openWorldHint: false,
        destructiveHint: effect === 'confirm',
      },
    })),
  };
}

// Validate the advertised top-level keys as well as the narrower domain schemas.
// In particular, never accept an extra transport, root, identity or approval field.
export function checkedTool(input: unknown, binding: Binding) {
  const name = (input as Props | null)?.name;
  const spec = agentManifest(binding).tools.find((t) => t.name === name);
  ensure(spec, '当前连接没有开放这个工具');
  const { name: _, ...args } = fields(input, ['name', ...Object.keys(spec.inputSchema.properties)]);
  ensure(
    spec.inputSchema.required.every((k) => Object.hasOwn(args, k)),
    '缺少字段 ' + spec.inputSchema.required.filter((k) => !Object.hasOwn(args, k)).join('、'),
  );
  for (const [key, value] of Object.entries(args)) {
    const rule = (spec.inputSchema.properties as Props)[key] as {
      type?: string;
      enum?: string[];
      minimum?: number;
      maximum?: number;
    };
    const valid =
      rule.type === 'integer'
        ? typeof value === 'number' &&
          Number.isSafeInteger(value) &&
          value >= (rule.minimum ?? Number.MIN_SAFE_INTEGER) &&
          value <= (rule.maximum ?? Number.MAX_SAFE_INTEGER)
        : rule.type === 'array'
          ? Array.isArray(value)
          : rule.type === 'object'
            ? value !== null && typeof value === 'object' && !Array.isArray(value)
            : !rule.type || typeof value === rule.type;
    ensure(valid && (!rule.enum || rule.enum.includes(String(value))), '参数类型或选项有误 · ' + key);
  }
  return { name: spec.name, args };
}
