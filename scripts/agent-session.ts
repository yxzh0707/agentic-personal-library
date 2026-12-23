// Launch one local, tool-based conversation without editing any client config.
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { connection, sessionArgs } from '../src/connection.ts';
import { home, openVault } from '../src/storage.ts';
import { bindFolder } from '../src/sync.ts';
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
  openVault(dir, false, true).close();
  if (opts.folder) bindFolder(opts.folder, dir);
  if (v.json) process.stdout.write(JSON.stringify(config, null, 2) + '\n');
  else {
    const result = spawnSync('codex', sessionArgs(dir, opts, process.env.LIBRARY_MAIN_MODEL), {
      stdio: 'inherit',
    });
    ensure(
      !result.error,
      '无法启动 Codex CLI，请核对安装和登录状态。也可用 ./library agent --json 获取接入配置。',
    );
    process.exitCode = result.status ?? 1;
  }
} catch (e) {
  console.error(
    e instanceof Error && /[\u4e00-\u9fff]/u.test(e.message)
      ? e.message
      : '请核对参数和资料目录。参考 ./library --help',
  );
  process.exitCode = 1;
}
