// Local evidence first. A human, an MCP client and an optional generator
// start with the same originals, reviewed interpretations and field results.
import type { DatabaseSync } from 'node:sqlite';
import { tr } from './locale.ts';
import { researchTools, type tools } from './agent-tools.ts';
import {
  missingAnchors,
  overviewRequested,
  questionEvidence,
  retrievalQuery,
  type Evidence,
} from './evidence.ts';
import { anchors, fold } from './knowledge.ts';
import { historyRequested } from './projects.ts';
import { checkBudget, validText } from './parse.ts';
import { guardReading } from './personal.ts';

type Context = ReturnType<typeof researchTools>;
type LocalRequest = {
  context: Context;
  question: string;
  progress: (message: string) => void;
  plan?: object;
  past: readonly unknown[];
  outline?: boolean;
  budget?: number;
};
export type Synthesis = {
  evidence: Evidence[];
  sources: ReturnType<Context['call']>['sources'];
  prepared: string;
  taskRefs?: number[][];
  omitted?: number;
};
const toolTitles = {
  list_sources: '目录',
  find_sources: '原文',
  read_source: '展开原文',
  find_experience: '已审经验',
  find_knowledge: '已审判断',
  prepare_request: '拟定采集要求',
};

export const finalBudget = { chars: 18200, rows: 48 };
// Keep the internal addresses for readers. Model references are one-based,
// scoped to this packet and do not expose private paths, IDs or owner notes.
export function present(
  { sources, evidence }: Synthesis,
  { checks, comparisons, questions }: ReturnType<typeof assess>,
) {
  const directory = sources.map(({ document, title, originalTitle, author, parts, latestSaved }) => ({
    document,
    title,
    originalTitle: title === originalTitle ? undefined : originalTitle,
    author,
    parts,
    latestSaved,
  }));
  const refs =
    (comparisons || questions) && evidence.flatMap((r, i) => (r.kind === 'source' ? [i + 1] : []));
  return {
    directory,
    cautions: checks.map((c) => c.message),
    ...(questions && refs ? { questionRefs: questions.map((q) => q.refs.map((n) => refs[n - 1])) } : {}),
    ...(comparisons && refs
      ? { comparisons: comparisons.map((pair) => pair.map((n) => refs[n - 1])) }
      : {}),
    evidence: evidence.map(
      ({ id, pins, challengePins, url, sourceVersion, originalTitle, linkedFrom, ...e }, i) => {
        const origin =
          linkedFrom &&
          evidence.find(
            (r) => r.kind === 'source' && r.id === linkedFrom.id && r.revision === linkedFrom.revision,
          );
        const indices = (addresses: Evidence['pins']) =>
          addresses
            ?.map(
              (pin) =>
                evidence.findIndex(
                  (r) =>
                    r.kind === 'source' &&
                    r.id === pin.id &&
                    r.revision === pin.revision &&
                    r.part === pin.part,
                ) + 1,
            )
            .filter(Boolean);
        const sourceRefs = indices(pins);
        const challengeRefs = indices(challengePins);
        return {
          ref: i + 1,
          ...e,
          originalTitle: originalTitle === e.title ? undefined : originalTitle,
          linkedFrom:
            linkedFrom && origin?.document
              ? { document: origin.document, part: linkedFrom.part }
              : undefined,
          sourceRefs,
          ...(challengeRefs
            ? { challengeRefs, unseenChallenges: challengePins!.length - challengeRefs.length }
            : {}),
          unseenPins: pins && sourceRefs ? pins.length - sourceRefs.length : undefined,
        };
      },
    ),
  };
}

