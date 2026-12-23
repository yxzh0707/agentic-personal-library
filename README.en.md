# Agentic Personal Library

[简体中文](README.md) · [MIT](LICENSE)

A local knowledge base for people and agents. Keep the original material, read across topics, and record what happened when you put an idea to work. When you return to a project, you can ask three separate questions. **What did the source say? Which conclusions did we accept? What happened in practice?** Follow each citation back to a version and a passage.

The workbench, CLI and agent tools share a SQLite store and the same review rules. Core features run locally after installing the Node.js dependencies. Models, online accounts and vector indexing are optional. The interface is primarily in Chinese.

## Start with one document

Use Node.js **24.12 or newer**, npm and a POSIX shell. To get a fresh copy, run the following commands.

```sh
git clone https://github.com/yxzh0707/agentic-personal-library.git
cd agentic-personal-library
```

Run the remaining commands from the repository root. The default vault is `vault/`. To choose another location, first set `LIBRARY_HOME` to the absolute path of a new or empty directory owned by your account with mode `0700`.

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

## Read originals in one stream

The [reading feed](http://127.0.0.1:4178/#feed) opens on recent additions. Filter by topic (主题), browse a research collection (调研), or open the reading queue (稍后读). The directory and side-by-side reader remain under 资料库. On desktop, press `J` or `K` for the next or previous item.

- **Read.** Short posts appear in full. Expand long documents inline or select a title for focused reading. Going back restores your place. Conversations retain their speakers. The reading panel shows section links, related sources and accepted material. On narrow screens use 随文研读.
- **Ask.** Choose 问这篇 to scope the assistant to the source. Select text and use 问选段 to prepare an editable question with a passage reference. Sending is a separate action. Offline mode uses local lookup. Scrolling does not run a model.
- **Keep a place.** Use the clock to read later, the bookmark to save a favorite, and the pen to keep one editable local note per source. Notes stay out of search, agent context and review. Removal requires confirmation and items can be restored from the trash. Owner-only documents stay outside the feed.

## Choose an entry point

- **Read and search locally.** Open the [assistant panel](http://127.0.0.1:4178/?assistant=ask) and use 本机查找 to inspect matching passages. Offline lookup shows evidence without generating an answer. Ordinary imports are available by default. Narrow the scope to a topic, project, document or reviewed sources.
- **Stay in your existing agent conversation.** Any agent with access to the local project can call the CLI below directly, even when the workbench is stopped. From the workbench, choose a scope, enter a question and select 外部 Agent to preview and copy a read-only task into your conversation. It contains the question, scope and lookup instructions. It includes no automatic excerpts or previous turns. Running the lookup gives that agent access to the scoped results.
- **Chat in the workbench.** Configure the optional online assistant below and select 问助手 to ask follow-ups, open citations or prepare drafts for review. Browsing another document keeps the conversation in its original scope.

## How a source becomes evidence

```mermaid
flowchart TB
  H("Person · workbench") --> I["Intake, scope and revision checks"]
  A("External agent · MCP / CLI") --> I
  B("In-app assistant · optional") --> I
  I --> S[("SQLite · originals, versions and drafts")]
  S --> D["Reading feed and research collections"]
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
  Q -.->|Report| T["Unreviewed task feedback"]
  T -->|Draft from a documented outcome| R
  classDef surface fill:#181b20,stroke:#818993,color:#ffffff
  classDef record fill:#f4f5f7,stroke:#89929e,color:#1a2028
  classDef check fill:#364152,stroke:#98a6b8,color:#ffffff
  class H,A,B,Q surface
  class S,D,F,N,E,K,L,T record
  class I,R check
```

Ordinary imports can be searched, cited, compared and summarized immediately. A record with `status=pending` may be a raw import (`reviewState=raw`) or have a draft awaiting review (`reviewState=pending`). Marking the source as checked (`source`) also includes it in the reviewed-only filter. Its draft remains unapproved. Owner-only reading material stays out of assistant context. Topic studies, observations and lessons each have their own review and withdrawal history. Bookmarks, similarity scores, repeated imports and links never grant approval.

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

On a fresh vault, the first lookup returns source evidence with `id`, `revision`, `part` and `text`. The second explicitly passes `scope: {}` to request reviewed sources only, so `evidence` is empty. Omitting `scope` includes ordinary originals by default. Choose one reading scope per call — topic, project, document ID or `{"raw":true}`. To continue reading, call `read_source` with the document ID, revision and passage number.

- Use `find_knowledge` for reviewed conclusions and `find_experience` for reviewed lessons. `./library inspect search 'handoff' --layer both --json` returns separate lists. `./library inspect grep 'QA-172' --json` matches exact text in ordinary sources. Both commands support `--approved` to restrict the source layer to reviewed records.
- `./library intake --ask 'Find a published handoff checklist' --json` records a collection request. Check `./library inspect requests --json` for progress. An agent can deliver a source with `./library intake FILE --for REQUEST_ID --json` or use `intake -` for JSON.
- The owner reviews items in the workbench or interactively with `./library review`. Read-only tools cannot approve. Check the current revision again after an edit. Run `./library --help` to list commands.

## Research a question

Open 知识助手 → 领域调研 and give the assistant a goal. You can leave the topic blank. Try asking how to resolve conflicting handoff records and who should sign off.

1. Choose 仅查看库内依据 to inspect source passages, approved conclusions and reviewed lessons separately. This step uses no generative model or public search. A connected agent can request the same read-only brief.

   ```sh
   printf '%s' '{"name":"research_brief","scope":{"topic":"Project/Handoff"},"goal":"How do I verify the version of QA-172 at handoff?"}' |
     ./library inspect tool --json
   ```

2. With the on-demand assistant enabled, choose 生成调研计划. The primary model sees the goal and a bounded set of excerpts. It proposes one to five questions with verification criteria and references. Edit, add or remove questions, disable individual searches, or choose 只用库内资料 to skip public search. Refresh the plan after source, review or scope changes.
3. Remove private details from the public queries before confirming them. Search workers receive only these queries, research directions, channel preferences and earlier public findings. A round investigates one public question, may run several searches and selects up to three sources. The default cap is three rounds, adjustable from one to five. Local lookup and synthesis use no rounds. You can run the first two independent questions in parallel. Each consumes one round. Remaining rounds follow specific gaps.
4. Check the overview, findings, application, limits and exercise. The panel reports how many originals and passages were sampled. Large topics may be only partially covered. Web evidence requires an opened page, attribution and a matching quote. Check context before drawing conclusions. If synthesis fails, retry with the collected evidence alone.

### Where the sources go

When you confirm a workbench plan, 收录原文并生成阅读合集 is checked by default. Use 阅读本次资料 in the report or visit [research collections](http://127.0.0.1:4178/#feed?tab=research). Related originals are ordered by foundations, cases, comparisons, counterexamples and checks. A local-only study links to existing originals. Uncheck the option for a one-off investigation. Preparing a plan or calling the read-only `research_brief` tool never saves sources.

| What the verifier obtained | Result |
| --- | --- |
| Public article text containing the quotation | The extracted text, source and access date become searchable. Images, dynamic sections and attachments may be absent |
| An attributed, matching quote from an opened page | A clearly marked web excerpt. You can also confirm individual excerpts manually |
| A search hit, retention restriction or unverified source | Eligible links remain leads, excluded from the source count |
| A known or changed source | Matching content at the same source within the same scope reuses the original. Changes retain prior versions. Older collections point to the version read at the time |

The report stays in the temporary session. Prepare a draft from the originals for the owner to review before reusing conclusions. If synthesis fails after verification, captured originals can still be read and synthesis can be retried without a new search. Stopping an unfinished investigation skips capture. Past investigations are never fetched retroactively.

## Working through an agent

**In the workbench**, use the plus button next to the assistant composer or drop a document into the conversation. You can write your question first. Check the source, speaker and preview, then save it. The assistant selects the new source and keeps your question unsent. Open a citation to jump to the passage. Offline mode supports lookup. Enable on-demand mode below for follow-up questions and drafting.

**In a local client**, initialize the vault first. With Codex CLI installed and signed in, the first command opens a project conversation. The remaining commands show other entry points. The connection uses standard input and output, with no additional port or global configuration change.

```sh
./library agent --project demo
./library agent --read-only
./library agent --owner
./library agent --project demo --json
./library tools --json
printf '%s' '{"name":"rehearse_feedback"}' | ./library inspect tool --json
```

- A regular client can read, deliver documents, sync and propose drafts. `--project demo` limits this connection to a project and hides library-wide management. Read-only mode has no writes. Reserve `--owner` for your own interactive client. Approvals, withdrawals, restores and settings changes require an individual confirmation in a supported client. A decline, timeout or unsupported client leaves the vault unchanged. The workbench remains available for review. Keep strategy credentials out of model inputs.
- For another local MCP client, generate a configuration with `--json` or copy it from 外部 Agent in the assistant. The client starts `./library mcp`. Configuration contains local paths. Paste it only into trusted client settings. A project selection limits tool calls on this connection. It cannot restrict the host's own file access. The library does not collect other agents' private sessions or memories.
- `./library tools --json` lists actions and arguments. `./library tool --json` accepts one request containing `name` on stdin. For read-only access use `./library inspect tools --json` and `./library inspect tool --json`. An `ingest` call with a URL alone queues a request. Deliver the source when you have its text. You can explicitly start configured X collection in the workbench or with `./library x`.

| Task | Actions and results |
| --- | --- |
| Get oriented | `library_status` shows scope. `handoff` separates current files, missing locations, approved lessons and unreviewed reports. `document_info` shows revisions and passage numbers |
| Verify and organize | `browse_topics` navigates topics. Check originals with `find_sources` and `read_source`. Query judgments and lessons separately with `find_knowledge` and `find_experience`. Use `prepare_draft` and `submit_draft` for review |
| Review and manage | `list_requests`, `review_queue`, `list_collection` and `list_principles` expose requests, drafts, bookmarks and principles. `request_decision` asks the owner to decide |
| Research | `research_brief` retrieves local evidence and changes. `find_experiments`, `experiment_handoff` and `append_experiments` find, hand over and append experiments. Research does not authorize execution |

### Incremental updates and task feedback

Choose 项目工具 → 同步资料 to compare selected documents. For a dedicated directory, run `./library agent --project demo --folder /absolute/path/to/docs` and ask the assistant to show changes since the previous sync. `sync_project` previews either selected `files` or the bound folder with `fromFolder: true`. After checking the changes, repeat the same parameters with the preview `token`. If the file set changes, preview again. Partial lists affect only supplied paths. Missing files retain history without falling back to old versions. The library does not watch or modify the source folder. The browser accepts 18 MiB per batch. A directory sync accepts up to 500 files and 48 MiB combined, with 12 MiB per file.

1. Check the objective, current versions and approved lessons. Within a project, ask “What is the current registration process?” or “Compare the current version with the previous one.” For “What feedback is there for QA-317?”, the assistant searches current reports before choosing excerpts. Use `handoff` with `query` to search outcomes and quotations, or `task` to filter by task name including historical reports.
2. Record only the results you explicitly want to keep. Use `feedback` with `suggestion` for a proposed next step. An `observed` report includes expectations, action, outcome, limitations, next step and versioned quotations. Separate lessons `considered` from those `used`. Supporting or challenging a lesson requires new source evidence.
3. Use `submit_draft` with `type: feedback` to propose a reusable lesson. It becomes available as a lesson only after owner approval. Counterexamples prompt review. Recheck evidence when files change.
4. Without a live task, choose 演练反馈闭环 in 项目工具. A separate in-memory vault uses two documents to exercise rollback, reporting, simulated approval, reuse and withdrawal. It verifies the workflow without writing to your library or establishing business impact.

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

Online answers and synthesis may send selected excerpts to a model provider. Public research uses separately confirmed queries. The quote verifier may fetch an opened public page again without login credentials. `./library x` can use a configured twitter-cli or public sources, subject to authentication and availability. Check the sharing scope and permissions first.

## Local data and checks

- Designed for a single trusted local account. Servers listen on `127.0.0.1` only. Projects and topics limit retrieval but do not isolate multiple users. On macOS, local write commands also use an operating system sandbox.
- `./library stage FILE.md --reading-only` keeps Markdown or TXT in an owner-only area excluded from models, vectors, studies and decisions. Explicit owner promotion is required to start ordinary intake.
- Stop the server and copy the entire vault directory for a backup. Originals and history may remain in the trash or backups. Keep vaults, models, local settings and credentials out of Git. This source distribution excludes personal material, design documents, experiment reports and runtime data.
- `npm run check` type-checks the code. `npm test` uses disposable vaults and simulated vectors to check intake, retrieval, scope boundaries, MCP access, incremental sync, feedback reuse, Mermaid diagrams and incremental indexing. No external account is required.

The source code is distributed under the [MIT License](LICENSE). External models, dependencies and imported material retain their own licenses.
