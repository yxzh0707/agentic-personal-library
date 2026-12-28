# 找可能相关的原文 / Find a related source

有时只记得当时是在讨论什么，原话和今天的问法几乎没有共同词。普通检索无果后，可以针对当前项目里本人选定的一组原段，显式请求一次按意思查找。一次最多得到一个**待核对的位置**。同一主题下的访谈安排并不能说明报酬是多少。任何数值、结论和引用仍须回查原文。

This is an optional local locator for paraphrases after a keyword miss. A candidate only points to one original passage. A conversation about meeting schedules may have no information about expenses. Reopen the current source before using any claim. The locator never supplies an answer, review decision, memory or grant.

例如，问的是下游浮标每月校准几次，找到的原段却只说上游每月校准三次。即使主题、单位和动作都吻合，下游的次数仍然未知。人可以点开线索，逐项核对具体对象、数值、负责人、适用条件和版本。缺哪一项就指出缺口。不要自动选择这段作为依据，也不要把相似度当成事实成立的概率。

Suppose a question asks how often a downstream buoy is calibrated. A passage about three monthly calibrations of an upstream buoy leaves that value unknown. Let the person open the suggestion and check the subject, value, responsible party, conditions and revision. Leave missing attributes unknown. Never select a suggestion as evidence automatically or interpret a similarity score as the probability that a claim is true.

## 本地运行 / Run locally

普通检索、CLI、MCP 与导入不依赖这个脚本。使用 [安装说明](README.md#本地混合检索) 准备 Python 环境和通过校验的本地 BGE-M3。此路径只需要前面三条安装命令，**不需要运行 `embed`**。没有模型时保持关闭。脚本不会下载模型、重建索引或持久化问句与向量。

The trusted launcher supplies an absolute directory for **one initialized work vault** through `LIBRARY_HOME` and a project on the command line. It must validate project access before invoking this optional standalone program. No default directory, writes, model download or background indexing. Install only the environment and model if needed. The vault needs no stored embeddings. The shell command is run from this repository after installing dependencies.

```sh
LIBRARY_HOME="$WORK_VAULT" node scripts/related-source.ts --project editorial < request.json
```

`request.json` 是一条紧凑 JSON，用 `JSON.stringify` 按当前键顺序生成。下例为格式示意。用当前项目 `list_sources` 提供的真实原件 ID、修订号及从 1 开始的段号替换。程序不会从请求正文接受项目、程序、文件名、提示词模板或数据库路径。

Use UTF-8 JSON exactly as produced by `JSON.stringify`. Resolve the sample locators from `list_sources` in the bound project. Reject duplicate keys. A trailing newline is permitted.

```json
{"protocol":"related-source/1","query":"这次审片应该核对哪些画面？","refs":[{"id":"11111111111111111111","revision":1,"part":1},{"id":"22222222222222222222","revision":2,"part":4}]}
```

| 字段 / Field | 规则 / Rule |
| --- | --- |
| `query` | 1–180 UTF-16 units. NFKC guard requires ≥4 Han or ≥3 English words and excludes digits, compound codes and filenames. Use ordinary lookup for exact words, numbers and identifiers. |
| `refs` | 2–96 distinct ID and part pairs, one project. Each ID has 20 lowercase hex characters. Revision and part are positive safe integers. Total input ≤16,384 bytes. |
| 原段 / Sources | Current accessible originals only. At most 800 UTF-16 units per passage and 48,000 total. A missing, private, stale, superseded or unauthorized reference fails the entire request before encoding. No silent trimming. |
| `status` | `keyword` for a structured or short question. `none` for no sufficiently distinct candidate. `candidate` carries one `pin` with `id`, `revision`, `part` and the current `sourceVersion`. Every successful response echoes `protocol`. |
| 失败 / Error | Nonzero exit with no result. No retry under a different identity. A model failure or a change during scoring invalidates the request. |

Only the supplied originals and the question enter one offline CPU batch. The two fixed exploratory cutoffs (top cosine ≥0.62 and lead over the second passage ≥0.08) apply to the pinned BGE-M3 int8 encoder. They do not estimate correctness. There is no threshold transfer to another model. Nearby passages from a single document can cause abstention. Selection changes affect ranking. Compare only within the selected batch.

调用方须在输出后重新校验项目、收录范围和版本，单独展示“可能相关”，由人主动打开，再通过 `read_source` 与 `verify_sources` 核验。不得把线索自动插入任务、建议或已审经验。测试用 `node --test test/related-source.test.ts`，使用临时库与模拟向量，覆盖越界、换版、没有模型调用的编号、低分和并列、推理期间撤回以及只读启动。
