# Personal Library

[English](README.en.md) · [MIT](LICENSE)

一个人和 Agent 共用的本地知识库。保存原文，按主题阅读，记录做过的尝试和结果。下次接手项目时，可以分别查清**原文说了什么、哪些判断已经采纳、实际做过什么**。每条依据都能回到对应的资料版本和段落。

工作台、命令行和 Agent 工具共用一套 SQLite 存储与审核规则。安装 Node.js 依赖后就能独立运行。模型、向量检索和在线账号都可选。界面以中文为主。

## 从一份资料开始

使用 Node.js **24.12 或更高版本**、npm 和 POSIX shell。请在仓库根目录执行。初始化使用空目录，默认位置是 `vault/`。也可以先设置 `LIBRARY_HOME`，指向当前用户独占的绝对路径，目录权限为 `0700`。

```sh
npm ci
./library init
printf '%s\n' '交接前核对来源版本。' '本次记录的编号是 QA-172。' |
  ./library stage - --name handoff.txt --topic '项目/交接' --json
./library workbench --offline --port 4178
```

打开 [本机工作台](http://127.0.0.1:4178/)，搜索 `QA-172`，点开结果核对原文。在「主题 Wiki」里选择「项目 → 交接」可以从主题回到同一份原件。重复导入相同内容会识别已有记录。按 `Ctrl+C` 停止服务。只需查阅时，停掉工作台后用 `./library desk` 在同一端口启动只读界面。

| 想做的事 | 从哪里开始 |
| --- | --- |
| 保存原件 | 「添加资料」预览后保存。支持 Markdown、TXT、HTML、DOCX、文字型 PDF、文档或对话 JSON。网页可保留链接和选摘。工作台单文件上限为 12 MiB，CLI 为 32 MiB |
| 研读和核实 | 搜索标题、作者、主题或正文。主题可以交叉。展开图谱、目录或「关联」查看资料，引用直接定位原段 |
| 形成判断 | 查看单篇整理、专题和观察的草稿，对照原文后采纳或放弃。新材料会更新阅读目录，过期的综合会标出变动 |
| 复用经验 | 记录情境、动作、结果与例外。审核后的经验单独检索。实验可按项目和版本回查，策略的使用另需授权 |
| 继续工作 | `⌘ J` 或 `Ctrl J` 展开知识助手。浏览文章时原会话保留原来的范围，点「问本文」才切换。收藏用于找回，删除后可从回收站恢复 |

纯图片、视频工程和表格不属于通用文本入口。扫描件请先做 OCR，项目资料可只保存有来源的文字快照。`--project` 与 `--path` 记录项目和相对位置，不会持续读取源目录。

## 选一个顺手的入口

- **自己查阅**。打开[知识助手](http://127.0.0.1:4178/?assistant=ask)，用「本机查找」定位原文并查看引用。离线时会列出依据，不会生成回答。默认可查全部普通原文。可以限定主题、项目或单篇，也可以主动切换到「仅已审」。
- **继续用当前 Agent 对话**。只要它能访问本机项目，就可以直接用下面的 CLI，无需启动网页或第二个 Agent。在工作台也可以选好范围、输入问题，点「外部 Agent」预览并复制只读任务，粘贴到现有会话。任务只携带问题、范围和查阅步骤，不自动附上原文或历史对话。对方执行查询时会读到选定范围的资料。
- **直接在工作台对话**。配置文末的可选在线助手后，使用「问助手」连续追问、打开引用、准备待审草稿。浏览别的资料不会自动改变提问范围。

## 一份原件如何成为可用的依据

```mermaid
flowchart TB
  H("人 · 本机工作台") --> I["资料入口 · 范围与版本校验"]
  A("外部 Agent · MCP / CLI") --> I
  B("内置助手 · 可选") --> I
  I --> S[("SQLite · 原件、版本与草稿")]
  S --> F["原文检索"]
  S --> N["主题 Wiki · 可选向量"]
  S --> R{"本人审阅草稿"}
  F --> E["原件与引用段落"]
  N --> E
  R -->|采纳| K["已审知识"]
  R -->|采纳| L["已审经验"]
  E --> Q("按范围查询 · 分层返回")
  K --> Q
  L --> Q
  Q -.->|回传| T["任务反馈 · 未审记录"]
  T -->|有原始依据的实测经验草稿| R
  classDef surface fill:#181b20,stroke:#818993,color:#ffffff
  classDef record fill:#f4f5f7,stroke:#89929e,color:#1a2028
  classDef check fill:#364152,stroke:#98a6b8,color:#ffffff
  class H,A,B,Q surface
  class S,F,N,E,K,L,T record
  class I,R check
```

普通原件入库即可检索、引用、对照和总结。`status=pending` 不影响原文可读性。`reviewState=raw` 表示只有原件，`reviewState=pending` 表示另有整理稿待审。本人选择「仅核对原文」后，`source` 会进入「仅已审」的来源范围，整理稿仍未采纳。仅供本人查阅的材料不进入助手上下文。专题、观察和经验有各自的审核与撤回记录。收藏、相似度、导入次数和引用关系都不能代替审核。

### 在原文中查看 Mermaid 图

点击「添加资料」，粘贴以 `flowchart LR` 开头的完整图表代码，或选择 `.mmd`、`.mermaid` 文件。在 Markdown 和对话里用标为 `mermaid` 的代码块，格式可参照上图的源码。预览时就能放大、切换源码、复制和下载 PNG，无需先入库。问助手时也可以明确要求把有依据的步骤画成流程图。阅读时仍可检索原始代码，图像不会成为第二份资料。

图表由本机浏览器按需绘制，无需在线服务。常用流程图、时序图、类图和实体关系图均可显示。轻量版不支持的图表、带交互链接或配置的图表，以及语法错误的内容都保留源码供核对。

## Agent 如何查资料

保留同一 `LIBRARY_HOME`。在另一个终端运行，或先停止工作台。CLI 直接访问本机资料库。`inspect tools` 给出可调用工具及参数，`inspect tool` 每次从标准输入接收一条 JSON 请求。

```sh
./library inspect tools --json
printf '%s' '{"name":"find_sources","scope":{"topic":"项目/交接"},"query":"QA-172"}' |
  ./library inspect tool --json
printf '%s' '{"name":"find_sources","scope":{},"query":"QA-172"}' |
  ./library inspect tool --json
./library inspect study '项目/交接' --updates --json
```

在刚初始化的库中，第一条查询应返回带有 `id`、`revision`、`part` 和 `text` 的原文依据。第二条显式传 `scope: {}`，只看已核对来源，此时 `evidence` 为空。省略 `scope` 默认查普通原文。主题、项目、文档 ID 和 `{"raw":true}` 是互斥的研读范围。`read_source` 可凭 ID、版本和段号继续读。

- `find_knowledge` 查询已审知识，`find_experience` 单独查询已审经验。`./library inspect search '交接' --layer both --json` 并列返回两层结果。`./library inspect grep 'QA-172' --json` 精确匹配普通原文。两条命令都可以加 `--approved` 限定已核对来源。
- `./library intake --ask '查找公开的交接检查清单' --json` 只登记采集要求。`./library inspect requests --json` 查看进度。Agent 可用 `./library intake 文件 --for 采集编号 --json` 交付原件，或用 `intake -` 传入 JSON。
- `./library review` 在本人终端审阅。也可以在工作台逐项处理。只读工具没有批准动作。修改后需用新版本重新核对。运行 `./library --help` 查看其余命令。

## 从一个问题开始调研

打开「知识助手 → 领域调研」，写下希望解决的具体问题。归类可留空。试着问“交接时两份记录说法不同，该查哪份、该请谁复核？”

1. 先点「仅查看库内依据」。原文、已审判断与已审经验分开返回，可以直接核对段落。这一步不调用生成模型或公开搜索。其他 Agent 也可以读取同一份材料清单。

   ```sh
   printf '%s' '{"name":"research_brief","scope":{"topic":"项目/交接"},"goal":"交接时如何核对 QA-172 的版本？"}' |
     ./library inspect tool --json
   ```

2. 开启按需助手后，点「生成调研计划」。主模型会收到目标和有限的库内片段，提出 1 到 5 个分析问题、查清条件和已有出处。可以修改、增删问题，关闭单项联网，或选「只用库内资料」。资料、审核或范围变化后需重新拟定。
3. 核对即将公开的检索题，移除内部名称和隐私。确认后，联网步骤只收到公开问题、查证方向、渠道和先前公开发现。每轮围绕一个问题，可以多次检索，最多选 3 个来源。上限默认 3 轮，可设为 1 到 5 轮。查库与综合不占轮次。前两个独立问题可选择并行，各占一轮。剩余轮次只追查具体缺口。
4. 先读整体解释，再核对每项结论、应用条件、反例和练习。界面标出本次取用的原文和段数。大主题通常只抽读部分内容。只有已打开、带署名且原话匹配的网页选摘能作为回答依据。原话匹配仍需结合上下文判断。若综合失败，可只重新整理已有依据。

调研报告是临时讨论稿。网页全文不会随调研自动保存。「核对并保存选摘」会把所确认的原话和出处单独收作原件。需要长期使用时，再从原件整理专题草稿并交给本人审核。项目主题和调研优先使用最近一次保存的原件。要查看历史快照，请从项目版本记录打开。

## 让 Agent 接手一项工作

**在工作台操作**。打开知识助手，点输入框边的「＋」或把一份文档拖进来。可先写问题，再核对原件、来源和说话者。确认后自动切到该原文，问题仍需手动发送。点回答上的引文可以直接读到对应段落。离线时能查原文和已审内容。要连续问答或生成整理稿，请按下文启用按需模式。

**在自己的客户端操作**。初始化资料库后，已登录 Codex CLI 的用户可以用第一条命令打开独立对话。其余命令是不同的接入选项。连接通过本机标准输入输出通信，无需额外端口，也不修改全局配置。

```sh
./library agent --project demo
./library agent --read-only
./library agent --owner
./library agent --project demo --json
./library tools --json
printf '%s' '{"name":"rehearse_feedback"}' | ./library inspect tool --json
```

- 普通连接可查阅、交付、同步和提交草稿。`--project demo` 把这条连接固定在项目内，不提供全库管理。只读连接没有写操作。`--owner` 仅限本人使用，客户端支持交互确认时才能逐项请求采纳、撤回、恢复或修改设置。拒绝、超时或客户端不支持时均不执行，可回工作台审阅。策略授权凭据不交给模型。
- 其他本机 MCP 客户端用 `--json` 生成配置，或在助手「外部 Agent」里复制。客户端实际启动 `./library mcp`。配置含本机路径，只粘贴到受信任的客户端设置。项目范围约束这条连接的工具调用，无法限制宿主本身的文件权限。当前版本不读取其他 Agent 的会话和私有记忆。
- `./library tools --json` 查看操作和参数。`./library tool --json` 从标准输入接收一条带 `name` 的请求。只查阅时使用 `./library inspect tools --json` 和 `./library inspect tool --json`。只有网址时，`ingest` 登记采集要求。取得正文后再交付。已配置的 X 采集可通过工作台或 `./library x` 主动发起。

| 工作 | 操作与结果 |
| --- | --- |
| 了解现状 | `library_status` 查看范围，`handoff` 列出当前文件、缺失项、已审经验和未审回传，`document_info` 查看版本和段号 |
| 查证与整理 | `browse_topics` 找主题，`find_sources` 和 `read_source` 核对原文，`find_knowledge`、`find_experience` 分别查判断和经验。`prepare_draft`、`submit_draft` 生成待审项 |
| 查阅与管理 | `list_requests`、`review_queue`、`list_collection` 和 `list_principles` 查看任务、草稿、收藏与原则。`request_decision` 交给本人确认 |
| 研究与复核 | `research_brief` 取库内依据与主题变动。`find_experiments`、`experiment_handoff` 和 `append_experiments` 分别查找、交接和追加实验。研究结果不授予执行权限 |

### 增量更新与回传

选择「项目工具 → 同步资料」比较指定文件。要从专用目录按需同步，可用 `./library agent --project demo --folder /absolute/path/to/docs`。告诉助手“先比较目录和上次的资料，只列变化”。`sync_project` 预览指定的 `files` 或已绑定目录的 `fromFolder: true`。确认后原样提交参数与 `token`。清单变化就重新预览。部分提交只更新选中的位置，缺失项保留历史且不回退到旧版。不会持续监听或修改源目录。浏览器每批最多 18 MiB。目录同步最多 500 份，合计 48 MiB，单份 12 MiB。

1. 先交接目标、当前版本和已审经验。选定项目后，可以问“目前客户登记怎么做？”或“对比现在和上一版”。问“QA-317 有什么反馈？”时，助手会先从当前有效的回传中查找，再选取相关记录。`handoff` 的 `query` 可找结果和引文，`task` 按任务名筛选并保留历史。
2. 仅在明确要求下回传。`feedback` 的 `suggestion` 只写建议。`observed` 记录预期、动作、实测结果、例外、下次建议及原文版本和引句。区分看过的经验 `considered` 与实际采用的 `used`。支持或挑战旧经验要有新的原始依据。
3. 有推广价值时，用 `submit_draft` 的 `type: feedback` 提交待审经验。本人采纳后，下一次交接才会列为经验。反例会提示复核。原件换版后须核对依据。
4. 暂无真实任务时，在「项目工具」点「演练反馈闭环」。独立内存库用两份文件演练回退、回传、模拟审核、再用和撤回。演练只验证流程，不写入当前资料库，也不能证明业务效果。

## 可选能力

### 本地混合检索

先试全文检索。需要按含义查找时，可用 [uv](https://docs.astral.sh/uv/) 准备独立环境，以下安装步骤会联网。模型文件约 586 MB，下载后按仓库清单校验大小和 SHA-256。

```sh
uv venv --python 3.11 .local/bge
uv pip install --python .local/bge/bin/python -r scripts/requirements.txt
.local/bge/bin/python -I -B scripts/install-model.py
./library doctor --json
./library embed --json
./library inspect status --json
./library inspect clusters --navigation --json
```

`embed` 在本地为每份普通资料生成一个短描述向量，为每个主题生成一个导航向量，并索引已审经验。没有摘要时，从少量分散段落提取关键词。再次执行只处理变化，工作台刷新后可点「按语义找」。候选关联仅供探索，不改变原始归类、权限或审批状态。命中后仍要读原文，语义相近也可能答非所问。

需要逐段向量时显式运行 `./library embed --passages`，范围限正式来源。`--lexical` 可关闭单次查询的语义检索。未安装模型时仍可用全文和精确检索。

### 在线助手与采集

按需安装并登录 Codex CLI，设置 `LIBRARY_MAIN_MODEL` 和 `LIBRARY_TEXT_MODEL`，分别使用支持 `xhigh` 的主模型和支持 `high` 的资料处理模型。在同一端口切换模式前先停止原来的工作台。整理结果仍需本人审核。

| 启动命令 | 模型何时参与 |
| --- | --- |
| `./library workbench --offline` | 只用本机阅读、检索、审阅和可选的本地编码器 |
| `./library workbench --on-demand` | 主动提交问答、资料整理、调研或增量处理时才调用模型。打开工作台不会自动处理积压资料 |
| `./library workbench` | 除主动请求外，若本人已启用每日观察，在首次打开或返回工作台时还会处理截至昨天的增量 |

未配置两个模型时，工作台保持离线。按需模式不会修改每日观察的长期设置。

只想在终端使用独立的 Codex 只读会话时，配置 `LIBRARY_MAIN_MODEL` 后运行 `./library codex` 即可。已有 Agent 可以直接调用 `inspect`。

在线问答和整理可能会将所选资料片段交给模型服务。公开检索使用单独确认的检索题。选摘核对可能会再次请求检索工具已打开的公开网页，不携带登录凭证。`./library x` 可选用已配置的 twitter-cli 或公开来源，受登录状态与原文可见性影响。请先核对授权和发送范围。

## 本地数据与验证

- 适用于受信任的单个本机账户。服务仅绑定 `127.0.0.1`。项目和主题用于限定查询范围，不提供多用户隔离。macOS 的本地写入命令额外使用系统沙箱。
- `./library stage 文件.md --reading-only` 将 Markdown 或 TXT 放入仅供本人阅读的独立区域。它们不会进入模型、向量索引、专题和决策。只有本人明确升格后才进入普通资料流程。
- 备份前先停服务并复制整个资料目录。原件和版本历史可能保留在回收站或备份中。请勿提交资料库、模型、个人配置或凭据。源码仓库不包含个人资料、设计文档、实验报告或运行数据。
- `npm run check` 进行类型检查。`npm test` 在临时库验证导入、回查、范围隔离、MCP 接入、增量同步、反馈复用、Mermaid 图表与增量索引，使用模拟向量，无需外部账号。

源码采用 [MIT 许可证](LICENSE)。外部模型、依赖和导入内容各自适用其原有许可。
