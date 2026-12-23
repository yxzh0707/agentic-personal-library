// One process per task. Only the local operator can choose the executable.
// The adapter owns its client, credentials, policies, model and interactive state.
import { spawn } from 'node:child_process';
import { accessSync, constants, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import type { ModelResult, Step, Visit } from './agent-model.ts';
import { ensure } from './parse.ts';

export type Task = Step | 'identify' | 'discover';
export type Image = { bytes: Buffer; name: string };

export function executable(value: string | undefined) {
  ensure(value && isAbsolute(value) && !/[\x00-\x1f]/.test(value), '请指定本机 Agent 可执行文件的绝对路径');
  try {
    accessSync(value, constants.X_OK);
    if (statSync(value).isFile()) return value;
  } catch {
    /* Never print a local path or the command. */
  }
  throw new Error('Agent 程序不可用，请检查本机路径与执行权限。');
}

export function agentEnv() {
  const { HOME, LANG, PATH, TMPDIR } = process.env;
  return { HOME, LANG, PATH, TMPDIR };
}

// Only search events from the trusted adapter, never fields in generated
// text, may describe visited pages. Raw page content stays with the verifier.
function recordVisit(visits: Map<string, Visit>, raw: unknown) {
  if (!raw || typeof raw !== 'object') return;
  const r = raw as Record<string, unknown>;
  if (typeof r.url !== 'string' || r.url.length > 2048 || !URL.canParse(r.url)) return;
  const u = new URL(r.url);
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return;
  u.hash = '';
  const old = visits.get(u.href);
  const opened = r.opened === true;
  if (!old && visits.size >= (opened ? 320 : 140)) return;
  const text = opened && typeof r.snippet === 'string' ? r.snippet.slice(0, 1200) : '';
  visits.set(u.href, {
    url: u.href,
    title: ((typeof r.title === 'string' && r.title) || old?.title || u.hostname).slice(0, 220),
    opened: opened || !!old?.opened,
    snippet: text.length > (old?.snippet.length ?? 0) ? text : old?.snippet || '',
  });
}

export async function invokeAgent(
  task: Task,
  prompt: string,
  schema: object,
  opts: { images?: Image[]; signal?: AbortSignal; progress?: (s: string) => void } = {},
): Promise<ModelResult> {
  opts.signal?.throwIfAborted();
  const command = executable(process.env.LIBRARY_AGENT);
  const web = task === 'web' || task === 'discover';
  // Each caller validates its own content and citations. Reject empty results
  // and replies for a different task before handing anything to that caller.
  const fields = 'properties' in schema && schema.properties ? Object.keys(schema.properties) : [];
  const dir = mkdtempSync(join(tmpdir(), 'library-task-'));
  try {
    const images = (opts.images || []).map(({ name, bytes }, i) => {
      const ext = extname(name);
      ensure(task === 'identify' && /^\.(png|jpg|jpeg|webp)$/i.test(ext), '仅图片识别任务支持截图');
      const file = join(dir, 'image-' + (i + 1) + ext);
      writeFileSync(file, bytes, { mode: 0o600, flag: 'wx' });
      return file;
    });
    const input = JSON.stringify({ version: 1, task, web, prompt, schema, images }) + '\n';
    return await new Promise<ModelResult>((resolve, reject) => {
      const grouped = !!opts.signal;
      const child = spawn(command, [], {
        cwd: dir,
        env: agentEnv(),
        stdio: ['pipe', 'pipe', 'ignore'],
        detached: grouped,
      });
      const visits = new Map<string, Visit>(),
        queries = new Set<string>();
      let output: object | undefined,
        failure = '',
        total = 0;
      let hardStop: ReturnType<typeof setTimeout> | undefined;
      function kill(sig: NodeJS.Signals) {
        if (!child.pid) return;
        try {
          if (grouped) process.kill(-child.pid, sig);
          else child.kill(sig);
        } catch {
          /* Already exited. */
        }
      }
      function stop(error: string) {
        if (failure) return;
        failure = error;
        kill('SIGTERM');
        hardStop = setTimeout(() => kill('SIGKILL'), 2500);
      }
      const cancel = () => stop('已停止本次请求。');
      opts.signal?.addEventListener('abort', cancel, { once: true });
      const timer = setTimeout(() => stop('Agent 处理超时，请缩小范围重试。'), 300000);
      child.on('error', () => stop('无法启动本机 Agent。'));
      child.stdin.on('error', () => {
        /* Process exit is authoritative. */
      });
      child.stdout.on('data', (buf) => {
        total += buf.length;
        if (total > 16 * 1024 * 1024) {
          stop('Agent 输出过大。');
          child.stdout.destroy();
        }
      });
      const invalid = 'Agent 返回格式无效，请检查接入协议和任务结果。';
      createInterface({ input: child.stdout }).on('line', (line) => {
        if (failure || !line.trim()) return;
        try {
          if (output) return stop(invalid);
          const event = JSON.parse(line);
          if (
            event.type === 'result' &&
            event.data &&
            typeof event.data === 'object' &&
            !Array.isArray(event.data)
          ) {
            if (
              line.length > 512000 ||
              (fields.length && !fields.some((k) => Object.hasOwn(event.data, k)))
            )
              return stop(invalid);
            output = event.data;
            return;
          }
          if (!web || event.type !== 'search') return stop(invalid);
          const q = typeof event.query === 'string' ? event.query.trim().slice(0, 220) : '';
          if (q && !queries.has(q) && queries.size < 16) {
            queries.add(q);
            opts.progress?.('检索 · ' + q);
          }
          if (Array.isArray(event.results)) for (const v of event.results) recordVisit(visits, v);
        } catch {
          stop(invalid);
        }
      });
      child.on('close', (code) => {
        opts.signal?.removeEventListener('abort', cancel);
        clearTimeout(timer);
        clearTimeout(hardStop);
        if (failure || code !== 0 || !output) {
          reject(new Error(failure || (code === 0 ? invalid : 'Agent 未完成任务，请检查本机接入配置。')));
          return;
        }
        resolve({
          data: output,
          visits: [...visits.values()].sort((a, b) => Number(b.opened) - Number(a.opened)).slice(0, 180),
          queries: [...queries],
        });
      });
      child.stdin.end(input);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
