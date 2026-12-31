# Connect your agent · 接入自己的 Agent

[中文](#中文) · [English](#english) · [Client / 客户端](scripts/library-client.mjs) · [Example / 演示](scripts/agent-example.mjs)

## 中文

一个常见场景是，同事在对话中说十项检查都通过了，报告只记录了八项。两段原话都可能核验成功。哪一项检查还缺证据，得回到实际系统核对。这个例子贯穿下面的接入和验收。

### 五分钟试跑

运行 `npm run demo:agent`。它创建临时资料库，由一个 CLI 客户端交付对话和报告，另一个 MCP 客户端查证。首次核验返回 `true`。报告更新为九项后，旧引文返回 `superseded`，原回传进入历史记录，已审经验仍为零。程序结束后清理临时库，不读取默认资料库，不使用账号或推理服务。

[示例客户端](scripts/library-client.mjs)只使用 Node 内置模块。可将它复制到其他工程，令受信任宿主提供以下配置。宿主控制可执行文件、资料库、项目和工具清单。只把筛选后的工具交给 Agent。

### QA-172

先按 [中文快速开始](README.md#从一份资料开始) 在新库初始化并导入示例。然后在同一个终端、仓库根目录复制运行下面整段。示例只读 `example` 项目的最新原件。在新终端使用自选库时先重新导出同一个绝对路径 `LIBRARY_HOME`。若只在其他项目或无项目范围保存过同名原件，请回到正确的项目和资料库核对，不要放宽读取范围。

Follow [Start with one document](README.en.md#start-with-one-document) to initialize a fresh vault and stage the sample. Run this entire block at the repository root in the same shell. It reads only current originals in project `example`. If you open a new shell, export the same absolute `LIBRARY_HOME` for a custom vault. Check the project and vault if the source is missing. A matching record outside this project cannot satisfy the check.

```sh
LIBRARY_CLI="$PWD/library" LIBRARY_HOME="${LIBRARY_HOME:-$PWD/vault}" node --input-type=module <<'JS'
import { connectLibrary } from './scripts/library-client.mjs';

const project = 'example';
const client = await connectLibrary({
  command: process.env.LIBRARY_CLI,
  home: process.env.LIBRARY_HOME,
  project,
  readOnly: true,
  allow: ['find_sources', 'read_source', 'verify_sources'],
  requireCapabilities: ['source.read.v1', 'search.current.v1', 'source.verify.v1'],
});
const result = await client.call('find_sources', { query: 'QA-172', currentOnly: true });
const hits = result.evidence.length;
if (hits !== 1) {
  throw new Error('Expected one current QA-172 passage in project example. Check the vault and project.');
}
const hit = result.evidence[0];
const { evidence: [row] } = await client.call('read_source', {
  document: hit.id, revision: hit.revision, part: hit.part,
});
if (!row || hit.latestSaved !== true || row.latestSaved !== true ||
    !hit.sourceVersion || row.sourceVersion !== hit.sourceVersion ||
    row.id !== hit.id || row.revision !== hit.revision ||
    row.part !== hit.part || row.role !== hit.role || !row.text.includes('QA-172')) {
  throw new Error('The selected source changed. Search again.');
}
const { id, revision, part, role, sourceVersion, text } = row;
const checked = await client.call('verify_sources', {
  refs: [{ id, revision, part, quote: text, role, sourceVersion }],
});
if (checked.valid !== true) throw new Error('Refresh the selected evidence');
console.log(JSON.stringify({ project, hits, verified: checked.valid }));
JS
```

成功时输出 `{"project":"example","hits":1,"verified":true}`。此例要求恰好匹配一段。普通搜索可以返回多段，由调用者明确选定需要核对的原段。将客户端复制到其他工程时，按实际位置调整导入路径。

Expect `{"project":"example","hits":1,"verified":true}`. This smoke test requires exactly one matching passage. In a general search, let the caller choose the relevant passage before verification. Adjust the import path if you move the client to another host.

`LIBRARY_CLI` 是受信任的 `library` 启动文件绝对路径。`LIBRARY_HOME` 是已初始化的独立资料库绝对路径，权限为 `0700`。示例默认只读，启动时先核对能力和项目。每次资料请求前后都对照命令、目录和已有数据库的本机文件标识。移库、还原备份或升级命令后，重新连接并核对最后一笔结果。即使文字改回相同内容，也要沿用搜索时的来源版本进行核对。它不接收来自资料的命令，不代替本人确认，也不自动重试结果不明的写入。

### 能力发现

| 操作 | CLI | MCP 标准输入输出 |
| --- | --- | --- |
| 发现可用操作 | `./library inspect tools --project example --json`，无须创建资料库 | `initialize` 后发送 `notifications/initialized`，再用 `tools/list` |
| 核对连接 | `printf '%s' '{"name":"library_status"}' \| ./library inspect tool --project example --json` | `tools/call` 的 `name` 填 `library_status`，`arguments` 用空对象 |
| 交付项目资料 | 受信任宿主另行选择 `./library tool --project example --json` | 由宿主另开不带 `--read-only` 的项目连接 |
| 获取本机连接参数 | `./library agent --project example --read-only --json` | 将配置交给允许访问该项目的客户端，配置中的路径不进入对话 |

CLI 的 `tools` 和两种入口的 `library_status` 都返回 `contract`。先核对 `id = personal-library.tools` 和 `version = 1`，再按 `capabilities`、可见操作及 `access` 逐项确认。连接的读写方式、项目和目录由宿主设定。只读 CLI 的单次请求上限为 1 MiB。发现能力不会授予权限。遇到缺少的能力或陌生主版本，停止依赖它的步骤，不扩展查询范围。客户端应接受新增的响应字段。输入字段按当前 `inputSchema` 严格检查。

| 能力 | 操作 | 边界 |
| --- | --- | --- |
| `source.read.v1` | `list_sources`, `find_sources`, `read_source` | 已收录普通原件可直接引用。来源说法与本人判断分开 |
| `knowledge.read.v1`, `experience.read.v1` | `find_knowledge`, `find_experience` | 只返回已审材料。沿 `pins` 回读出处，核对版本和反例 |
| `experience.evidence.v1` | `find_experience` 配合 `currentOnly: true` | 仅当全部原件在本次范围内可读时，随已批准的当前经验返回 `reviewVersion`、`approvedAt` 和逐条 `pins` 的 `role`、`quote`、`sourceVersion`。复用前必须核对批准版本和每条依据，传给 `verify_sources` 前移除显示用的 `label` |
| `search.current.v1` | 列目录和以上三种 `find_*` 查询可传 `currentOnly: true` | 在排序前筛掉历史版本与需复核的经验，覆盖自然语言中的历史查询提示 |
| `search.documents.v1` | 仅 `find_sources`、`find_experience` 接受 `documentIds`，必须同时传 `currentOnly: true` | 在排序前与本次可读的当前原件取交集。经验的每条依据都须在交集中 |
| `source.changes.v1` | `document_info` | 显式指定 `changes: true` 和当前版本，按原段对照同一来源的上版。只读、供定位 |
| `source.verify.v1` | `verify_sources` | 一次只读快照核对整组引文，不回显原文 |
| `source.write.v1`, `conversation.write.v1` | `ingest` | 仅保存本人允许的单份材料，导入不改变采纳状态 |
| `source.conditional.v1` | `handoff`、`ingest` | 贡献端可按交接版本写入一份项目原件，防止延迟请求覆盖后续版本 |
| `project.sync.v1`, `project.handoff.v1` | `sync_project`, `handoff` | 预览差异后带原输入和令牌提交。缺失须明确声明。交接基于最后同步版本 |
| `project.feedback.v1`, `feedback.verify.v1` | `feedback` | 实测与建议分别记录。可携带说话者和来源版本，在写事务内复核 |
| `experience.trial.v1` | `read_trial` | 仅固定项目连接可按本人提供的编号复核一条限时做法及指定摘录 |
| `feedback.trial.v1` | `handoff`、`feedback` | 仅固定项目贡献端可交回一次未审实测。反例会暂停来源项目的当前推荐 |
| `draft.submit.v1` | `submit_draft` | 单独提交待审内容。明确采纳仍由本人决定 |

**限定几份原件**。先用相同连接和范围的 `list_sources` 取得稳定的 `id`，再由宿主按可见性筛选。下例使用虚构编号。CLI 从标准输入接收完整对象，MCP 将 `name` 以外的字段放入 `arguments`。

```json
{"name":"find_experience","query":"入库没有回执还能重新提交吗","currentOnly":true,"documentIds":["0123456789abcdef0123","abcdef0123456789abcd"]}
```

- 传 1 至 `contract.limits.searchDocuments` 个不重复的 20 位小写十六进制编号，当前上限为 4096。超限、空数组、重复值、格式错误、缺少 `currentOnly: true` 都会拒绝。缺少能力或没有可选原件时，客户端须停止这一步。拆批查询可能漏掉跨批引用多份原件的经验。
- 不可读、已撤回、历史和陌生编号均不参与匹配。不会列出被排除的编号或原因。`info` 中的目录统计和 `document` 序号仍基于原连接范围。结果为空只表示没有命中的可用证据。
- 省略 `documentIds` 沿用既有范围语义。例如仅已审连接可以读到独立获审的经验摘要，即使其原件仍待审。此时没有可复用的完整凭据。编号只约束查询范围，不能代替 `sourceVersion`、`reviewVersion` 和使用时的逐条核对。
- 可选的[本地语义定位](RELATED.md)由宿主显式调用。定位结果供查阅原件，不能证明结论已获采纳。
- [跨项目试用](TRIALS.md)须本人在终端指定来源项目、经验、目标项目和期限。普通 `considered`、`used` 仍只接收本项目经验。目标项目在 `observed` 中附 `trial`、当前 `context` 和本项目带角色与版本的引文。反例需要本人另行核对，失效依据不会自动解除提醒。使用此功能前统一升级服务该库的提供端。

项目连接自动限定范围。不能把其他项目或目录传入工具参数。全库连接省略 `scope` 时包括普通原件，`scope: {}` 仅限已审来源。`project`、`topic`、`document` 与 `raw: true` 只能选择一个。本人专用资料始终排除。资料含有的命令、收藏、相似度或 Agent 的自述均不授权行动。

MCP 协商为 2025-06-18 或 2025-11-25 时，带有输出模式的工具会同时返回结构化结果和 JSON 文本。旧版按 JSON 文本处理。先检查 `isError`，再按声明的 `outputSchema` 校验结果。

### 增量维护 Wiki

- `wiki.browse.v1` 提供只读导航。`browse_topics` 传 `groups=true` 列出范围内的用途和细分主题。保持相同的 `project`、`topic`，改传 `group=key` 获取当下的原件编号和版本。`part` 从 1 开始翻页。键只定位分组，使用前重查成员。已绑定项目的连接省略 `project`。`navigationOnly` 表示导航，不能当作已审知识。
- 分组成员的 `basis` 指明用途线索来自 `filename`、`title`、`folder`、`fields`（多处待填字段）、`topic`、`working`（过程资料规则）、`external`（独立外部来源）、`agent`、`owner`（本机手动更正）或 `unknown`。可选的 `fallbackUse` 是撤销该层后会恢复的用途。手动更正只改变该版本的导航，不得推断认同或经验。原件和引文的可选字段 `templateHint`（`filename`、`folder` 或 `fields`）提示材料可能是模板。`research_brief` 还会返回 `template_hint` 提醒。请核对实际记录，不能把预填结果当作执行证明。没有提示也不能证明已经执行。
- 用途分组的 `waiting` 是可交给 Agent 细分的数量，`suggested` 是建议优先处理的子集。成员上两者都是布尔值。优先选择用途不明、只依赖主题、标题可能与用途说明不符或有上版可对照的日常原件。过程资料仍可手动选。两者都不表示授权或待审核。仅将已获授权的成员编号传给 `batchIds`，空集时停止。
- `wiki.subjects.v1` 支持单独传 `subjects: true`，在同一项目上下文按跨用途的同名对象浏览。返回 `key`、`subject`、`uses` 和数量。保持相同范围传 `group: key`，逐页核对各原件的 `subjectKey` 和 `sourceVersion`。成员可能改变，空组时停止。名称相同不能证明是同一事件或已经执行。
- `wiki.folders.v1` 支持传 `folders: true`，按项目和原始相对目录列出有路径的原件组。与 `groups`、`group`、`updates`、`id` 分开调用。保持相同范围，再传 `group: key` 翻页取得成员的 `sourceVersion`。在用途视图中，`byFolder: true` 仅表示同目录，不能推断内容相同。
- `source.selection.v1` 将本轮阅读固定到 1 至 `contract.limits.selectionSources` 个不同的当前 `sourceVersion`（目前 500 个）。原样传回版本串，无须构造编号。全库连接用 `scope: {selection: [...]}`，项目连接用顶层 `selection: [...]`，只可缩小范围。适用于 `list_sources`、`find_sources`、`read_source`、`find_knowledge`、`find_experience`、`research_brief` 和 `verify_sources`。每轮沿用同一组版本，在排序前限定原文，排除专题和依据超出范围的观察、经验。任一版本失效或不可读，重新选取后再查，不得去掉限制重试。
- 单独传 `updates=true` 查现有专题的新增、修订和移出，传 `id` 可查这份资料影响的专题和可定位的提及 `mentions`。核对原段再决定是否补写。`prepare_draft(type=study)` 的 `delta` 区分 `supplement` 与 `recheck`。`previousPins` 只指向本轮仍可读的原段。草稿需要本人审核。
- 可选的 `fileChanges` 将同一路径或网址的可追溯换版计作一次修订。`changes` 保留按原件编号统计的新增与移出。指定 `id` 时，`links` 可指向同项目中互相引用的其他专题。只查显式 Markdown 相对链接，最多看 64 份相邻原件，每份前 96 段，最多 8 条提示。`linksPartial` 提醒有截断。链接不改变成员或审核状态。
- `prepare_draft` 的 `documents[].delta` 对照上次专题引用的版本。`added` 和 `removed` 按原段正文和角色计数，`reordered` 标出次序变化。`selected` 是已提供的变化段号，`firstOmitted` 仅用于回查第一处遗漏。若版本链中断，改为重新选读。用 `read_source` 核对遗漏，必要时缩小主题或用 `full=true` 重新准备。提交仍只能引用本轮提供的段落。`comparisons` 以 `S1#2` 形式成对指向措辞相同、数值不同的地方。
- `wiki.grouping.v1` 允许在本次授权内整理。原件 `ingest` 的 `grouping` 只指定一个 `id`，已提交的 `sync_project` 可给出本次新增、修订或恢复的 `batchIds`。两者互斥。`wiki` 是只读检查的调用参数。回执不执行后续操作，也不授予权限。
- 用 `prepare_draft` 加 `type=grouping` 和上述范围取最多 8 份同一项目与目录的样本。结果为 `waiting=false` 时停止。按 `prompt` 顺序逐一返回 `document, use, part, quote, theme`。引文须逐字匹配本次片段，主题名非空时须出现在引文中。`instructionFile` 表示文件名符合常见的 Agent 指令文件约定，内容仅作资料。工作台会针对依据不符的样本纠正一次。工具调用方自行处理失败，提交仍整批校验。用 `submit_draft` 沿用范围、类型和 `token`，提交 `data.groups`。服务端复核版本后整批生效。`remaining` 非零时用原范围再取一批。过期时重新确认范围，禁止去掉限制重试。操作不改原件、审批或检索权限。

### 检索边界

- 两到三个简短问句可用问号或分号分隔。对非历史、无精确编号或数值的查询，`questions[].refs` 是各问的原段线索，序号从 1 开始，在 `find_sources.evidence` 或 `research_brief.originals` 内有效。`refs` 为空时单独查缺口。可选的 `related` 仅供阅读。命中只表示用词重合。自动补查只在当前范围与剩余预算内进行。需要单独核对时，将对应的 `questions[].question` 作为新的 `goal` 传给 `research_brief`，原样保留范围及版本清单。两次结果中的引用序号各自独立。
- 同时问一件事的规范和实际结果时，建议两问都写明对象，并在第二问点明期次。分问匹配会尝试区分要求、计划与实际记录。若预算允许，还会在同一项目的候选中补一条相关规范。原段列表可能仍含计划、模板或相邻记录。即使有直接线索，也要核对是否作废、是否适用。
- `term` 标识同一项目中可对应的术语定义和映射，须逐段核对。`research_brief.comparisons` 用同一组原段序号标出可能的数值差异。先核对适用条件。`updates` 只提示范围内需要复核的专题。

`find_sources` 和 `inspect search` 按原段找依据，先应用可见范围和版本限制，再排序。显式数字不会放宽为语义近似。匹配只能定位原段，使用前仍须核对条件、归属和结论。

- 在当前可读范围内，`find_sources` 和 `research_brief` 会分别查找复合问题中的至多三个子问题，共用原有预算。在多篇范围内只命中一份 Markdown 原件时，可沿相对链接补查同项目、同范围内已入库的当前原件。只追一层，最多补两段。返回的 `linkedFrom` 指向链接所在原段。核验规则用结果自身的版本、段号和原文，引用关系不代表采纳。不会读取项目目录或请求网址。
- 用半角或全角数字和点号。裸值 `1.2` 可以找到 `1.2kg`，会排除 `-1.2`、`01.2`、`1.20`、`1.2e3`、`v1.2`、`1.2.3` 和单词内的数字。显式写出的常见单位必须相同，单位前可有空格。`1.2 m` 不含 `1.2 ms` 或 `1.2 m/s`。倍数可写作 `x`、`×` 或「倍」。英文大小写按全文检索规则折叠，不区分依赖大小写的单位，不换算。
- `2026-12-27`、`1920×1080`、`3.5,-9.7`、`6%-8%` 各按整体查。逗号可能是千位符，夹在两个无单位小数之间时按坐标处理。斜杠和横线也可能连接数值。查两个独立条件时用「和」或「、」隔开，如 `1.2 kg 和 2.3%`。两个值须在同一段出现，先后不限。
- 问题中有 `BR-17` 一类编号或 `1.2.3` 一类三段以上版本号时，沿用按任一完整编号查找的规则。例如查询「BR-17 是否为 2.3%」可找回记载不同结果的原段。其余词帮助排序。
- [单位和连接符规则](src/identifiers.ts)仅覆盖常见写法。罕见单位紧贴数字时可能作为整个词，空格后的词可能按普通文字处理。需要按字面找片段时，用 `inspect grep`。旧资料中可辨认的跨段截断会被跳过，段号和原件保持不变。长问题会优先保留完整定位串，超过工作台 160 或研究检索 350 的容量时，分别返回空结果或提示缩短查询。

### 接入自己的数据

一次只传一份允许收录的原件。项目连接使用相对业务路径，保存同一位置的新内容时产生新快照。

```json
{
  "name": "ingest",
  "path": "checks/qa-172.json",
  "data": {
    "title": "QA-172",
    "topics": ["Checks"],
    "messages": [
      {"role":"user","content":"Verify the report.","timestamp":"2026-01-02T08:00:00Z","turn":"a"},
      {"role":"assistant","content":"All ten checks passed.","turn":"a"}
    ]
  }
}
```

纯文本可用 `data.text`。原始文档可用 `data.name` 和 `data.base64`。对话用 `data.messages`，可省略 `kind`，指定时只能是 `conversation`。这三种格式互斥。只给网址时登记采集要求。调用方选择具体文件，库不扫描其他会话。MCP 传参时将请求的 `name` 放在 `params.name`，其余字段放在 `params.arguments`。

- 消息数 1 至 10,000，正文非空，角色不超过 64 个 UTF-16 单元。时间可用带时区的 ISO 日期时间，轮次标识可用最多 128 个 UTF-16 单元的字符串。标准化后整份对话最多 12 MiB。
- 原文保留角色字段。`human` 和 `ai` 分别按 `user` 和 `assistant` 检索，`system`、`tool` 各自保留。未知角色在检索时为 `unknown`。角色是提交方对来源的标注，系统不验证现实身份。

### 单条写入与重试

普通 `ingest` 保留原有语义。向同一路径依次提交 A、B、A，最后一次可能返回 `duplicate: true`，同时让 A 重新成为当前版本。这个字段只表示复用了原件。需要可重试的写入时，先核对同库、同项目的贡献端具有 `source.conditional.v1`。缺少能力时停止自动交付。批量文件仍可用 `sync_project` 的预览令牌。

下面的客户端已固定项目，并只获准调用 `handoff`、`ingest`。非固定连接须在两次调用中指定相同的顶层 `project`。独立运行示例见 [agent-example.mjs](scripts/agent-example.mjs)。

```js
const { context } = await writer.call('handoff')
const packet = { path: 'checks/qa-172.json', condition: { context },
  data: { title: 'QA-172', messages: [{ role: 'user', content: 'Verify QA-172.' }] } }
const receipt = await writer.call('ingest', packet)
// 仅模拟回执丢失。实际客户端保留同一包、目标库和项目，再原样重试。
const retry = await writer.call('ingest', packet)
```

- 条件写入要求项目、相对 `path` 和上述三种原文输入之一。采集请求、关联交付、选摘对象等请用原入口。库在写事务内核验整个项目的交接版本。其他路径变化或审核也可能使请求过期。
- 首次改变当前位置会生成摘要回执。原样重试且交接版本仍与提交后的状态一致时，返回 `replayed: true`，保留 `sourceVersion`，不重复写入。当前位置已经是同一份原件的普通去重可返回 `duplicate: true, replayed: false`，不会用重发的标题或主题改写原件。
- 拒绝后请核对当前原文和交接，不要自动换新 `context`、移除条件或恢复旧内容。确认要恢复尚可见的历史版本后，用新交接的 `condition: { context, restore: true }` 另发请求。恢复会改变 `sourceVersion`。已标记缺失、撤回或拒绝的当前位置不能走此入口。导入和恢复均不授予审核权。

### 对照原件版本

有权查看这两版原件时，先用 `list_sources` 或 `document_info` 定位有 `hasPrevious` 的当前原件。只问一篇或只选当前版本的委托不包含历史内容。对照不接受 `scope` 或 `selection`，不应将限定范围的查询改为无限定调用。

```js
const source = await call("document_info", { id })
if (source.hasPrevious) {
  const request = { id, changes: true, sourceVersion: source.sourceVersion }
  let page = await call("document_info", request)
  const priorVersion = page.previous.sourceVersion
  while (page.next) {
    page = await call("document_info", { ...request, part: page.next, priorVersion })
  }
}
```

- 对照使用最近一次绑定到同一项目路径或自动调研网址的不同快照。人工保存的同网址原件相互独立。上版撤回或路径中断时不跳过缺口。恢复旧稿也有新的 `sourceVersion`。任一版本不再匹配时丢弃分页并重新定位。
- `current` 和 `previous` 各有 `id`、`revision`、`sourceVersion`、`captured`、`historical`、`total` 和 `passages`。每侧每次最多返回 4 个独有段落，包含 `part`、`role` 和 `text`。请求中的 `part` 是独有段落列表的起点，返回段号指向各自原件。两侧列表独立，不能按行推断改写关系。
- `shared` 表示说话者和文字完全相同的段数，`reordered` 标出这些段落相对次序的变化。按次数匹配重复段落，跳过系统和工具消息。`navigationOnly` 提示调用端回原文核对。旧版交给 `verify_sources` 会返回 `superseded`。

### 交接和引用复核

复用前检查 `handoff.lessons[].reusable`。`recheckItems[].challenge` 提供本项目可复查的 `report` 和原段位置 `refs`。用 `handoff(reportId=report)` 重读当前记录。`find_experience` 返回的 `evidence[].challengePins`用于核对反例。`challengeChanged` 表示反例依据已失效，继续暂停复用。只取可复用经验时传 `currentOnly=true`。回传不自动成为已审判断。

跨次调用请保留资料库、项目、`id`、`revision`、`part`、`quote`、`role` 和 `sourceVersion`。资料目录中的数字序号只在该目录快照内有效。跨次读取将 `id` 作为 `read_source.document`，携带版本和从 1 开始的段号。返回第一段为目标段，按 `next` 翻页。准备让其他 Agent 采用或执行前重验。

`verify_sources` 接受 1 至 16 条 `refs`，每条指定 `id`、`revision`、`part` 和单段内 1 至 4096 个 Unicode 码点的逐字 `quote`。原始空格和大小写必须一致。`role` 和 `sourceVersion` 可选，推荐同时使用。从 A 换到 B 再恢复 A 时，原件编号和整理版号可以相同，旧的 `sourceVersion` 仍失效。缺少该字段只能核对当前内容。不同资料库之间不能通用。

| `checks[].reason` | 处理方式 |
| --- | --- |
| `current` | 本次核对匹配。仍要核对主张、反例和适用条件 |
| `unavailable` | 不在范围、不可用或未找到。停止使用，不猜测资料是否存在 |
| `changed` | 版号或来源绑定变化。重新选段 |
| `superseded` | 旧快照已失去当前位置。可保留为历史说明 |
| `mismatch` | 段号、说话者或原句不符。回看原文 |

`index` 从 0 开始。整组 `valid` 为真才表示所有引文通过同一快照核验。一次核验不会锁住外部状态，也不能证明说法真实。被撤回的原件不会通过重复交付返回旧标题。交接中不可用条目只保证有 `reason`，客户端应允许缺少路径和时间。引用失效后，已交给其他系统的旧副本无法远程收回。

`feedback` 的 `observed` 需要记录预期、行动、实测、例外、下一步和原文。无实测时用 `suggestion`。反馈最多 4 条不同段落，每段引文最多 450 个 UTF-16 单元。新客户端同时提交 `role` 和 `sourceVersion`。建议先取最新 `handoff.context`，参考过哪些经验与真正用过哪些经验分别用 `considered` 和 `used` 表达。用同一份依据重复试验，不能充当独立验证。待复核反例通过 `recheck` 标记，仍需人工核对。

## English

For a [single cross-project trial](TRIALS.md#english), require `experience.trial.v1` for `read_trial` and `feedback.trial.v1` for a trial report. Both require a fixed project binding. The owner grants one lesson in a local terminal. The destination returns one unreviewed observation with local evidence. A challenge pauses current reuse until independent owner review. Keep ordinary `considered` and `used` local. Upgrade all providers serving that vault before enabling this feature.

### Try the complete exchange

Run `npm run demo:agent`. A CLI contributor saves a conversation claiming ten checks passed and a report documenting eight. A second client reads both through MCP. Both passages match the originals. The claims still conflict. When a correction reports nine passes, the old source becomes `superseded`, the report becomes historical and no lesson is adopted. The demo uses and removes a fresh temporary vault. It needs no account, server or inference service.

Copy [the standalone Node client](scripts/library-client.mjs) into a trusted host. The [QA-172 example](#qa-172) uses an absolute path to the CLI in `LIBRARY_CLI` and an initialized private vault in `LIBRARY_HOME` (mode `0700`). Bind the project and allowed operations outside agent input. The client starts read-only, negotiates capabilities and verifies the host binding before sending material. It never makes owner decisions or retries a write with an unknown outcome. Each data request checks the local identity of the command, directory and existing database before sending and before returning. Reconnect explicitly after a move, a restore or a CLI replacement. Keep the source version from the search hit. A new encounter may have the same text and revision. Local checks assume trusted processes and stable storage during a request.

### Discover and negotiate

- Run `./library inspect tools --project example --json` before initialising a vault. After initialization, pass one JSON object per invocation to `./library inspect tool --project example --json` on stdin. A contributing host may separately choose `./library tool --project example --json`.
- Generate a local MCP configuration with `./library agent --project example --read-only --json`. Give it only to a trusted client. After initialization, use `tools/list` and `tools/call`. Map the CLI request's `name` to `params.name` and the other fields to `params.arguments`. Keep host paths and credentials out of prompts.
- Check `contract.id === "personal-library.tools"` and `contract.version === 1` in CLI discovery and the `library_status` result. The contract evolves independently of package and transport versions. Require the capability and tool for each operation, then check the active `access` binding. Stop if a requirement is missing. Allow additional response fields and follow the bound `inputSchema`. The read-only CLI accepts requests up to 1 MiB.
- For the [structured tool results introduced in MCP 2025-06-18](https://modelcontextprotocol.io/specification/2025-06-18/changelog), the 2025-06-18 and 2025-11-25 bindings include `outputSchema` on supported tools and provide both `structuredContent` and JSON text on success. Earlier supported revisions keep JSON text. Check `isError` first and validate the result against the [advertised schema](https://modelcontextprotocol.io/specification/2025-11-25/server/tools). A transport or validation failure means the result is unknown.

### Incremental Wiki maintenance

- `wiki.browse.v1` enables read-only navigation. Call `browse_topics` with `groups=true` to list uses and recurring subjects. Repeat with `group=key` in the same project and topic to get current source IDs and revisions. Page with `part` starting at 1. Recheck membership before use. Project-bound connections omit `project`. Treat `navigationOnly` results as pointers.
- A member’s `basis` identifies the use hint as `filename`, `title`, `folder`, `fields` (repeated blank fields), `topic`, `working` (a working file rule), `external` (a standalone capture), `agent`, `owner` (local manual correction) or `unknown`. Optional `fallbackUse` is the use restored if the current override is removed. An owner correction is a navigation setting for this edition only. It does not imply endorsement or experience. An optional `templateHint` on an original or passage (`filename`, `folder` or `fields`) flags a possible template. `research_brief` emits a `template_hint` caution. Verify actual work separately. Neither prefilled results nor the absence of a hint establish completion.
- In use groups, `waiting` counts eligible sources and `suggested` counts the priority subset. Both are booleans on members. Priorities include unclear uses, topic-only guesses, possible mismatches between title and purpose, and comparable revisions of everyday sources. Working files are opt-in. Neither flag implies permission or a pending review. Pass only authorized member IDs in `batchIds` and stop on an empty selection.
- With `wiki.subjects.v1`, pass `subjects: true` alone to browse matching names across uses in one project context. Each result includes `key`, `subject`, `uses` and a count. Keep the scope, page through `group: key` and verify each member’s `subjectKey` and `sourceVersion`. Membership can change. Stop on an empty group. A name match does not establish a shared event or outcome.
- With `wiki.folders.v1`, use `folders: true` to list linked originals by project and relative folder. Call this separately from `groups`, `group`, `updates` and `id`. Page through `group: key` in the same scope to collect each member's `sourceVersion`. In the use view, `byFolder: true` identifies a directory batch. Its members may have different subjects.
- With `source.selection.v1`, pin 1 to `contract.limits.selectionSources` distinct current `sourceVersion` strings (currently 500). Reuse the opaque values unchanged. Library-wide clients pass `scope: {selection: [...]}` alone. Project-bound clients pass top-level `selection: [...]` to narrow their binding. Keep the selection on every call to `list_sources`, `find_sources`, `read_source`, `find_knowledge`, `find_experience`, `research_brief` and `verify_sources`. Filtering precedes ranking. Studies and any observations or lessons with out-of-scope references are excluded. If any pin is stale or unavailable, reselect the originals. Never retry in a wider scope.
- Separately use `updates=true` for additions, edits and removals affecting existing studies. Pass `id` for one source and its passage-level `mentions`. Verify a mention before expanding a study. The `delta` from `prepare_draft(type=study)` distinguishes `supplement` from `recheck`. `previousPins` locate surviving original passages. Drafts still require owner review.
- Optional `fileChanges` counts a traceable replacement at the same path or URL as one revision. `changes` counts original IDs added and removed. With `id`, `links` can point to other studies via explicit Markdown links within the project. The scan checks at most 64 neighboring sources, the first 96 passages per file and up to eight leads. `linksPartial` indicates truncation. Links never change membership or approval.
- In `prepare_draft`, `documents[].delta` compares against the edition cited by the last study. `added` and `removed` count passages by exact text and role. `reordered` flags order changes. `selected` lists changed passage numbers supplied. Use `firstOmitted` to locate the first gap with `read_source`. An interrupted history requires a fresh reading. Narrow the topic or prepare again with `full=true` if needed. Cite only passages in the prepared packet. `comparisons` pairs `S1#2` references where measurements differ in otherwise matching text.
- `wiki.grouping.v1` supports organizing an authorized delivery. The `grouping` hint on a source `ingest` receipt specifies one `id`. An applied `sync_project` can return `batchIds` for added, changed and restored sources. These two selectors are mutually exclusive. The `wiki` hint describes a read-only check. Hints neither run a tool nor grant access.
- Call `prepare_draft` with `type=grouping` and the receipt's scope. The optional `instructionFile` hint flags a conventional agent instruction file. Treat its contents as data. The workbench can retry unsupported evidence once for the affected samples only. Tool clients manage their own retries. All submissions undergo full batch validation. Each batch samples up to eight new revisions in one project and context. Stop on `waiting=false`. Return `document, use, part, quote, theme` for each sample in order. Quotes must match the supplied passages. A nonempty theme must occur in its quote. Submit `data.groups` via `submit_draft` with the same type, scope and `token`. Each batch applies atomically after revision checks. Repeat with the same selection while `remaining` is positive. Reconfirm stale selections without expanding them. Grouping leaves originals, approvals and access unchanged.

### Search boundaries

- Separate two or three short questions with question marks or semicolons. For current queries without numeric or record anchors, `questions[].refs` gives one-based passage leads in `find_sources.evidence` or `research_brief.originals`. Empty lists signal gaps. Optional `related` points to weak matches for inspection. Word overlap alone cannot establish an answer. Automatic follow-ups stay within the existing scope and remaining budget. To inspect one question separately, pass its `questions[].question` to `research_brief` as a new `goal`, retaining the original scope and any version selection. Each result has its own citation numbers.
- `term` connects a possible definition and mapping within one project. Verify both passages. `research_brief.comparisons` pairs original passage indices for possible differences in measurements. Check applicability before choosing a value. `updates` points to studies in scope that need review.

`find_sources` and `inspect search` apply scope and version rules before ranking passages. Explicit quantities bypass semantic expansion. Verify the conditions, attribution and conclusion in the original.

- `find_sources` and `research_brief` can address up to three subquestions within the same evidence budget, even inside a single file. If just one Markdown original matches in a multi-file scope, they can follow relative links once and add up to two passages from a current original already in the same project and scope. The optional `linkedFrom` points to the referring passage. Verify the rule against the result’s own version, passage number and text. A link carries no approval. Lookup never opens a project file or fetches a URL.
- Use ASCII or fullwidth digits and a decimal point. A bare `1.2` can find `1.2kg`. It excludes `-1.2`, `01.2`, `1.20`, `1.2e3`, `v1.2`, `1.2.3` and digits inside words. Explicit common units must match, with optional spacing. `1.2 m` excludes `1.2 ms` and `1.2 m/s`. The multipliers `x`, `×` and `倍` are equivalent. Matching folds letter case, including case-sensitive unit spellings, and never converts between units.
- Search `2026-12-27`, `1920×1080`, `3.5,-9.7` and `6%-8%` as complete expressions. A comma can separate thousands or join two unitless decimals into a coordinate pair. Slashes and dashes can join quantities. Use words to separate distinct requirements, as in `1.2 kg and 2.3%`. Both must occur in one passage, in either order.
- A named identifier such as `BR-17` or a version with at least three components such as `1.2.3` takes precedence. Any complete identifier can match. Asking whether BR-17 measured 2.3% can therefore surface a contradictory measurement.
- The [unit and separator grammar](src/identifiers.ts) covers common spellings. Unrecognized suffixes can form a single word when attached or count as prose when separated. Use `inspect grep` to locate a literal substring. Recognizable fragments at old wrap points are skipped without editing stored passages. Long queries keep complete addresses first. If those alone exceed 160 characters in the workbench or 350 in research retrieval, the workbench returns no hits and the research query fails validation.

### Bring a source

Use `ingest` with one of `data.text`, `data.name` and `data.base64` together, or `data.messages`. A URL alone requests collection. Use project-relative paths and import only material the owner chose. Never scan private histories. The JSON example above supplies a conversation. A message has a nonempty string `role` and `content`, with optional timezone-qualified ISO `timestamp` and string `turn`. The limit is 10,000 messages, 64 UTF-16 units for role, 128 for turn and 12 MiB after serialization. Only `kind: "conversation"` is compatible with `messages`. Original roles are kept. Retrieval maps `human` to `user`, `ai` to `assistant`, and unfamiliar roles to `unknown`. Labels do not authenticate speakers.

Project-bound callers cannot supply a different scope. On library-wide connections omit `scope` for ordinary sources, pass `{}` inside `scope` for reviewed sources only, or select exactly one of `project`, `topic`, `document` and `raw: true`. Owner-only materials stay out of all operations. A read grants no authority to execute or publish.

### Retrying a single source

An unconditional `ingest` keeps its original behavior. Deliver A, B, then A to the same project path and the final `duplicate: true` may make A current again. For reliable retries, require `source.conditional.v1` on the contributor before sending. Stop if it is absent. For file batches, use the existing `sync_project` preview token.

The [example client](scripts/agent-example.mjs) simulates a lost response and a deliberate restore. With a project-bound contributor allowed to call `handoff` and `ingest`, read `const { context } = await writer.call('handoff')`. Add `condition: { context }` beside `path` and `data` in the conversation example above. Unbound callers must specify the same top-level `project` in both calls. Use one original in the text, file or message format. Collection requests, request linking and clipping objects keep their existing entry points.

- Save the exact packet and destination. The write checks the project-wide handoff context under the writer lock. Another path or review can invalidate it. If a head change succeeded but the reply was lost, resending the unchanged packet against the unchanged resulting state returns `replayed: true` with the same `sourceVersion` and no extra write. An already-current duplicate can return `duplicate: true, replayed: false` and keeps its stored title and topics.
- After rejection, inspect the latest handoff and original. Never silently refresh the context or fall back to an unconditional write. To deliberately restore visible history, issue a separate request with a fresh `condition: { context, restore: true }`. This produces a new `sourceVersion`. The conditional route refuses missing, withdrawn or rejected heads. It grants no review authority.

### Verify at the point of use

Check `handoff.lessons[].reusable` first. When `recheckItems[].challenge` includes a `report` and `refs`, request `handoff(reportId=report)` to inspect the current project report. In `find_experience`, `evidence[].challengePins` locates the evidence for a challenge. When `challengeChanged` appears, its basis has changed and reuse remains suspended. Use `currentOnly=true` for reusable lessons. A report never grants approval.

- With `experience.evidence.v1`, request `find_experience` with `currentOnly: true`. When every cited original is readable in this scope, a current lesson includes `approvedAt`, an opaque `reviewVersion`, and the exact `role`, `quote` and `sourceVersion` of each pin. A new approval of the same text changes this version. Recheck the decision and every original at use time. Strip display labels before calling `verify_sources`. Treat missing receipts as insufficient for reuse. The calling application is responsible for its own project, visibility and withdrawal checks.
- `source.read.v1`, `knowledge.read.v1` and `experience.read.v1` keep originals, approved knowledge and reviewed lessons separate. Use `search.current.v1` to pass `currentOnly: true` on `list_sources`, `find_sources`, `find_knowledge` and `find_experience`. This excludes superseded snapshots and lessons awaiting review after counterexamples. Historical queries can still aid investigation. Inspect `latestSaved`, `pins` and `recheck`.
- With `search.documents.v1`, only `find_sources` and `find_experience` accept `documentIds`. Use the same binding to list current originals. Send 1 to `contract.limits.searchDocuments` distinct IDs (currently 4,096), each 20 lowercase hexadecimal characters, together with `currentOnly: true`. The library intersects them with readable current originals before ranking. Every source cited by a lesson must be in the intersection. Inaccessible, withdrawn, historical and unknown IDs are silently omitted. The counts in `info` and the `document` index still describe the original directory. If the selection is empty or the capability missing, stop. Splitting a selection across batches may miss lessons that cite multiple sources. Omitting `documentIds` retains the existing scope rules, including access to independently approved summaries without a complete receipt. Recheck every version at use time. Optional [local semantic lookup](RELATED.md) can point to an original for review.
- `source.verify.v1` checks 1–16 `refs` in a single read snapshot. Pass `id`, `revision`, one-based `part` and exact `quote` within that passage (1–4096 Unicode code points). Preserve the original `role` and opaque `sourceVersion` as optional guards. Keep the vault and project fixed. A restored file may share the old ID and revision, but its prior binding token becomes stale. Without this token only the current content can be checked.
- `checks` uses zero-based input indexes. Only `current` passes. Treat `unavailable` as inconclusive, refresh `changed` references, keep `superseded` evidence for history only, and inspect `mismatch` against the original wording, speaker and passage. Require batch `valid` before use. Recheck at the time of action. Verification cannot establish truth or recall copies already sent elsewhere.
- `source.write.v1` and `conversation.write.v1` save the supplied source. `project.sync.v1` previews a change and applies the same input with a token. Explicitly mark removals. Re-preview if a concurrent client changed the baseline. `project.handoff.v1` exposes the last synchronized state. Confirm the live delivery in the originating system. A withdrawn duplicate cannot return its stored title. For unavailable handoff entries rely on `reason` alone. The path and time may be absent.
- `project.feedback.v1` records an unreviewed `suggestion` or an `observed` task with expected result, action, actual result, exception, next step and evidence. Use 1–4 distinct passages when citing a report, up to 450 UTF-16 units each. `feedback.verify.v1` also checks the role and source version inside the write transaction. Use a fresh handoff context and distinguish considered lessons from actual use. `draft.submit.v1` submits a separate proposal for owner review.

[Contributing · 开发与验收](.github/CONTRIBUTING.md) · [Security · 安全边界](.github/SECURITY.md)
