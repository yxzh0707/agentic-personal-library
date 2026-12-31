import { vaultStamp } from './read-model.ts';
import { contractLimits } from './agent-protocol.ts';
import { tr, sourceLocation } from './locale.ts';
// The owner chooses the scope. Tool arguments cannot widen it. The same registry
// backs inspect, the local assistant and model calls.
import type { DatabaseSync } from 'node:sqlite';
import { hasSignal, textMatch } from './lexical.ts';
import { anchors, codeFilter, digest, fold, searchable } from './knowledge.ts';
import { ensure, fields, validText } from './parse.ts';
import { sourceDirectory, readingStart, selectedSources, comparisonGroup, type Card } from './reading.ts';
import { measurementPairs } from './identifiers.ts';
import { experienceDetail, experienceReviews, reviewedLessons, layeredSearch } from './experience.ts';
import { provenance, viewParts } from './storage.ts';
import { readingAnchors, studyIndex, projectStudy } from './study-index.ts';
import {
  overviewRequested,
  compareSelected,
  passages,
  questionEvidence,
  folderPreview,
  sourceGroups,
  studyOverview,
  type Pin,
  type Evidence,
} from './evidence.ts';
import { observations } from './reflection.ts';
import { currentKeyword, historyRequested, latestRequested, projectId, projectState } from './projects.ts';
import { experiments } from './experiments.ts';
import { guardReading } from './personal.ts';
import { navigation, route, type Navigation } from './navigation.ts';
import { localVector, queryEncoder } from './query.ts';
import { filing, shelfSelection } from './filing.ts';

import { inspectTools } from './tool-contract.ts';
export { tools, toolManifest } from './tool-contract.ts';

