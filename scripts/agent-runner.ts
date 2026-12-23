// The workbench coordinates tasks and verifies sources. The executable
// receives one bounded request, never the database or a connection to it.
import { invokeAgent } from '../src/agent-bridge.ts';
import { schemas, type AgentJob, type AgentReply } from '../src/agent-model.ts';
import { checkQuotes } from './verify-quote.ts';

export function agentRunner(reply: (message: AgentReply) => void) {
  const active = new Map<string, { id: string; controller: AbortController }>();
  function start(job: AgentJob) {
    if (!job || typeof job.id !== 'string' || !/^[a-f0-9]{24}$/.test(job.id)) return;
    const id = job.id;
    const respond = (data: Omit<AgentReply, 'kind' | 'id'>) => reply({ kind: 'agent', id, ...data });
    if (job.kind === 'agent-stop') {
      for (const call of active.values()) if (call.id === id) call.controller.abort();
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
    const controller = new AbortController();
    const { signal } = controller;
    active.set(channel, { id, controller });
    const timeout = setTimeout(() => controller.abort(), 315000);
    const progress = (s: string) => respond({ progress: s });
    void (async () => {
      try {
        const value = await invokeAgent(job.step, job.prompt, schemas[job.step], { signal, progress });
        signal.throwIfAborted();
        if (JSON.stringify(value.data).length > 128000) throw Error('Agent 输出过大。');
        if (web && value.visits.some((v) => v.opened)) {
          progress('逐字核对已打开的公开原页');
          await checkQuotes(
            (value.data as { leads?: unknown }).leads,
            value.visits,
            signal,
            undefined,
            job.archive === true,
          );
          signal.throwIfAborted();
        }
        respond({ value });
      } catch (e) {
        const error = signal.aborted
          ? '请求已停止或超时。'
          : e instanceof Error && /^(Agent |请指定本机 Agent|无法启动本机 Agent)/.test(e.message)
            ? e.message
            : 'Agent 处理未完成，请检查本机接入设置。';
        respond({ error });
      } finally {
        clearTimeout(timeout);
        active.delete(channel);
      }
    })();
  }
  return {
    start,
    stop: () => {
      for (const c of active.values()) c.controller.abort();
    },
  };
}
