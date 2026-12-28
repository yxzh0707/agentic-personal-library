import { createHash } from 'node:crypto';
import { fold, measuredValues, numericAnchors, recordCodes } from './identifiers.ts';
import { ensure, validText, type Part } from './parse.ts';
export { fold, recordCodes };

export function digest(input: string | Buffer) {
  return createHash('sha256').update(input).digest('hex');
}

const segmenter = new Intl.Segmenter('zh-Hans', { granularity: 'word' });
const stop = new Set(
  '这个 那个 我们 希望 是不是 为什么 什么 如何 哪些 有关 这些 已经 还是 可以 一个 时候 需要 现在 关于 进行 问题 还有 比如 应该 比较 我的 自己 想法 一些 不是 可能 为了 对于 内容 我想 了解 相关 资料 全部 原文 自己 我们 以前 讨论 怎么 处理 找回 互相 其他 这份 下面 需要 可以 保留 一种 如果 之后 用户 助手 比如 只有 document source memory chat discussion notes note example draft conversation untitled the and this that are can with for from into'.split(
    ' ',
  ),
);
export function codeFilter(query: string) {
  const codes = recordCodes(query);
  if (!codes.length) return;
  return (text: string) => recordCodes(text).some((code) => codes.includes(code));
}
export const metrics = measuredValues;

// An identifier or a measured value is an address, not a loose bag of words.
// Compare normalized anchors, never substring-match a neighbouring record.
export function anchors(query: string) {
  const codes = recordCodes(query);
  if (!codes.length) return numericAnchors(query);
  return {
    keys: codes,
    extract: recordCodes,
    matches: (s: string) => recordCodes(s).some((k) => codes.includes(k)),
    numeric: false as const,
  };
}

// Long search boxes and research goals have different budgets. Keep every
// address whole. A separator prevents adjacent terms becoming a new unit or
// coordinate. Empty means that the required spelling itself would not fit.
export function compactAddress(text: string, limit: number) {
  const fixed = anchors(text);
  if (!fixed) return;
  let query = fixed.keys.join('；');
  if (query.length > limit) return '';
  for (const term of new Set(words(text).reverse())) {
    if (/\d/.test(term)) continue;
    if (query.length + term.length + 1 > limit) break;
    query += '；' + term;
  }
  return query;
}

export function words(t: string) {
  const keys: string[] = [];
  for (const p of segmenter.segment(fold(t))) {
    if (p.isWordLike && p.segment.length >= 2 && p.segment.length <= 48 && !stop.has(p.segment))
      keys.push(p.segment);
  }
  return keys;
}
// Preserve short compounds even when ICU splits them into individual
// Han characters. Keep verbatim search and indexing unchanged.
export function outlineTerms(t: string) {
  const result = new Set<string>();
  let run = '';
  function flush() {
    if (run.length >= 2 && !stop.has(run)) result.add(run);
    run = '';
  }
  for (const { segment, isWordLike } of segmenter.segment(fold(t))) {
    if (isWordLike && /^\p{Script=Han}$/u.test(segment)) {
      run += segment;
      if (run.length >= 4) flush();
      continue;
    }
    flush();
    if (!isWordLike || stop.has(segment) || /^\p{N}+$/u.test(segment) || segment.length > 48) continue;
    if (segment.length >= 2 || /^[a-z]$/i.test(segment)) result.add(segment);
  }
  flush();
  return [...result];
}
// Additional overlapping pairs make Chinese queries less sensitive to word boundaries.
export function searchable(t: string) {
  const keys = words(t);
  for (const match of fold(t).matchAll(/\p{Script=Han}{2,}/gu)) {
    const han = Array.from(match[0]);
    for (let i = 1; i < han.length; i++) {
      const key = han[i - 1] + han[i];
      if (!stop.has(key)) keys.push(key);
    }
  }
  return keys;
}