export type { Evidence } from './evidence.ts';
export type Scope = {
  project?: string;
  topic?: string;
  document?: string;
  raw?: true;
  selection?: string[];
};
export function scopeOf(value: unknown): Scope {
  // Older saved handoffs explicitly use {} for approved-only. Never widen them.
  if (value === undefined) return { raw: true };
  const raw = fields(value, ['topic', 'project', 'document', 'raw', 'selection']);
  ensure(Object.keys(raw).length <= 1, '只能选择一个研读范围');
  if (Object.hasOwn(raw, 'selection')) {
    const pins = raw.selection;
    ensure(
      Array.isArray(pins) &&
        pins.length > 0 &&
        pins.length <= contractLimits.selectionSources &&
        pins.every((s) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)) &&
        new Set(pins).size === pins.length,
      '请核对资料范围',
    );
    return { selection: [...pins].sort() };
  }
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
    ...(d.templateHint ? { templateHint: d.templateHint } : {}),
    ...(d.recheck ? { recheck: d.recheck } : {}),
  };
}
export function researchTools(db: DatabaseSync, dir: string, selection?: unknown, currentOnly = false) {
  let checked = vaultStamp(db);
  const scope = scopeOf(selection);
  // Frozen selections are exact addresses, even for history questions. Build
  // every subsequent lookup against this directory, before ranking or sampling.
  const pins = scope.selection;
  const directory = sourceDirectory(db, dir);
  const all = pins
    ? selectedSources(directory, pins)
    : directory.filter((d) => !currentOnly || !d.superseded || d.id === scope.document);
  ensure(all, '所选原件已变化，请回到 Wiki 重新选择。');
  const index = studyIndex(db, dir, all);
  const topic = scope.topic ? index.get(scope.topic) : null;
  const docs = topic
    ? [...topic.docs.values()]
    : all.filter((d) =>
        scope.project
          ? d.linked?.project === scope.project
          : scope.document
            ? d.id === scope.document
            : !!pins || scope.raw || d.status !== 'pending',
      );
  if (scope.document) ensure(docs.length === 1, '这份资料不在助手可用范围内');
  const chapters = topic?.draft?.sections ?? [];
  const readingOrder = readingAnchors(topic?.draft);
  const state = scope.project ? projectState(db, scope.project) : undefined;
  const shelves = scope.project ? filing(db, dir) : undefined;
  const shelf = (q: string) => shelves && shelfSelection(shelves, docs, q);
  const snapshots = new Map(
    docs.filter((d) => d.linked || d.projectVersion).map((d) => [d.id, !d.superseded]),
  );
  const captured = (d: Card) =>
    d.linked && snapshots?.get(d.id) ? (state?.heads.get(d.linked.path)?.at ?? d.created) : d.created;
  const ordered = new Set([
    ...(state?.rows.map((r) => r.id) ?? []),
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
    ...(scope.project ? { path: d.linked?.path, captured: captured(d) } : {}),
    ...(d.linked || d.projectVersion ? { latestSaved: !d.superseded } : {}),
  }));
  const restricted = scope.topic || scope.document || scope.project || pins;
  const scopedIds = restricted ? new Set(docs.map((d) => d.id)) : undefined;
  // An approved lesson may reference a raw original. Apply snapshot freshness
  // to its references without imposing the original's optional review state.
  const latestIds = new Set(
    all.filter((d) => !d.superseded && (!scopedIds || scopedIds.has(d.id))).map((d) => d.id),
  );
  const inScope = (r: { id: string }) => !scopedIds || scopedIds.has(r.id);
  const reviewed = reviewedLessons(db);
  const allowedLessons = reviewed.lessons.filter(
    (e) =>
      (!scope.topic || e.topics.some((t) => t === scope.topic || t.startsWith(scope.topic + '/'))) &&
      e.refs.every(inScope),
  );
  const freshLessons = allowedLessons.filter((e) => e.recheck !== 'version');
  const observed = observations(db).filter((o) => o.refs.every(inScope));
  const studied =
    scope.document || pins
      ? []
      : index
          .list(true, scope.topic)
          .filter((s) => !scope.project || s.draft?.sections.some((c) => c.refs.every(inScope)));
  const revision = digest(
    JSON.stringify([
      scope,
      topic?.token,
      docs.map((d) => [
        d.id,
        d.revision,
        d.status,
        d.reviewState,
        d.parked,
        d.topics,
        d.projectVersion,
        ...(shelves ? [shelves[d.id]?.path] : []),
        d.superseded,
        d.recheck,
      ]),
      scope.project &&
        db
          .prepare(
            "SELECT max(seq) AS seq FROM events WHERE action IN ('project-current','task-feedback') AND json_extract(data,'$.project')=? AND json_extract(data,'$.visibility') IS NULL",
          )
          .get(scope.project)?.seq,
      allowedLessons.map((e) => [
        e.id,
        e.recheck,
        ...(e.trialReview || e.trialVersion ? [e.trialReview, e.trialVersion] : []),
      ]),
      observed.map((o) => [o.id, o.revision]),
      studied.map((s) => s.token),
    ]),
  );
  const name =
    (pins && tr('已选 {0} 份原文', pins.length)) ||
    scope.project ||
    scope.topic ||
    (scope.document ? docs[0].label : scope.raw ? tr('全部原文与已审知识') : tr('仅已审'));
  const pending = items.filter((d) => d.status === 'pending').length;
  const info = {
    name,
    pending,
    total: items.length,
    originals: items.length,
    pendingDrafts: items.filter((d) => d.reviewState === 'pending').length,
    experienceCount: currentOnly ? freshLessons.length : allowedLessons.length,
    currentOriginals: items.filter((d) => d.latestSaved !== false).length,
    reviewOnly: !!(restricted || scope.raw),
  };
  type Doc = (typeof docs)[number];
  const positions = new Map(items.map((d) => [d.id, d.document]));
  function assertCurrent() {
    const now = vaultStamp(db);
    if (checked === now) return;
    ensure(
      revision === researchTools(db, dir, scope, currentOnly).revision,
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
      ...(d.kind === 'document' &&
      p.role === 'author' &&
      p.at
        .split(' · ')[1]
        ?.split(' / ')[0]
        .replace(/\s+(?:\{#[\w.-]+\}|#+)\s*$/u, '') === d.label
        ? { fromHeading: true as const }
        : {}),
      sourceVersion: d.sourceVersion,
      latestSaved,
      location: [
        latestSaved === undefined ? '' : latestSaved ? tr('本库最近保存') : tr('历史快照'),
        scope.project && d.linked?.path,
        scope.project && captured(d),
        d.video ? tr('视频摘录') : '',
        sourceLocation(p.at),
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
    if (anchors(q)) return;
    if (layer !== 'experience' && shelf(q)) return;
    const needsSources = layer !== 'experience' && !scope.document && docs.length > 0 && !/\d/u.test(q);
    const needsLessons = layer !== 'source' && allowedLessons.length > 0;
    if (!q || q.length > 350 || vectors.has(q) || !(needsSources || needsLessons)) return;
    vectors.set(q, await localVector(db, q));
    assertCurrent();
  }
  function overviewPool(query: string, pool: Doc[]) {
    if (anchors(query) || !(overviewRequested(query) || (pins && compareSelected(query)))) return;
    if (scope.document || pins) return pool;
    const paths = [...index.tree.keys()].filter((p) => studyOverview(query, p));
    if (!paths.length) return scope.topic || scope.project ? pool : undefined;
    const ids = new Set(paths.flatMap((p) => [...index.tree.get(p)!.keys()]));
    return pool.filter((d) => ids.has(d.id));
  }
  function overviewSize(question: string, originals: Evidence[]) {
    const address = shelf(question);
    if (address) return address.ambiguous ? 0 : address.ids.size;
    const pool = overviewPool(
      question,
      docs.filter((d) => !d.superseded || scope.document === d.id || historyRequested(question)),
    );
    if (!pool?.length) return;
    const ids = new Set(pool.map((d) => d.id));
    if (originals.every((e) => ids.has(e.id))) return pool.length;
  }
  function find(query: string, current?: ReadonlySet<string>) {
    let pool = current ? docs.filter((d) => current.has(d.id)) : docs;
    const address = shelf(query);
    if (address)
      return address.ambiguous
        ? []
        : folderPreview(
            db,
            pool.filter((d) => address.ids.has(d.id)),
            read,
          );
    let anchors: { id: string; part: number }[] = readingOrder;
    // A named topic is a navigation address. Its documents need not repeat
    // the label in their text. Reach distinct originals before adding neighbours.
    const relevant = overviewPool(query, pool);
    if (relevant?.length) {
      pool = relevant;
      const first = readingStart(db);
      const seen = new Set(readingOrder.map((p) => p.id));
      const extra = pool.filter((d) => !seen.has(d.id));
      // Spread a bounded preview across the directory. For a small topic,
      // also sample endings and middles, after each original has a slot.
      const spread = (set: Doc[], n: number) =>
        set.length <= n
          ? set
          : Array.from(
              { length: n },
              (_, i) => set[Math.round((i * (set.length - 1)) / Math.max(1, n - 1))],
            );
      let sample = spread(extra, 24);
      // Only overview sampling is softened. Keep approved reading pins, leave
      // room for process evidence and never filter explicit searches or lists.
      if (
        extra.length > 1 &&
        !historyRequested(query) &&
        !/过程|底稿|日志|草稿|回传|交审|原始数据|\b(?:drafts?|logs?|process|raw data|working notes)\b/i.test(
          query,
        )
      ) {
        const index = filing(db, dir);
        const groups = Map.groupBy(extra, (d) => !!index[d.id]?.fold);
        const working = groups.get(true) ?? [];
        if (working.length) {
          const main = spread(groups.get(false) ?? [], Math.max(20, 24 - working.length));
          sample = [...main, ...spread(working, 24 - main.length)];
        }
      }
      anchors = [...readingOrder];
      for (const d of sample) {
        const part = first(d.id);
        if (part) anchors.push({ id: d.id, part });
      }
      if (sample.length <= 8) {
        for (const fraction of [1, 0.5, 0.25, 0.75]) {
          for (const d of sample)
            if (d.parts > 1) anchors.push({ id: d.id, part: Math.round(1 + (d.parts - 1) * fraction) });
        }
      }
    }
    const q = vectors.get(query);
    const related =
      q && pool.length && !scope.document
        ? route((nav ??= navigation(db, dir, all, index)), pool, q, !info.reviewOnly)
        : [];
    return passages(db, pool, query, read, !!scope.document, anchors, related, !!pins);
  }
  function knowledge(query: string, current?: ReadonlySet<string>): Evidence[] {
    const overviews: Evidence[] = [];
    const rows: Evidence[] = observed.map((o) => ({
      id: o.id,
      revision: o.revision,
      title: o.title,
      part: 0,
      kind: 'observation',
      ...(o.recheck ? { latestSaved: false, recheck: o.recheck } : {}),
      location: tr('已审观察 · ') + o.day,
      status: 'approved',
      text: [o.body, tr('适用范围 · ') + o.limit, tr('待验证 · ') + o.check].join('\n'),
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
        !anchors(query) &&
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
          location: tr('已审专题总览 · ') + s.path,
          text: [
            guide?.takeaway || draft.intro,
            guide && tr('适用范围 · ') + guide.scope,
            course && tr('阅读顺序 · ') + course,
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
          location: tr('已审专题 · ') + s.path,
          text: section.body,
          pins: section.refs.map(pin),
        });
      }
    }
    for (const d of docs) {
      if (d.status !== 'approved') continue;
      const summary = d.citations.length ? d.summary : '';
      const advice = d.practice
        ? tr('实践建议（待验证） · ') + d.practice.lesson + '\n' + d.practice.action
        : '';
      if (!summary && !advice) continue;
      const parts = new Set(d.practice ? [d.practice.part] : []);
      if (summary) for (const citation of d.citations) parts.add(citation.part);
      rows.push({
        ...sourceIdentity(d),
        id: d.id,
        part: 0,
        kind: 'annotation',
        ...(d.recheck ? { latestSaved: false, recheck: d.recheck } : {}),
        location: tr('已审单篇整理'),
        text: [summary, advice].filter(Boolean).join('\n'),
        pins: Array.from(parts, (part) => ({ id: d.id, revision: d.revision, part, label: d.label })),
      });
    }
    const match = textMatch(query);
    const eligible = (row: Evidence) =>
      !current || (row.latestSaved !== false && row.pins?.every((p) => current.has(p.id)));
    const matches = rows
      .filter(eligible)
      .map((r) => {
        const { exact, coverage } = match([r.title, r.originalTitle, r.author, r.text].join(' '));
        return { r, n: (exact ? 2 : 0) + coverage };
      })
      .filter((x) => hasSignal(x.n))
      .sort((a, b) => b.n - a.n)
      .map((x) => x.r);
    return [...overviews.filter(eligible), ...matches].slice(0, 3);
  }
  function call(
    value: unknown,
    latestOnly = false,
    vector?: Float32Array,
    strictCurrent = false,
    documents?: ReadonlySet<string>,
  ) {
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
    // An explicitly selected original must be readable here too. A client
    // requesting approved summaries alone may otherwise see a lesson whose
    // raw, unreviewed sources are outside its directory.
    const current = documents
      ? new Set([...documents].filter((id) => positions.has(id) && latestIds.has(id)))
      : strictCurrent ||
          (!scope.document &&
            (currentOnly ||
              latestOnly ||
              latestRequested(query) ||
              (!scope.project && tool !== 'list_sources' && !historyRequested(query))))
        ? latestIds
        : undefined;
    let evidence: Evidence[] = [];
    let sources: ((typeof items)[number] & { sourceVersion: string })[] = [];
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
      // A virtual shelf may contain directory headings. Keep it behind
      // the same boundary as a project path. Never expand the source set.
      const address = shelf(query) ?? (keyword !== query ? shelf(keyword) : undefined);
      const filtered = items.filter((d) => {
        if (current && !current.has(d.id)) return false;
        if (address) return address.ids.has(d.id);
        const text = [d.title, d.originalTitle, d.author, d.path, shelves?.[d.id]?.path].join(' ');
        return code ? code(text) : fold(text).includes(fold(keyword));
      });
      sources = filtered.slice(offset - 1, offset + 39).map((d) => {
        const f = shelves?.[d.id];
        return {
          ...d,
          sourceVersion: docs[d.document - 1].sourceVersion,
          ...((scope.project || scope.raw) && docs[d.document - 1].hasPrevious
            ? { hasPrevious: true }
            : {}),
          ...(f ? { shelf: f.path, working: !!f.fold } : {}),
        };
      });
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
          history: !current,
          excludeChallenged: strictCurrent,
        },
        q ? () => queryEncoder(query, q) : undefined,
      );
      // A receipt accompanies only an explicitly current query with every
      // original readable in this very scope. A review-only client cannot
      // acquire quotes from pending originals through an approved summary.
      const decisions = strictCurrent ? experienceReviews(db) : undefined;
      const approval =
        strictCurrent &&
        db.prepare(
          "SELECT time FROM events WHERE seq=? AND action='experience' AND json_extract(data,'$.id')=? AND json_extract(data,'$.status')='approved'",
        );
      evidence = result.experiences.map((e) => {
        const detail = experienceDetail(e);
        const generation = decisions?.get(e.id);
        const issued =
          approval &&
          generation &&
          e.status === 'approved' &&
          !e.recheck &&
          e.refs.every((r) => {
            const doc = docs[(positions.get(r.id) ?? 0) - 1];
            return doc && !doc.superseded && doc.revision === r.revision;
          }) &&
          approval.get(generation, e.id);
        const pins = e.refs.map((r) => ({
          id: r.id,
          revision: r.revision,
          part: r.part,
          label: r.title,
          ...(issued
            ? { role: r.role, quote: r.quote, sourceVersion: docs[positions.get(r.id)! - 1].sourceVersion }
            : {}),
        }));
        // A local counterexample is a lead to a different original, never
        // a supporting citation, a trial disclosure or an approved report.
        const challenge =
          scope.project && e.recheck === 'counterexample' && reviewed.challenge(scope.project, e.id);
        const challengePins =
          challenge &&
          challenge.refs.flatMap((pin) => {
            const doc = docs[(positions.get(pin.id) ?? 0) - 1];
            return doc &&
              (!current || current.has(doc.id)) &&
              !doc.superseded &&
              doc.revision === pin.revision
              ? [{ ...pin, label: doc.label }]
              : [];
          });
        const warning = e.challengeChanged
          ? tr('反例依据已变化，暂停复用')
          : e.recheck === 'version'
            ? tr('依据已换版，需重新核对')
            : e.recheck === 'counterexample'
              ? tr('存在待复核的项目反例，先查看交接')
              : '';
        return {
          id: e.id,
          kind: 'experience',
          title: e.title,
          status: e.status,
          part: 0,
          location: tr('已审经验') + (warning ? ' · ' + warning : ''),
          ...(e.recheck ? { recheck: e.recheck } : {}),
          ...(e.challengeChanged ? { challengeChanged: true as const } : {}),
          ...(e.trialReview ? { trialReview: e.trialReview } : {}),
          ...(e.recheck === 'version' ? { latestSaved: false } : {}),
          text: [detail.scope, detail.brief, detail.summary].join('\n'),
          ...(challengePins && challengePins.length ? { challengePins } : {}),
          pins,
          ...(issued
            ? {
                approvedAt: String(issued.time),
                // Opaque freshness, not an authorization token. Re-approving
                // the same lesson is a different decision even at the same time.
                reviewVersion: digest(
                  JSON.stringify([
                    'experience-v1',
                    e.id,
                    generation,
                    issued.time,
                    pins.map((p) => p.sourceVersion),
                    ...(e.trialVersion ? [e.trialVersion] : []),
                  ]),
                ),
              }
            : {}),
        };
      });
    } else request = query;
    // Historical evidence can still explain a past judgment or lesson, but
    // it does not describe the present state of the project.
    for (const row of evidence) {
      if (
        (row.kind !== 'source' && row.latestSaved === false) ||
        row.pins?.some((p) => snapshots.get(p.id) === false)
      ) {
        row.latestSaved = false;
        if (!row.challengeChanged) row.location += tr(' · 引用了历史快照');
      }
    }
    const available = strictCurrent
      ? {
          ...info,
          currentOnly: true,
          experienceCount: allowedLessons.filter((e) => !e.recheck).length,
        }
      : info;
    const questions = tool === 'find_sources' && questionEvidence(query, evidence);
    return { info: available, tool, sources, evidence, request, next, ...(questions ? { questions } : {}) };
  }
  // Offer the planner only paths visible to this request. Never send the entire atlas.
  function topicCandidates(question: string, evidence: Evidence[] = []) {
    const hits = new Set(evidence.filter((e) => e.kind === 'source').map((e) => e.id));
    const terms = new Set(searchable(question));
    const scores = new Map<string, number>();
    const overlaps = new Map<string, number>();
    if (scope.topic) scores.set(scope.topic, 1);
    for (const d of docs)
      for (const path of d.topics) {
        if (scope.topic && path !== scope.topic && !path.startsWith(scope.topic + '/')) continue;
        if (!overlaps.has(path))
          overlaps.set(path, searchable(path).filter((key) => terms.has(key)).length);
        const overlap = overlaps.get(path)!;
        const score = overlap + (hits.has(d.id) ? 2 : 0);
        if (score) scores.set(path, Math.max(scores.get(path) || 0, score));
      }
    return [...scores]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([path]) => path);
  }
  function updates(paths: string[]) {
    if (scope.document || pins || !info.reviewOnly) return [];
    // A parent study can cite a file filed only under one of its children.
    // Keep the exact matches first and never walk above the requested root.
    const candidates = new Set(paths);
    for (const path of candidates) {
      const cut = path.lastIndexOf('/');
      if (cut > 0 && path !== scope.topic) candidates.add(path.slice(0, cut));
    }
    return [...candidates]
      .flatMap((path) => {
        const view = index.view(path);
        if (!view?.info.changes || ![...view.docs.values()].every(inScope)) return [];
        if (scope.project && !projectStudy(db, view, scope.project)) return [];
        return [{ path, ...(view.info.fileChanges ?? view.info.changes) }];
      })
      .slice(0, 5);
  }
  return {
    call,
    prepare,
    info,
    scope,
    revision,
    topicCandidates,
    shelf,
    assertCurrent,
    readPin,
    updates,
    overviewSize,
    comparisons: (originals: Evidence[]) =>
      measurementPairs(
        originals.flatMap((r, i) => {
          const doc = docs[(positions.get(r.id) ?? 0) - 1];
          const group = doc && r.role === 'author' && comparisonGroup(doc, scope.topic);
          return group ? [{ id: doc.id, group, text: r.text, ref: i + 1 }] : [];
        }),
      ),
    sourceGroups: (rows: Evidence[]) => {
      const ids = rows.map((r) => r.id).filter((id) => positions.has(id));
      return new Set(sourceGroups(db, ids).values()).size;
    },
  };
}
function request(db: DatabaseSync, dir: string, input: unknown) {
  const { scope, currentOnly, documentIds, ...call } = fields(input, [
    'scope',
    'documentIds',
    'currentOnly',
    'name',
    'query',
    'document',
    'part',
    'revision',
  ]);
  if (currentOnly !== undefined)
    ensure(
      typeof currentOnly === 'boolean' &&
        typeof call.name === 'string' &&
        ['list_sources', 'find_sources', 'find_knowledge', 'find_experience'].includes(call.name),
      '请核对提交的字段',
    );
  // The caller can narrow the already authorized view, never grant access
  // by naming an id. Validate before invoking the optional query encoder.
  let documents: Set<string> | undefined;
  if (documentIds !== undefined) {
    ensure(
      currentOnly === true &&
        (call.name === 'find_sources' || call.name === 'find_experience') &&
        Array.isArray(documentIds) &&
        documentIds.length > 0 &&
        documentIds.length <= contractLimits.searchDocuments &&
        documentIds.every((id) => typeof id === 'string' && /^[a-f0-9]{20}$/.test(id)) &&
        new Set(documentIds).size === documentIds.length,
      '请核对提交的字段',
    );
    documents = new Set(documentIds);
  }
  return { context: researchTools(db, dir, scope), call, strictCurrent: currentOnly === true, documents };
}
// In-process tools can run synchronously with a supplied query vector.
// CLI and HTTP always validate and scope the request before any inference.
export function invokeLibraryTool(db: DatabaseSync, dir: string, input: unknown, vector?: Float32Array) {
  const { context, call, strictCurrent, documents } = request(db, dir, input);
  return context.call(call, false, vector, strictCurrent, documents);
}
export async function runLibraryTool(db: DatabaseSync, dir: string, input: unknown) {
  const { context, call, strictCurrent, documents } = request(db, dir, input);
  if (call.name === 'find_sources' || call.name === 'find_experience') {
    fields(call, ['name', 'query']);
    await context.prepare(
      validText(call.query, 350, '关键词'),
      call.name === 'find_sources' ? 'source' : 'experience',
    );
  }
  return context.call(call, false, undefined, strictCurrent, documents);
}
