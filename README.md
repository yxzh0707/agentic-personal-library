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

- **自己查阅**。打开[知识助手](http://127.0.0.1:4178/?assistant=ask)，用「本机查找」定位原文并查看引用。离线时会列出依据，不会生成回答。刚入库的原文尚未获准正式引用，选择对应主题、单篇或「全部原文」即可研读。
- **继续用当前 Agent 对话**。只要它能访问本机项目，就可以直接用下面的 CLI，无需启动网页或第二个 Agent。在工作台也可以选好范围、输入问题，点「外部 Agent」预览并复制只读任务，粘贴到现有会话。任务只携带问题、范围和查阅步骤，不自动附上原文或历史对话。对方执行查询时会读到选定范围的资料。
- **直接在工作台对话**。配置文末的可选在线助手后，使用「问助手」连续追问、打开引用、准备待审草稿。浏览别的资料不会自动改变提问范围。

## 一份原件如何成为可用的依据

```mermaid
flowchart TB
  H("人 · 本机工作台") --> I["资料入口 · 范围与版本校验"]
  A("外部 Agent · CLI / JSON") --> I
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
  Q -.->|执行反馈进入草稿| S
  classDef surface fill:#181b20,stroke:#818993,color:#ffffff
  classDef record fill:#f4f5f7,stroke:#89929e,color:#1a2028
  classDef check fill:#364152,stroke:#98a6b8,color:#ffffff
  class H,A,B,Q surface
  class S,F,N,E,K,L record
  class I,R check
```

原件入库后即可阅读。`pending` 表示尚未正式采纳，可用 `reviewState` 区分只有原件的 `raw` 和已有整理稿的 `pending`。只收录原文时，`source` 允许正式查询原段。专题、观察和经验有各自的审核与撤回记录。收藏、相似度、导入次数和引用关系都不能代替审核。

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

在刚初始化的库中，第一条查询应返回带有 `id`、`revision`、`part` 和 `text` 的原文依据。第二条查询只看正式来源，此时 `evidence` 为空。主题、项目、文档 ID 和 `{"raw":true}` 是互斥的研读范围。`read_source` 可凭 ID、版本和段号继续读。

- `find_knowledge` 查询已审知识，`find_experience` 单独查询已审经验。`./library inspect search '交接' --layer both --json` 并列返回两层结果。`./library inspect grep 'QA-172' --json` 只精确匹配正式原文。
- `./library intake --ask '查找公开的交接检查清单' --json` 只登记采集要求。`./library inspect requests --json` 查看进度。Agent 可用 `./library intake 文件 --for 采集编号 --json` 交付原件，或用 `intake -` 传入 JSON。
- `./library review` 在本人终端审阅。也可以在工作台逐项处理。只读工具没有批准动作。修改后需用新版本重新核对。运行 `./library --help` 查看其余命令。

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

在线问答和整理可能会将所选资料片段交给模型服务。公开检索使用单独确认的检索题。`./library x` 可选用已配置的 twitter-cli 或公开来源，受登录状态与原文可见性影响。请先核对授权和发送范围。

## 本地数据与验证

- 适用于受信任的单个本机账户。服务仅绑定 `127.0.0.1`。项目和主题用于限定查询范围，不提供多用户隔离。macOS 的本地写入命令额外使用系统沙箱。
- `./library stage 文件.md --reading-only` 将 Markdown 或 TXT 放入仅供本人阅读的独立区域。它们不会进入模型、向量索引、专题和决策。只有本人明确升格后才进入普通资料流程。
- 备份前先停服务并复制整个资料目录。原件和版本历史可能保留在回收站或备份中。请勿提交资料库、模型、个人配置或凭据。源码仓库不包含个人资料、设计文档、实验报告或运行数据。
- `npm run check` 进行类型检查。`npm test` 在临时库验证导入、回查、范围隔离、只读任务交接、Mermaid 图表与增量索引，使用模拟向量，无需外部账号。

源码采用 [MIT 许可证](LICENSE)。外部模型、依赖和导入内容各自适用其原有许可。
