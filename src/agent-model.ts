// Browser input never selects executable paths, model names, flags or schemas.
import { randomBytes } from 'node:crypto';
import { ensure } from './parse.ts';
import { proposalSchema, studySchema, string, integer, array, object as record } from './agent-tasks.ts';
import { tools } from './tool-contract.ts';
import { roles } from './research.ts';
import { verdicts } from './filing.ts';
import { uses } from './clusters.ts';

export const operations = [
  'none',
  'intake',
  'request',
  'pending',
  'research',
  'study',
  'organize',
  'handoff',
  'sync_project',
  'feedback',
  'save_note',
  'manage',
  'rehearse_feedback',
] as const;
export const answerLimits = { calls: 3, paragraphs: 24, chars: 2150 } as const;
export const schemas = {
  outline: record({
    gap: string,
    publicQuery: string,
    topic: string,
    refs: array(integer),
    outcome: string,
    tasks: {
      ...array(
        record({
          role: { type: 'string', enum: Object.keys(roles) },
          question: string,
          check: string,
          search: string,
          independent: { type: 'boolean' },
          refs: array(integer),
        }),
      ),
      minItems: 1,
      maxItems: 5,
    },
  }),
  report: record({
    overview: record({ text: string, refs: array(integer) }),
    findings: {
      ...array(
        record({
          task: integer,
          text: string,
          refs: array(integer),
          status: { type: 'string', enum: ['supported', 'partial', 'gap'] },
        }),
      ),
      minItems: 1,
      maxItems: 5,
    },
    application: record({ text: string, refs: array(integer) }),
    boundary: record({ text: string, refs: array(integer) }),
    exercise: string,
    next: string,
  }),
  answer: record({
    paragraphs: {
      ...array(record({ text: { ...string, maxLength: answerLimits.chars }, refs: array(integer) })),
      maxItems: answerLimits.paragraphs,
    },
    calls: {
      ...array(
        record({
          name: { type: 'string', enum: Object.keys(tools) },
          query: string,
          document: integer,
          part: integer,
        }),
      ),
      maxItems: answerLimits.calls,
    },
    action: { type: 'string', enum: operations },
    instruction: string,
  }),
  web: record({
    finding: string,
    gap: string,
    leads: array(
      record({ url: string, author: string, quote: string, label: string, contribution: string }),
    ),
  }),
  study: studySchema,
  reflect: record({
    observations: {
      ...array(
        record({
          title: string,
          body: string,
          limit: string,
          check: string,
          refs: { ...array(string), minItems: 1, maxItems: 8 },
        }),
      ),
      maxItems: 4,
    },
  }),
  organize: proposalSchema,
  grouping: record({
    groups: {
      ...array(
        record({
          document: integer,
          use: { ...string, enum: Object.keys(uses) },
          theme: { ...string, maxLength: 28 },
          part: integer,
          quote: { ...string, minLength: 1, maxLength: 120 },
        }),
      ),
      minItems: 1,
      maxItems: 8,
    },
  }),
  audit: record({
    findings: array(
      record({
        document: integer,
        code: { ...string, enum: verdicts },
        part: integer,
        quote: string,
        reason: string,
        target: string,
        other: integer,
        otherPart: integer,
        otherQuote: string,
      }),
    ),
  }),
};
export type Step = keyof typeof schemas;
// Only the local HTTPS verifier can attach a body. Model output never
// supplies a document and a body is never part of the public search prompt.
export type PageText = { body: string; title?: string; author?: string; published?: string };
export type Visit = {
  url: string;
  title: string;
  opened: boolean;
  snippet: string;
  verified?: 'page';
  page?: PageText;
  restricted?: boolean;
};
export type ModelResult = { data: unknown; visits: Visit[]; queries: string[] };
export type Generate = (
  step: Step,
  prompt: string,
  signal: AbortSignal,
  progress: (s: string) => void,
  archive?: boolean,
) => Promise<ModelResult>;
export type AgentJob =
  | { kind: 'agent'; id: string; step: Step; prompt: string; archive?: boolean }
  | { kind: 'agent-stop'; id: string };
export type AgentReply = {
  kind: 'agent';
  id: string;
  value?: ModelResult;
  progress?: string;
  error?: string;
};
export const generate: Generate = (step, prompt, signal, progress, archive = false) => {
  ensure(
    process.send && process.connected && process.env.LIBRARY_AGENT_PIPE === '1',
    '此工作台仅支持本地工具，联网助手未启动。',
  );
  signal.throwIfAborted();
  const id = randomBytes(12).toString('hex');
  return new Promise((resolve, reject) => {
    function finish() {
      clearTimeout(timer);
      process.off('message', receive);
      signal.removeEventListener('abort', cancel);
    }
    function cancel() {
      finish();
      if (process.connected) process.send?.({ kind: 'agent-stop', id } satisfies AgentJob);
      reject(new Error(signal.aborted ? '已停止本次请求。' : 'Agent 响应超时，请缩小范围重试。'));
    }
    function receive(reply: AgentReply) {
      if (reply?.kind !== 'agent' || reply.id !== id) return;
      if (reply.progress) {
        progress(reply.progress);
        return;
      }
      finish();
      if (reply.value) resolve(reply.value);
      else reject(new Error(reply.error || 'Agent 没有返回可核对的结果。'));
    }
    const timer = setTimeout(cancel, 330000);
    process.on('message', receive);
    signal.addEventListener('abort', cancel, { once: true });
    process.send!(
      {
        kind: 'agent',
        id,
        step,
        prompt,
        ...(step === 'web' && archive ? { archive: true } : {}),
      } satisfies AgentJob,
      (err) => {
        if (err) {
          finish();
          reject(new Error('助手已断开，请重启工作台。'));
        }
      },
    );
  });
};