export type Citation = { part: number; quote: string; kind: string };
export type Draft = {
  brief: string;
  summary: string;
  topics: string[];
  tags: string[];
  claims: Citation[];
  practice?: { lesson: string; action: string; part: number } | null;
};
// Canonical storage remains compatible with existing drafts and citations.
// Accept English spellings at intake and when filtering from the CLI.
const aliases: Record<string, string> = {
  question: '提问',
  opinion: '观点',
  hypothesis: '假设',
  theory: '理论',
  plan: '计划',
  decision: '决策',
  action: '行动',
  status: '状态',
  result: '结果',
  correction: '修正',
  preference: '偏好',
  suggestion: '建议',
  reference: '参考',
};
export const kinds = Object.values(aliases);
export const englishKinds = Object.keys(aliases);
export function claimKind(kind: unknown) {
  if (typeof kind !== 'string') return;
  if (kinds.includes(kind)) return kind;
  const key = kind.toLowerCase();
  return Object.hasOwn(aliases, key) ? aliases[key] : undefined;
}

function labels(values: unknown, topic: boolean) {
  ensure(Array.isArray(values) && values.length <= 20, '主题和标签都需要数组，最多 20 项');
  const seen = new Set<string>();
  return values
    .map((raw) => {
      const name = validText(raw, topic ? 180 : 48, topic ? '主题' : '标签').normalize('NFKC');
      const pieces = name.split('/').map((x) => x.trim());
      ensure(
        pieces.length <= (topic ? 6 : 1) &&
          !/[\r\n\t]/.test(name) &&
          pieces.every((x) => !!x && x.length <= 48 && x !== '.' && x !== '..'),
        '无效主题路径或标签',
      );
      return pieces.join('/');
    })
    .filter((x) => !seen.has(fold(x)) && seen.add(fold(x)));
}

export const topicLabels = (values: unknown) => labels(values, true);
export function checkDraft(value: unknown, parts: Part[]): Draft {
  ensure(typeof value === 'object' && value !== null && !Array.isArray(value), '提案必须是 JSON 对象');
  const input = value as Record<string, unknown>;
  const keys = ['brief', 'summary', 'topics', 'tags', 'claims', 'question', 'practice'];
  ensure(
    Object.keys(input).every((k) => keys.includes(k)),
    '未知的提案字段。说话者、审批及升格状态不可由提案填写。',
  );
  const claims = input.claims;
  ensure(Array.isArray(claims) && claims.length <= 200, 'claims 需要数组，最多 200 项');
  const unique = new Set<string>();
  // Accept legacy question fields when updating a draft, but omit them from new revisions.
  const practice = input.practice;
  let suggestion: Draft['practice'] = null;
  if (practice != null) {
    ensure(typeof practice === 'object' && !Array.isArray(practice), '实践建议格式无效');
    const { lesson, action, part } = practice as Record<string, unknown>;
    ensure(
      Object.keys(practice).length === 3 &&
        typeof part === 'number' &&
        Number.isSafeInteger(part) &&
        parts[part - 1]?.n === part,
      '实践建议需要本篇的原文片段号',
    );
    suggestion = {
      lesson: validText(lesson, 300, '可学的方法'),
      action: validText(action, 500, '实践步骤'),
      part,
    };
  }
  const result: Draft = {
    practice: suggestion,
    brief: validText(input.brief, 320, '简报'),
    summary: input.summary === '' ? '' : validText(input.summary, 6000, '摘要'),
    tags: labels(input.tags, false),
    topics: labels(input.topics, true),
    claims: claims.map((c) => {
      const kind = claimKind(c?.kind);
      ensure(
        c &&
          typeof c === 'object' &&
          Object.keys(c).every((k) => ['part', 'quote', 'kind'].includes(k)) &&
          Number.isSafeInteger(c.part) &&
          c.part > 0 &&
          kind,
        '摘录只接受 part、quote、kind，请核对分类',
      );
      const p = parts[c.part - 1];
      const quote = validText(c.quote, 450, '摘录');
      ensure(p && p.n === c.part && p.text.includes(quote), '原文片段 ' + c.part + ' 中找不到该逐字引文');
      const key = JSON.stringify([p.n, quote]);
      ensure(!unique.has(key), '请去除重复的原文引文');
      unique.add(key);
      return { part: p.n, quote, kind };
    }),
  };
  return result;
}

