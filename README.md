# Agentic Personal Library

[English](README.en.md) · [MIT](LICENSE)

一个人和 Agent 共用的本地知识库。保存原文，按主题阅读，记录做过的尝试和结果。下次接手项目时，可以分别查清**原文说了什么、哪些判断已经采纳、实际做过什么**。每条依据都能回到对应的资料版本和段落。

你可以让正在使用的 Agent 通过 CLI 或本机 MCP 操作知识库。Agent、模型和推理档位由你在接入端选择，知识库不指定默认值。知识库负责保存资料、检索依据、管理版本和审核。工作台共用同一份 SQLite 数据，安装依赖后即可独立运行。工作台和只读页都支持简体中文和英文。

[接入契约与示例](INTERFACES.md) · [开发与验收](.github/CONTRIBUTING.md) · [安全边界](.github/SECURITY.md)

要把一条做法试用到另一个项目，可以在终端运行 `LIBRARY_LANG=zh node scripts/trial-example.mjs`。演练使用临时库。本人只分享选中的做法和引文，目标项目回传反例后，来源项目暂停推荐并请本人复核。详见[跨项目试用与撤销](TRIALS.md)。

`npm run demo:agent` 用独立临时库演示两个客户端交接。先记录用户要求、助手回答和一份交付报告，再从只读连接回查原文。报告被更正后，旧引文失效，回传保留为历史，个人经验仍待本人判断。无需配置账号。只有本人准许的材料才能换到真实项目。

