# Contributing · 贡献指南

Choose one concrete task a user or their agent cannot complete today. Start with an isolated regression test and document which person, vault and project own the decision. Keep ingestion, retrieval, review and action separate. Test a counterexample or a withdrawal. Synthetic fixtures only.

请从一个可以复现的问题开始，说明谁能决定、在哪个库和项目内生效。先补隔离用例，再修改共享逻辑。入库、检索、审核和行动各自核对。至少测试一次反例或撤回。只使用合成资料。

## Local checks · 本地验证

Use Node.js 24.12 or newer, a POSIX shell, npm, Git and tar. After installation these checks run without a model, account or network. Run from the repository root.

使用 Node.js 24.12 或更高版本、POSIX shell、npm、Git 和 tar。在仓库根目录执行。安装后不需要模型、账号或联网即可验证。

```sh
npm ci --ignore-scripts
npm run verify
```

This covers types, disposable-vault tests, an independent CLI and MCP handoff, and a clean-room export. A green run verifies the stated invariants only. Keep local data, sessions, connection settings, screenshots and private examples outside the reviewed paths.

检查包括类型、临时库、独立 CLI 与 MCP 客户端交接，以及解包重建。通过只说明相应用例成立。原始资料、会话、连接设置、截图和私人案例不要进入公开清单。

Use `npm test` for the suite. It sets a Chinese baseline for localized assertions and automatic reply language for that process. Bilingual checks explicitly select each language. Your CLI preferences stay unchanged.

全套测试使用 `npm test`。测试进程以中文界面和自动回复语言为基准，双语用例分别指定所需语言。这不会更改你的命令行偏好。

## Interfaces and exports · 接口与导出

Keep the [interface contract](../INTERFACES.md) compatible. Additive features need a capability flag, read-only and project-bound tests, and the same semantics in both languages. A breaking change needs a new contract version. Explain the migration and include a failed negotiation test.

请保持[接入契约](../INTERFACES.md)兼容。增量能力要能发现，要覆盖只读和项目绑定连接，中英文语义一致。破坏兼容性的修改须变更契约版本，说明迁移路径并测试拒绝旧版本。

New files default to private. Review each public path in [the exporter](../scripts/package-source.mjs), then regenerate ignore rules. After staging only the reviewed files in a clean repository, check that the index matches the source. Pick a fresh output directory.

新增文件默认为私有。逐一审核[导出清单](../scripts/package-source.mjs)中的公开路径，再生成忽略规则。在干净仓库内仅暂存复核过的文件，核对索引与工作树。请选择全新的输出目录。

```sh
node scripts/package-source.mjs --write-ignore
git diff --cached --check
npm run release:source -- --check-index --out .local/release-candidate
```

Read the archive listing and verify the checksum. Review the full history and publication authorization separately. No command above publishes or uploads anything.

请核对包内文件清单与校验和。Git 历史和发布授权需单独核实。上述命令仅在本机操作。
