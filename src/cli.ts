import { errorMessage, tr, sourceLocation } from './locale.ts';
import { legacyProject, projectId, snapshots } from './projects.ts';
import { agentInput, agentSource, captureSource, findX, requests, queueRequest } from './agent-input.ts';
import { uploadLimit } from './intake.ts';
import { readFileSync, statSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { basename } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  principles,
  captureInput,
  archiveReading,
  entries,
  getItem,
  home,
  openVault,
  origin,
  provenance,
  preview,
  pendingItems,
  propose,
  proposeBatch,
  stage,
  viewParts,
} from './storage.ts';
import { ensure, maxBytes, type Kind } from './parse.ts';
import { topicTree } from './knowledge.ts';
import { describePlan, groupPlans } from './semantic.ts';
import { refreshNavigation, hasNavigation, navigationStatus, navigation } from './navigation.ts';
import { relatedReading } from './groups.ts';
import { search, embed, encoder } from './retrieval.ts';
import {
  experiences,
  proposeExperience,
  layeredSearch,
  embedExperiences,
  type Layer,
} from './experience.ts';
import { card, print, review, reviewStudy } from './review.ts';

const usage = [
  tr('Agentic Personal Library · 知识工作台'),
  '  ./library [--lang en|zh] [--reply-lang auto|en|zh] COMMAND ...',
  '  ./library init | status | doctor',
  tr('  ./library workbench [--port 4178] [--offline | --on-demand]   本机添加、审阅、检索与专题研读'),
  tr(
    '    --offline 仅本机查阅和操作。--on-demand 可主动调用已配置的助手，打开工作台不会自动运行增量观察。',
  ),
  tr('  ./library desk [--port 4178]            仅在本机打开只读工作台服务'),
  tr('  ./library agent [MCP 启动参数] [--json]  启动本机客户端，--json 仅生成 MCP 配置'),
  tr(
    '  ./library mcp [--project 项目] [--folder 项目资料目录] [--read-only | --owner]   接入本机 Agent，走标准输入输出',
  ),
  tr('  ./library tools [--project 项目] --json  发现完整的 Agent 工具和参数'),
  tr('  ./library tool --json                   接收一次工具调用，支持交付原件、交接、反馈、同步与草稿'),
  tr('  ./library inspect 查询命令               供已在沙箱内的 Agent 只读查询'),
  tr('  ./library stage 文件 --project 项目标识 --path 相对位置    关联项目的文字快照'),
  tr('  ./library inspect project 项目标识 --json  列出快照位置、指纹和状态，不返回正文'),
  tr('  ./library experiment [--token 预览令牌] --json < 实验包.json   预览或原子追加实验'),
  tr(
    '  ./library inspect experiments [项目] [--id 编号 | --parent 父节点 | --stage 阶段 | --branch 分支 | --topic 主题 | --status 状态 | --approved | --handoff] --json',
  ),
  tr('  实验的 --approved 仅列当前有效的已审研究判断。采纳研究不授予策略、执行或交易权限。'),
  tr('  ./library inspect strategies 项目 --json   只看策略与授权数量，不返回策略正文'),
  tr('  ./library inspect strategy --json           仅按标准输入中的版本、用途和专用授权返回一条策略'),
  tr('  ./library inspect tools --json            列出只读连接可用的全部操作'),
  tr('  ./library inspect tool --json             从标准输入读取一次 JSON 工具调用'),
  tr(
    '  ./library stage 文件 [--kind note|document|conversation|memory|web|code] [--note 说明] [--url 原始网址] [--topic 项目/名称] [--title 标题]',
  ),
  tr('  ./library intake 文件 [--for 采集编号] [--topic 主题] [--kind 类型] --json  Agent 交付本地资料'),
  tr('  ./library intake - --json              从标准输入读取一条采集要求、正文、选摘或交付记录'),
  tr('  ./library intake X原帖链接 --json       核对原帖并整理为待审稿，参数同 ./library x'),
  tr('  ./library intake - --twitter-json --url 原帖链接 --json   离线导入 twitter-cli 的 JSON 输出'),
  tr('  ./library intake --ask 要求 [--url 网址] [--topic 主题] --json   登记待查要求，网址可单独提供'),
  tr('  ./library inspect requests [编号] --json  查询采集任务及其原始资料，不触发联网'),
  tr('  ./library attach-reading ID < page.html   为待审选摘关联本地网页正文，仅供阅读'),
  tr('  ./library stage 文章.md --reading-only   特殊标记，仅供本人阅读和检索'),
  tr('  ./library review promote ID             仅本人升格至待审核，仍需另行审批'),
  tr('  ./library stage - --name 对话.json     从标准输入读取，网页由 Agent 提供快照'),
  tr(
    '  ./library x 原帖链接… [--via auto|twitter|public] [--for 采集编号] [--no-organize] --json   X 长文或普通帖',
  ),
  tr('  ./library fetch 截图或原帖链接... [--url 线索链接] [--media] [--organize]'),
  tr('  ./library organize ID...                用已接入的 Agent 整理明确指定的待审资料'),
  tr('  ./library synthesize 主题 [--full] [--replace]  用已接入的 Agent 从该主题原文生成待审综合'),
  tr('  ./library inbox [--html]                原文入库和整理待审两类预览，含交叉主题'),
  tr(
    '  ./library inspect study [主题] [--approved] [--brief | --part 章节 | --use 应用 | --history]    专题目录、导读和依据',
  ),
  tr('  ./library inspect study 主题 --prepare [--full]    只取本轮原文与版本'),
  tr('  ./library inspect study 主题 --sources ID,ID    在当前专题核对指定原件，不生成提案令牌'),
  tr('  ./library propose study 主题 --token 版本 [--full] < 专题.json    校验后仅保存草稿'),
  tr('  ./library review study 主题             在本人终端逐份审阅，再独立决定是否采用综合'),
  tr('  ./library review published 主题         仅查看或撤回正在使用的已审版本'),
  '  ./library pending | list | archive | topics | clusters',
  tr('  ./library show ID | read ID [--part 开始编号] [--limit 段数] | outline ID | history ID'),
  tr('  ./library original ID [--asset 编号] > 副本      导出原件或附件'),
  tr('  ./library propose ID --token 版本 < 提案.json'),
  tr(
    '  ./library search 问题 [--approved] [--lexical|--literal] [--topic 路径] [--role user] [--claim 决策] [--tag 标签] [--id ID] [--limit 数量] [--budget 字符数]',
  ),
  tr('  ./library search 问题 --layer source|experience|both    按层查看已收录资料与经验'),
  tr(
    '  ./library grep 原文 [--approved]  直接查普通原件，不加载向量模型。search 与 grep 都可用 --approved 限定已审来源',
  ),
  tr('  默认混合检索，--lexical 只用全文和字面匹配，--literal 等同 grep'),
  tr('  ./library embed                         增量索引普通资料的短描述、主题与已审经验'),
  tr('  ./library embed --passages              另行索引正式来源的原段'),
  tr('  ./library inspect clusters --navigation 查看导航关联、候选主题和新分组'),
  tr('  ./library inspect study [主题] --updates   不填主题时只列需要更新的专题'),
  tr('  ./library principles --scope 项目名称'),
  tr('  ./library review [ID]                   仅本人在终端审阅'),
  tr('  ./library review cluster 分组令牌'),
  tr('  ./library review stance ID 摘录编号 --scope 项目名称'),
  '  ./library review withdraw ID | review reopen ID',
  tr('  ./library experience < 经验.json      只提交经验草稿'),
  tr('  ./library experiences                 查看当前经验及待审提案'),
  tr('  ./library review experience ID        交互审核经验'),
  tr('  ./library review trial grant 来源项目 经验编号 目标项目 小时数    授权一次试用，限 1 到 168 小时'),
  tr('  ./library review trial list | check 试用编号 | revoke 试用编号    列出、核对或终止试用'),
  tr('  除审批和导出原件外，命令均可加 --json。'),
].join('\n');

