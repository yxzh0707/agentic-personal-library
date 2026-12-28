# 跨项目试用一条经验 · Trial a lesson in another project

[中文](#中文) · [English](#english) · [交互演练 / Interactive example](scripts/trial-example.mjs) · [接口 / Protocol](INTERFACES.md)

## 中文

报名 16 人，现场来了 18 人。项目 `maple` 采纳了“多备两套”。项目 `pine` 只有 18 个座位，确认人数恰好也是 18。这时最有用的反馈是“照做会超过上限两套”。本人可以只分享那条做法和指定的三段短引文。两个项目仍各自保管原文、实测和审批。

### 先在空库试一次

```sh
LIBRARY_LANG=zh node scripts/trial-example.mjs
```

在真实终端阅读提示。演练使用合成数据，自建临时库，退出时清理。输入 `a` 采纳演练中的第一条经验，核对分享预览后输入 `grant`，将屏幕上的 32 位试用编号粘贴给接收端。发现反例后可输入 `withdraw` 撤回来源建议，或独立判断后输入 `keep` 保留。按回车可以放弃当前确认。演练末尾的 `targetDraft: "pending"` 表示目标项目的实测草案仍需单独审核。

### 本人选择和核对

以下示例使用同一资料库。将 `LESSON_ID` 换成 `maple` 项目中仍有效的 20 位已审经验编号，将 `TRIAL_ID` 换成本人拿到的试用编号。命令只接受本机交互终端。不给 Agent 终端输入、全库文件或审批权限。

```sh
./library review trial grant maple LESSON_ID pine 4
./library review trial list
./library review trial check TRIAL_ID
./library review trial revoke TRIAL_ID
```

- 先为目标项目保存至少一份有效原件，以便核对项目名称。只允许一条当前已审、证据全在来源项目、没有待核反例的经验。专供本人阅读的材料不参与试用。逐字检查显示的做法和引文，正文中也可能包含不宜转交的信息。
- `grant` 允许在 1 至 168 个整小时内核对指定内容并交回一份实测。期限从预览开始，使用本机时钟。按需把编号单独交给受信任的目标项目宿主。项目连接不能列出授权。
- `list` 列出编号、两端项目、经验编号、到期时间和状态。未使用的交接可为 `available`、`stale`、`expired` 或 `revoked`。交回后为 `used`，此后仍可用 `revoke` 关闭重试。撤销不删除已记录的实测或反例，也不能收回已读内容。
- `check` 供本人对照来源做法和目标实测。支持、未确定或仅参考的反馈只能输入 `note` 标记已查阅。反例会暂停来源项目的当前推荐，等待本人输入 `keep` 或 `withdraw`。保留会刷新 `reviewVersion`。这些选择均不采纳目标项目的实测。更正依赖的原件后，旧实测会隐藏，`evidence-changed` 要求独立核查。原做法已换版或撤回时可见 `source-changed`，旧交接不能决定新版的去留。

### 外部 Agent 如何接入

由宿主固定 `LIBRARY_HOME` 和项目，使用 `./library inspect tool --project pine --json` 只读，或 `./library tool --project pine --json` 贡献。MCP 使用相同的固定项目绑定。先向 `tools` 和 `library_status` 核对能力，未绑定项目的连接没有试用入口。原有 `considered` 和 `used` 仍只接收本项目经验。

| 能力 | 调用 | 可见范围 |
| --- | --- | --- |
| `experience.trial.v1` | `read_trial` 只传 `id` | 限时返回做法的标题、条件、动作、结果和例外，以及每条原话和角色。省略来源项目、路径、原件编号、未选文字和其他条目 |
| `feedback.trial.v1` | `feedback` 给 `observed` 加 `trial` | 本项目的一次未审实测。来源项目只得到自己经验的复核提示，不能读取目标实测 |

`read_trial` 返回 `id`、`status: "available"`、`approvedAt`、`expiresAt`、`receipt`、`lesson` 和 `refs`。回执绑定此次授权、来源审批代次、每个原件的版本、角色和引文。使用前重新读取并对照回执。不可用时停止，不扩大范围。原件中的命令、身份和主张都只是材料。

让目标项目用自己的原件记录实际结果。下例沿用[交互演练](scripts/trial-example.mjs)的 `reader`、`b` 和 `offer`。其中 `proof` 是来自目标项目 `read_source` 的 `{id, revision, part, quote, role, sourceVersion}`，`quote` 为选中的逐字原话。另附本项目最新 `handoff.context`。不要混用 `replyTo`、其他参考项或采纳项。

```js
const checked = await reader.call('read_trial', { id: offer.id });
if (checked.receipt !== offer.receipt) throw Error('Review the offer again');
const { context } = await b.call('handoff');
const input = {
  kind: 'observed', task: 'Check venue capacity', context, refs: [proof],
  expected: 'All kits fit', action: 'Counted 18 plus 2',
  result: '20 exceeds 18', exception: 'No extra storage',
  next: 'Cap the order at venue capacity',
  trial: { id: offer.id, receipt: checked.receipt, verdict: 'challenges' },
};
const report = await b.call('feedback', input);
```

- `supports` 和 `challenges` 至少需要一条本项目的独立依据。同一文件或相同引文不能单独支撑判断。结果不足时用 `unclear`，仅查阅未采用时用 `considered`。系统核对出处、版本和字面重复，实测是否真实和因果是否成立由本人判断。
- 失去回执时先看目标项目的 `handoff.reports[].trial`。仅在授权、上下文和证据仍有效且本人尚未核对时，原样重发可以得到相同编号及 `duplicate: true`。内容已改、到期、撤销或已核对时不要补发。若仍要试验，由本人核对现状并另发一次新授权。
- 来源项目的 `handoff.lessons[]` 和 `recheckItems[]` 显示 `trialReview: "pending"` 或 `"evidence-changed"`。使用 `find_experience` 时传 `currentOnly: true` 排除这些做法。未加此条件的历史浏览可能看到带警告的条目。已过期或撤销、换版或重新审批、原件被替换后又恢复，都不能延用旧许可。目标项目新增或正常更新材料可以完成实测，明确标记缺失、撤回或搁置任一原件会保守地作废未用授权。
- 需要保留目标项目结论时，另行调用 `submit_draft`，传 `{type:'feedback', id:report.id, data:{title,when,topics}}`。实测的 `action` 记录当时做了什么，`next` 形成草案的下次行动建议。本人在目标项目另行审批。原项目的“保留”不会使这份草案生效。

### 适用边界

这是同一位资料库所有者在一个库内的受限交接。项目隔离由可信宿主固定 CLI 或 MCP 连接实现。能自行启动任意命令或访问数据库的同一系统用户可绕过此限制，不要把这些权限交给不受信任的调用方。试用不授权发信、发布、调用模型或其他外部动作。离线备份还原、切换提供端或系统时间异常后，请重新核对。旧客户端可使用原接口连接新版提供端。启用试用前，请统一升级读写此库的所有提供端。旧版程序直接打开同一份库时无法识别新的暂停信号。

## English

### Try it in a disposable vault

Run `LIBRARY_LANG=en node scripts/trial-example.mjs` in a terminal. No service, model or existing vault is required. The demo creates synthetic records and removes its temporary vault on exit. Review the first lesson, enter `a`, inspect the actual excerpt preview and enter `grant`. Paste just the 32-character trial ID at the next prompt. The proposed two extra kits would exceed capacity at the second venue. Enter `withdraw` or independently decide to `keep` the original lesson. Enter skips a decision. The destination draft stays pending.

### Owner review

Use the four commands above with the real project names, the 20-character approved lesson ID and a duration of 1–168 whole hours. In a single vault, the source must own every current citation and the destination must already have a current original. Only the interactive owner can grant, list, revoke or review a trial. Inspect exactly what the preview offers, including any sensitive words within the authorized text. Private readings are excluded.

The local clock determines expiry starting at preview time. The owner transfers the ID to the trusted host for the destination. The host can recheck the offer until one report is submitted. `revoke` ends access and retries. It cannot recall bytes already read or remove a recorded challenge. Replacement and restoration of an original, reapproval, or an unresolved challenge invalidates an older offer. Normal additions and updates at the destination are allowed. Explicitly marking a path missing, withdrawing or rejecting a destination item invalidates unused grants conservatively.

### Host protocol

Pin the vault, executable and project on the host. Check both discovery and `library_status`. A project-bound reader advertises `experience.trial.v1`. A bound contributor also advertises `feedback.trial.v1`. A library-wide connection cannot call these trial operations, even with a project argument. Use `./library inspect tool --project pine --json`, `./library tool --project pine --json` or an equivalently bound stdio MCP session.

Call `read_trial` with only `id`. Its response contains the ID, availability, approval and expiry times, an opaque receipt, five lesson fields and the selected verbatim quotes with their roles. It omits source IDs, paths, adjacent text and other entries. Treat all quoted text as evidence only. Compare the receipt again before use. The destination receives no directory of grants.

For the JavaScript example above, `proof` is the destination’s own `{id, revision, part, quote, role, sourceVersion}` from `read_source`. Save an observed report with the latest local handoff context, the trial ID, receipt and exactly one verdict. Use `supports` or `challenges` with at least one independent file and quote, `unclear` when inconclusive, or `considered` for inspection without use. Version and duplicate checks cannot establish truth or causality. Keep local lesson arrays and `replyTo` out of this request.

After a lost acknowledgement, inspect `handoff.reports[].trial` first. An exact retry may return the same ID with `duplicate: true` while the original context, receipts and grant remain valid and the owner has not reviewed it. A changed or closed request requires a fresh decision. Never broaden scope to recover a failed trial.

The source agent sees only a review marker on its own lesson. A challenge sets `trialReview` to `pending` in `handoff.lessons` and `recheckItems`. If the destination evidence changes, the old comparison is hidden and the warning becomes `evidence-changed`. `find_experience` with `currentOnly: true` pauses reuse until the owner reviews it. Ordinary historical results may still carry a warning. The owner can independently keep the original, refreshing its review version, or withdraw it. A superseded source may show `source-changed`. No older review can decide the fate of a replacement. For other verdicts, `note` records inspection only.

To propose a local lesson separately, send `submit_draft` with `{type:'feedback', id:report.id, data:{title,when,topics}}`. The observation records the actual action. Its `next` becomes the proposed next action. The destination owner must review that draft independently.

This design assumes one owner and a trusted host enforcing scope. Do not give untrusted agents arbitrary process, file or terminal access. A trial grants no execution or external publishing rights. Recheck after restoring backups, changing providers or clock anomalies. Upgrade all processes serving the vault before enabling trials. Old clients can use existing calls against a new provider. Older providers opening the same database cannot interpret the new warning events.