需要重试的单条写入请先确认贡献端支持 [`source.conditional.v1`](INTERFACES.md#单条写入与重试)。示例演示丢失回执、拒绝旧请求、主动恢复。普通 `ingest` 的 `duplicate: true` 也可能把较旧的内容切回当前版本。

## 从一份资料开始

使用 Node.js **24.12 或更高版本**、npm 和 POSIX shell。首次使用可以先下载源码。

```sh
git clone https://github.com/yxzh0707/agentic-personal-library.git
cd agentic-personal-library
```

在仓库根目录执行以下命令。初始化使用空目录，默认位置是 `vault/`。也可以先设置 `LIBRARY_HOME`，指向当前用户独占的绝对路径，目录权限为 `0700`。

```sh
npm ci
```

```sh
./library init
printf '%s\n' '交接前核对来源版本。' '本次记录的编号是 QA-172。' |
  ./library stage - --name handoff.txt --project example --path notes/handoff.txt --topic '项目/交接' --json
```

这份示例写入项目 `example`，位置是 `notes/handoff.txt`。主题用于分类。现在可以在同一终端直接运行 [QA-172 只读核验](INTERFACES.md#qa-172)，应看到 `{"project":"example","hits":1,"verified":true}`。查不到、结果不唯一或引文失效都会报错。只需接入 Agent 时可以到此为止。

需要图形界面时再启动工作台。

```sh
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

## 选择语言

点侧栏底部、助手标题栏或只读页工具栏的**地球图标**。「界面语言」默认跟随浏览器。中文环境显示简体中文，其他环境显示英文。也可以手动选择后点「应用」。更换界面语言会刷新当前标签页，请先保存未提交的编辑。

「助手回复语言」默认跟随提问。可以中文提问、阅读英文原文，也可以固定使用中文或英文回答。只调整回复语言无需刷新。设置保存在当前浏览器。两种界面共用同一套资料、编号和审核决定。切换语言会保留已有标题、原文、引文、草稿和主题路径的原始语言。

```sh
./library --lang zh --help
./library --lang en search "QA-172"
./library --lang en agent --read-only --json
```

全局选项放在命令之前。`--lang en|zh` 指定 CLI 提示和 MCP 工具说明的语言，优先于 `LIBRARY_LANG` 和终端语言。用 `--reply-lang auto|en|zh` 或 `LIBRARY_REPLY_LANG` 设置 Agent 生成文字的语言。自动模式下，没有问题正文的处理任务沿用当前界面或 CLI 语言。导出的 MCP 配置会保留界面或 CLI 语言，不受接入端的系统语言影响。手动配置时可在服务环境里设置 `LIBRARY_LANG=en` 或 `LIBRARY_LANG=zh`。工具名、权限和已有分类编码保持一致。提交整理稿或用 `--claim` 检索时，「决策」也可写作 `decision`。

## 连续阅读原文

打开[阅读流](http://127.0.0.1:4178/#feed)。按收录时间从新到旧浏览，切到「主题」筛选资料，或从「调研」按查证问题连读一组来源。「资料库」保留原来的目录和原文对照。桌面按 `J` 或 `K` 浏览下一篇或上一篇。

- **读原文**。短文直接显示，长文点「展开原文」。点标题进入页内专注阅读，返回后接着看。对话保留发言人。右栏提供原文目录、相关资料和已采纳的内容，窄屏点「随文研读」。
- **提出问题**。点「问这篇」，或选中一段正文后点「问选段」。助手限定在当前原件，选段与位置会先放进可编辑的输入框。提交前可以修改或放弃。离线时使用本地查找。滚动阅读不调用模型。
- **留给自己**。用时钟加入「稍后读」，用书签收藏，点笔形图标给这份原件留一条可编辑的本机笔记。笔记与原文索引、助手上下文和审批分开。删除原件前有确认，可以从回收站恢复。「仅供本人阅读」的原件只在专用范围内查阅。

## 管理过程资料和错分

打开[资料库](http://127.0.0.1:4178/#library) > **按项目与任务浏览**。新导入的项目原件会按主主题分组。只有宽泛主题时，目录名能补充频道、期数或任务。同一文件的旧快照保留在历史里。阅读流默认收起明确的工作日志、同一任务的重复副本和同名文件较早的版本目录。用「过程」找底稿，「全部」查看历史。搜索仍能找到原文。

- **本地整理**随目录更新，无需模型。点原件标题下的「整理位置」，可以改浏览分组、放入日常或收为过程资料。原件、主题、项目链接和审批保持不变。当前窗口可撤销上一批操作。
- **AI 质检**由你启动。在清单中取消勾选例外项，再把所选资料的标题、主题、未审摘要片段和原文选段交给接入的 Agent。一次最多选 48 份，每批最多 8 份，按项目分开。勾选对照后，每批可带一份同主题、同项目的旧原文。模型调用的费用和隐私边界由接入端决定。
- **疑点**集中列出缺引文、疑似错分、内容单薄、草稿出错或可能冲突等情况。点类别可按批处理，每批最多 200 份。核对分组和理由后，可以取消勾选例外项，批量应用其余建议。冲突和重复需要两边的可定位原句。程序校验引文和版本，抽查无法证明全文正确。中途停止保留完成的批次。已检查的版本会跳过，换版后旧提示失效。
- **采纳**仍由本人决定。普通原文直接可读可用。质检不删文件，不批准草稿，不将建议送入已审知识。折叠只减少浏览噪声，不释放磁盘空间。

<details>
<summary>可选的本地分组规则和 Agent 接口</summary>

可在资料库目录的 `atlas.json` 中合并以下示例。`id` 和 `include` 引用已有项目，`path` 指原主题。规则只按字面匹配。若已有 `projects` 数组，向其中添加项目即可。

```json
{
  "projects": [{
    "id": "journal",
    "label": "Field journal",
    "include": ["references"],
    "branches": [
      {
        "path": "Production",
        "label": "Editions",
        "replaceLeaf": ["Ideas"],
        "tasks": {"Writing": ["script", "outline"], "Editing": ["rough-cut", "edit-plan"]},
        "working": ["/Scratch/", "/Drafts/"],
        "retain": ["/Delivery/", "retrospective"]
      },
      {"path": "Examples", "label": "References"}
    ]
  }]
}
```

例如，主主题 `Production/Issue 4/Ideas` 下的 `script.md` 显示在 `Field journal / Editions / Issue 4 / Writing`。`replaceLeaf` 限定要细分的末级主题，`tasks` 按文件名依次匹配。`retain` 的保留规则优先于 `working`。这些规则保存在本机。

Agent 可在指定项目内用 `list_sources` 的 `query` 查 `shelf`，`working` 标出过程资料。用 `prepare_draft` 加 `type=audit` 取一批样本，显式传 `full=true` 可带同主题对照。按返回格式用 `submit_draft` 交回 `data.findings` 和原 `token`，保留相同筛选条件。用 `review_queue` 加 `type=audit` 查看建议。仅查询时使用 `./library inspect tool --json`。只读连接不能提交结果。

</details>

## 让 Wiki 跟着项目更新

同一批投进「视频制作」的资料，可能包含频道定位、Agent 配置、学习模板和十几个选题。保留项目名和相对路径（如 `channels/Alpha/EP1/`），不用提前分好每个主题。

1. 打开[主题 Wiki](http://127.0.0.1:4178/#wiki)，点一个主题，按项目、目录和「用途」缩小范围。在图谱中点「看用途图」，再点一种用途，查看共同对象或标明「目录」的文件组。点「收起过程资料」可保留日常资料。窗口重新获得焦点时，空闲的 Wiki 会核对本地版本并刷新变动。本机按标题、文件名和目录给出线索。相同范围和用途内出现两份内容不同、对象同名的原件，才显示细分主题。换版、移走或撤回后重新计算。
2. 在知识助手输入「整理 Wiki」，或点「整理增量」。可只选待细分的原件，也能排除过程资料。从当前主题整理时，助手会沿用可见的筛选结果。确认后，接入的 Agent 只收到所选版本的标题、用途提示和每份最多三段节选，每段最多 320 字。一次最多选择 192 份，每批最多 8 份，项目和目录分开。点原件里的「分组依据」看原段，点「恢复本地分组」可撤销。
3. 输入「检查 Wiki」或查看[有变动的专题](http://127.0.0.1:4178/#study?updates)。旧依据仍有效时可对照上版。原段变动或依据缺失时先复核。可以沿用读者的问题重新研读原文，回答本身不会变成证据。

分组是找资料的线索。它不改源文件、原主题、审批状态或检索权限。导入不会自动把全文发送给模型。专题和经验需要本人采纳才能作为已审结论使用。

## 选一个顺手的入口

- **自己查阅**。打开[知识助手](http://127.0.0.1:4178/?assistant=ask)，输入问题，点**查依据**。问题留在输入框里，原文、已审知识、已审经验分栏展示。点段号回到原文。此操作在本机完成，不会发送问题给生成模型或启动公开搜索。默认可查全部普通原文。可以限定主题、项目或单篇，也可以主动切换到「仅已审」。
- **继续用当前 Agent 对话**。只要它能访问本机项目，就可以直接用下面的 CLI，无需启动网页或第二个 Agent。在工作台也可以选好范围、输入问题，点「外部 Agent」预览并复制只读任务，粘贴到现有会话。任务只携带问题、范围和查阅步骤，不自动附上原文或历史对话。对方执行查询时会读到选定范围的资料。
- **直接在工作台对话**。按文末说明接入自己的 Agent 后，使用「问助手」连续追问、打开引用、准备待审草稿。浏览别的资料不会自动改变提问范围。

## 一份原件如何成为可用的依据

```mermaid
flowchart TB
  H("人 · 本机工作台") --> I["资料入口 · 范围与版本校验"]
  A("外部 Agent · MCP / CLI") --> I
  H -.->|按需委托| B("你选择的 Agent")
  B -->|结构化结果| I
  I --> S[("SQLite · 原件、版本与草稿")]
  S --> D["阅读流 · 原文与调研合集"]
  S --> P["自动分组 · 可选 AI 质检"]
  P -.->|浏览顺序| D
  S --> F["按范围与版本检索 · FTS5"]
  S --> N["主题 Wiki · 可选向量"]
  S --> R{"本人审阅草稿"}
  F --> E["原件与引用段落"]
  N --> E
  R -->|采纳| K["已审知识"]
  R -->|采纳| L["已审经验"]
  E --> Q("查依据 · research_brief")
  K --> Q
  L --> Q
  Q --> V["核对原段、重复来源、反例和缺口"]
  Q -.->|回传| T["任务反馈 · 未审记录"]
  T -->|有原始依据的实测经验草稿| R
  classDef surface fill:#181b20,stroke:#818993,color:#ffffff
  classDef record fill:#f4f5f7,stroke:#89929e,color:#1a2028
  classDef check fill:#364152,stroke:#98a6b8,color:#ffffff
  class H,A,B,Q surface
  class S,D,F,N,E,K,L,T,V,P record
  class I,R check
```

普通原件入库即可检索、引用、对照和总结。`status=pending` 不影响原文可读性。`reviewState=raw` 表示只有原件，`reviewState=pending` 表示另有整理稿待审。本人选择「仅核对原文」后，`source` 会进入「仅已审」的来源范围，整理稿仍未采纳。仅供本人查阅的材料不进入助手上下文。专题、观察和经验有各自的审核与撤回记录。收藏、相似度、导入次数和引用关系都不能代替审核。

### 代码如何分工

| 变化 | 由谁处理 |
| --- | --- |
| 文件新增、改动、移走或还原 | [同步](src/sync.ts)预览差异，[存储](src/storage.ts)在事务中写入，[来源版本](src/projects.ts)按项目路径或自动采集的网址确定当前稿 |
| 分组和质检 | [整理视图](src/filing.ts)收起过程文件，[Wiki 分组](src/clusters.ts)按项目和用途组织原件，[质量检查](src/audit.ts)约束样本、核对逐字引用并绑定版本。 |
| 找出相关原段 | [全文检索](src/lexical.ts)先限定范围再选候选段落。[专题索引](src/study-index.ts)维护成员和版本关系，[Wiki](src/wiki.ts)呈现这些关系 |
| 决定本次交给人或 Agent 看什么 | [依据](src/evidence.ts)定位原文，[分层结果](src/brief.ts)控制篇幅、展开引用、标记缺口。[工具定义](src/tool-contract.ts)同时用于公布能力与核对入参 |
| 其他会话刚刚写入 | [只读缓存](src/read-model.ts)按 SQLite 连接、数据库变化和查询参数复用目录。事务内重新读取，确认时再检查相关版本 |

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
printf '%s' '{"name":"browse_topics","topic":"项目","groups":true}' | ./library inspect tool --json
./library inspect study --updates --json
./library inspect study '项目/交接' --updates --json
```

`ingest` 和已提交的 `sync_project` 可返回 `grouping` 与 `wiki`。前者限定本批原件，后者指向受影响专题的只读检查。按[接口约定](INTERFACES.md)在原授权范围内调用。`inspect study --updates` 列出有变化的已有专题，带路径则看该专题的当前来源。`--prepare` 优先给新增和修订的原文留出篇幅，保留旧引文供核对。需要全文时用 `--prepare --full`，超出预算先缩小主题。

在持续增长的专题里，使用 `./library inspect study 主题 --sources 编号1,编号2 --json` 逐份核对。每次可列 1 至 32 个不同的原件编号。只返回当前专题中可读原件的版本、状态和完整段落。未匹配数量记为 `missing`，不返回其他专题内容或提案令牌。所选原件仍受全文预算约束。

在刚初始化的库中，第一条查询应返回带有 `id`、`revision`、`part` 和 `text` 的原文依据。第二条显式传 `scope: {}`，只看已核对来源，此时 `evidence` 为空。省略 `scope` 默认查普通原文。主题、项目、文档 ID 和 `{"raw":true}` 是互斥的研读范围。`read_source` 可凭 ID、版本和段号继续读。

如果宿主只允许使用选中的几篇，先确认连接具备 [`search.documents.v1`](INTERFACES.md)。给 `find_sources` 或 `find_experience` 同时传入 `currentOnly: true` 和 `documentIds`。库在排序前取交集，经验的所有原件都要在选中范围内。没有可用编号或连接缺少能力时，停止这次检索。用户还可以显式使用[本地语义定位](RELATED.md)查找相关原件。使用前仍须核对原段和版本。

- `find_knowledge` 查询已审知识，`find_experience` 单独查询已审经验。`./library inspect search '交接' --layer both --json` 并列返回两层结果。`./library inspect grep 'QA-172' --json` 按子串匹配普通原文。两条命令都可以加 `--approved` 限定已核对来源。
- 查数值时用 `./library inspect search '1.2 kg' --json`。它能找到 `1.2kg`，排除 `1.20 kg`、`1.2 g` 和 `1.2.3`。只查 `1.2` 会保留带常见单位的完整数值。多个数值、版本号及含混写法见[检索边界](INTERFACES.md#检索边界)。
- `./library intake --ask '查找公开的交接检查清单' --json` 只登记采集要求。`./library inspect requests --json` 查看进度。Agent 可用 `./library intake 文件 --for 采集编号 --json` 交付原件，或用 `intake -` 传入 JSON。
- `./library review` 在本人终端审阅。也可以在工作台逐项处理。只读工具没有批准动作。修改后需用新版本重新核对。运行 `./library --help` 查看其余命令。

## 从一个问题开始调研

打开「知识助手 → 领域调研」，写下希望解决的具体问题。归类可留空。试着问“交接时两份记录说法不同，该查哪份、该请谁复核？”

1. 先点「仅查看库内依据」。原文、已审判断与已审经验分开返回，可以直接核对段落。这一步不调用生成模型或公开搜索。其他 Agent 也可以读取同一份材料清单。

   ```sh
   printf '%s' '{"name":"research_brief","budget":1800,"scope":{"topic":"项目/交接"},"goal":"交接时如何核对 QA-172 的版本？"}' |
     ./library inspect tool --json
   ```

   这里的 `budget` 限制三层证据的正文字符数，范围 420–21,000，默认 8,700。它不含标题、元数据和提示词，也不估算模型 token。先看 `checks`，再决定要不要展开原文。

   | 结果 | 应该怎样使用 |
   | --- | --- |
   | `originals`、`knowledge`、`experience` | 分清来源说法、已采纳的解释和已审经验。新建库的例子只会有原文，`source_only` 是正常结果 |
   | `coverage.includedPins` 小于 `coverage.pinned` | `missing_pins` 表示部分引用未包含在本轮正文中。按 `pins` 的 `id`、`revision`、`part` 调用 `read_source`，把 `id` 传给 `document` |
   | `copies`、`history` 或 `counterexample` | 核对同源内容、版本和任务反例。`sourceGroups` 合并同文件或同网址的来源，无法证明相互独立 |
   | `no_original`、`missing_anchors` 或 `partial` | 可能缺原文、编号或数值无法核对，或仅覆盖部分材料。先缩小范围或补证，保留不确定性 |

2. 开启按需助手后，点「生成调研计划」。接入的 Agent 会收到目标和有限的库内片段，提出 1 到 5 个分析问题、查清条件和已有出处。可以修改、增删问题，关闭单项联网，或选「只用库内资料」。资料、审核或范围变化后需重新拟定。
3. 核对即将公开的检索题，移除内部名称和隐私。确认后，联网步骤只收到公开问题、查证方向、渠道和先前公开发现。每轮围绕一个问题，可以多次检索，最多选 3 个来源。上限默认 3 轮，可设为 1 到 5 轮。查库与综合不占轮次。前两个独立问题可选择并行，各占一轮。剩余轮次只追查具体缺口。
4. 先读整体解释，再核对每项结论、应用条件、反例和练习。界面标出本次取用的原文和段数。大主题通常只抽读部分内容。只有已打开、带署名且原话匹配的网页选摘能作为回答依据。原话匹配仍需结合上下文判断。若综合失败，可只重新整理已有依据。

### 调研结束后，资料去了哪里

工作台在确认计划时默认勾选「收录原文并生成阅读合集」。点击报告中的「阅读本次资料」，或在[调研合集](http://127.0.0.1:4178/#feed?tab=research)按原理、案例、比较、反例和核验条件回看原件。只查库内时，合集引用已经存在的资料。取消勾选可只做一次性调研。单独生成计划和只读工具 `research_brief` 均不会收录资料。

| 取得的内容 | 保存方式 |
| --- | --- |
| 公开页面中能核对到引文的正文 | 保存可提取的文字、出处与查阅日期，原文可以直接检索。网页图片、动态区块或附件可能不在其中 |
| 只有署名、来源和匹配的原句 | 存成明确标注的网页选摘。单独保存时也可以先点「核对并保存选摘」 |
| 无法核对、限制留存或只有搜索结果 | 可用链接单列为调研线索，不计入原件数 |
| 已有来源或新版本 | 同范围、同一来源的相同内容复用原件。内容变化保留新旧版本。历史合集仍指向当次阅读的版本 |

报告保留在临时会话中。长期复用的归纳需从原件整理成草稿，再由本人采纳。完成查证后若综合失败，已核实的原件仍可留在合集，重试综合无需再次搜索。停止未完成的调研不会触发收录。旧调研不会被追溯抓取。

## 让 Agent 接手一项工作

**在工作台操作**。打开知识助手，点输入框边的「＋」或把一份文档拖进来。可先写问题，再核对原件、来源和说话者。确认后自动切到该原文，问题仍需手动发送。点回答上的引文可以直接读到对应段落。离线时能查原文和已审内容。要连续问答或生成整理稿，请按下文启用按需模式。

**在自己的 Agent 里使用**。能运行本机命令的 Agent 可直接调用 `./library inspect tool --json` 查询，或用 `./library tool --json` 执行获准的操作。使用支持本机标准输入输出的 MCP 客户端时，先生成配置，再交给自己的客户端。生成配置不会启动 Agent、占用端口或修改全局设置。

```sh
./library agent --read-only --json
./library agent --project demo --json
./library agent --owner --json
./library tools --json
printf '%s' '{"name":"rehearse_feedback"}' | ./library inspect tool --json
```

- 普通连接可查阅、交付、同步和提交草稿。`--project demo` 把这条连接固定在项目内，不提供全库管理。只读连接没有写操作。`--owner` 仅限本人使用，客户端支持交互确认时才能逐项请求采纳、撤回、恢复或修改设置。拒绝、超时或客户端不支持时均不执行，可回工作台审阅。策略授权凭据不交给模型。
- 也可以在「外部 Agent」中复制配置。客户端实际启动 `./library mcp`。配置含本机路径，只粘贴到受信任的客户端。项目范围限定这条连接能调用的知识库工具，宿主程序仍拥有自己的系统权限。
- `./library tools --json` 查看操作和参数。`./library tool --json` 从标准输入接收一条带 `name` 的请求。只查阅时使用 `./library inspect tools --json` 和 `./library inspect tool --json`。只有网址时，`ingest` 登记采集要求。取得正文后再交付。已配置的 X 采集可通过工作台或 `./library x` 主动发起。
- 如果希望从终端启动自己的交互客户端，可将 `LIBRARY_AGENT_SESSION` 设为启动程序的绝对路径。运行 `./library agent --read-only` 时，程序继承终端，从环境变量 `LIBRARY_MCP_CONFIG` 读取本次连接配置。这和工作台的任务接入互相独立。

| 工作 | 操作与结果 |
| --- | --- |
| 了解现状 | `library_status` 查看范围，`handoff` 列出当前文件、缺失项、已审经验和未审回传，`document_info` 查看版本和段号 |
| 查证与整理 | `browse_topics` 找主题，`find_sources` 和 `read_source` 核对原文，`find_knowledge`、`find_experience` 分别查判断和经验。`prepare_draft`、`submit_draft` 生成待审项 |
| 查阅与管理 | `list_requests`、`review_queue`、`list_collection` 和 `list_principles` 查看任务、草稿、收藏与原则。`request_decision` 交给本人确认 |
| 研究与复核 | `research_brief` 取库内依据与主题变动。`find_experiments`、`experiment_handoff` 和 `append_experiments` 分别查找、交接和追加实验。研究结果不授予执行权限 |

### 先查上次做了什么

在「知识助手 → 项目工具」选择项目，展开「收起的原件」即可按目录回看。直接回传只统计通过反馈工具提交的记录，按文件导入的日志仍在原件中。二者都可以留作工作记录，不要求提炼。

Agent 用 `handoff` 无筛选地查看项目。若有 `workFiles`，其中的 `count` 是收起的当前文件数，`total` 是目录数。取 `items` 里的 `shelf`，在同一项目用作 `list_sources` 或 `find_sources` 的 `query`。可用完整路径，或只写末两级，如 `Shift 4/Work logs`。同名路径先列目录再选完整路径。结果是原文预览，最多 8 段，按需用 `read_source` 核对原话。上次同步的文件不能证明工作今天仍在继续。

### 需要时只审一条经验

普通原件可随时查阅。一次回传可以只留作项目记录，无需全部提炼或清空待审列表。在[知识助手的审经验面板](http://127.0.0.1:4178/?assistant=lessons)选择范围，或在对话里输入 `审经验 交接`。用空格隔开多个关键词。此操作在本机筛选，不调用模型，也不会将草稿送入对话。按共同引用的原件版本分组，优先显示标题、适用条件或建议符合关键词的草稿。每次只看一条，可展开原段、跳过整组或暂不决定。批准仅作用于该条。已换版的依据单列，原文和旧稿仍可回看。

外部 Agent 仅在受托审核时调用 `review_queue`，传 `{"type":"experience","focus":true,"query":"交接"}`。可用 `project`、`topic`、`document` 限定，`next` 与 `nextGroup` 是下一次的 `part`，`held` 统计换版草稿。看过不等于采纳，日常问答仍用 `find_experience` 查已审经验。

### 增量更新与回传

选择「项目工具 → 同步资料」比较指定文件。要从专用目录按需同步，可用 `./library agent --project demo --folder /absolute/path/to/docs --json` 生成连接配置。告诉助手“先比较目录和上次的资料，只列变化”。`sync_project` 预览指定的 `files` 或已绑定目录的 `fromFolder: true`。确认后原样提交参数与 `token`。清单变化就重新预览。部分提交只更新选中的位置，缺失项保留历史且不回退到旧版。不会持续监听或修改源目录。浏览器每批最多 18 MiB。目录同步最多 500 份，合计 48 MiB，单份 12 MiB。

1. 先交接目标、当前版本和已审经验。选定项目后，可以问“目前客户登记怎么做？”或“对比现在和上一版”。问“QA-317 有什么反馈？”时，助手会先从当前有效的回传中查找，再选取相关记录。`handoff` 的 `query` 可找结果和引文，`task` 按任务名筛选并保留历史。
2. 仅在明确要求下回传。`feedback` 的 `suggestion` 只写建议。`observed` 记录预期、动作、实测结果、例外、下次建议及原文版本和引句。区分看过的经验 `considered` 与实际采用的 `used`。支持或挑战旧经验要有新的原始依据。
3. 有推广价值时，用 `submit_draft` 的 `type: feedback` 提交待审经验。本人采纳后，下一次交接才会列为经验。反例会提示复核。原件换版后须核对依据。
4. 暂无真实任务时，在「项目工具」点「演练反馈闭环」。独立内存库用两份文件演练回退、回传、模拟审核、再用和撤回。演练只验证流程，不写入当前资料库，也不能证明业务效果。

恢复相同内容会重新指向旧原件。先前的判断仍需核对。若预览后相关依据换版，确认时会要求重新审阅，其他项目的更新不影响本次确认。

可选开启「每日观察」。同步项目需逐个选择。系统按日期、项目和主题取增量，抽取原段，允许跳过没有新信息的批次。同一文件的新旧对比必须同时引用两版。产出先进入待审，采纳后才会作为知识检索。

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

### 工作台接入已有 Agent（可选）

在现有 Agent 会话里用 CLI 或 MCP 时，跳过本节。要在浏览器里直接提问，请为工作台指定一个**本机任务程序**。它负责调用你选择的 Agent，并把结果按任务格式交回。普通聊天命令需要用适配器转换输入和输出。

```sh
# 将路径替换为你信任的可执行适配器，停止同端口的旧服务后运行
LIBRARY_AGENT="/absolute/path/to/adapter" ./library workbench --on-demand
```

更换 Agent 时，换成另一个兼容程序的路径并重启工作台即可。模型和推理档位在该程序中设置或沿用它的默认值。无需改动代码或重新导入资料。

| 如何启动 | 何时交给 Agent 处理 |
| --- | --- |
| 未配置任务程序，或使用 `--offline` | 只做本机阅读、检索和审阅，可用已安装的本地编码器 |
| 已配置，使用 `--on-demand` | 主动发起问答、调研、整理或观察时 |
| 已配置，运行 `./library workbench` | 除主动请求外，本人已开启的每日观察会在首次打开或返回工作台时处理截至昨天的增量 |

<details>
<summary>给接入开发者的输入输出约定</summary>

可选的本机设置保存在仓库外的 `$XDG_CONFIG_HOME/agentic-personal-library/connection`，未设置 `XDG_CONFIG_HOME` 时使用 `~/.config/agentic-personal-library/connection`。按行写入三个绝对路径，依次为仓库根目录（在根目录执行 `pwd -P` 获取）、任务程序、可选的终端启动程序。不使用的程序留空。仅在仓库路径匹配、使用默认 `vault/` 且未指定上述两个环境变量时读取。文件仅供本人读写。指定 `LIBRARY_AGENT=` 可临时停用这份设置。

每个任务在独立临时目录中启动一次程序。路径必须是绝对路径，程序从标准输入读取一行 UTF-8 JSON。字段如下。

| 字段 | 含义 |
| --- | --- |
| `version` | 协议版本，当前为 `1` |
| `task` | 问答 `answer`、整理 `organize`、质检 `audit`、观察 `reflect`、专题 `study`、调研计划 `outline`、公开搜索 `web`、综合 `report`、截图识别 `identify` 或公开原帖查找 `discover` |
| `prompt`、`schema` | 任务说明与已选材料，以及返回数据应满足的 JSON Schema |
| `web` | 只有 `web` 和 `discover` 两类任务可以使用公开搜索。由接入程序执行此约束 |
| `images` | 仅截图识别时包含临时图片路径，其余为空数组 |

标准输出按行返回 JSON，最后一行是 `{"type":"result","data":{...}}`，其中 `data` 满足请求中的 `schema`。完成后以 0 退出。日志写入标准错误。以下是一份问答案例，引用编号只能取自任务给出的证据。

```json
{"type":"result","data":{"paragraphs":[{"text":"交接前需要核对来源版本。","refs":[1]}],"calls":[],"action":"none","instruction":""}}
```

公开检索可先输出 `{"type":"search","query":"...","results":[{"url":"...","title":"...","opened":true,"snippet":"..."}]}`。这些记录应来自搜索工具，只有实际打开的页面才能标记 `opened`。仅有搜索结果时保留线索。见[任务定义](src/agent-model.ts)、[接入代码](src/agent-bridge.ts)和[独立测试](test/agent-bridge.test.ts)。

CLI 的 `organize`、`synthesize` 和图片任务也使用同一接口。适配器自行管理登录、执行方式和运行参数。工作台只传入基本进程环境和该次任务。临时目录不限制程序的系统权限，请仅运行你信任的程序，并限制其读写和联网范围。

</details>

发给 Agent 的内容可能包含问题、近期对话和所选资料片段。公开调研另行确认检索题。引用核对可能再次请求已打开的公开网页，不带登录凭据。`./library x` 可使用已配置的 twitter-cli 或公开来源。不要将本机连接配置、凭据或资料提交到仓库。

## 本地数据与验证

- 适用于受信任的单个本机账户。服务仅绑定 `127.0.0.1`。项目和主题用于限定查询范围，不提供多用户隔离。macOS 的本地写入命令额外使用系统沙箱。
- `./library stage 文件.md --reading-only` 将 Markdown 或 TXT 放入仅供本人阅读的独立区域。它们不会进入模型、向量索引、专题和决策。只有本人明确升格后才进入普通资料流程。
- 备份前先停服务并复制整个资料目录。原件和版本历史可能保留在回收站或备份中。请勿提交资料库、模型、个人配置或凭据。源码仓库不包含个人资料、设计文档、实验报告或运行数据。
- 已安装 Chrome 或 Playwright Chromium 时，可选运行 `node --test test/language.browser.ts`。它会在临时库里验证桌面和手机布局、中英文切换、长列表定位、分层查证、原文回查与审核。
- `npm run check` 进行类型检查。`npm test` 在临时库验证导入、回查、范围隔离、MCP 接入、增量同步、反馈复用、Mermaid 图表与增量索引，使用模拟向量，无需外部账号。

源码采用 [MIT 许可证](LICENSE)。外部模型、依赖和导入内容各自适用其原有许可。