const { positionals, values: v } = parseArgs({
  allowPositionals: true,
  options: {
    'reading-only': { type: 'boolean' },
    'twitter-json': { type: 'boolean' },
    ask: { type: 'string' },
    for: { type: 'string' },
    json: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
    semantic: { type: 'boolean' },
    lexical: { type: 'boolean' },
    layer: { type: 'string' },
    budget: { type: 'string' },
    literal: { type: 'boolean' },
    token: { type: 'string' },
    topic: { type: 'string', multiple: true },
    tag: { type: 'string' },
    role: { type: 'string' },
    claim: { type: 'string' },
    scope: { type: 'string' },
    part: { type: 'string' },
    use: { type: 'string' },
    project: { type: 'string' },
    path: { type: 'string' },
    name: { type: 'string' },
    note: { type: 'string' },
    title: { type: 'string' },
    url: { type: 'string' },
    kind: { type: 'string' },
    id: { type: 'string' },
    limit: { type: 'string' },
    asset: { type: 'string' },
    batch: { type: 'boolean' },
    brief: { type: 'boolean' },
    sources: { type: 'string' },
    prepare: { type: 'boolean' },
    full: { type: 'boolean' },
    approved: { type: 'boolean' },
    history: { type: 'boolean' },
    updates: { type: 'boolean' },
    navigation: { type: 'boolean' },
    passages: { type: 'boolean' },
    branch: { type: 'string' },
    stage: { type: 'string' },
    parent: { type: 'string' },
    status: { type: 'string' },
    handoff: { type: 'boolean' },
    html: { type: 'boolean' },
  },
});
const inspect = positionals[0] === 'inspect';
const [command, ...args] = inspect ? positionals.slice(1) : positionals;
function show(data: unknown, readable?: string) {
  if (data === undefined) return;
  if (v.json) process.stdout.write(JSON.stringify(data) + '\n');
  else print(readable ?? JSON.stringify(data, null, 2));
}