export function collector(request: LocalRequest, state: Synthesis) {
  const { plan, past, context, progress } = request;
  const { evidence, sources } = state;
  // The second tool pass may use shorter terms or request a directory number.
  // Preserve the owner's request for latest snapshots through that pass too.
  const latestOnly = !context.scope.document && !historyRequested(request.question);
  const folder = context.shelf(request.question);
  const included = (e: { id: string; latestSaved?: boolean }) =>
    (!latestOnly || e.latestSaved !== false) && (!folder || (!folder.ambiguous && folder.ids.has(e.id)));
  let size = evidence.reduce((n, e) => n + e.text.length, 0);
  const initial =
    plan || request.outline
      ? { chars: request.budget ?? 8700, rows: request.budget ? 32 : 16 }
      : past.length
        ? { chars: 11900, rows: 23 }
        : { chars: 15100, rows: 32 };
  function append(rows: Evidence[], limits = initial) {
    let skipped = 0;
    for (const e of rows) {
      if (evidence.some((r) => r.kind === e.kind && r.id === e.id && r.part === e.part)) continue;
      if (size + e.text.length > limits.chars || evidence.length >= limits.rows) {
        skipped++;
        continue;
      }
      evidence.push(e);
      size += e.text.length;
    }
    if (skipped) state.omitted = (state.omitted ?? 0) + skipped;
    if (skipped) progress(tr('本轮上下文已满，另有 {0} 段未发送', skipped));
  }
  function lookup(name: keyof typeof tools, args: object) {
    const result = context.call({ name, ...args }, latestOnly);
    const rows = result.evidence.filter((e) => included(e) && (!e.linkedFrom || included(e.linkedFrom)));
    const directory = result.sources.filter(included);
    const count = rows.length + directory.length;
    progress(tr(toolTitles[name]) + (name === 'prepare_request' ? tr(' · 待本人确认') : ' · ' + count));
    if (result.sources.length) sources.splice(0, sources.length, ...directory.slice(0, 12));
    if (result.request) state.prepared = result.request;
    return rows;
  }
  function call(name: keyof typeof tools, args: object, limits = initial) {
    append(lookup(name, args), limits);
  }

  // Never pull the entire bibliography. Prefer one missing reference per
  // judgment. Every unavailable pin remains explicitly unverified.
  let checks = 0;
  const checked = new Set<Evidence>();
  function checkPins(limits = initial) {
    for (const row of evidence) {
      if (!row.pins || checked.has(row) || checks >= 4) continue;
      checked.add(row);
      // A counterexample has its own source. Never count it as support.
      for (const group of [row.challengePins, row.pins]) {
        if (!group || checks >= 4) continue;
        for (const pin of group) {
          if (evidence.some((e) => e.kind === 'source' && e.id === pin.id && e.part === pin.part)) continue;
          const part = context.readPin(pin);
          if (!part || !included(part) || part.role === 'system' || part.role === 'tool') continue;
          append([{ ...part, match: 'citation' }], limits);
          checks++;
          break;
        }
      }
    }
  }
  return { call, append, lookup, checkPins, included, folder };
}

export function collectLocal(
  request: LocalRequest,
  state: Synthesis,
  { lookup, append, checkPins, included, folder }: ReturnType<typeof collector>,
) {
  const { question, context, progress, plan } = request;
  const { sources } = state;
  const query = retrievalQuery(question);
  let originals = lookup('find_sources', { query });
  if (folder) {
    append(originals);
    return;
  }
  // A long goal may have low lexical coverage even when it explicitly names a topic.
  // Retry once locally without widening the selected scope.
  if (!originals.length && !anchors(query)) {
    const compact = (s: string) => fold(s).replace(/[\s_-]+/gu, '');
    const goal = compact(question);
    const [term] = context
      .topicCandidates(question)
      .map((path) => path.split('/').at(-1)!)
      .filter((leaf) => compact(leaf).length >= 2 && goal.includes(compact(leaf)))
      .sort((a, b) => b.length - a.length);
    if (term && compact(term) !== compact(query)) {
      progress(tr('用目标中的已有主题补查原文'));
      originals = lookup('find_sources', { query: term });
    }
  }

  const knowledge = lookup('find_knowledge', { query });
  const experience = context.info.experienceCount ? lookup('find_experience', { query }) : [];
  if (!context.info.experienceCount) progress(tr('当前范围暂无已审经验'));
  const overview = overviewRequested(question);
  const within =
    context.scope.document || context.scope.project || context.scope.topic || context.scope.selection;
  const focused = context.scope.document || (context.info.total === 1 && (plan || request.outline));
  if (!originals.length && !anchors(query) && (overview || (within && focused))) {
    const preview = context.call({ name: 'list_sources' }).sources.filter(included).slice(0, 8);
    sources.push(...preview);
    if (within) {
      for (const d of preview.slice(0, overview ? 4 : 1))
        for (const e of lookup('read_source', { document: d.document, part: 1 }))
          if (e.role !== 'system' && e.role !== 'tool') originals.push({ ...e, match: 'preview' });
    }
  }

  // Protect a slot in every nonempty layer and check the leading citations
  // before filling the remaining budget with neighbours. Never cut a quote.
  const groups = [originals, knowledge, experience];
  append(groups.flatMap((rows) => rows.slice(0, 1)));
  checkPins();
  append(groups.flatMap((rows) => rows.slice(1)));
  checkPins();
}

function coverage(evidence: Evidence[], request: Pick<LocalRequest, 'context' | 'question'>) {
  const originals = evidence.filter((e) => e.kind === 'source');
  const key = (r: { id: string; revision?: number; part: number }) => [r.id, r.revision, r.part].join('#');
  const seen = new Set(originals.map(key));
  const pins = new Set(
    evidence.flatMap((row) => [...(row.pins ?? []), ...(row.challengePins ?? [])].map(key)),
  );
  return {
    characters: evidence.reduce((sum, r) => sum + r.text.length, 0),
    sourceGroups: request.context.sourceGroups(originals),
    pinned: pins.size,
    includedPins: [...pins].filter((k) => seen.has(k)).length,
    counterexamples: evidence.filter((r) => r.recheck === 'counterexample').length,
    historical: evidence.filter((r) => r.latestSaved === false).length,
    originals: new Set(originals.map((e) => e.id)).size,
    passages: originals.length,
    available: request.context.overviewSize(request.question, originals),
    approved: evidence.filter((e) => e.kind !== 'source' && e.status === 'approved').length,
    web: evidence.filter((e) => e.kind === 'web').length,
  };
}

