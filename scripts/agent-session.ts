import { tr, errorMessage } from '../src/locale.ts';
// Launch one local, tool-based conversation without editing any client config.
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { connection } from '../src/connection.ts';
import { home, openVault } from '../src/storage.ts';
import { bindFolder } from '../src/sync.ts';
import { agentEnv, executable } from '../src/agent-bridge.ts';
import { ensure } from '../src/parse.ts';

try {
  const { values: v } = parseArgs({
    options: {
      'read-only': { type: 'boolean' },
      owner: { type: 'boolean' },
      project: { type: 'string' },
      folder: { type: 'string' },
      json: { type: 'boolean' },
    },
  });
  ensure(!(v.owner && v['read-only']), '请选择只读、普通或本人确认其中一种模式');
  const dir = home(),
    opts = {
      mode: v.owner ? 'owner' : v['read-only'] ? 'read-only' : 'contribute',
      project: v.project,
      folder: v.folder,
    };
  const config = connection(dir, opts);
  const session = v.json ? undefined : process.env.LIBRARY_AGENT_SESSION;
  if (!v.json)
    ensure(session, '请用 ./library agent --json 生成 MCP 配置，或为本机终端指定 LIBRARY_AGENT_SESSION。');
  const command = session ? executable(session) : null;
  openVault(dir, false, true).close();
  if (opts.folder) bindFolder(opts.folder, dir);
  if (!command) process.stdout.write(JSON.stringify(config, null, 2) + '\n');
  else {
    const result = spawnSync(command, [], {
      env: { ...agentEnv(), LIBRARY_MCP_CONFIG: JSON.stringify(config) },
      stdio: 'inherit',
    });
    ensure(!result.error, '无法启动本机会话。可用 ./library agent --json 生成 MCP 配置。');
    process.exitCode = result.status ?? 1;
  }
} catch (e) {
  console.error(
    e instanceof Error && /[\u4e00-\u9fff]/u.test(e.message)
      ? errorMessage(e.message)
      : tr('请核对参数和资料目录。参考 ./library --help'),
  );
  process.exitCode = 1;
}
