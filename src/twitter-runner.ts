import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensure } from './parse.ts';
import { cliText } from './twitter.ts';
import { type Candidate } from './x.ts';

export function twitterAuthConfigured(env = process.env) {
  const provided = env.TWITTER_COOKIE_STRING ?? '';
  return !!(
    (env.TWITTER_AUTH_TOKEN?.trim() || /(?:^|;)\s*auth_token=[^;\s"']+/i.test(provided)) &&
    (env.TWITTER_CT0?.trim() || /(?:^|;)\s*ct0=[^;\s"']+/i.test(provided))
  );
}
export function withoutTwitter(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !name.startsWith('TWITTER_')));
}
export function readTwitter(target: Candidate) {
  ensure(
    twitterAuthConfigured(),
    'twitter-cli 尚未配置登录，未访问浏览器。可用公开通道或导入已导出的 JSON。',
  );
  const local = fileURLToPath(new URL('../.local/twitter-cli/bin/twitter', import.meta.url));
  const command = existsSync(local) ? local : 'twitter';
  // No inherited browser profiles, project configs, model keys or verbose error logs.
  const dir = mkdtempSync(join(tmpdir(), 'library-twitter-'));
  const env: NodeJS.ProcessEnv = {
    HOME: dir,
    PATH: process.env.PATH,
    LANG: 'en_US.UTF-8',
    PYTHONUTF8: '1',
    XDG_CONFIG_HOME: dir,
    XDG_CACHE_HOME: dir,
  };
  for (const k of ['TWITTER_COOKIE_STRING', 'TWITTER_AUTH_TOKEN', 'TWITTER_CT0'])
    if (process.env[k]) env[k] = process.env[k];
  try {
    // Request an article first. Only the matching original is eligible in a thread.
    for (const argv of [
      ['article', target.id, '--json'],
      ['tweet', target.id, '-n', '1', '--json'],
    ]) {
      const r = spawnSync(command, argv, {
        cwd: dir,
        env,
        encoding: 'utf8',
        timeout: 35_000,
        maxBuffer: 5 * 1024 * 1024,
      });
      ensure(!r.error, '未能启动 twitter-cli 或读取超时，请检查本地安装和网络');
      if (r.status !== 0) continue;
      let data: unknown;
      try {
        data = JSON.parse(r.stdout);
      } catch {
        throw new Error('twitter-cli 没有返回标准 JSON');
      }
      return cliText(data, target);
    }
    throw new Error('twitter-cli 暂时无法读取该原帖，请核对公开状态与登录。');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
