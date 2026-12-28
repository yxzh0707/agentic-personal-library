import { tr } from '../src/locale.ts';
// A private pipe keeps child-process privileges out of the HTTP reader.
// Only defined tasks, index operations and existing X requests cross this pipe.
import { encoder, type Encoder } from '../src/retrieval.ts';
import type { LocalRequest } from '../src/query.ts';
import { executable } from '../src/agent-bridge.ts';
import { agentRunner } from './agent-runner.ts';
import type { AgentJob } from '../src/agent-model.ts';
import { fork, spawn, type ChildProcess } from 'node:child_process';
import { resolve, join } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const vault = process.env.LIBRARY_HOME!;
const args = process.argv.slice(2);
let offline = args.includes('--offline') || !process.env.LIBRARY_AGENT;
if (!offline) {
  try {
    executable(process.env.LIBRARY_AGENT);
  } catch {
    offline = true;
    console.error(tr('本机 Agent 不可用，工作台以离线模式启动。'));
  }
}
const env: NodeJS.ProcessEnv = {
  LIBRARY_HOME: vault,
  LIBRARY_LANG: process.env.LIBRARY_LANG,
  LIBRARY_REPLY_LANG: process.env.LIBRARY_REPLY_LANG,
  LIBRARY_NAV_PIPE: '1',
  LIBRARY_X_PIPE: offline ? '' : '1',
  LIBRARY_AGENT_PIPE: offline ? '' : '1',
  LIBRARY_ON_DEMAND: !offline && args.includes('--on-demand') ? '1' : '',
  PATH: process.env.PATH,
  LANG: process.env.LANG,
};
const app = fork(
  join(root, 'src/launch-workbench.ts'),
  args.filter((a) => a !== '--offline' && a !== '--on-demand'),
  {
    execArgv: [
      '--permission',
      ...(process.allowedNodeEnvironmentFlags.has('--allow-net') ? ['--allow-net'] : []),
      '--allow-addons',
      ...[
        'src',
        'web',
        'package.json',
        'node_modules',
        'scripts/model.json',
        'design.md',
        'AGENTS.md',
        '.agents/skills/library-research/SKILL.md',
      ].map((p) => '--allow-fs-read=' + join(root, p)),
      '--allow-fs-read=' + vault,
      '--allow-fs-write=' + vault,
    ],
    env,
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  },
);
let running: ChildProcess | undefined;
function cancel() {
  if (!running?.pid) return;
  try {
    process.kill(-running.pid, 'SIGTERM');
  } catch {
    /* already done */
  }
}
const runner = agentRunner((data) => {
  if (app.connected) app.send(data);
});
let local: Encoder | undefined,
  refreshing: ChildProcess | undefined,
  rerun = false;
function refresh() {
  if (refreshing) {
    rerun = true;
    return;
  }
  refreshing = spawn(join(root, 'library'), ['embed', '--json'], {
    env: { LIBRARY_HOME: vault, PATH: env.PATH, HOME: process.env.HOME, LANG: env.LANG },
    stdio: ['ignore', 'ignore', 'ignore'],
    cwd: root,
    timeout: 300000,
  });
  refreshing.on('error', () => {});
  refreshing.on('close', (code) => {
    refreshing = undefined;
    if (code !== 0) console.error(tr('本地导航索引未完成。可用 ./library embed 重新检查。'));
    if (rerun && app.connected) {
      rerun = false;
      refresh();
    }
  });
}
app.on('message', (job: LocalRequest | AgentJob | { requestId: string; summarize: boolean }) => {
  if (!job || typeof job !== 'object') return;
  if ('kind' in job && job.kind === 'nav-refresh') return refresh();
  if ('kind' in job && job.kind === 'nav-query') {
    if (
      !/^[0-9a-f]{24}$/.test(job.id) ||
      typeof job.text !== 'string' ||
      !job.text.trim() ||
      job.text.length > 350
    )
      return;
    let values: number[] | undefined;
    try {
      local ??= encoder();
      values = Array.from(local.encode([job.text], true)[0]);
    } catch {
      local = undefined;
    }
    if (app.connected) app.send({ kind: 'nav-result', id: job.id, values });
    return;
  }
  if (offline) return;
  if ('kind' in job) return runner.start(job);
  if (
    offline ||
    running ||
    !job ||
    typeof job.requestId !== 'string' ||
    !/^[\da-f]{20}$/.test(job.requestId) ||
    typeof job.summarize !== 'boolean'
  )
    return;
  const child = spawn(
    join(root, 'library'),
    ['x', '--for', job.requestId, '--json', ...(job.summarize ? [] : ['--no-organize'])],
    {
      stdio: ['ignore', 'pipe', 'ignore'],
      detached: true,
      cwd: root,
    },
  );
  running = child;
  let buffer = '',
    failed = false;
  const timer = setTimeout(cancel, 415000);
  child.on('error', () => {
    failed = true;
  });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    if (buffer.length < 64000) buffer += chunk;
  });
  child.on('close', (code) => {
    running = undefined;
    clearTimeout(timer);
    if (!app.connected) return;
    const reply: {
      requestId: string;
      state: string;
      id?: string;
      duplicate?: boolean;
      ready?: boolean;
      provider?: string;
    } = { requestId: job.requestId, state: 'failed' };
    try {
      const info = JSON.parse(buffer);
      const doc = info.items?.[0];
      if (!failed && doc && /^[a-f0-9]{20}$/.test(doc.id)) {
        reply.id = doc.id;
        reply.duplicate = !!doc.duplicate;
        reply.ready = !!doc.ready;
        reply.provider = doc.provider;
        reply.state = code === 0 ? 'saved' : 'partial';
      }
    } catch {
      /* no raw CLI output in the owner UI */
    }
    app.send(reply);
  });
});
for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.on(sig, () => {
    runner.stop();
    cancel();
    app.kill(sig);
  });
app.on('exit', (code) => {
  refreshing?.kill();
  runner.stop();
  cancel();
  process.exitCode = code ?? 0;
});