export type Entry = { id: string; sha: string; title: string; topics: string[]; tags: string[] };

// These words are useful in a verbatim search but poor filing suggestions for
// an English headline. Leave search tokenization and the existing index alone.
const genericWords = new Set(
  'an at as do does did be by am is was were it its to of we our you your me my in on if but or so they them their he him she her has had have about who why what when where which how will would should may could more than then not out up use using post article tweet https http www com'.split(
    ' ',
  ),
);
function keywords(title: string, parts: Part[]) {
  const hits = new Map<string, number>();
  const count = (s: string, w: number) => {
    for (const term of words(s.replace(/https?:\/\/\S+|@[a-z0-9_]+/gi, ' '))) {
      if (!genericWords.has(term) && !/^\p{N}+$/u.test(term)) hits.set(term, (hits.get(term) ?? 0) + w);
    }
  };
  count(title, 6);
  for (const part of parts) if (part.role !== 'system' && part.role !== 'tool') count(part.text, 1);
  return [...hits]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([t]) => t);
}

// Compile once for a project or a sync batch. Only paths explicitly supplied
// at intake and reviewed labels may guide later filing. A shared keyword
// alone never sends a document to a different folder.
export function filingGuide(library: Entry[], explicit: string[]) {
  const leaves = new Map<string, Set<string>>();
  const tags = new Map<string, Entry[]>();
  for (const path of [...explicit, ...library.flatMap((d) => d.topics)]) {
    const leaf = fold(path.split('/').at(-1)!);
    if (leaf.length < 2) continue;
    if (!leaves.has(leaf)) leaves.set(leaf, new Set());
    leaves.get(leaf)!.add(path);
  }
  for (const doc of library)
    for (const tag of new Set(doc.tags.map(fold))) {
      if (!tags.has(tag)) tags.set(tag, []);
      tags.get(tag)!.push(doc);
    }

  return (sample: string, keywords: string[]) => {
    const matches = new Map<string, number>();
    function mentioned(leaf: string) {
      if (!sample.includes(leaf)) return false;
      return (
        !/^[a-z0-9]+$/.test(leaf) || new RegExp('(?:^|[^a-z0-9])' + leaf + '(?![a-z0-9])').test(sample)
      );
    }
    for (const [leaf, paths] of leaves) {
      if (!mentioned(leaf)) continue;
      const candidates = [...paths].filter(
        (path) =>
          paths.size === 1 ||
          fold(path)
            .split('/')
            .slice(0, -1)
            .some((p) => p.length > 1 && mentioned(p)),
      );
      if (candidates.length === 1) matches.set(candidates[0], 5);
    }
    const common = new Map<Entry, number>();
    for (const word of keywords)
      for (const doc of tags.get(word) ?? []) common.set(doc, (common.get(doc) ?? 0) + 1);
    for (const [doc, n] of common)
      for (const path of doc.topics) {
        const named = (matches.get(path) ?? 0) >= 5;
        if (!named && (n < 2 || doc.topics.length !== 1)) continue;
        matches.set(path, Math.max(matches.get(path) ?? 0, (named ? 5 : 0) + Math.min(3, n)));
      }
    const ranked = [...matches].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    // Prefer the topics actually named. Ambiguous keyword-only ties abstain.
    if (!ranked.length || (ranked[0][1] < 5 && ranked[0][1] === ranked[1]?.[1])) return [];
    return ranked
      .filter(([, score], i) => i === 0 || score >= 5)
      .slice(0, 3)
      .map(([path]) => path);
  };
}