async function stdin(max: number) {
  ensure(!process.stdin.isTTY, '请通过管道传入内容。');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    ensure(size <= max, '输入过大');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
function validateOptions() {
  const options: Record<string, string[]> = {
    tools: ['project'],
    tool: ['project'],
    intake: ['ask', 'url', 'title', 'topic', 'note', 'kind', 'for', 'twitter-json'],
    stage: v['reading-only']
      ? ['name', 'title', 'reading-only']
      : ['name', 'title', 'url', 'kind', 'note', 'topic', 'project', 'path'],
    experiment: ['token'],
    experiments: ['id', 'stage', 'branch', 'status', 'parent', 'topic', 'approved', 'handoff'],
    propose: ['token', 'batch', ...(args[0] === 'study' ? ['full'] : [])],
    original: ['asset'],
    inbox: ['html'],
    study: ['part', 'use', 'brief', 'prepare', 'approved', 'history', 'full', 'updates', 'sources'],
    clusters: ['navigation'],
    embed: ['passages'],
    read: ['part', 'limit'],
    outline: ['part', 'limit'],
    search: [
      'approved',
      'topic',
      'role',
      'claim',
      'tag',
      'literal',
      'semantic',
      'lexical',
      'limit',
      'budget',
      'id',
      'layer',
    ],
    grep: ['topic', 'role', 'claim', 'tag', 'limit', 'budget', 'id', 'approved'],
    principles: ['scope'],
    review: args[0] === 'stance' ? ['scope'] : [],
  };
  for (const key of Object.keys(v)) {
    ensure(key === 'json' || options[command]?.includes(key), '当前命令不支持 --' + key);
  }
}
function toolBinding() {
  ensure(!args.length, '请从标准输入提供工具调用');
  return { readOnly: inspect, project: v.project === undefined ? undefined : projectId(v.project) };
}
async function run(db: DatabaseSync) {
  const [id] = args;
  const limit = Number(v.limit ?? 5);
  const from = Number(v.part ?? 1);
  const needId = () => ensure(id, '缺少资料 ID');
  ensure(
    Number.isSafeInteger(limit) && limit >= 1 && limit <= 50 && Number.isSafeInteger(from) && from >= 1,
    'limit 须为 1–50，片段编号从 1 开始',
  );
  switch (command) {
    case 'channel':
    case 'project': {
      const alias = command === 'channel';
      ensure(inspect && args.length === (alias ? 0 : 1), '请用 ./library inspect project 项目标识 --json');
      return show(snapshots(db, alias ? legacyProject : id));
    }
    case 'strategies': {
      ensure(inspect && args.length === 1, '请使用 ./library inspect strategies 项目 --json');
      const { strategyStatus } = await import('./strategies.ts');
      return show(strategyStatus(db, id));
    }
    case 'strategy': {
      ensure(
        inspect && !args.length && v.json,
        '请使用 ./library inspect strategy --json 并从标准输入提供授权',
      );
      const { resolveStrategy } = await import('./strategies.ts');
      const body = await stdin(8192);
      let request: unknown;
      try {
        request = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
      } catch {
        throw new Error('授权输入格式错误');
      }
      return show(resolveStrategy(db, request));
    }
    case 'experiment': {
      ensure(!args.length, '请从标准输入提供实验 JSON');
      const { previewExperiments, appendExperiments } = await import('./experiments.ts');
      const { experimentLimit } = await import('./experiment-format.ts');
      let input: unknown;
      const body = await stdin(experimentLimit);
      try {
        input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
      } catch {
        throw new Error('请核对实验 JSON 和 UTF-8 编码');
      }
      return show(
        v.token === undefined ? previewExperiments(db, input) : appendExperiments(db, input, v.token),
      );
    }
    case 'experiments': {
      ensure(
        inspect && args.length <= 1 && (v.topic?.length ?? 0) <= 1,
        '请使用 ./library inspect experiments [项目]',
      );
      const filtered = Object.keys(v).some((k) => !['json', 'handoff'].includes(k));
      ensure(id || (!filtered && !v.handoff), '筛选或交接实验须指定一个项目');
      ensure(!v.handoff || !filtered, '交接须使用完整项目，不能附加筛选条件');
      const { experiments } = await import('./experiments.ts');
      const data = experiments(db, id, {
        id: v.id,
        stage: v.stage,
        branch: v.branch,
        status: v.status,
        parent: v.parent,
        topic: v.topic?.[0],
        approved: v.approved,
      });
      if (v.handoff) {
        const { experimentFrontier } = await import('./experiment-frontier.ts');
        return show(experimentFrontier(data.project, data.records));
      }
      return show(data);
    }
    case 'tool': {
      const { runAgentTool } = await import('./agent-actions.ts');
      const { contractLimits } = await import('./agent-protocol.ts');
      const { maxToolBytes } = await import('./tool-contract.ts');
      const binding = toolBinding();
      const input = JSON.parse(
        new TextDecoder('utf-8', { fatal: true }).decode(
          await stdin(inspect ? contractLimits.inspectBytes : maxToolBytes),
        ),
      );
      return show(await runAgentTool(db, home(), input, binding));
    }
    case 'status':
    case 'init': {
      const counts = db
        .prepare(
          "SELECT count(*) total,count(*) FILTER(WHERE status='pending') pending,count(*) FILTER(WHERE status IN ('approved','source')) published FROM items",
        )
        .get()!;
      const vectors = db.prepare('SELECT count(*) n FROM vectors').get()!.n;
      const unlisted = pendingItems(db);
      const raw = unlisted.filter((r) => r.reviewState === 'raw').length;
      const pendingReview = unlisted.length - raw;
      return show(
        {
          ...counts,
          originals: unlisted.length + Number(counts.published),
          raw,
          pendingReview,
          home: home(),
          vectors,
          navigation: navigationStatus(db),
        },
        tr('资料库  ') +
          home() +
          tr('\n原文已入库（无整理稿） ') +
          raw +
          tr('   单篇整理待审 ') +
          pendingReview +
          tr('   可查原文 ') +
          (unlisted.length + Number(counts.published)) +
          tr('   已核对来源 ') +
          counts.published +
          tr('   原段向量 ') +
          vectors +
          '\n' +
          tr('摘要向量 ') +
          navigationStatus(db).documents +
          tr('   主题向量 ') +
          navigationStatus(db).topics,
      );
    }
    case 'match-x': {
      ensure(v.json && args.length === 1, '请指定 X 的原帖链接');
      const note = (await stdin(16384)).toString('utf8');
      const expected = note ? JSON.parse(note) : '';
      ensure(typeof expected === 'string', '说明无效');
      return show(findX(db, id, expected, v.for ? requests(db, v.for)[0]?.project : undefined));
    }
    case 'capture-x-text': {
      ensure(v.json && !args.length, '通过下载入口提交文字快照');
      const { source, note, requestId, topics } = JSON.parse(
        (await stdin(6 * 1024 * 1024)).toString('utf8'),
      );
      const result = await agentSource(
        db,
        {
          name: 'x-' + source.id + '.xtext.json',
          bytes: Buffer.from(JSON.stringify(source)),
          kind: 'web',
          url: 'https://x.com/' + source.handle + '/status/' + source.id,
          note,
          topics,
        },
        requestId,
      );
      return show({ ...preview(db, result.id), duplicate: result.duplicate });
    }
    case 'match-shot': {
      ensure(v.json && args.length === 1 && /^[a-f0-9]{64}$/.test(id), '需要截图的 SHA-256');
      const row = db
        .prepare(
          "SELECT item FROM events e JOIN items i ON i.id=e.item WHERE e.action='attachment' AND i.note='' AND json_extract(e.data,'$.url')='' AND json_extract(e.data,'$.sha')=? ORDER BY e.seq DESC LIMIT 1",
        )
        .get(id);
      return show(row ? { ...preview(db, String(row.item)), duplicate: true } : null);
    }
    case 'capture': {
      ensure(!args.length && v.json, '仅供下载入口通过管道传入快照');
      const envelope = JSON.parse((await stdin(52 * 1024 * 1024)).toString('utf8'));
      const data = captureInput(envelope);
      if (envelope.topics !== undefined) data.topics = envelope.topics;
      return show(await captureSource(db, data, envelope.requestId));
    }
    case 'requests': {
      ensure(args.length <= 1, '请按一条采集编号查询');
      return show(requests(db, id));
    }
    case 'intake': {
      ensure(args.length <= 1, '一次提交一条采集要求或一份资料');
      if (v['twitter-json']) {
        ensure(
          id === '-' && v.url && !v.title && !v.kind && !v.ask,
          '请用 intake - --twitter-json --url 原帖链接 输入 twitter-cli 的 JSON',
        );
        const twitter = JSON.parse((await stdin(6 * 1024 * 1024)).toString('utf8'));
        ensure(twitter !== undefined && twitter !== null, '未取得原帖');
        return show(
          await agentInput(db, { twitter, url: v.url, note: v.note, topics: v.topic, requestId: v.for }),
        );
      }
      if (id && /^https?:\/\//i.test(id)) {
        ensure(!v.url && !v.title && !v.kind && !v.for && !v.note, '网址和已取得的正文请分别提交');
        return show(queueRequest(db, { url: id, ask: v.ask, topics: v.topic }));
      }
      if (!args.length) {
        ensure(!v.title && !v.note && !v.kind && !v.for, '请将资料说明与采集要求分开');
        return show(queueRequest(db, { ask: v.ask, url: v.url, topics: v.topic }));
      }
      ensure(v.ask === undefined, '请先单独登记采集要求，再用 --for 关联资料');
      if (id === '-') {
        ensure(
          Object.keys(v).every((k) => k === 'json'),
          '标准输入模式请把所有字段写入 JSON',
        );
        return show(
          await agentInput(db, JSON.parse((await stdin(uploadLimit * 2 + 65536)).toString('utf8'))),
        );
      }
      const file = statSync(id);
      ensure(file.isFile() && file.size <= uploadLimit, '请指定 12 MiB 内的文字文件');
      return show(
        await agentInput(db, {
          name: basename(id),
          base64: readFileSync(id).toString('base64'),
          kind: v.kind,
          note: v.note,
          title: v.title,
          url: v.url,
          topics: v.topic,
          requestId: v.for,
        }),
      );
    }
    case 'attach-reading': {
      const { attachReading } = await import('./reading-copy.ts');
      needId();
      ensure(args.length === 1, '请指定一份网页资料');
      return show(attachReading(db, id, await stdin(5 * 1024 * 1024)));
    }
    case 'stage': {
      ensure(id && args.length === 1, '请指定一份资料，或通过 - 传入');
      if (id !== '-') {
        const file = statSync(id);
        ensure(file.isFile() && file.size <= maxBytes, '只接受 32 MiB 内的普通文件');
      }
      const name = v.name ?? (id === '-' ? tr('摘录.txt') : basename(id));
      const bytes = id === '-' ? await stdin(maxBytes) : readFileSync(id);
      if (v['reading-only']) {
        const saved = archiveReading(db, { name, bytes, title: v.title });
        return show(
          saved,
          [
            saved.duplicate ? tr('已存在') : tr('已保存'),
            saved.title,
            saved.id,
            saved.tag,
            saved.policy,
          ].join(' · '),
        );
      }
      ensure((v.project === undefined) === (v.path === undefined), '请同时提供 --project 和 --path');
      const p = await stage(db, {
        name,
        bytes,
        linked: v.project === undefined ? undefined : { project: v.project, path: v.path! },
        kind: v.kind as Kind | undefined,
        note: v.note,
        url: v.url,
        title: v.title,
        topics: v.topic,
      });
      return show(p, (p.duplicate ? tr('已存在，未重复保存。\n') : '') + card(p));
    }
    case 'propose': {
      if (id === 'study') {
        const { proposeStudy } = await import('./studies.ts');
        ensure(args.length === 2 && v.token && !v.batch, '需要专题路径和本次 --prepare 返回的 --token');
        return show(
          proposeStudy(
            db,
            home(),
            args[1],
            v.token,
            JSON.parse((await stdin(512 * 1024)).toString('utf8')),
            v.full,
          ),
        );
      }
      if (v.batch) {
        ensure(v.json && !args.length && !v.token, '批量提案需要管道输入和 --json');
        const batch = JSON.parse((await stdin(4 * 1024 * 1024)).toString('utf8'));
        return show(proposeBatch(db, batch.updates, batch.generator));
      }
      needId();
      ensure(v.token && args.length === 1, '需要指定 --token 当前提案版本');
      const p = propose(db, id, v.token, JSON.parse((await stdin(512 * 1024)).toString('utf8')));
      return show(p, card(p));
    }
    case 'inbox': {
      const drafts = db
        .prepare("SELECT id FROM items WHERE status='pending' ORDER BY created,id")
        .all()
        .map((r) => preview(db, String(r.id)));
      const items = drafts.map((d) => ({
        id: d.id,
        title: d.title,
        url: d.url,
        brief: d.content.brief,
        topics: d.content.topics,
        ready: !!d.content.summary,
        reviewState: d.reviewState,
      }));
      const topics = topicTree(
        drafts
          .filter((d) => d.content.summary)
          .map((d) => ({
            id: d.id,
            sha: d.sha,
            title: d.title,
            topics: d.content.topics,
            tags: d.content.tags,
          })),
      );
      if (v.html) {
        ensure(!v.json, '请选择 --html 或 --json');
        const { inboxHtml } = await import('./report.ts');
        process.stdout.write(inboxHtml(drafts, topics) + '\n');
        return;
      }
      return show(
        { status: 'pending', items, topics },
        [
          tr('原文已入库 ') +
            items.length +
            tr(' 篇 · 其中单篇整理待审 ') +
            items.filter((x) => x.reviewState === 'pending').length +
            tr(' 篇'),
          ...items.map(
            (d, i) =>
              '\n' +
              (i + 1) +
              '. ' +
              d.title +
              '  ' +
              d.id +
              '\n' +
              (d.reviewState === 'raw' ? tr('[原文开头] ') : tr('[整理待审] ')) +
              d.brief +
              '\n' +
              d.topics.join(tr('，')),
          ),
          ...(topics.length
            ? [
                tr('\n拟议主题（资料编号）'),
                ...topics.map(
                  (t) =>
                    t.path +
                    '  ' +
                    t.ids.map((id) => items.findIndex((d) => d.id === id) + 1).join(tr('、')),
                ),
              ]
            : []),
        ].join('\n'),
      );
    }
    case 'pending': {
      const rows = pendingItems(db).reverse();
      return show(
        rows,
        rows
          .map(
            (r) =>
              r.id + '  ' + r.title + ' · ' + (r.reviewState === 'raw' ? tr('原文已入库') : tr('整理待审')),
          )
          .join('\n') || tr('暂无资料'),
      );
    }
    case 'list':
    case 'archive': {
      const rows = db
        .prepare(
          'SELECT id,title,kind,created,status FROM items WHERE ' +
            (command === 'archive'
              ? "status IN ('rejected','withdrawn')"
              : "status IN ('approved','source')") +
            ' ORDER BY created DESC',
        )
        .all();
      return show(
        rows,
        rows.map((r) => r.id + '  ' + r.title + ' · ' + r.kind).join('\n') || tr('暂无资料'),
      );
    }
    case 'study': {
      const { reviewTopic, studyList, studyUpdates } = await import('./wiki.ts');
      const { studyPacket, studyHistory, studySources } = await import('./studies.ts');
      ensure(inspect && args.length <= 1, '请用 ./library inspect study [专题路径]');
      if (v.sources !== undefined) {
        ensure(
          id?.trim() && Object.keys(v).every((key) => key === 'sources' || key === 'json'),
          '请指定专题路径，--sources 只能与 --json 一起使用',
        );
        return show(studySources(db, home(), id, v.sources));
      }
      const modes = [v.part, v.use, v.brief, v.prepare, v.history, v.updates].filter(
        (t) => t !== undefined,
      );
      ensure(
        modes.length <= 1 &&
          (!v.full || v.prepare) &&
          !(v.approved && (v.history || v.prepare || v.updates)),
        '只选一种查看方式。--full 仅用于 --prepare，正式读取不能生成或查看历史草稿',
      );
      if (!args.length) {
        if (v.updates) {
          const { studyChanges } = await import('./study-index.ts');
          return show(studyChanges(db, home()));
        }
        ensure(!modes.length, '请指定专题路径');
        return show(studyList(db, home(), v.approved));
      }
      ensure(id.trim(), '请指定专题路径');
      if (v.prepare) return show(studyPacket(db, home(), id, v.full));
      if (v.history) return show(studyHistory(db, id));
      if (v.updates) return show(studyUpdates(db, home(), id));
      return show(
        reviewTopic(db, home(), id, v.part === undefined ? undefined : from, v.use, v.approved, v.brief),
      );
    }
    case 'show': {
      needId();
      const p = preview(db, id);
      return show(p, card(p));
    }
    case 'read':
    case 'outline': {
      needId();
      const item = getItem(db, id);
      const count = Number(db.prepare('SELECT count(*) c FROM parts WHERE item=?').get(id)?.c);
      const info = provenance(origin(db, id));
      const batch = viewParts(db, id, from, limit);
      const parts =
        command === 'read'
          ? batch
          : batch.map(({ text, ...rest }) => ({ ...rest, sample: text.slice(0, 55) }));
      const next = from + limit <= count ? from + limit : null;
      return show(
        {
          id,
          title: item.title,
          kind: item.kind,
          ...info,
          url: item.url || undefined,
          status: item.status,
          total: count,
          next,
          parts,
        },
        [
          item.title + ' · ' + item.status + tr(' · 共 {0} 段', count),
          ...(info.author
            ? [
                [info.author, info.published, info.accessed && tr('选摘 · 查阅于 ') + info.accessed]
                  .filter(Boolean)
                  .join(' · '),
              ]
            : []),
          ...parts.map(
            (p) =>
              '[' +
              p.n +
              ' · ' +
              p.role +
              ' · ' +
              sourceLocation(p.at) +
              (p.time ? ' · ' + p.time : '') +
              '] ' +
              ('text' in p ? p.text : p.sample),
          ),
          next ? tr('继续读取  --part ') + next : '',
        ].join('\n'),
      );
    }
    case 'original': {
      needId();
      ensure(!v.json && !process.stdout.isTTY, '原件输出需要重定向到文件');
      const item = getItem(db, id);
      const sha = v.asset === undefined ? item.sha : preview(db, id).assets?.[Number(v.asset) - 1]?.sha;
      ensure(sha, '该资料没有这个附件');
      const row = db.prepare('SELECT bytes FROM blobs WHERE sha=?').get(sha)!;
      process.stdout.write(row.bytes as Uint8Array);
      return;
    }
    case 'history': {
      needId();
      getItem(db, id);
      const events = db
        .prepare("SELECT seq,time,item,action,data FROM events WHERE item=? OR action='group' ORDER BY seq")
        .all(id)
        .map((x) => ({ ...x, action: x.action, data: JSON.parse(String(x.data)) }))
        .filter((e) => e.action !== 'group' || e.data.add.includes(id));
      return show(events);
    }
    case 'topics': {
      const tree = topicTree(entries(db));
      return show(tree, tree.map((t) => t.path + '  ·  ' + t.count).join('\n') || tr('暂无已批准的主题'));
    }
    case 'clusters': {
      if (v.navigation) {
        const nav = navigation(db, home());
        const names = new Map(nav.docs.map((d) => [d.id, d.label]));
        const links = relatedReading(db, nav).map((link) => ({
          ...link,
          members: link.members.map((id) => ({ id, title: names.get(id) })),
        }));
        return show(
          { navigation: navigationStatus(db), links },
          links
            .map((l) => l.kind + ' · ' + l.path + '  ' + l.members.map((m) => m.title).join(' / '))
            .join('\n') || tr('还没有导航建议。可运行 ./library embed 更新本地索引。'),
        );
      }
      const plans = groupPlans(db, entries(db));
      return show(
        plans,
        plans
          .map(
            (c) =>
              c.token +
              '  ' +
              c.path +
              tr('  新增 ') +
              c.add.length +
              '  ' +
              c.members.map((m) => m.title).join(tr('、')) +
              describePlan(c),
          )
          .join('\n') || tr('暂无新的共享主题建议'),
      );
    }
    case 'experience':
      return show(proposeExperience(db, JSON.parse((await stdin(32768)).toString('utf8'))));
    case 'experiences':
      return show(experiences(db, !inspect));
    case 'grep':
    case 'search': {
      ensure([v.lexical, v.literal, v.semantic].filter(Boolean).length <= 1, '请选择一种检索方式');
      ensure(args.length === 1 && id, '请用引号包住一个查询');
      ensure((v.topic?.length ?? 0) <= 1, '单次可指定一个主题及其所有子主题');
      const filters = {
        directory: home(),
        originals: !v.approved,
        requireSignal: true,
        topic: v.topic?.[0],
        role: v.role,
        claim: v.claim,
        tag: v.tag,
        literal: command === 'grep' || v.literal,
        semantic: v.lexical ? false : v.semantic,
        budget: v.budget === undefined ? undefined : Number(v.budget),
        limit: v.layer && v.limit === undefined ? 3 : limit,
        id: v.id,
      };
      if (v.layer !== undefined) {
        const out = layeredSearch(db, id, v.layer as Layer, filters);
        return show(
          out,
          [
            ...(v.layer === 'experience'
              ? []
              : [
                  tr('原始资料 · ') + out.sourceMode,
                  ...out.sources.map(
                    (s) => '[' + s.id + '#' + s.part + ' · ' + s.role + '] ' + s.title + '\n' + s.text,
                  ),
                ]),
            ...(v.layer === 'source'
              ? []
              : [
                  tr('实践经验 · ') + out.experienceMode,
                  ...out.experiences.map(
                    (e) =>
                      e.title +
                      tr('\n适用条件  ') +
                      e.when +
                      tr('\n行动  ') +
                      e.action +
                      tr('\n观察  ') +
                      e.result +
                      tr('\n边界  ') +
                      e.exception +
                      tr('\n依据  ') +
                      e.refs
                        .map((r) => '[' + r.id + '#' + r.part + ' · ' + r.role + '] ' + r.quote)
                        .join('\n'),
                  ),
                ]),
            ...out.gaps,
          ].join('\n\n'),
        );
      }
      const result = search(db, id, filters);
      return show(
        result,
        [
          result.semantic,
          ...result.matches.map(
            (r) =>
              '[' +
              r.id +
              '#' +
              r.part +
              ' · ' +
              r.role +
              ' · ' +
              r.location +
              (r.time ? ' · ' + r.time : '') +
              ' · ' +
              r.via.join('+') +
              (r.similarity === undefined ? '' : ' ' + r.similarity) +
              '] ' +
              r.title +
              '\n' +
              r.text +
              (r.citations?.map((c) => tr('\n  摘录 · ') + tr(c.kind) + '  ' + c.quote).join('') ?? ''),
          ),
          result.matches.length ? '' : tr('未在当前范围找到原文证据。'),
        ]
          .filter(Boolean)
          .join('\n\n'),
      );
    }
    case 'embed': {
      const e = encoder();
      ensure(!args.length, '请使用 ./library embed [--passages]');
      const stats = refreshNavigation(db, home(), e);
      const count = embedExperiences(db, e);
      return show({ ...stats, experiences: count, ...(v.passages ? { passages: embed(db, e) } : {}) });
    }
    case 'principles': {
      ensure(v.scope, '请指定 --scope，避免跨项目套用原则');

      return show(principles(db, v.scope));
    }
    case 'review': {
      ensure(!v.json, '审批不接受 --json');
      if (id === 'study' || id === 'published') {
        ensure(args.length === 2 && args[1].trim() && !v.scope, '请指定专题路径');
        return show(await reviewStudy(db, home(), args[1], id === 'published'));
      }
      const result = await review(db, args, v.scope);
      if (
        result &&
        'id' in result &&
        'status' in result &&
        (result.status === 'source' || result.status === 'approved')
      ) {
        return print(tr('已收录，原文可以检索。'));
      }
      return show(result);
    }
    default:
      throw new Error('未知命令。请使用 ./library help');
  }
}
async function main() {
  process.umask(0o077);
  if (!command || command === 'help' || v.help) {
    print(usage);
    return;
  }
  if (inspect) {
    ensure(
      [
        'status',
        'channel',
        'project',
        'tools',
        'tool',
        'pending',
        'list',
        'archive',
        'show',
        'study',
        'read',
        'outline',
        'history',
        'topics',
        'clusters',
        'search',
        'grep',
        'principles',
        'experiences',
        'experiments',
        'strategy',
        'strategies',
        'inbox',
        'requests',
      ].includes(command),
      '只读查询不支持此操作',
    );
  }
  if (command === 'doctor') {
    let model;
    try {
      const e = encoder();
      const [vec] = e.encode([tr('本地语义检索')], true);
      model = { ready: true, key: e.key, dimensions: vec.length };
    } catch (e) {
      model = { ready: false, reason: errorMessage((e as Error).message) };
    }
    return show({ node: process.versions.node, home: home(), model });
  }
  validateOptions();
  // A client can negotiate support before creating or opening any vault.
  if (command === 'tools') {
    const { agentManifest } = await import('./tool-contract.ts');
    return show(agentManifest(toolBinding()));
  }
  const db = openVault(home(), command === 'init', inspect);
  try {
    await run(db);
    if (
      !inspect &&
      command !== 'embed' &&
      !(command === 'review' && args[0] === 'trial') &&
      !v['reading-only'] &&
      hasNavigation(db) &&
      Number(db.prepare('SELECT total_changes() AS n').get()?.n)
    ) {
      try {
        const engine = encoder();
        refreshNavigation(db, home(), engine);
        if (command === 'review') embedExperiences(db, engine);
      } catch {
        process.stderr.write(tr('资料已保存。导航索引稍后可用 ./library embed 重试。\n'));
      }
    }
  } finally {
    db.close();
  }
}
main().catch((e) => {
  let error = errorMessage(String(e.message || e));
  if (!v.json) error = error.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');
  process.stderr.write((v.json ? JSON.stringify({ error }) : tr('未完成  ') + error) + '\n');
  process.exitCode = 1;
});
