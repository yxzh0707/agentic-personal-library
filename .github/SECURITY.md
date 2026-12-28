# Security · 安全边界

Use a trusted, local account and a separate vault for each trust boundary. Project binding limits a specific tool connection. A local program with filesystem access can still read files directly. Keep the browser service on loopback. Run agents with the smallest set of tools and permissions they need. Start read-only. Do not attach credentials to model prompts or pass shell access to a document.

仅在受信任的本机账户中使用。不同信任范围使用独立资料库。项目绑定限定工具连接，受信任程序自身仍可能持有本机文件权限。工作台只监听回环地址。默认给 Agent 只读连接，再按需开放工具。凭据不能进入模型输入，资料内容不授权运行命令。

Owner-only readings live outside the ordinary store. Ingest checks identifiers, fingerprints and exact parsed passages against these readings. It cannot diagnose paraphrases or every re-encoding. Pass only material explicitly selected for the agent and verify its provenance upstream.

本人专用资料与普通原件分开保存。输入检查会核对编号、指纹以及完全匹配的解析段落。改写和重新编码可能无法识别。请从源头确认授权，仅向 Agent 提供明确选定的材料。

If you find a problem, use private vulnerability reporting on the repository when available. Otherwise ask the maintainer for a private channel without describing the issue in public. Include the affected revision, operating system and a minimal synthetic example. Leave out actual data, vaults, access tokens, private paths, user conversations and exported connection files.

若发现问题，请优先使用仓库提供的私密报告功能。尚未开放时先联系维护者确认私密渠道，不公开问题细节。提供受影响版本、操作系统和最小合成用例，移除真实资料、库文件、令牌、个人路径、会话和连接配置。

An export checks an explicit file list and a small set of high-risk patterns. Review the content and Git history yourself before distribution. Private data deliberately copied into an allowed source file may evade automated checks.

导出程序检查固定清单与部分敏感模式。发布前仍需逐项复核内容和 Git 历史。放入允许路径的私人文字可能无法自动识别。

The [Node permission model](https://nodejs.org/api/cli.html#--allow-net) needs a network grant even for a loopback listener on Node 25 and later. Only the desk and workbench HTTP launchers add that flag. When supported, they [drop the grant](https://nodejs.org/api/process.html#processpermissiondropscope-reference) after binding. On older runtimes network restrictions must come from the operating system. An offline workbench disables configured online tasks. It does not provide process isolation for untrusted code.

从 Node 25 起，即使只监听回环地址也需要网络权限。启动脚本只为两个 HTTP 入口添加对应标志。支持运行时撤销的平台在监听成功后立即收回授权。旧版运行时仍需依赖系统网络限制。离线模式停用配置的在线任务，不能隔离不受信任的程序。