export function firstDraft(
  title: string,
  parts: Part[],
  explicit: string[] = [],
  suggest?: ReturnType<typeof filingGuide>,
): Draft {
  const tags = keywords(title, parts);
  const topics = explicit.length
    ? [...explicit]
    : (suggest?.(
        fold(
          [title, ...parts.filter((p) => p.role !== 'system' && p.role !== 'tool').map((p) => p.text)].join(
            '\n',
          ),
        ),
        tags,
      ) ?? []);
  if (!topics.length && tags.length) {
    const compactTitle = /^[\p{Script=Han}]{3,8}$/u.test(title) && !stop.has(title);
    topics.push(compactTitle ? title : tags[0]);
  }
  const intro = parts.find(
    (part) => part.role !== 'system' && part.role !== 'tool' && !/^#{1,6}\s+[^\n]+$/.test(part.text),
  );
  const brief =
    Array.from((intro?.text ?? title).replace(/^#+\s*/, ''))
      .slice(0, 145)
      .join('')
      .trim() || title;
  return checkDraft({ brief, summary: '', topics, tags, claims: [] }, parts);
}

export function lineage(path: string) {
  const parts = path.split('/');
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'));
}
export function topicTree(docs: Entry[]) {
  const branches = new Map<string, Set<string>>();
  const byId = new Map(docs.map((d) => [d.id, d.sha]));
  for (const doc of docs)
    for (const path of doc.topics.flatMap(lineage)) {
      if (!branches.has(path)) branches.set(path, new Set());
      branches.get(path)!.add(doc.id);
    }
  return [...branches]
    .sort(([a], [b]) => a.localeCompare(b, 'zh'))
    .map(([path, ids]) => ({
      path,
      count: new Set([...ids].map((id) => byId.get(id))).size,
      ids: [...ids],
    }));
}

// Propose overlap, never relocate a source. Subtopics must distinguish a proper
// subset of their parent. Identical member sets collapse to one suggestion.
export function clusters(docs: Entry[]) {
  const tree = topicTree(docs);
  const byId = new Map(docs.map((d) => [d.id, d]));
  const plans: { token: string; path: string; members: { id: string; title: string }[]; add: string[] }[] =
    [];
  // Distinct notes on one file are useful contexts, but never independent sources.
  const unique = (ids: Iterable<string>) => new Set(Array.from(ids, (id) => byId.get(id)!.sha));
  const all = docs.map((d) => d.id);
  for (const bucket of [{ path: '', ids: all, count: unique(all).size }, ...tree]) {
    if (bucket.count < 2 || bucket.path.split('/').length >= 6) continue;
    const terms = new Map<string, Set<string>>();
    for (const id of bucket.ids) {
      const doc = byId.get(id)!;
      for (const tag of doc.tags) {
        if (bucket.path.split('/').map(fold).includes(fold(tag))) continue;
        if (!terms.has(fold(tag))) terms.set(fold(tag), new Set());
        terms.get(fold(tag))!.add(id);
      }
    }
    const seen = new Set<string>();
    const candidates = [...terms].map(([tag, ids]) => ({ tag, ids, sources: unique(ids) }));
    for (const { tag, ids, sources } of candidates.sort(
      (a, b) => b.sources.size - a.sources.size || b.tag.length - a.tag.length,
    )) {
      if (sources.size < 2 || (bucket.path && sources.size === bucket.count)) continue;
      // A lone short word recurring in unrelated materials (e.g. a unit)
      // is not enough to propose a new global topic.
      if (
        !bucket.path &&
        Array.from(tag).length < 3 &&
        ![...ids].every((id) => fold(byId.get(id)!.title).includes(tag)) &&
        ![...ids].every((id) => byId.get(id)!.topics.some((path) => fold(path).split('/').includes(tag)))
      )
        continue;
      const members = [...ids].sort();
      const key = [...sources].sort().join(',');
      if (seen.has(key)) continue;
      const path = [bucket.path, tag].filter(Boolean).join('/');
      const old = tree.find((b) => fold(b.path) === fold(path));
      const add = members.filter((id) => !old?.ids.includes(id));
      if (!add.length) continue;
      seen.add(key);
      const record = {
        path: old?.path ?? path,
        members: members.map((id) => ({ id, title: byId.get(id)!.title })),
        add,
      };
      plans.push({ ...record, token: digest(JSON.stringify(record)).slice(0, 16) });
    }
  }
  return plans;
}