export function assess(
  state: Synthesis,
  request: Pick<LocalRequest, 'context' | 'question'>,
  topics?: string[],
) {
  const counts = coverage(state.evidence, request);
  const originals = state.evidence.filter((e) => e.kind === 'source');
  const missing = missingAnchors(request.question, originals);
  const comparisons = request.context.comparisons(originals);
  const questions = questionEvidence(request.question, originals);
  const updates = request.context.updates(topics ?? request.context.topicCandidates('', originals));
  const checks: { code: string; message: string }[] = [];
  function note(code: string, message: string) {
    checks.push({ code, message });
  }
  if (request.context.shelf(request.question)?.ambiguous)
    note('ambiguous_shelf', tr('多个目录有相同的末级路径。请先用 list_sources 确认完整目录后再查原文。'));
  else if (!originals.length) note('no_original', tr('本次没有匹配的原段，暂时无法核对出处。'));
  else if (originals.every((e) => e.via || e.match === 'preview' || e.match === 'title'))
    note('navigation', tr('原段由目录、标题或语义线索定位，请核对是否回答了问题。'));
  if (missing.length && originals.length)
    note('missing_anchors', tr('本轮原文未能核实这些编号或数值：{0}', missing.slice(0, 8).join(', ')));
  if (originals.some((e) => e.templateHint))
    note(
      'template_hint',
      tr('文件名、目录或多处待填字段提示部分内容可能是模板。核对实际执行记录后，再判断是否已完成。'),
    );
  if (counts.historical) note('history', tr('含历史版本，请按原有时间和条件解读。'));
  if (originals.some((e) => e.term))
    note('term', tr('请对照原文里的术语定义和映射规则，核实是否适用于本题。'));
  if (questions?.some((q) => !q.refs.length)) note('question_gaps', tr('部分问句还没找到可用的当前原段。'));
  if (comparisons.length)
    note('measurements', tr('有原文表述相同但数值不同。请核对双方的时间、范围和适用条件。'));
  if (counts.counterexamples) note('counterexample', tr('有经验收到反例反馈，复用前请核对项目交接。'));
  if (counts.sourceGroups < counts.originals)
    note('copies', tr('部分原件内容相同或来自同一网址，不能当作独立佐证。'));
  if (counts.includedPins < counts.pinned)
    note('missing_pins', tr('还有引用未展开，采用判断前请回查对应原段。'));
  if (updates.length) note('updates', tr('相关专题的依据已变化，请以本轮原件核对。'));
  if (state.omitted || (counts.available && counts.originals < counts.available))
    note('partial', tr('本次只选取了部分依据，缩小范围可进一步核对。'));
  if (originals.length && !counts.approved && !counts.web)
    note('source_only', tr('本次只找到原件，代表来源的说法。'));
  return {
    coverage: counts,
    originals,
    checks,
    updates,
    ...(questions ? { questions } : {}),
    ...(comparisons.length ? { comparisons } : {}),
  };
}

// A read-only handoff for an external agent. Keep the three evidence
// layers separate and leave policy, model and network access with the host.
export function localBrief(db: DatabaseSync, dir: string, goal: unknown, scope: unknown, budget?: unknown) {
  const question = validText(goal, 3000, '学习目标');
  guardReading(db, Buffer.from(question));
  if (budget !== undefined) checkBudget(budget);
  return researchBrief(researchTools(db, dir, scope, !historyRequested(question)), question, budget);
}

export async function researchBrief(context: Context, question: string, budget?: number) {
  const state: Synthesis = { evidence: [], sources: [], prepared: '' };
  const request: LocalRequest = { context, question, progress: () => {}, past: [], outline: true, budget };
  await context.prepare(retrievalQuery(question));
  collectLocal(request, state, collector(request, state));
  context.assertCurrent();
  const topics = context.topicCandidates(question, state.evidence);
  const scope = context.scope;
  return {
    goal: question,
    scope,
    revision: context.revision,
    total: context.info.total,
    ...assess(state, request, topics),
    topics,
    knowledge: state.evidence.filter((e) => ['annotation', 'study', 'observation'].includes(e.kind)),
    experience: state.evidence.filter((e) => e.kind === 'experience'),
    next: tr(
      '先给出可验证的目标，把问题拆成 1 到 5 项。每项列出库内依据、缺口、验证条件和可选的脱敏公开问题。先请本人核对公开问题。未确认勿联网，既有范围不可扩大。综合时逐条回引原文，给出适用场景、反例与一次练习。新结论只作草稿。',
    ),
  };
}
