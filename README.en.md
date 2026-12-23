# Personal Library

[简体中文](README.md) · [MIT](LICENSE)

A local knowledge base for people and agents. Keep the original material, read across topics, and record what happened when you put an idea to work. When you return to a project, you can ask three separate questions. **What did the source say? Which conclusions did we accept? What happened in practice?** Follow each citation back to a version and a passage.

The workbench, CLI and agent tools share a SQLite store and the same review rules. Core features run locally after installing the Node.js dependencies. Models, online accounts and vector indexing are optional. The interface is primarily in Chinese.

## Start with one document

Use Node.js **24.12 or newer**, npm and a POSIX shell. Run these commands from the repository root. The default vault is `vault/`. To choose another location, first set `LIBRARY_HOME` to the absolute path of a new or empty directory owned by your account with mode `0700`.

```sh
npm ci
./library init
printf '%s\n' 'Check the source revision before handoff.' 'The reference is QA-172.' |
  ./library stage - --name handoff.txt --topic 'Project/Handoff' --json
./library workbench --offline --port 4178
```

Open the [local workbench](http://127.0.0.1:4178/), search for `QA-172` and open the original. In the topic Wiki (主题 Wiki), select **Project → Handoff** to reach the same document. The library recognizes repeat imports. Press `Ctrl+C` to stop the server. For a read-only view, stop the workbench first and run `./library desk` on the same port.

| Goal | Where to start |
| --- | --- |
| Save material | Preview and save under 添加资料. Import Markdown, TXT, HTML, DOCX, text PDFs, documents or conversations in JSON, and attributed web excerpts. The workbench accepts up to 12 MiB per file, the CLI up to 32 MiB |
| Study a topic | Find titles, authors, topics or text. Documents can appear in several topics. Use the graph, directory or related readings and open citations at the original passage |
| Review conclusions | Compare drafts, topic studies and observations with their sources before accepting or discarding them. The reading list tracks changes and flags stale studies |
| Reuse experience | Record the situation, action, result and exceptions. Search reviewed lessons separately. Inspect experiments by project and version. Using a strategy requires separate authorization |
| Continue a task | Toggle the assistant with `⌘ J` or `Ctrl J`. Its conversation keeps the chosen scope while you browse. Use 问本文 to switch to an article. Bookmark for later or restore an item from the trash |

The intake is text-oriented. Run OCR on scanned pages first. Keep media projects and spreadsheets in their source system. `--project` and `--path` record a text snapshot and its relative path. The library does not monitor that directory.

## Choose an entry point

- **Read and search locally.** Open the [assistant panel](http://127.0.0.1:4178/?assistant=ask) and use 本机查找 to inspect matching passages. Offline lookup shows evidence without generating an answer. To read new imports before formal review, select a topic, one document or 全部原文 (all originals).
- **Stay in your existing agent conversation.** Any agent with access to the local project can call the CLI below directly, even when the workbench is stopped. From the workbench, choose a scope, enter a question and select 外部 Agent to preview and copy a read-only task into your conversation. It contains the question, scope and lookup instructions. It includes no automatic excerpts or previous turns. Running the lookup gives that agent access to the scoped results.
- **Chat in the workbench.** Configure the optional online assistant below and select 问助手 to ask follow-ups, open citations or prepare drafts for review. Browsing another document keeps the conversation in its original scope.

## How a source becomes evidence

```mermaid
flowchart TB
  H("Person · workbench") --> I["Intake, scope and revision checks"]
  A("External agent · CLI / JSON") --> I
  B("In-app assistant · optional") --> I
  I --> S[("SQLite · originals, versions and drafts")]
  S --> F["Full-text search"]
  S --> N["Wiki · optional vectors"]
  S --> R{"Owner review"}
  F --> E["Cited passages"]
  N --> E
  R -->|Accept| K["Reviewed knowledge"]
  R -->|Accept| L["Reviewed lessons"]
  E --> Q("Scoped results by layer")
  K --> Q
  L --> Q
  Q -.->|Feedback as a draft| S
  classDef surface fill:#181b20,stroke:#818993,color:#ffffff
  classDef record fill:#f4f5f7,stroke:#89929e,color:#1a2028
  classDef check fill:#364152,stroke:#98a6b8,color:#ffffff
  class H,A,B,Q surface
  class S,F,N,E,K,L record
  class I,R check
```

You can read a source immediately. A record with `status=pending` may be a raw import (`reviewState=raw`) or have a draft awaiting review (`reviewState=pending`). Accepting the original alone (`source`) makes its passages available in formal search. Topic studies, observations and lessons each have their own review and withdrawal history. Bookmarks, similarity scores, repeated imports and links never grant approval.

### View Mermaid diagrams in place

In 添加资料, paste a complete diagram starting with `flowchart LR` or select a `.mmd` or `.mermaid` file. In Markdown and chat transcripts, use a fenced `mermaid` block like the one above. In the preview, expand the image, view or copy the code, or download a PNG without saving the document. You can also ask the assistant to draw a flowchart of the steps supported by the cited sources. The original code remains searchable. The image never becomes a second library record.

The browser draws on demand using a local renderer. Flowcharts, sequence diagrams, class diagrams and ER diagrams are supported. Unsupported types, interactive links, configuration directives and syntax errors fall back to source view.

## Agent access

Use the same `LIBRARY_HOME` in another terminal, or stop the workbench. The CLI reads the local vault directly. `inspect tools` returns tool definitions and input schemas. `inspect tool` accepts one JSON request on standard input per invocation.

```sh
./library inspect tools --json
printf '%s' '{"name":"find_sources","scope":{"topic":"Project/Handoff"},"query":"QA-172"}' |
  ./library inspect tool --json
printf '%s' '{"name":"find_sources","scope":{},"query":"QA-172"}' |
  ./library inspect tool --json
./library inspect study 'Project/Handoff' --updates --json
```

On a fresh vault, the first lookup returns source evidence with `id`, `revision`, `part` and `text`. The second uses the formal scope, so `evidence` is empty. Choose one reading scope per call — topic, project, document ID or `{"raw":true}`. To continue reading, call `read_source` with the document ID, revision and passage number.

- Use `find_knowledge` for reviewed conclusions and `find_experience` for reviewed lessons. `./library inspect search 'handoff' --layer both --json` returns separate lists. `./library inspect grep 'QA-172' --json` matches exact text in formal sources only.
- `./library intake --ask 'Find a published handoff checklist' --json` records a collection request. Check `./library inspect requests --json` for progress. An agent can deliver a source with `./library intake FILE --for REQUEST_ID --json` or use `intake -` for JSON.
- The owner reviews items in the workbench or interactively with `./library review`. Read-only tools cannot approve. Check the current revision again after an edit. Run `./library --help` to list commands.

## Optional features

### Local hybrid retrieval

Start with full-text search. To search by meaning, install a separate Python environment with [uv](https://docs.astral.sh/uv/). Setup needs network access. The installer checks sizes and SHA-256 digests against the model manifest. The model files total about 586 MB.

```sh
uv venv --python 3.11 .local/bge
uv pip install --python .local/bge/bin/python -r scripts/requirements.txt
.local/bge/bin/python -I -B scripts/install-model.py
./library doctor --json
./library embed --json
./library inspect status --json
./library inspect clusters --navigation --json
```

`embed` builds one local vector per regular document description and one per topic, and indexes reviewed experience. When a summary is missing, it extracts terms from a few passages spread across the document. Reruns process changes incrementally. Refresh the workbench and press 按语义找 to search by meaning. Suggestions never change filing, permissions or review state. Check the original passage before relying on a match. A related topic can still be irrelevant to your question.

Run `./library embed --passages` explicitly to also index individual passages from formal sources. Use `--lexical` to skip semantic ranking for one query. Full-text and exact search work without a model.

### Online assistant and collection

If needed, install and authenticate the Codex CLI. Set `LIBRARY_MAIN_MODEL` to a model supporting `xhigh` and `LIBRARY_TEXT_MODEL` to one supporting `high`. Stop the current workbench before switching modes on the same port. Drafts still require owner review.

| Command | When a model is used |
| --- | --- |
| `./library workbench --offline` | Local reading, search, review and optional local encoding only |
| `./library workbench --on-demand` | Only when you submit a question, request a draft, start research or explicitly run an incremental review. Opening the page never processes a backlog |
| `./library workbench` | In addition to interactive requests, opening or returning to the workbench can process material through yesterday if the owner enabled daily observations |

The workbench stays offline if either model is unset. On-demand mode leaves the saved daily observation setting intact.

For a dedicated read-only Codex session in a terminal, set `LIBRARY_MAIN_MODEL` and run `./library codex`. An existing agent can call `inspect` directly.

Online answers and synthesis may send selected excerpts to a model provider. Public research uses a separately confirmed search query. `./library x` can use a configured twitter-cli or public sources, subject to authentication and availability. Check the sharing scope and permissions first.

## Local data and checks

- Designed for a single trusted local account. Servers listen on `127.0.0.1` only. Projects and topics limit retrieval but do not isolate multiple users. On macOS, local write commands also use an operating system sandbox.
- `./library stage FILE.md --reading-only` keeps Markdown or TXT in an owner-only area excluded from models, vectors, studies and decisions. Explicit owner promotion is required to start ordinary intake.
- Stop the server and copy the entire vault directory for a backup. Originals and history may remain in the trash or backups. Keep vaults, models, local settings and credentials out of Git. This source distribution excludes personal material, design documents, experiment reports and runtime data.
- `npm run check` type-checks the code. `npm test` uses disposable vaults and simulated vectors to check intake, retrieval, scope boundaries, read-only handoff, Mermaid diagrams and incremental indexing. No external account is required.

The source code is distributed under the [MIT License](LICENSE). External models, dependencies and imported material retain their own licenses.
