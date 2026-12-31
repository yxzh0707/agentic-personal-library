# Agentic Personal Library

[简体中文](README.md) · [MIT](LICENSE)

A local knowledge base for people and agents. Keep the original material, read across topics, and record what happened when you put an idea to work. When you return to a project, you can ask three separate questions. **What did the source say? Which conclusions did we accept? What happened in practice?** Follow each citation back to a version and a passage.

Your agent can use the library through the command line or MCP over standard input and output. You choose the agent, model and reasoning settings on the client side. The library supplies no defaults for them. The library handles storage, retrieval, evidence and owner review. The local workbench uses the same SQLite store and works on its own after installation. Both the workbench and the read-only reader support English and Simplified Chinese.

[Interface contract and example](INTERFACES.md#english) · [Contributing](.github/CONTRIBUTING.md) · [Security](.github/SECURITY.md)

Run `LIBRARY_LANG=en node scripts/trial-example.mjs` in a terminal to [try a single lesson in another project](TRIALS.md#english). In a disposable vault, the owner shares only the selected lesson and quotes. A challenge from the destination pauses reuse in the source project until the owner reviews it.

Run `npm run demo:agent` for a disposable, two-client handoff. A contributor records a conversation and a report. A read-only client verifies both. A correction invalidates the old passage and marks the report as historical. No lesson is adopted. The demo requires no account. Use only owner-authorized material in a live project.

For retryable single-source writes, first check the contributor for [`source.conditional.v1`](INTERFACES.md#retrying-a-single-source). The demo covers lost acknowledgements, stale requests and deliberate restoration. An unconditional `ingest` can return `duplicate: true` while making an earlier source current again.

## Start with one document

Use Node.js **24.12 or newer**, npm and a POSIX shell. To get a fresh copy, run the following commands.

```sh
git clone https://github.com/yxzh0707/agentic-personal-library.git
cd agentic-personal-library
```

Run the remaining commands from the repository root. The default vault is `vault/`. To choose another location, first set `LIBRARY_HOME` to the absolute path of a new or empty directory owned by your account with mode `0700`.

```sh
npm ci
```

```sh
./library init
printf '%s\n' 'Check the source revision before handoff.' 'The reference is QA-172.' |
  ./library stage - --name handoff.txt --project example --path notes/handoff.txt --topic 'Project/Handoff' --json
```

This saves `notes/handoff.txt` in project `example`. The topic organizes the document for reading. Run the [read-only QA-172 check](INTERFACES.md#qa-172) in the same terminal. Expect `{"project":"example","hits":1,"verified":true}`. A missing or ambiguous match or an invalid quote fails the check. You can stop here to use the CLI or connect an agent.

To open the workbench, start its local server.

```sh
./library workbench --offline --port 4178
```

Open the [local workbench](http://127.0.0.1:4178/), search for `QA-172` and open the original. In **Topic Wiki**, select **Project → Handoff** to reach the same document. The library recognizes repeat imports. Press `Ctrl+C` to stop the server. For a read-only view, stop the workbench first and run `./library desk` on the same port.

| Goal | Where to start |
| --- | --- |
| Save material | Preview and save under **Add source**. Import Markdown, TXT, HTML, DOCX, text PDFs, documents or conversations in JSON, and attributed web excerpts. The workbench accepts up to 12 MiB per file, the CLI up to 32 MiB |
| Study a topic | Find titles, authors, topics or text. Documents can appear in several topics. Use the graph, directory or related readings and open citations at the original passage |
| Review conclusions | Compare drafts, topic studies and observations with their sources before accepting or discarding them. The reading list tracks changes and flags stale studies |
| Reuse experience | Record the situation, action, result and exceptions. Search reviewed lessons separately. Inspect experiments by project and version. Using a strategy requires separate authorization |
| Continue a task | Toggle the assistant with `⌘ J` or `Ctrl J`. Its conversation keeps the chosen scope while you browse. Use **Ask about source** to switch to an article. Bookmark for later or restore an item from the trash |

The intake is text-oriented. Run OCR on scanned pages first. Keep media projects and spreadsheets in their source system. `--project` and `--path` record a text snapshot and its relative path. The library does not monitor that directory.

## Choose a language

Use the **globe** in the sidebar, assistant header, or read-only toolbar. **Interface language** follows the browser by default. Chinese locales open in Simplified Chinese. Other locales open in English. Select a language and click **Apply** to override it. Save unfinished edits before changing the interface, as the current tab reloads.

**Assistant replies** defaults to **Match question**. Ask in English about a Chinese source or the other way around. For short or mixed questions you can choose a fixed reply language. Changing only this preference keeps the current view open. Preferences stay in this browser. Titles, source text, quoted passages, existing drafts, and topic paths keep their original language. Both interfaces use the same records, IDs, and review decisions.

```sh
./library --lang en --help
./library --lang en search "QA-172"
./library --lang en agent --read-only --json
```

Put global options before the command. `--lang en|zh` controls CLI messages and MCP tool descriptions. It overrides `LIBRARY_LANG` and the terminal locale. Use `--reply-lang auto|en|zh` or `LIBRARY_REPLY_LANG` for agent-generated text. Without a question, automatic replies follow the interface or CLI language. An exported MCP configuration keeps the interface or CLI language even if the client uses a different locale. A manually configured client can set `LIBRARY_LANG=en` or `LIBRARY_LANG=zh` in the server environment. Tool identifiers, permissions, and stored classifications stay stable. English claim names such as `decision` also work in draft input and `--claim` filters.

## Read originals in one stream

The [reading feed](http://127.0.0.1:4178/#feed) opens on recent additions. Select **Topics** to filter, **Research** to browse a collection, or **Read later** to open your queue. Find the directory and side-by-side reader in **Library**. On desktop, press `J` or `K` for the next or previous item.

- **Read.** Short posts appear in full. Expand long documents inline or select a title for focused reading. Going back restores your place. Conversations retain their speakers. The reading panel shows section links, related sources and accepted material. On narrow screens use **Reading notes**.
- **Ask.** Choose **Ask about this** to scope the assistant to the source. Select text and use **Ask about selection** to prepare an editable question with a passage reference. Sending is a separate action. Offline mode uses local lookup. Scrolling does not run a model.
- **Keep a place.** Use the clock to read later, the bookmark to save a favorite, and the pen to keep one editable local note per source. Notes stay out of search, agent context and review. Removal requires confirmation and items can be restored from the trash. Owner-only documents stay outside the feed.

## Keep working files out of the way

Open [Library](http://127.0.0.1:4178/#library) and choose **Browse by project and task**. A project source gets a primary browsing group. If its topic is broad, directory headings can supply a channel, issue or task. Earlier snapshots remain in history. The feed folds explicit work logs, identical copies in the same context and older version folders of the same file. **Working** reveals process records and **All** includes history. A search can still find the text.

- **Local filing** follows the directory without a model. Choose **File this** under a title to change its group or move it between Reading and Working. The original, topics, sync path and approval stay intact. You can undo the last batch in the current window.
- **AI check** starts on request. Clear any checkboxes you want to exclude before sending titles, topics, draft snippets and source excerpts to your connected agent. Select up to 48 items per run. Each batch contains at most eight sources and stays within a project, primary topic and any channel and episode identifiable in the path. Possible templates flagged by name, folder or repeated blank fields are checked separately. Opt in to compare with an earlier source in the same scope. Your adapter determines model costs and data handling.
- **Flags** collect missing citations, possible misfilings, thin leads, draft mismatches and potential conflicts. Choose a flag to review up to 200 items together. Check the proposed groups and reasons, deselect exceptions and file the rest in one step. Conflicts and overlaps require exact quotes from both sources. The library checks quotes and versions. Sampling cannot establish the accuracy of an entire document. Stopping keeps completed batches. Checks skip unchanged versions and expire on revision.
- **Adoption** stays with the owner. Ordinary originals are ready to read. Checks never delete files, approve drafts or put suggestions into reviewed knowledge. Folding reduces browsing noise without reclaiming disk space.

<details>
<summary>Optional local grouping rules and agent tools</summary>

Merge the following example into `atlas.json` in the vault. `id` and `include` refer to existing projects. `path` names an original topic. Append to the existing `projects` array if one is present.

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

For example, `script.md` in `Production/Issue 4/Ideas` appears at `Field journal / Editions / Issue 4 / Writing`. `replaceLeaf` restricts task matching to selected leaf topics. `tasks` matches literal filename fragments in order. `retain` takes precedence over `working`. Rules stay local.

In a project, `list_sources` accepts a `query` matching the `shelf` and returns a `working` flag. Use `prepare_draft` with `type=audit` for one sample batch. Set `full=true` to allow a same-topic comparison. Submit `data.findings` and the original `token` via `submit_draft` with the same filters. Inspect suggestions using `review_queue` with `type=audit`. Use `./library inspect tool --json` for queries. Read-only clients cannot submit results.

</details>

## Keep the Wiki current as a project changes

A single video project can contain channel guidelines, agent instructions, learning templates and story pitches. Keep the project name and relative paths such as `channels/Alpha/EP1/`. One broad topic is enough to start.

1. Open the [topic Wiki](http://127.0.0.1:4178/#wiki) and select a topic. Choose **By folder** to see everything delivered for a task. Identically named folders stay separate across projects. Select a folder, then narrow it by use. Choose **By use** to find templates or pitches across folders. **Hide working files** keeps the main sources in view.
2. Choose **Ask about these N** and inspect the selection in the assistant. **Evidence** takes you to the original passages without a model. With an agent connected you can ask follow-up questions. Browsing elsewhere leaves the selected versions in place. Select up to 500 originals. If one is replaced, removed or withdrawn, return to the Wiki and select again.
3. Type `wiki organize` in the assistant or select **Suggested** or **Group new items**. The desk keeps the visible filters and preselects unclear uses, guesses based on the topic alone, possible mismatches between title and purpose, and sources with a comparable previous edition. Working files are opt-in. Adjust the selection and check the batch estimate. On confirmation the connected agent receives a title, local hints and up to three excerpts of 320 characters each per selected revision. Only checked items on this page go to the agent, up to 192 per run. Each batch contains up to eight sources from a single project and context. If a quote, passage or subject fails verification, the desk retries just those samples once. Incorrect ordering, missing entries or a stale revision stop the batch. Follow **Grouping evidence** in the original to check the passage.
4. Open **Compare groupings** and select **Disagreements** to focus on sources where the agent picked a different use from an existing local classification. Select only the sources to restore to local grouping. When both suggestions miss, choose **View evidence** and **Change use** beside the original. A manual choice affects navigation for this revision only. New editions get a fresh assessment. Choose **Automatic** to remove the correction.
5. Type `wiki lint` or open [studies with changes](http://127.0.0.1:4178/#study?updates). Compare the previous edition when its references still hold. Recheck the evidence when sources have changed or disappeared. A reader's question can guide a new draft. Its answer is never used as evidence.

**What became of a pitch?**

Suppose “Field audio: idea”, “Field audio: script” and “Field audio: feedback” arrive separately for the same project, channel and episode. Choose **By subject** in the topic Wiki, then **Field audio** to bring these uses together. Filter by use or ask about the visible revisions. A later episode with the same name stays separate. Grouping within and across uses preserves separators in identifiers. `AB-12` and `AB12` stay separate, while `ab-12` and `AB-12` match.

The view requires a matching name from a title or an evidence-checked assignment, distinct source content and at least two identified uses. A name match is a navigation aid. Check the originals for completion or publication. Revising, withdrawing or removing the supporting sources can dissolve a link.

**Which originals changed?**

Choose **Revised only** in the topic Wiki to narrow the current folder and purpose. Expand **Compare with previous edition** in the feed, shelf or reader. Each side lists passages unique to that edition. Select one to read it in context. Matching accounts for repeated text and speaker roles. Changes in order are reported separately. System and tool messages are excluded. Comparison runs locally on demand without a model.

When authorized to see earlier editions, an agent can use `document_info` with `changes=true` and the current `sourceVersion`. For later pages, pass `next` as `part` and `previous.sourceVersion` as `priorVersion`. A pinned question still covers only the selected current originals. Earlier passages are historical context. Comparison never edits a source or approves a conclusion.

**What changes the next action?**

Suppose a channel revises its audio guide. Run `wiki lint` and open the changed passage. When preparing a study, the library prioritizes changes since the last reading where it can trace the editions. It keeps references to unchanged passages. The review shows how many passages changed, reached the agent and were cited. If the packet was incomplete, open the first omitted passage. The owner still decides whether to adopt the draft.

Ask “How do we check soundtrack clarity? Who approves the subtitle translation?” Choose **Evidence** to inspect the leads for each question. Weak matches are labeled separately. Choose **Search** beside a question to look it up locally within the same scope. The original results and any unsent text stay in place. When two current guides use identical wording with different measurements, open both and check their channel, edition and conditions. Templates, linked definitions and similar wording cannot establish that an action took place.

To check whether a rule was followed, ask “Who must sign off the cover image? Who actually signed the cover image for North?” Name the same item in both questions and specify the episode. A schedule or example form still needs to be checked against a current receipt.

**How groups change**

Local hints come from titles, file names, folders and topics. When no use is apparent, working folders or rules identify process records. Standalone web captures, videos and saved excerpts are references. Pasting a link into a note does not trigger this fallback. For a linked Markdown file named only by its file stem, the list tries the first top-level heading. A recurring subject needs two distinct originals with a matching subject in the same context and use. Among the remaining files without a manual assignment, if at least two folders each contain two or more files, the Wiki groups those batches by folder. Singletons stay together at the parent level. Groups adjust when sources change or disappear. The idle Wiki checks the local revision when you return to the window.

Open an original and expand the hint beside its use to see what informed the local grouping. For example, `templates/brief.md` and `output/brief.md` may both be called “Production brief”. Select the pair and ask “Compare these two briefs. Which one records actual delivery?” The desk looks for evidence in each source and flags possible templates. Prefilled results alone do not establish that work happened.

To help with renamed files, the local check also looks at the first four passages of project Markdown, up to 480 characters each. Repeated blanks can indicate an empty form. A name and description in the opening may indicate a tool that produces the work named in the title. This can suggest a second look at the source. It never authorizes executing the instructions.

Groups help you find things. They leave files, original topics, reviews and access unchanged. Importing a file does not send its contents to a model. Studies and lessons need owner approval before they can serve as reviewed conclusions.

## Choose an entry point

- **Read and search locally.** Open the [assistant panel](http://127.0.0.1:4178/?assistant=ask) and enter a question. Choose **Evidence** to compare passages, reviewed knowledge and approved lessons in separate tabs. Your draft stays in place. Follow a passage number to the original. This lookup runs locally without calling a generative model or searching the web. Ordinary imports are available by default. Narrow the scope to a topic, project, document or reviewed sources.
- **Stay in your existing agent conversation.** Any agent with access to the local project can call the CLI below directly, even when the workbench is stopped. From the workbench, choose a scope, enter a question and select **External agent** to preview and copy a read-only task into your conversation. It contains the question, scope and lookup instructions. It includes no automatic excerpts or previous turns. Running the lookup gives that agent access to the scoped results.
- **Chat in the workbench.** Connect your own agent as described below and select **Ask assistant** to ask follow-ups, open citations or prepare drafts for review. Browsing another document keeps the conversation in its original scope.

## How a source becomes evidence

```mermaid
flowchart TB
  H("Person · workbench") --> I["Intake, scope and revision checks"]
  A("External agent · MCP / CLI") --> I
  H -.->|Optional task| B("Agent of your choice")
  B -->|Structured result| I
  I --> S[("SQLite · originals, versions and drafts")]
  S --> D["Reading feed and research collections"]
  S --> P["Local grouping · optional AI checks"]
  P -.->|Filing only| D
  S --> F["Scoped, version-aware search · FTS5"]
  S --> N["Wiki · optional vectors"]
  S --> R{"Owner review"}
  F --> E["Cited passages"]
  N --> E
  R -->|Accept| K["Reviewed knowledge"]
  R -->|Accept| L["Reviewed lessons"]
  E --> Q("Evidence · research_brief")
  K --> Q
  L --> Q
  Q --> V["Check citations, copies, counterexamples and gaps"]
  Q -.->|Report| T["Unreviewed task feedback"]
  T -->|Draft from a documented outcome| R
  classDef surface fill:#181b20,stroke:#818993,color:#ffffff
  classDef record fill:#f4f5f7,stroke:#89929e,color:#1a2028
  classDef check fill:#364152,stroke:#98a6b8,color:#ffffff
  class H,A,B,Q surface
  class S,D,F,N,E,K,L,T,V,P record
  class I,R check
```

Ordinary imports can be searched, cited, compared and summarized immediately. A record with `status=pending` may be a raw import (`reviewState=raw`) or have a draft awaiting review (`reviewState=pending`). Marking the source as checked (`source`) also includes it in the reviewed-only filter. Its draft remains unapproved. Owner-only reading material stays out of assistant context. Topic studies, observations and lessons each have their own review and withdrawal history. Bookmarks, similarity scores, repeated imports and links never grant approval.

### Code map

| When | What happens |
| --- | --- |
| Files arrive, change, disappear or return | [Sync](src/sync.ts) previews the changes. [Storage](src/storage.ts) applies the batch in a transaction. [Version tracking](src/projects.ts) resolves the current snapshot for a project path or an automatically captured URL. |
| Filing and quality checks | [Filing](src/filing.ts) folds working files. [Wiki groups](src/clusters.ts) organize sources by project and use. [Audits](src/audit.ts) validate samples, quotes and revision-bound suggestions. |
| Someone searches | [Full-text search](src/lexical.ts) restricts candidates before ranking. The [topic index](src/study-index.ts) tracks membership and editions. The [Wiki](src/wiki.ts) renders that structure. |
| A reader or agent needs context | [Evidence selection](src/evidence.ts) locates passages. The [brief](src/brief.ts) budgets text, follows citations and flags gaps. [Tool definitions](src/tool-contract.ts) drive both discovery and input checks. |
| Another session writes | [Read projections](src/read-model.ts) reuse the catalogue per SQLite connection, database state and parameters. Transactions read through to SQLite. Confirmation rechecks the relevant versions. |

### View Mermaid diagrams in place

In **Add source**, paste a complete diagram starting with `flowchart LR` or select a `.mmd` or `.mermaid` file. In Markdown and chat transcripts, use a fenced `mermaid` block like the one above. In the preview, expand the image, view or copy the code, or download a PNG without saving the document. You can also ask the assistant to draw a flowchart of the steps supported by the cited sources. The original code remains searchable. The image never becomes a second library record.

The browser draws on demand using a local renderer. Flowcharts, sequence diagrams, class diagrams and ER diagrams are supported. Unsupported types, interactive links, configuration directives and syntax errors fall back to source view.

## Agent access

Use the same `LIBRARY_HOME` in another terminal, or stop the workbench. The CLI reads the local vault directly. `inspect tools` returns tool definitions and input schemas. `inspect tool` accepts one JSON request on standard input per invocation.

```sh
./library inspect tools --json
printf '%s' '{"name":"find_sources","scope":{"topic":"Project/Handoff"},"query":"QA-172"}' |
  ./library inspect tool --json
printf '%s' '{"name":"find_sources","scope":{},"query":"QA-172"}' |
  ./library inspect tool --json
printf '%s' '{"name":"browse_topics","topic":"Project","groups":true}' | ./library inspect tool --json
./library inspect study --updates --json
./library inspect study 'Project/Handoff' --updates --json
```

`ingest` and an applied `sync_project` can return `grouping` for the delivered sources and `wiki` for read-only change checks. Follow the [tool contract](INTERFACES.md) within the authorized scope. `inspect study --updates` lists changed studies. Add a path to inspect the sources of one topic. `--prepare` budgets space for new or revised originals and revisits cited passages. For a full read, use `--prepare --full` and narrow the topic if it exceeds the budget.

Use `./library inspect study TOPIC --sources ID,ID --json` to check 1 to 32 distinct originals in a growing topic. Only current readable members are returned with revisions, status and complete passages. Check `missing` before relying on the set. The original text budget still applies. The response contains no proposal token.

On a fresh vault, the first lookup returns source evidence with `id`, `revision`, `part` and `text`. The second explicitly passes `scope: {}` to request reviewed sources only, so `evidence` is empty. Omitting `scope` includes ordinary originals by default. Choose one reading scope per call — topic, project, document ID or `{"raw":true}`. To continue reading, call `read_source` with the document ID, revision and passage number.

When the host permits only selected originals, check for [`search.documents.v1`](INTERFACES.md#english). Pass `currentOnly: true` and `documentIds` together to `find_sources` or `find_experience`. The library applies the selection before ranking, and every citation of a lesson must be in scope. Stop if the capability or selection is missing. You can also request [local semantic lookup](RELATED.md) explicitly. Verify the original passage and its version before use.

- Use `find_knowledge` for reviewed conclusions and `find_experience` for reviewed lessons. `./library inspect search 'handoff' --layer both --json` returns separate lists. `./library inspect grep 'QA-172' --json` matches substrings in ordinary sources. Both commands support `--approved` to restrict the source layer to reviewed records.
- Use `./library inspect search '1.2 kg' --json` to find `1.2kg` while excluding `1.20 kg`, `1.2 g` and `1.2.3`. A bare `1.2` also finds the complete value with common units. See [search boundaries](INTERFACES.md#search-boundaries) for multiple quantities, versions and ambiguous forms.
- `./library intake --ask 'Find a published handoff checklist' --json` records a collection request. Check `./library inspect requests --json` for progress. An agent can deliver a source with `./library intake FILE --for REQUEST_ID --json` or use `intake -` for JSON.
- The owner reviews items in the workbench or interactively with `./library review`. Read-only tools cannot approve. Check the current revision again after an edit. Run `./library --help` to list commands.

## Research a question

Open **Library assistant** → **Research** and give the assistant a goal. You can leave the topic blank. Try asking how to resolve conflicting handoff records and who should sign off.

1. Choose **Check library first** to inspect source passages, approved conclusions and reviewed lessons separately. This step uses no generative model or public search. A connected agent can request the same read-only brief.

   ```sh
   printf '%s' '{"name":"research_brief","budget":1800,"scope":{"topic":"Project/Handoff"},"goal":"How do I verify the version of QA-172 at handoff?"}' |
     ./library inspect tool --json
   ```

   `budget` limits the combined evidence text across layers to 420–21,000 characters, with a default of 8,700. It excludes metadata, headings and prompts. Model token counts vary. Read `checks` before using the results.

   | Result | What to do |
   | --- | --- |
   | `originals`, `knowledge`, `experience` | Separate source statements from accepted interpretations and reviewed lessons. In a fresh library the example returns only the original and a `source_only` notice. |
   | `coverage.includedPins` below `coverage.pinned` | `missing_pins` means some references have no passage in this brief. For each missing pin, call `read_source` with its `id` as `document`, plus `revision` and `part`. |
   | `copies`, `history` or `counterexample` | Check for repeated imports, older versions or contrary field reports. `sourceGroups` groups matching files and URLs. It cannot establish independence. |
   | `no_original`, `missing_anchors` or `partial` | A passage is missing, a record number or value could not be verified, or the view covers only part of the material. Narrow the scope or collect more evidence before deciding. |

2. With the on-demand assistant enabled, choose **Draft research plan**. Your agent receives the goal and a bounded set of excerpts. It proposes one to five questions with verification criteria and references. Edit, add or remove questions, disable individual searches, or choose **Library only** to skip public search. Refresh the plan after source, review or scope changes.
3. Remove private details from the public queries before confirming them. Search workers receive only these queries, research directions, channel preferences and earlier public findings. A round investigates one public question, may run several searches and selects up to three sources. The default cap is three rounds, adjustable from one to five. Local lookup and synthesis use no rounds. You can run the first two independent questions in parallel. Each consumes one round. Remaining rounds follow specific gaps.
4. Check the overview, findings, application, limits and exercise. The panel reports how many originals and passages were sampled. Large topics may be only partially covered. Web evidence requires an opened page, attribution and a matching quote. Check context before drawing conclusions. If synthesis fails, retry with the collected evidence alone.

### Where the sources go

When you confirm a workbench plan, **Save originals in a reading collection** is checked by default. Use **Read sources** in the report or visit [research collections](http://127.0.0.1:4178/#feed?tab=research). Related originals are ordered by foundations, cases, comparisons, counterexamples and checks. A local-only study links to existing originals. Uncheck the option for a one-off investigation. Preparing a plan or calling the read-only `research_brief` tool never saves sources.

| What the verifier obtained | Result |
| --- | --- |
| Public article text containing the quotation | The extracted text, source and access date become searchable. Images, dynamic sections and attachments may be absent |
| An attributed, matching quote from an opened page | A clearly marked web excerpt. You can also confirm individual excerpts manually |
| A search hit, retention restriction or unverified source | Eligible links remain leads, excluded from the source count |
| A known or changed source | Matching content at the same source within the same scope reuses the original. Changes retain prior versions. Older collections point to the version read at the time |

The report stays in the temporary session. Prepare a draft from the originals for the owner to review before reusing conclusions. If synthesis fails after verification, captured originals can still be read and synthesis can be retried without a new search. Stopping an unfinished investigation skips capture. Past investigations are never fetched retroactively.

## Working through an agent

**In the workbench**, use the plus button next to the assistant composer or drop a document into the conversation. You can write your question first. Check the source, speaker and preview, then save it. The assistant selects the new source and keeps your question unsent. Open a citation to jump to the passage. Offline mode supports lookup. Enable on-demand mode below for follow-up questions and drafting.

**From an existing agent**, call `./library inspect tool --json` for read-only queries or `./library tool --json` for authorized work. For an MCP client that supports local standard input and output, generate a configuration below and use it in that client. Generating JSON starts no agent, opens no port and leaves global settings untouched.

```sh
./library agent --read-only --json
./library agent --project demo --json
./library agent --owner --json
./library tools --json
printf '%s' '{"name":"rehearse_feedback"}' | ./library inspect tool --json
```

- A regular client can read, deliver documents, sync and propose drafts. `--project demo` limits this connection to a project and hides library-wide management. Read-only mode has no writes. Reserve `--owner` for your own interactive client. Approvals, withdrawals, restores and settings changes require an individual confirmation in a supported client. A decline, timeout or unsupported client leaves the vault unchanged. The workbench remains available for review. Keep strategy credentials out of model inputs.
- You can also copy the configuration from **External agent** in the assistant. The client starts `./library mcp`. Keep the generated machine paths private. Project scope limits library tools for that connection. The host process retains its own system permissions.
- `./library tools --json` lists actions and arguments. `./library tool --json` accepts one request containing `name` on stdin. For read-only access use `./library inspect tools --json` and `./library inspect tool --json`. An `ingest` call with a URL alone queues a request. Deliver the source when you have its text. You can explicitly start configured X collection in the workbench or with `./library x`.
- Optionally set `LIBRARY_AGENT_SESSION` to the absolute path of your interactive launcher. Running `./library agent --read-only` without `--json` starts that program with an inherited terminal and the local connection in `LIBRARY_MCP_CONFIG`. This is independent of the optional workbench adapter.

| Task | Actions and results |
| --- | --- |
| Get oriented | `library_status` shows scope. `handoff` separates current files, missing locations, approved lessons and unreviewed reports. `document_info` shows revisions and passage numbers |
| Verify and organize | `browse_topics` navigates topics. Check originals with `find_sources` and `read_source`. Query judgments and lessons separately with `find_knowledge` and `find_experience`. Use `prepare_draft` and `submit_draft` for review |
| Review and manage | `list_requests`, `review_queue`, `list_collection` and `list_principles` expose requests, drafts, bookmarks and principles. `request_decision` asks the owner to decide |
| Research | `research_brief` retrieves local evidence and changes. `find_experiments`, `experiment_handoff` and `append_experiments` find, hand over and append experiments. Research does not authorize execution |

### Pick up a task from its originals

Choose a project in **Assistant → Project tools**, then expand **Folded originals** to open a folder. Submitted feedback counts entries made with the feedback tool. Work logs imported as files stay with the originals. Either can remain a project record.

For an agent, use `handoff` without filters. When present, `workFiles.count` counts current folded originals and `workFiles.total` counts their folders. Use an item’s `shelf` as the `query` in `list_sources` or `find_sources` within that project. Try the full path or its final two levels, such as `Shift 4/Work logs`. If multiple folders match, list them and use the full path. A directory preview contains up to eight passages. Follow up with `read_source` to check the original wording. Verify live work status separately.

### Review one lesson when it matters

A report may stay a project record. You can use ordinary sources without clearing the review queue. Open [Review in the assistant](http://127.0.0.1:4178/?assistant=lessons) or type `review lesson handoff` in chat. Separate keywords with spaces. Filtering runs locally without sending a draft or query to a model. The assistant groups drafts that cite the same set of source revisions and prioritizes matches in titles, conditions and proposed actions. Check the original passage, skip a group or choose **Decide later**. Each approval covers a single lesson. Drafts citing superseded sources are set aside for inspection.

When asked to help with review, call `review_queue` with `{"type":"experience","focus":true,"query":"handoff"}`. Narrow with `project`, `topic` or `document`. Use `next` or `nextGroup` as the next `part`. The `held` count covers superseded evidence. Use `find_experience` for approved lessons in ordinary answers.

### Incremental updates and task feedback

Choose **Project tools** → **Sync sources** to compare selected documents. For a dedicated directory, run `./library agent --project demo --folder /absolute/path/to/docs --json`, import the resulting configuration, and ask the assistant to show changes since the previous sync. `sync_project` previews either selected `files` or the bound folder with `fromFolder: true`. After checking the changes, repeat the same parameters with the preview `token`. If the file set changes, preview again. Partial lists affect only supplied paths. Missing files retain history without falling back to old versions. The library does not watch or modify the source folder. The browser accepts 18 MiB per batch. A directory sync accepts up to 500 files and 48 MiB combined, with 12 MiB per file.

1. Check the objective, current versions and approved lessons. Within a project, ask “What is the current registration process?” or “Compare the current version with the previous one.” For “What feedback is there for QA-317?”, the assistant searches current reports before choosing excerpts. Use `handoff` with `query` to search outcomes and quotations, or `task` to filter by task name including historical reports.
2. Record only the results you explicitly want to keep. Use `feedback` with `suggestion` for a proposed next step. An `observed` report includes expectations, action, outcome, limitations, next step and versioned quotations. Separate lessons `considered` from those `used`. Supporting or challenging a lesson requires new source evidence.
3. Use `submit_draft` with `type: feedback` to propose a reusable lesson. It becomes available only after owner approval. If later results challenge the lesson, the project handoff lists it for review. Open the report and its source passages before proposing a correction. Replacing the source of a challenge does not automatically restore the old advice.
4. Without a live task, choose **Rehearse feedback** in **Project tools**. A separate in-memory vault uses two documents to exercise rollback, reporting, simulated approval, reuse and withdrawal. It verifies the workflow without writing to your library or establishing business impact.

Restoring identical bytes reuses the original. Earlier interpretations still need checking. If a referenced source changes after preview, confirmation requires a new review. Unrelated project updates leave the preview valid.

**Daily insights** is opt-in. Include synced projects individually. Samples use the same boundaries as AI checks, one day at a time. Up to two earlier originals per batch can provide context. Earlier versions of the same file take priority if approved or processed since opt-in. The sampler compares role and exact text, skips tool and system messages and prioritizes changed passages. Wording alone does not prove a change in meaning. A batch may yield no insights. A comparison with a previous file version must cite both versions. An insight enters the knowledge layer only after review.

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

`embed` builds one local vector per regular document description and one per topic, and indexes reviewed experience. When a summary is missing, it extracts terms from a few passages spread across the document. Reruns process changes incrementally. Refresh the workbench and press **Semantic search** to search by meaning. Suggestions never change filing, permissions or review state. Check the original passage before relying on a match. A related topic can still be irrelevant to your question.

Run `./library embed --passages` explicitly to also index individual passages from formal sources. Use `--lexical` to skip semantic ranking for one query. Full-text and exact search work without a model.

### Connect an agent to the workbench (optional)

Skip this section when using the CLI or MCP from your existing agent. To ask questions in the browser, point the workbench to a **trusted local executable**. Its job is to call your chosen agent and return structured results. A conversational CLI usually needs a small adapter to translate requests and replies.

```sh
# Replace the path with your adapter. Stop any previous server on this port first.
LIBRARY_AGENT="/absolute/path/to/adapter" ./library workbench --on-demand
```

To switch agents, restart the workbench with a different compatible executable. Configure the model and reasoning settings in that program or let it use its own defaults. The code and vault stay the same.

| Startup | When the workbench calls the agent |
| --- | --- |
| No task executable, or `--offline` | Local reading, search, review and optional local encoding only |
| Configured, with `--on-demand` | Only when you request an answer, research, processing or an observation |
| Configured, with `./library workbench` | Also runs opted-in daily observations through yesterday when you open or return to the workbench |

<details>
<summary>Adapter protocol for developers</summary>

Optionally store a private binding outside the checkout in `$XDG_CONFIG_HOME/agentic-personal-library/connection` (default `~/.config/agentic-personal-library/connection`). Use one absolute path per line in this order — checkout root (from `pwd -P`), task adapter, optional terminal launcher. Leave unused program lines blank. Keep the file readable and writable only by you. It applies only to that checkout and its default `vault/` when neither environment variable is set. Set `LIBRARY_AGENT=` to bypass the file for one command.

Each task starts a fresh process in a temporary directory. The executable path must be absolute. Read one UTF-8 JSON line from standard input.

| Field | Meaning |
| --- | --- |
| `version` | Protocol version, currently `1` |
| `task` | `answer`, `organize`, `grouping` for Wiki navigation, `audit` for quality checks, `reflect`, `study`, `outline`, `web`, `report`, `identify` for screenshots or `discover` for public post lookup |
| `prompt`, `schema` | Instructions and selected material, plus the JSON Schema for the result |
| `web` | Only `web` and `discover` permit public searches. The adapter must enforce this restriction |
| `images` | Temporary image paths for `identify`, otherwise an empty array |

Write one JSON event per line to standard output. End with `{"type":"result","data":{...}}` where `data` satisfies the supplied schema, then exit with status 0. Send logs to standard error. For example, an answer can refer to evidence number 1 if the request provided that reference.

```json
{"type":"result","data":{"paragraphs":[{"text":"Check the source revision before handoff.","refs":[1]}],"calls":[],"action":"none","instruction":""}}
```

Public searches can first emit `{"type":"search","query":"...","results":[{"url":"...","title":"...","opened":true,"snippet":"..."}]}`. Derive these records from tool events. Set `opened` only after actually opening a page. Search hits alone remain leads. See the [task definitions](src/agent-model.ts), [bridge](src/agent-bridge.ts) and [standalone tests](test/agent-bridge.test.ts).

The CLI uses this interface for `organize`, `synthesize` and image tasks. The adapter manages authentication, execution and any runtime settings. The workbench passes a minimal process environment and the current request. A temporary directory does not restrict system permissions. Use only trusted programs and constrain their file and network access.

</details>

Agent tasks may include the question, recent turns and selected passages. Public research uses separately confirmed search queries. The verifier may fetch an opened page again without login credentials. `./library x` can use a configured twitter-cli or public sources. Keep client configuration, credentials and material out of Git.

## Local data and checks

- Designed for a single trusted local account. Servers listen on `127.0.0.1` only. Projects and topics limit retrieval but do not isolate multiple users. On macOS, local write commands also use an operating system sandbox.
- `./library stage FILE.md --reading-only` keeps Markdown or TXT in an owner-only area excluded from models, vectors, studies and decisions. Explicit owner promotion is required to start ordinary intake.
- Stop the server and copy the entire vault directory for a backup. Originals and history may remain in the trash or backups. Keep vaults, models, local settings and credentials out of Git. This source distribution excludes personal material, design documents, experiment reports and runtime data.
- With Chrome or Playwright Chromium installed, optionally run `node --test test/language.browser.ts` to check language switching, long-list navigation, same-name folders, scoped questions, evidence tabs, citations, review and mobile layouts in a disposable library.
- `npm run check` type-checks the code. `npm test` uses disposable vaults and simulated vectors to check intake, retrieval, scope boundaries, MCP access, incremental sync, feedback reuse, Mermaid diagrams and incremental indexing. No external account is required.

The source code is distributed under the [MIT License](LICENSE). External models, dependencies and imported material retain their own licenses.
