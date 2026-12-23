// A single, ephemeral Codex process per model call. Only the public-search
// operation gets web access. No vault, web server token or X credentials.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { codexArgs } from '../src/codex.ts';
import { schemas, type AgentJob, type AgentReply, type Visit } from '../src/agent-model.ts';
import { checkQuotes } from './verify-quote.ts';

export function agentRunner(reply: (message: AgentReply) => void) {
  // Only planned, independent public questions may use the second web slot.
  const active = new Map<string, { id: string; stop: () => void }>();
  function start(job: AgentJob) {
    if (!job || typeof job.id !== 'string' || !/^[a-f0-9]{24}$/.test(job.id)) return;
    const id = job.id;
    const respond = (data: Omit<AgentReply, 'kind' | 'id'>) => reply({ kind: 'agent', id, ...data });
    if (job.kind === 'agent-stop') {
      for (const call of active.values()) if (call.id === id) call.stop();
      return;
    }
    if (
      job.kind !== 'agent' ||
      !Object.hasOwn(schemas, job.step) ||
      typeof job.prompt !== 'string' ||
      job.prompt.length > 480000
    )
      return respond({ error: '这次材料超过处理范围，请拆成较小的主题。' });
    const web = job.step === 'web';
    const channel =
      job.step === 'reflect' ? 'daily' : web ? (active.has('web') ? 'web2' : 'web') : 'interactive';
    if (
      active.has(channel) ||
      (web && active.has('interactive')) ||
      (channel === 'interactive' && (active.has('web') || active.has('web2')))
    )
      return respond({ error: '另一次处理还在收尾，请稍后重试。' });
    const dir = mkdtempSync(join(tmpdir(), 'library-assistant-'));
    try {
      const file = join(dir, 'response.json');
      writeFileSync(file, JSON.stringify(schemas[job.step]), { mode: 0o600 });
      const verification = new AbortController();
      const { PATH, HOME, LANG, CODEX_HOME, TMPDIR } = process.env;
      const child = spawn(
        'codex',
        codexArgs(file, !['organize', 'reflect'].includes(job.step), web, ['--json']),
        {
          cwd: dir,
          env: { PATH, HOME, LANG, CODEX_HOME, TMPDIR },
          detached: true,
          stdio: ['pipe', 'pipe', 'ignore'],
        },
      );
      let stopped = false,
        message = '',
        failure = '',
        total = 0;
      const visits = new Map<string, Visit>(),
        queries = new Set<string>();
      function kill(signal: NodeJS.Signals) {
        if (child.pid)
          try {
            process.kill(-child.pid, signal);
          } catch {
            /* already exited */
          }
      }
      let hardStop: ReturnType<typeof setTimeout> | undefined;
      function stop() {
        if (stopped) return;
        stopped = true;
        verification.abort();
        if (child.exitCode !== null || child.signalCode) return;
        kill('SIGTERM');
        hardStop = setTimeout(() => kill('SIGKILL'), 2500);
      }
      active.set(channel, { id, stop });
      const timer = setTimeout(() => {
        failure = '本轮模型处理超时，请缩小范围重试。';
        stop();
      }, 315000);
      child.on('error', () => {
        failure = '启动 Codex 失败，请检查本机 CLI。';
      });
      child.stdin.on('error', () => {
        /* rely on process exit */
      });
      child.stdout.on('data', (chunk) => {
        total += chunk.length;
        if (total > 16 * 1024 * 1024) stop();
      });
      createInterface({ input: child.stdout }).on('line', (line) => {
        let event;
        try {
          event = JSON.parse(line);
        } catch {
          return;
        }
        if (event?.type !== 'item.completed') return;
        const item = event.item;
        if (item?.type === 'agent_message' && item.phase !== 'commentary' && typeof item.text === 'string')
          message = item.text;
        if (!web || item?.type !== 'web_search') return;
        const q = String(item.query || item.action?.query || '')
          .trim()
          .slice(0, 220);
        if (q && !queries.has(q) && queries.size < 16) {
          queries.add(q);
          respond({ progress: '检索 · ' + q });
        }
        if (!Array.isArray(item.results)) return;
        for (const r of item.results) {
          if (!r || typeof r.url !== 'string' || r.url.length > 2048 || !URL.canParse(r.url)) continue;
          const u = new URL(r.url);
          if (!['https:', 'http:'].includes(u.protocol) || u.password || u.username) continue;
          u.hash = '';
          const key = u.href,
            old = visits.get(key);
          // A search result by itself is a lead, never a verified quotation.
          const opened =
            /^turn\d+(view|find)\d+$/.test(String(r.ref_id)) || item.action?.type === 'open_page';
          if (!opened && !old && visits.size > 140) continue;
          const fragment = opened && r.snippet ? String(r.snippet).slice(0, 1200) : '';
          visits.set(key, {
            url: key,
            title: String(r.title || old?.title || u.hostname).slice(0, 220),
            // Never use a search snippet to attest the text of an opened page.
            snippet: fragment.length > (old?.snippet.length ?? 0) ? fragment : old?.snippet || '',
            opened: opened || !!old?.opened,
          });
        }
      });
      child.on('close', async (code) => {
        clearTimeout(hardStop);
        rmSync(dir, { recursive: true, force: true });
        try {
          if (stopped || code !== 0 || !message || message.length > 128000) throw new Error();
          const data = JSON.parse(message);
          const opened = [...visits.values()]
            .sort((a, b) => Number(b.opened) - Number(a.opened))
            .slice(0, 180);
          if (web && opened.some((v) => v.opened)) {
            respond({ progress: '逐字核对已打开的公开原页' });
            await checkQuotes(data?.leads, opened, verification.signal, undefined, job.archive === true);
            if (stopped) throw new Error();
          }
          respond({
            value: {
              data,
              visits: opened,
              queries: [...queries],
            },
          });
        } catch {
          respond({
            error: failure || 'Codex 未返回有效结果，请检查网络、账号和模型额度。没有改用其他模型。',
          });
        } finally {
          active.delete(channel);
          clearTimeout(timer);
        }
      });
      child.stdin.end(job.prompt);
    } catch {
      rmSync(dir, { recursive: true, force: true });
      respond({ error: '无法创建隔离的助手会话。' });
    }
  }
  return {
    start,
    stop: () => {
      for (const call of active.values()) call.stop();
    },
  };
}
