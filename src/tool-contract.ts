// Discovery and invocation share one contract. The host supplies access,
// the caller supplies only the fields visible in that contract.
import {
  contractLimits,
  describeTools,
  verificationRef,
  feedbackRef,
  trialId,
  trialVerdict,
  trialFeedbackOutput,
  message,
  outputSchemas,
  shape,
  page,
  choice,
  list,
  string,
  boolean,
  type Props,
} from './agent-protocol.ts';
import { tr } from './locale.ts';
import { ensure, fields, evidenceBounds } from './parse.ts';
import { projectId } from './projects.ts';
import { experimentStates } from './experiment-format.ts';

export const tools = {
  list_sources:
    '列出当前范围的原件。可用 query 筛选标题、作者或指定项目内的路径，项目内可用“最新”限定当前版本。part 为起始序号。',
  find_sources:
    '按 query 查普通原件，可直接阅读、引用和总结。项目内可用目录全名或末两级路径查原段。“最新”仅查最近保存的依据。原文只代表来源说法，整理经本人采纳后才会出现在 find_knowledge。',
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
    return (
      tr(
        '省略 scope 或选 {raw:true} 可查全部普通原件、已审知识和已审经验。显式传 {} 限定为仅已审。{project: 项目标识}、{topic: 主题路径} 或 {document: 资料 ID} 可限定范围，四者互斥。特殊标记资料始终排除。',
      ) + tr(' 也可单独指定 selection，只读选定版本。')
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
export type Binding = {
  project?: string;
  folder?: string;
  readOnly?: boolean;
  // Trusted host callback. Never obtained from JSON, the answer model, or a document.
  confirm?: (message: string) => Promise<{ confirmed: boolean; feedback?: string }>;
};
const text = (description: string) => ({ ...string, description });
const obj = (description: string) => ({ type: 'object', description });
const part = { part: page };
const selection = {
  ...list(verificationRef.properties.sourceVersion),
  minItems: 1,
  maxItems: contractLimits.selectionSources,
  uniqueItems: true,
  description: 'sourceVersion[]',
};
const scope = shape({
  selection,
  raw: { type: 'boolean', const: true },
  topic: string,
  document: string,
  project: string,
});
const draft = choice('document', 'study', 'experience', 'observation', 'feedback', 'audit', 'grouping');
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
  const groupingIds = {
    ...list({ ...string, pattern: '^[a-f0-9]{20}$' }),
    minItems: 1,
    maxItems: contractLimits.groupingSources,
    uniqueItems: true,
    description: tr('仅用于 grouping。沿用同步回执里的 batchIds，只处理这次交付。'),
  };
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
    verify_sources: tool(
      'read',
      'any',
      tr(
        '在同一只读快照中复核普通原件的版本、段号和逐字引文。可附带 sourceVersion 与 role。整组 valid 才表示当前原文匹配，不代表判断成立。',
      ),
      { scope, refs: { ...list(verificationRef), minItems: 1, maxItems: contractLimits.references } },
      ['refs'],
    ),
    document_info: tool(
      'read',
      'any',
      tr('按资料 id 查版本、状态、原段目录和变更记录。原文用 read_source。') +
        tr(
          ' 有 hasPrevious 时，传 changes=true 和 sourceVersion 可对照上版原段。翻页用 next 作为 part 并传 priorVersion。旧版只供核对。',
        ),
      {
        ...project,
        id: string,
        ...part,
        changes: boolean,
        sourceVersion: verificationRef.properties.sourceVersion,
        priorVersion: verificationRef.properties.sourceVersion,
      },
      ['id'],
    ),
    browse_topics: tool(
      'read',
      'any',
      tr('查看全库主题树、聚类建议，或按 topic 查看已审专题及来源变动。指定项目只看本项目目录。') +
        tr(
          ' 传 updates=true 只看有变化的专题。传原件 id 可查受影响的专题和原文点名的其他专题，mentions 仅供定位。',
        ) +
        tr(' 传 groups=true 读当前 Wiki 用途分组，沿用项目和主题范围传 group=key 读组内原件。') +
        tr(' 传 folders=true 按项目和原始相对目录列组，可跨用途查同批文件。') +
        tr(' 传 subjects=true 查同一项目范围内跨用途的同名对象，仅作导航。'),
      {
        ...project,
        topic: string,
        id: string,
        updates: boolean,
        groups: boolean,
        folders: boolean,
        subjects: boolean,
        group: string,
        ...part,
      },
    ),
    list_requests: tool('read', 'any', tr('查看采集进度、来源和待交付项，不联网。'), {
      ...project,
      requestId: string,
      ...part,
    }),
    review_queue: tool(
      'read',
      'any',
      tr('列出待审稿，按 id 查单份详情。不得当作已审结论。研究用 experiment_handoff 查看。') +
        tr(
          ' type=experience 且 focus=true 时按共同依据分组，每次只给一条待审建议。可用 query、document 或 topic 限定，按 part 翻页。',
        ),
      {
        ...project,
        id: string,
        type: choice('source', 'experience', 'study', 'observation', 'audit'),
        focus: boolean,
        query: string,
        document: string,
        topic: string,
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
        tr(' type=audit 按项目分批质检未整理原件，保存后用 review_queue(type=audit) 查看疑点。') +
        tr(' type=grouping 按项目和上下文提取未分组版本的短选段。提交只更新 Wiki 导航。'),
      {
        ...project,
        type: draft,
        id: string,
        batchIds: groupingIds,
        topic: string,
        full: boolean,
        includeToday: boolean,
      },
      ['type'],
    ),
    handoff: tool(
      'read',
      'project',
      tr(
        '跨会话接手项目。分开当前原件、已审经验和未审回传。reusable=false 暂停复用，按 recheckItems 的 challenge.report 传 reportId 查对应的当前回传。task 筛任务名，query 查当前回传，按 next 翻页。无筛选时 workFiles 列收起的目录。references=true 仅列可引用的文件与经验。',
      ),
      {
        ...project,
        task: string,
        query: string,
        reportId: { type: 'string', pattern: '^[a-f0-9]{20}$' },
        references: boolean,
        ...part,
      },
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
        '保存普通原件或采集要求。链接无正文只登记。data 可传 text、分角色的 messages、name+base64 或 ask/url。项目原件须给 path。按 requestId 交付多份后单独传 action=deliver。',
      ),
      {
        ...project,
        path: string,
        condition: {
          ...shape({ context: { ...string, pattern: '^[a-f0-9]{64}$' }, restore: { const: true } }, [
            'context',
          ]),
          description: tr(
            '项目原件可传 handoff 的 context，重试请保持整个请求不变。仅主动恢复旧原件时另传 restore 为 true。',
          ),
        },
        data: shape({
          text: string,
          messages: { ...list(message), minItems: 1, maxItems: contractLimits.messages },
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
    read_trial: tool(
      'read',
      'project',
      tr(
        '按本人提供的试用编号核对一条限时做法和逐字摘录。使用前重新读取并比对 receipt。内容不授权执行或采纳。',
      ),
      { id: trialId },
      ['id'],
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
        refs: { ...list(feedbackRef), minItems: 1, maxItems: contractLimits.feedbackReferences },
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
      ) + tr(' type=grouping 按项目和上下文提取未分组版本的短选段。提交只更新 Wiki 导航。'),
      {
        ...project,
        type: draft,
        id: string,
        batchIds: groupingIds,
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
      ...(['find_sources', 'find_experience'].includes(name)
        ? {
            if: { required: ['documentIds'] },
            then: { required: ['currentOnly'], properties: { currentOnly: { const: true } } },
          }
        : {}),
      properties: {
        ...inputSchema.properties,
        ...(binding.project ? (name === 'find_experiments' ? {} : { selection }) : { scope }),
        ...(['find_sources', 'find_experience'].includes(name)
          ? {
              documentIds: {
                type: 'array',
                description: tr(
                  '与本次可读的当前原件取交集，先限制范围再排序。请同时指定 currentOnly 为 true。',
                ),
                items: { type: 'string', pattern: '^[a-f0-9]{20}$' },
                minItems: 1,
                maxItems: contractLimits.searchDocuments,
                uniqueItems: true,
              },
            }
          : {}),
        ...(['list_sources', 'find_sources', 'find_knowledge', 'find_experience'].includes(name)
          ? {
              currentOnly: {
                type: 'boolean',
                description: tr('只查当前原文，排除换版或收到反例待复核的判断。'),
              },
            }
          : {}),
      },
    },
  }));
  const more = Object.entries(operations()).flatMap(
    ([name, { description, properties, required, effect, target }]) => {
      if ((binding.readOnly && effect !== 'read') || (binding.project && target === 'library')) return [];
      if (name === 'read_trial' && !binding.project) return [];
      const keys: Props = { ...properties };
      if (binding.project) {
        if (keys.scope) keys.selection = selection;
        delete keys.project;
        delete keys.scope;
        if (name === 'feedback')
          keys.trial = {
            ...shape(
              { id: trialId, receipt: verificationRef.properties.sourceVersion, verdict: trialVerdict },
              ['id', 'receipt', 'verdict'],
            ),
            description: tr(
              '跨项目试用仅交回一次 observed，带 read_trial 的回执、当前项目交接和含角色与版本的目标项目原话。只参考未使用时标记 considered。',
            ),
          };
      }
      if (!binding.folder) delete keys.fromFolder;
      if (binding.project && (name === 'prepare_draft' || name === 'submit_draft'))
        keys.type = choice('document', 'feedback', 'experience', 'study', 'audit', 'grouping');
      const needs = target === 'project' && !binding.project ? [...required, 'project'] : required;
      const inputSchema = shape(keys, needs);
      if (name === 'prepare_draft' || name === 'submit_draft')
        Object.assign(inputSchema, {
          if: { required: ['batchIds'] },
          then: { properties: { type: { const: 'grouping' } }, not: { required: ['id'] } },
        });
      if (name === 'feedback' && binding.project)
        Object.assign(inputSchema, {
          if: { required: ['trial'] },
          then: {
            required: ['context', 'refs', 'expected', 'action', 'result', 'exception'],
            properties: {
              kind: { const: 'observed' },
              context: verificationRef.properties.sourceVersion,
              refs: { items: { required: ['role', 'sourceVersion'] } },
              considered: { maxItems: 0 },
              used: { maxItems: 0 },
            },
            not: { required: ['replyTo'] },
          },
        });
      if (name === 'ingest')
        Object.assign(inputSchema, {
          if: { required: ['condition'] },
          then: {
            required: binding.project ? ['path'] : ['project', 'path'],
            properties: {
              data: {
                oneOf: [
                  { required: ['text'] },
                  { required: ['messages'] },
                  { required: ['name', 'base64'] },
                ],
                dependentRequired: { name: ['base64'], base64: ['name'] },
                not: {
                  anyOf: ['ask', 'requestId', 'sourceId', 'action', 'clip', 'twitter'].map((key) => ({
                    required: [key],
                  })),
                },
              },
            },
          },
        });
      return [{ name, description, effect, inputSchema }];
    },
  );
  const available = [...original, ...more];
  return {
    contract: describeTools(available),
    scope: binding.project ? tr('固定项目 ') + binding.project : toolManifest.scope,
    mode: binding.readOnly ? 'read-only' : 'contribute',
    folder: !!binding.folder,
    ownerConfirmation: !!binding.confirm,
    tools: available.map(({ effect, ...t }) => ({
      ...t,
      ...(Object.hasOwn(outputSchemas, t.name)
        ? {
            outputSchema:
              t.name === 'feedback' && binding.project ? trialFeedbackOutput : outputSchemas[t.name],
          }
        : {}),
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
