// The owner chooses the scope. Tool arguments cannot widen it. The same registry
// backs inspect, the local assistant and model calls.
import type { DatabaseSync } from 'node:sqlite';
import { fields } from './intake.ts';
import { codeFilter, digest, fold, searchable } from './knowledge.ts';
import { ensure, validText } from './parse.ts';
import { catalogue, displayNames } from './reading.ts';
import { experienceDetail, experiences, layeredSearch } from './experience.ts';
import { provenance, viewParts } from './storage.ts';
import { readingAnchors, studyIndex, type Card } from './wiki.ts';
import { passages, studyOverview, type Pin, type Evidence } from './evidence.ts';
import { observations } from './reflection.ts';
import { currentKeyword, latestRequested, projectId, projectState } from './projects.ts';
import { experiments } from './experiments.ts';
import { guardReading } from './personal.ts';
import { navigation, route, type Navigation } from './navigation.ts';
import { localVector, queryEncoder } from './query.ts';
import { lessonWarnings } from './feedback.ts';

export const tools = {
  list_sources:
    '列出当前范围的原件。可用 query 筛选标题、作者或指定项目内的路径，项目内可用“最新”限定当前版本。part 为起始序号。',
  find_sources:
    '按 query 查原文。默认只查正式来源。选全部原文、主题、项目或单篇可检索未整理原件。项目内问“最新”时，原文、判断和经验均限定到最近保存的依据。',
  read_source: '读取本次目录中 document 序号对应的原文，从 part 段起最多三段。序号从 1 开始。',
  find_experience:
    '查已审经验，区分观察结果与下次建议。选中单篇时只看引用本篇的经验。若未命中且 experienceCount 大于零，可用任务对象和动作两个短词补查。',
  find_knowledge:
    '按 query 找已审单篇整理、专题和观察。询问主题概览时优先返回生效总览（part 为 0）与适用范围。实践建议不等于经验。',
  prepare_request: '根据 query 准备待本人检查的采集要求，不写入、不联网。',
};
// A project-scoped research handoff is available to explicit tool callers.
// Never give unreviewed experiment notes to the answer generator as evidence.
const inspectTools = {
  ...tools,
  read_source: tools.read_source + ' 分次调用请用 document 传资料 ID，并提供 revision 核对版本。',
  find_experiments:
    '必须指定 scope.project。按 query（可省略）查项目内的实验版本、反证、失败和下一步。part 从 1 开始。experiments 仅供研究，不能作为策略或执行指令，也不授予交易权限。',
};
export const toolManifest = {
  scope:
    '默认 {} 查询已审内容。选 {raw:true} 查全库原件，{project: 项目标识} 查该项目的文字快照，{topic: 主题路径} 或 {document: 资料 ID} 限定研读范围。四者互斥。',
  tools: Object.entries(inspectTools).map(([name, description]) => ({
    name,
    description,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      ...(name === 'read_source'
        ? { if: { properties: { document: { type: 'string' } } }, then: { required: ['revision'] } }
        : {}),
      properties:
        name === 'read_source'
          ? {
              document: {
                anyOf: [
                  { type: 'integer', minimum: 1 },
                  { type: 'string', pattern: '^[a-f0-9]{20}$' },
                ],
              },
              revision: { type: 'integer', minimum: 1 },
              part: { type: 'integer', minimum: 1 },
            }
          : ['list_sources', 'find_experiments'].includes(name)
            ? { query: { type: 'string' }, part: { type: 'integer', minimum: 1 } }
            : { query: { type: 'string' } },
      required:
        name === 'read_source'
          ? ['document', 'part']
          : ['list_sources', 'find_experiments'].includes(name)
            ? []
            : ['query'],
    },
  })),
};
export type { Evidence } from './evidence.ts';
export type Scope = { project?: string; topic?: string; document?: string; raw?: true };
export function scopeOf(value: unknown): Scope {
  const raw = fields(value ?? {}, ['topic', 'project', 'document', 'raw']);
  ensure(Object.keys(raw).length <= 1, '只能选择一个研读范围');
  if (raw.raw !== undefined) {
    ensure(raw.raw === true, '请核对资料范围');
    return { raw: true };
  }
  if (raw.project !== undefined) return { project: projectId(raw.project) };
  if (raw.topic !== undefined) return { topic: validText(raw.topic, 180, '研读主题') };
  if (raw.document !== undefined) {
    ensure(typeof raw.document === 'string' && /^[a-f0-9]{20}$/.test(raw.document), '请选择可研读的资料');
    return { document: raw.document };
  }
  return {};
}
export function sourceIdentity(d: Card) {
  return {
    ...provenance(d),
    title: d.label,
    originalTitle: d.title,
    revision: d.revision,
    parts: d.parts,
    status: d.status,
  };
}
export function researchTools(db: DatabaseSync, dir: string, selection: unknown) {
  // External writers change data_version. Same-connection changes (including
  // reviews in an embedded caller) are covered by total_changes().
  const version = db.prepare('SELECT data_version, total_changes() AS writes FROM pragma_data_version');
  const stamp = () => JSON.stringify(version.get());
  let checked = stamp();
  const scope = scopeOf(selection);
  const all = catalogue(db, displayNames(dir));
  const index = studyIndex(db, dir, all);
  const topic = scope.topic ? index.get(scope.topic) : null;
  const docs = topic
    ? [...topic.docs.values()]
    : all.filter((d) =>
        scope.project
          ? d.linked?.project === scope.project
          : scope.document
            ? d.id === scope.document
            : scope.raw || d.status !== 'pending',
      );
  if (scope.document) ensure(docs.length === 1, '这份资料不在助手可用范围内');
  const chapters = topic?.draft?.sections ?? [];
  const readingOrder = readingAnchors(topic?.draft);
  const state = scope.project ? projectState(db, scope.project) : undefined;
  const snapshots = state && new Map(state.rows.map((r) => [r.id, state.active(r)]));
  const captured = (d: Card) =>
    d.linked && snapshots?.get(d.id) ? (state?.heads.get(d.linked.path)?.at ?? d.created) : d.created;
  const ordered = new Set([
    ...(snapshots?.keys() ?? []),
    ...readingOrder.map((r) => r.id),
    ...chapters.flatMap((s) => s.refs.map((r) => r.id)),
    ...docs.map((d) => d.id),
  ]);
  const rank = new Map([...ordered].map((id, i) => [id, i]));
  docs.sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
  const items = docs.map((d, i) => ({
    document: i + 1,
    id: d.id,
    ...sourceIdentity(d),
    reviewState: d.reviewState,
    ...(scope.project
      ? { path: d.linked?.path, captured: captured(d), latestSaved: snapshots?.get(d.id) }
      : {}),
  }));
  const restricted = scope.topic || scope.document || scope.project;
  const scopedIds = restricted ? new Set(docs.map((d) => d.id)) : undefined;
  const latestIds = snapshots && new Set(items.filter((d) => d.latestSaved).map((d) => d.id));
  const inScope = (r: { id: string }) => !scopedIds || scopedIds.has(r.id);
  const allowedLessons = experiences(db).filter(
    (e) =>
      (!scope.topic || e.topics.some((t) => t === scope.topic || t.startsWith(scope.topic + '/'))) &&
      e.refs.every(inScope),
  );
  const observed = observations(db).filter((o) => o.refs.every(inScope));
  const studied = scope.document ? [] : index.list(true, scope.topic);
  const revision = digest(
    JSON.stringify([
      scope,
      topic?.token,
      docs.map((d) => [d.id, d.revision, d.status, d.reviewState, d.parked, d.topics]),
      snapshots && items.map((d) => d.latestSaved),
      scope.project &&
        db
          .prepare(
            "SELECT max(seq) AS seq FROM events WHERE action IN ('project-current','task-feedback') AND json_extract(data,'$.project')=? AND json_extract(data,'$.visibility') IS NULL",
          )
          .get(scope.project)?.seq,
      allowedLessons.map((e) => e.id),
      observed.map((o) => [o.id, o.revision]),
      studied.map((s) => s.token),
    ]),
  );
  const name =
    scope.project || scope.topic || (scope.document ? docs[0].label : scope.raw ? '全部原文' : '已审知识');
  const pending = items.filter((d) => d.status === 'pending').length;
  const info = {
    name,
    pending,
    total: items.length,
    experienceCount: allowedLessons.length,
    reviewOnly: !!(restricted || scope.raw),
  };
  type Doc = (typeof docs)[number];
  const positions = new Map(items.map((d) => [d.id, d.document]));
  function assertCurrent() {
    const now = stamp();
    if (checked === now) return;
    ensure(
      revision === researchTools(db, dir, scope).revision,
      '处理期间资料或审批发生了变化，请改用最新资料重试。',
    );
    checked = now;
  }
  function read(d: Doc, part: number, count = 3): Evidence[] {
    const latestSaved = snapshots?.get(d.id);
    return viewParts(db, d.id, part, count).map((p) => ({
      kind: 'source',
      id: d.id,
      document: positions.get(d.id),
      part: p.n,
      ...sourceIdentity(d),
      latestSaved,
      location: [
        latestSaved === undefined ? '' : latestSaved ? '本库最近保存' : '历史快照',
        scope.project && d.linked?.path,
        scope.project && captured(d),
        d.video ? '视频摘录' : '',
        p.at,
        p.time,
      ]
        .filter(Boolean)
        .join(' · '),
      role: p.role,
      text: p.text,
    }));
  }
  // A judgment may have independent approval while its sources remain
  // reading-only. Resolve a pin only against the owner's chosen directory.
  function readPin(pin: Pin) {
    assertCurrent();
    const n = positions.get(pin.id);
    if (!n) return;
    const d = docs[n - 1];
    if (d.revision === pin.revision && pin.part >= 1 && pin.part <= d.parts) return read(d, pin.part, 1)[0];
  }
  let nav: Navigation | undefined;
  const vectors = new Map<string, Float32Array | undefined>();
  async function prepare(query: string, layer: 'source' | 'experience' | 'both' = 'both') {
    const q = query.trim();
    const needsSources = layer !== 'experience' && !scope.document && docs.length > 0 && !/\d/u.test(q);
    const needsLessons = layer !== 'source' && allowedLessons.length > 0;
    if (!q || q.length > 350 || vectors.has(q) || !(needsSources || needsLessons)) return;
    vectors.set(q, await localVector(db, q));
    assertCurrent();
  }
  function find(query: string, current?: ReadonlySet<string>) {
    const approved = info.reviewOnly
      ? undefined
      : () =>
          layeredSearch(db, query, 'source', {
            semantic: false,
            limit: 8,
            budget: 5200,
          }).sources;
    const pool = current ? docs.filter((d) => current.has(d.id)) : docs;
    const q = vectors.get(query);
    const related =
      q && pool.length && !scope.document
        ? route((nav ??= navigation(db, dir, all, index)), pool, q, !info.reviewOnly)
        : [];
    return passages(db, pool, query, read, approved, !!scope.document, readingOrder, related);
  }
  function knowledge(query: string, current?: ReadonlySet<string>): Evidence[] {
    const overviews: Evidence[] = [];
    const rows: Evidence[] = observed.map((o) => ({
      id: o.id,
      revision: o.revision,
      title: o.title,
      part: 0,
      kind: 'observation',
      location: '已审观察 · ' + o.day,
      status: 'approved',
      text: [o.body, '适用范围 · ' + o.limit, '待验证 · ' + o.check].join('\n'),
      pins: o.refs.map((r) => ({ id: r.id, revision: r.revision, part: r.part, label: r.title })),
    }));
    for (const { info: s, draft, docs: source } of studied) {
      if (!draft) continue;
      const pin = (r: { id: string; part: number }): Pin => {
        const d = source.get(r.id)!;
        return { id: r.id, revision: d.revision, part: r.part, label: d.label };
      };
      const { guide, sections } = draft;
      // An introduction covers the whole topic. A project that can see one
      // chapter cannot use the introduction to infer findings from the rest.
      if (
        studyOverview(query, s.path, scope.topic, guide?.headline) &&
        sections.every((section) => section.refs.every(inScope))
      ) {
        const refs = [...readingAnchors(draft), ...sections.flatMap((section) => section.refs)];
        const unique = new Map(refs.map((r) => [r.id + '#' + r.part, r]));
        const course = guide?.course?.map((c) => c.label).join(' → ');
        overviews.push({
          id: s.path,
          revision: s.revision,
          part: 0,
          kind: 'study',
          status: 'approved',
          title: guide?.headline || s.path.split('/').at(-1)!,
          location: '已审专题总览 · ' + s.path,
          text: [
            guide?.takeaway || draft.intro,
            guide && '适用范围 · ' + guide.scope,
            course && '阅读顺序 · ' + course,
          ]
            .filter(Boolean)
            .join('\n'),
          pins: [...unique.values()].map(pin),
        });
      }
      for (const [i, section] of sections.entries()) {
        if (!section.refs.every(inScope)) continue;
        rows.push({
          id: s.path,
          revision: s.revision,
          part: i + 1,
          title: section.heading,
          status: 'approved',
          kind: 'study',
          location: '已审专题 · ' + s.path,
          text: section.body,
          pins: section.refs.map(pin),
        });
      }
    }
    for (const d of docs) {
      if (d.status !== 'approved') continue;
      const summary = d.citations.length ? d.summary : '';
      const advice = d.practice
        ? '实践建议（待验证） · ' + d.practice.lesson + '\n' + d.practice.action
        : '';
      if (!summary && !advice) continue;
      const parts = new Set(d.practice ? [d.practice.part] : []);
      if (summary) for (const citation of d.citations) parts.add(citation.part);
      rows.push({
        ...sourceIdentity(d),
        id: d.id,
        part: 0,
        kind: 'annotation',
        location: '已审单篇整理',
        text: [summary, advice].filter(Boolean).join('\n'),
        pins: Array.from(parts, (part) => ({ id: d.id, revision: d.revision, part, label: d.label })),
      });
    }
    const terms = [...new Set([fold(query), ...searchable(query)])].slice(0, 30);
    const code = codeFilter(query);
    const eligible = (row: Evidence) =>
      (!current || row.pins?.every((p) => current.has(p.id))) &&
      (!code || code([row.title, row.originalTitle, row.text].join(' ')));
    const matches = rows
      .filter(eligible)
      .map((r) => {
        const text = fold([r.title, r.originalTitle, r.author, r.location, r.text].join(' '));
        return { r, n: terms.filter((t) => text.includes(t)).length };
      })
      .filter((x) => x.n)
      .sort((a, b) => b.n - a.n)
      .map((x) => x.r);
    return [...overviews.filter(eligible), ...matches].slice(0, 3);
  }
  function call(value: unknown, latestOnly = false, vector?: Float32Array) {
    assertCurrent();
    const { name: tool, ...args } = fields(value, ['name', 'query', 'document', 'part', 'revision']);
    ensure(typeof tool === 'string' && Object.hasOwn(inspectTools, tool), '没有开放这个工具');
    fields(
      args,
      tool === 'read_source'
        ? ['document', 'part', 'revision']
        : ['list_sources', 'find_experiments'].includes(tool)
          ? ['part', 'query']
          : ['query'],
    );
    const offset = args.part ?? 1;
    ensure(typeof offset === 'number' && Number.isSafeInteger(offset) && offset > 0, '请核对起始位置');
    const query =
      tool === 'read_source' ||
      (['list_sources', 'find_experiments'].includes(tool) &&
        (args.query === undefined || args.query === ''))
        ? ''
        : validText(args.query, tool === 'prepare_request' ? 3000 : 350, '关键词');
    if (query) guardReading(db, Buffer.from(query));
    if (vector && query) vectors.set(query, vector);
    // Restrict the underlying sources before ranking. A shorter follow-up query
    // must not bring back a superseded judgment in place of its original.
    const current = latestOnly || latestRequested(query) ? latestIds : undefined;
    let evidence: Evidence[] = [];
    let sources: typeof items = [];
    let request: string | undefined;
    let next: number | undefined;
    if (tool === 'find_experiments') {
      ensure(scope.project, '查阅实验须指定一个项目范围');
      const rows = experiments(db, scope.project, { query }).records;
      const batch = rows.slice(offset - 1, offset + 9);
      if (offset + 9 < rows.length) next = offset + 10;
      return {
        info,
        tool,
        sources,
        evidence,
        request,
        next,
        project: scope.project,
        experiments: batch,
        total: rows.length,
      };
    }
    if (tool === 'list_sources') {
      const keyword = current ? currentKeyword(query) : query;
      const code = codeFilter(keyword);
      const filtered = items.filter(
        (d) =>
          (!current || current.has(d.id)) &&
          (code
            ? code([d.title, d.originalTitle, d.author, d.path].join(' '))
            : fold([d.title, d.originalTitle, d.author, d.path].join(' ')).includes(fold(keyword))),
      );
      sources = filtered.slice(offset - 1, offset + 39);
      if (offset + 39 < filtered.length) next = offset + 40;
    } else if (tool === 'read_source') {
      const stable = typeof args.document === 'string';
      const idx = typeof args.document === 'string' ? positions.get(args.document) : args.document;
      ensure(
        typeof idx === 'number' && Number.isSafeInteger(idx) && idx > 0 && idx <= docs.length,
        '原文不在当前范围',
      );
      const d = docs[idx - 1];
      if (stable || args.revision !== undefined)
        ensure(args.revision === d.revision, '资料版本已变化或缺少版本，请重新查阅目录');
      ensure(offset <= d.parts, '片段不在本篇范围');
      evidence = read(d, offset);
      if (offset + 2 < d.parts) next = offset + 3;
    } else if (tool === 'find_sources') evidence = find(query, current);
    else if (tool === 'find_knowledge') evidence = knowledge(query, current);
    else if (tool === 'find_experience') {
      const q = vectors.get(query);
      const result = layeredSearch(
        db,
        query,
        'experience',
        {
          topic: scope.topic,
          semantic: !!q,
          budget: 6000,
          evidenceIds: current ?? scopedIds,
        },
        q ? () => queryEncoder(query, q) : undefined,
      );
      const flags =
        scope.project && result.experiences.length ? lessonWarnings(db, scope.project) : undefined;
      evidence = result.experiences
        .filter((e) => !flags || !current || flags.current.has(e.id))
        .map((e) => {
          const { scope, brief, summary } = experienceDetail(e);
          const warning = flags?.warnings.get(e.id);
          return {
            id: e.id,
            kind: 'experience',
            title: e.title,
            status: e.status,
            part: 0,
            location: '已审经验' + (warning ? ' · ' + warning : ''),
            ...(flags && !flags.current.has(e.id) ? { latestSaved: false } : {}),
            text: [scope, brief, summary].join('\n'),
            pins: e.refs.map((r) => ({ id: r.id, revision: r.revision, part: r.part, label: r.title })),
          };
        });
    } else request = query;
    // Historical evidence can still explain a past judgment or lesson, but
    // it does not describe the present state of the project.
    if (snapshots)
      for (const row of evidence) {
        if (row.pins?.some((p) => snapshots.get(p.id) === false)) {
          row.latestSaved = false;
          row.location += ' · 引用了历史快照';
        }
      }
    return { info, tool, sources, evidence, request, next };
  }
  // Offer the planner only paths visible to this request. Never send the entire atlas.
  function topicCandidates(question: string, evidence: Evidence[] = []) {
    const hits = new Set(evidence.filter((e) => e.kind === 'source').map((e) => e.id));
    const terms = new Set(searchable(question));
    const scores = new Map<string, number>();
    if (scope.topic) scores.set(scope.topic, 1);
    for (const d of docs)
      for (const path of d.topics) {
        if (scope.topic && path !== scope.topic && !path.startsWith(scope.topic + '/')) continue;
        const overlap = searchable(path).filter((key) => terms.has(key)).length;
        const score = overlap + (hits.has(d.id) ? 2 : 0);
        if (score) scores.set(path, Math.max(scores.get(path) || 0, score));
      }
    return [...scores]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([path]) => path);
  }
  return { call, prepare, info, scope, revision, topicCandidates, assertCurrent, readPin };
}
function request(db: DatabaseSync, dir: string, input: unknown) {
  const { scope, ...call } = fields(input, ['scope', 'name', 'query', 'document', 'part', 'revision']);
  return { context: researchTools(db, dir, scope), call };
}
// In-process tools can run synchronously with a supplied query vector.
// CLI and HTTP always validate and scope the request before any inference.
export function invokeLibraryTool(db: DatabaseSync, dir: string, input: unknown, vector?: Float32Array) {
  const { context, call } = request(db, dir, input);
  return context.call(call, false, vector);
}
export async function runLibraryTool(db: DatabaseSync, dir: string, input: unknown) {
  const { context, call } = request(db, dir, input);
  if (call.name === 'find_sources' || call.name === 'find_experience') {
    fields(call, ['name', 'query']);
    await context.prepare(
      validText(call.query, 350, '关键词'),
      call.name === 'find_sources' ? 'source' : 'experience',
    );
  }
  return context.call(call);
}
