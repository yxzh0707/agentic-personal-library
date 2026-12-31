import { tr, sourceLocation } from './locale.ts';
// One read model for topic membership, edition validity, citations and
// reading order. It knows nothing about rendering or similarity search.
import { localData } from './local.ts';
import type { DatabaseSync } from 'node:sqlite';
import {
  sourceDirectory,
  readingStart,
  live,
  passageDelta,
  projectLinks,
  linkWindow,
  type Card,
} from './reading.ts';
import { ensure } from './parse.ts';
import { digest, filingGuide, fold } from './knowledge.ts';
import { sourceHistory, sourceVersions } from './projects.ts';
import { snapshot } from './read-model.ts';

type Step = { title: string; body: string };
export type Guide = {
  headline: string;
  takeaway: string;
  scope: string;
  steps: (Step & { kind: string; decision: string; sections: number[] })[];
  examples: (Step & { section: number; picks: number[] })[];
  applications: {
    label: string;
    title: string;
    summary: string;
    steps: Step[];
    result: string;
    sections?: number[];
  }[];
  figure?: string;
  comparison?: { title: string; columns: string[]; rows: { cells: string[]; sections: number[] }[] };
  course?: { label: string; section: number; pick: number }[];
  reading?: { label: string; url: string }[];
};

export type Sheet = {
  // Current, local addresses for the reviewer. Never feed them back as claims.
  comparisons?: { id: string; part: number }[][];
  gaps?: { id: string; part: number }[];
  // Derived locally when a proposal is saved. No historical prose or
  // removed source IDs are copied into the next edition.
  update?: {
    added: number;
    revised: number;
    removed: number;
    sections: { section: number; picks: number[] }[];
    passages?: { added: number; selected: number; cited: number };
  };
  sources: Record<string, [string, number]>;
  // A path can return to the very same file after a removal or rollback.
  bindings?: Record<string, number>;
  pages: Record<
    string,
    {
      intro: string;
      guide?: Guide;
      sections: { heading: string; body: string; refs: [string, number][] }[];
    }
  >;
};
type Reference = { id: string; part: number; text: string; role: string; location: string; time?: string };

export const valid = (s: unknown, max: number) => typeof s === 'string' && s.trim() && s.length <= max;
const only = (obj: unknown, keys: string[]) =>
  !!obj &&
  typeof obj === 'object' &&
  !Array.isArray(obj) &&
  Object.keys(obj).every((k) => keys.includes(k));
export const linkOk = (url: unknown) => {
  if (typeof url !== 'string' || url.length > 500 || !/^https:\/\//.test(url) || /[\s<>()\[\]\\]/.test(url))
    return false;
  try {
    const u = new URL(url);
    return !!u.hostname && !u.username && !u.password;
  } catch {
    return false;
  }
};
// Guides are optional editorial material. Only link to already validated sections and clips.
function usableGuide(g: Guide | undefined, sections: { refs: Reference[] }[]) {
  const inRange = (n: number) => Number.isInteger(n) && n > 0 && n <= sections.length;
  const step = (v: Step) => valid(v?.title, 80) && valid(v?.body, 440);
  const steps = (v: Step[]) => Array.isArray(v) && v.length > 0 && v.length <= 6 && v.every(step);
  if (
    !g ||
    !only(g, [
      'headline',
      'takeaway',
      'scope',
      'steps',
      'examples',
      'applications',
      'figure',
      'comparison',
      'reading',
      'course',
    ]) ||
    !valid(g.headline, 100) ||
    !valid(g.takeaway, 200) ||
    !valid(g.scope, 320) ||
    !steps(g.steps) ||
    !g.steps.every(
      (s) =>
        only(s, ['title', 'kind', 'body', 'decision', 'sections']) &&
        valid(s.kind, 24) &&
        valid(s.decision, 320) &&
        Array.isArray(s.sections) &&
        s.sections.length >= 1 &&
        s.sections.length <= 4 &&
        s.sections.every(inRange),
    ) ||
    !Array.isArray(g.applications) ||
    g.applications.length > 4 ||
    !g.applications.every(
      (a) =>
        only(a, ['label', 'title', 'summary', 'steps', 'result', 'sections']) &&
        (a.sections === undefined ||
          (Array.isArray(a.sections) &&
            a.sections.length >= 1 &&
            a.sections.length <= 4 &&
            a.sections.every(inRange) &&
            new Set(a.sections).size === a.sections.length)) &&
        valid(a?.label, 24) &&
        valid(a.title, 100) &&
        valid(a.summary, 360) &&
        steps(a.steps) &&
        a.steps.every((t) => only(t, ['title', 'body'])) &&
        valid(a.result, 420),
    ) ||
    new Set(g.applications.map((a) => a.label.trim())).size !== g.applications.length ||
    (g.figure !== undefined && (typeof g.figure !== 'string' || !/^[\p{L}\p{N}_-]{1,64}$/u.test(g.figure)))
  )
    return;
  if (
    !Array.isArray(g.examples) ||
    g.examples.length > 3 ||
    !g.examples.every(
      (e) =>
        only(e, ['title', 'body', 'section', 'picks']) &&
        step(e) &&
        inRange(e.section) &&
        Array.isArray(e.picks) &&
        e.picks.length > 0 &&
        e.picks.length <= 3 &&
        e.picks.every((i) => Number.isInteger(i) && i > 0 && i <= sections[e.section - 1].refs.length),
    )
  )
    return;
  if (
    g.course !== undefined &&
    (!Array.isArray(g.course) ||
      g.course.length < 2 ||
      g.course.length > 5 ||
      !g.course.every(
        (step) =>
          only(step, ['label', 'section', 'pick']) &&
          valid(step.label, 16) &&
          inRange(step.section) &&
          Number.isInteger(step.pick) &&
          step.pick > 0 &&
          step.pick <= sections[step.section - 1].refs.length,
      ) ||
      new Set(g.course.map((c) => c.section)).size !== g.course.length)
  )
    return;
  const c = g.comparison;
  if (
    c !== undefined &&
    (!only(c, ['title', 'columns', 'rows']) ||
      !valid(c.title, 100) ||
      !Array.isArray(c.columns) ||
      c.columns.length < 2 ||
      c.columns.length > 5 ||
      !c.columns.every((t) => valid(t, 36)) ||
      !Array.isArray(c.rows) ||
      !c.rows.length ||
      c.rows.length > 12 ||
      !c.rows.every(
        (r) =>
          only(r, ['cells', 'sections']) &&
          Array.isArray(r.cells) &&
          r.cells.length === c.columns.length &&
          r.cells.every((x) => valid(x, 180)) &&
          Array.isArray(r.sections) &&
          r.sections.length >= 1 &&
          r.sections.length <= 4 &&
          r.sections.every(inRange),
      ))
  )
    return;
  if (
    g.reading !== undefined &&
    (!Array.isArray(g.reading) ||
      g.reading.length > 4 ||
      !g.reading.every((r) => only(r, ['label', 'url']) && valid(r.label, 100) && linkOk(r.url)))
  )
    return;
  return g;
}
export function compile(db: DatabaseSync, sheet: Sheet | undefined, path: string, docs: Map<string, Card>) {
  const page = sheet?.pages?.[path];
  if (
    !sheet ||
    !page ||
    !only(page, ['intro', 'guide', 'sections', 'question']) ||
    !valid(page.intro, 600) ||
    !Array.isArray(page.sections) ||
    !page.sections.length ||
    page.sections.length > 12
  )
    return;
  const sections = [];
  const seen = new Set<string>();
  const evidence = db.prepare('SELECT text,role,location,time FROM parts WHERE item=? AND n=?');
  for (const block of page.sections) {
    if (
      !only(block, ['heading', 'body', 'refs']) ||
      !valid(block?.heading, 140) ||
      !valid(block.body, 1400) ||
      !Array.isArray(block.refs) ||
      block.refs.length < 1 ||
      block.refs.length > 12
    )
      return;
    const refs: Reference[] = [];
    for (const pair of block.refs) {
      if (!Array.isArray(pair) || pair.length !== 2) return;
      const [alias, part] = pair;
      const ref = sheet.sources?.[alias];
      if (typeof alias !== 'string' || !Array.isArray(ref) || !Number.isSafeInteger(part) || part < 1)
        return;
      const [id, revision] = ref,
        doc = docs.get(id);
      if (!doc || doc.revision !== revision || part > doc.parts || changedBinding(sheet, doc)) return;
      const row = evidence.get(id, part);
      if (!row) return;
      refs.push({
        id,
        part,
        role: String(row.role),
        location: sourceLocation(String(row.location)),
        ...(row.time ? { time: String(row.time) } : {}),
        text: String(row.text),
      });
      seen.add(id);
    }
    sections.push({ heading: block.heading, body: block.body, refs });
  }
  // If a source is withdrawn, revised, moved or added, fall back to live source cards.
  if (seen.size !== docs.size) return;
  const guide = usableGuide(page.guide, sections);
  return { intro: page.intro, sections, ...(guide ? { guide } : {}) };
}

// Existing JSON pages remain a read-only baseline. New proposals carry just
// one page and its own source map, so shared aliases cannot change other topics.
type Stored = {
  path: string;
  revision: number;
  state: 'draft' | 'approved' | 'withdrawn' | 'replaced';
  body: string;
  created: string;
  coverage: 'legacy' | 'complete' | 'selected';
};
export function hasStudies(db: DatabaseSync) {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='studies'").get();
}
function repository(db: DatabaseSync, dir: string, approvedOnly = false) {
  const baseline = approvedOnly ? undefined : localData<Sheet>(dir, 'wiki-drafts');
  const find = hasStudies(db)
    ? db.prepare(
        'SELECT * FROM studies WHERE path=? ' +
          (approvedOnly ? "AND state='approved' " : '') +
          'ORDER BY revision DESC LIMIT 1',
      )
    : null;
  return (path: string) => {
    const row = find?.get(path) as Stored | undefined;
    const sheet: Sheet | undefined = row ? JSON.parse(row.body) : baseline;
    return {
      sheet,
      revision: row?.revision ?? 0,
      state: row?.state ?? 'draft',
      coverage: row?.coverage ?? 'legacy',
      created: row?.created,
    };
  };
}
function changedBinding(sheet: Sheet | undefined, d: Card) {
  const saved = sheet?.bindings?.[d.id];
  return saved !== undefined && saved !== d.projectVersion;
}
// Several syncs may land between two readings. Compare against the exact
// binding cited by the study, only while the entire path is uninterrupted.
// Check the journal and visibility first, without opening intervening text.
function studyBaseline(db: DatabaseSync) {
  const { versions, earlier } = sourceHistory(db);
  const intact = db.prepare(`SELECT 1 FROM events b
    WHERE b.seq=:start AND b.item=:id AND NOT EXISTS (
      SELECT 1 FROM events e WHERE e.seq BETWEEN b.seq AND :end AND (
        (b.action IN ('project-link','project-current') AND e.action IN ('project-link','project-current')
          AND json_extract(e.data,'$.project')=json_extract(b.data,'$.project')
          AND json_extract(e.data,'$.path')=json_extract(b.data,'$.path'))
        OR (b.action='research-current' AND e.action=b.action
          AND json_extract(e.data,'$.url')=json_extract(b.data,'$.url'))
      ) AND NOT EXISTS (SELECT 1 FROM items WHERE id=e.item AND ${live})
    )`);
  return (doc: Card, cited: Map<string, Set<number>>, bindings?: Sheet['bindings']) => {
    const end = doc.projectVersion;
    if (!end || !doc.hasPrevious) return;
    for (const id of cited.keys()) {
      // Head sequence numbers uniquely identify a single project path or capture URL.
      const prior = versions.get(id);
      if (!prior?.superseded || prior.projectVersion !== end) continue;
      const start = bindings?.[id];
      if (start ? start < end && intact.get({ start, id, end }) : earlier.get(end)?.id === id) return id;
    }
  };
}
function topicInfo(
  db: DatabaseSync,
  record: ReturnType<ReturnType<typeof repository>>,
  path: string,
  docs: Map<string, Card>,
  previous: ReturnType<typeof studyBaseline>,
) {
  const { sheet, revision, state, coverage, created } = record;
  const page = sheet?.pages?.[path];
  const active = state !== 'withdrawn' && state !== 'replaced';
  const draft = active ? compile(db, sheet, path, docs) : undefined;
  const old = new Map<string, number>();
  if (page && Array.isArray(page.sections))
    for (const section of page.sections) {
      if (!Array.isArray(section?.refs)) continue;
      for (const pair of section.refs) {
        if (!Array.isArray(pair)) continue;
        const item = sheet?.sources?.[pair[0]];
        if (Array.isArray(item)) old.set(item[0], item[1]);
      }
    }
  const material = [...docs.values()];
  const revised = (d: Card) => old.has(d.id) && (old.get(d.id) !== d.revision || changedBinding(sheet, d));
  const pending = material.filter((d) => d.status === 'pending').length;
  const approved = !!draft && state === 'approved';
  const changes =
    page && !draft && active
      ? {
          added: material.filter((d) => !old.has(d.id)).length,
          revised: material.filter(revised).length,
          removed: [...old.keys()].filter((id) => !docs.has(id)).length,
        }
      : undefined;
  // An enrollment change is different from broken evidence. An edition
  // that only lacks additions can be inspected against its exact old pins.
  // This copy is never a draft, a review target or an answer source.
  const prior =
    changes?.added && !changes.revised && !changes.removed
      ? compile(db, sheet, path, new Map([...docs].filter(([id]) => old.has(id))))
      : undefined;
  const repair = new Set<number>();
  const anchors = new Map<string, Set<number>>();
  const missingPins = new Map<string, Set<number>>();
  if (changes && Array.isArray(page?.sections)) {
    for (const [i, section] of page.sections.entries()) {
      if (!Array.isArray(section?.refs)) continue;
      for (const pair of section.refs) {
        const ref = Array.isArray(pair) ? sheet?.sources?.[pair[0]] : undefined;
        const doc = Array.isArray(ref) ? docs.get(ref[0]) : undefined;
        const n = pair?.[1];
        if (!doc && Array.isArray(ref) && Number.isSafeInteger(n) && n > 0) {
          if (!missingPins.has(ref[0])) missingPins.set(ref[0], new Set());
          missingPins.get(ref[0])!.add(n);
        }
        if (!doc || revised(doc) || !Number.isSafeInteger(n) || n < 1 || n > doc.parts) {
          repair.add(i + 1);
          continue;
        }
        if (!anchors.has(doc.id)) anchors.set(doc.id, new Set());
        anchors.get(doc.id)!.add(n);
      }
    }
  }
  // The source ledger keeps an add/remove pair for new bytes. A person
  // updating one file should see one revision, counted exactly once.
  const replacements = new Map<string, { previous: string; cited: Set<number> }>();
  if (missingPins.size)
    for (const doc of material) {
      if (old.has(doc.id) || !doc.hasPrevious) continue;
      const id = previous(doc, missingPins, sheet?.bindings);
      if (id) replacements.set(doc.id, { previous: id, cited: missingPins.get(id)! });
    }
  const info = {
    path,
    revision,
    sourceCount: docs.size,
    ...(draft && revision && sheet?.update ? { update: sheet.update } : {}),
    pendingDrafts: material.filter((d) => d.reviewState === 'pending').length,
    pending,
    reviewOnly: !approved,
    status: !active ? 'withdrawn' : !page ? 'missing' : !draft ? 'stale' : approved ? 'approved' : 'draft',
    changes,
    ...(changes && replacements.size
      ? {
          fileChanges: {
            added: changes.added - replacements.size,
            revised: changes.revised + replacements.size,
            removed: changes.removed - replacements.size,
          },
        }
      : {}),
    ...(changes
      ? {
          maintenance: {
            mode: prior ? ('supplement' as const) : ('recheck' as const),
            affectedSections: [...repair],
            retained: anchors.size,
          },
        }
      : {}),
    // Only current, visible addresses. An expired synopsis and removed
    // source IDs must not be returned along with the update.
    updates: changes
      ? {
          added: material.filter((d) => !old.has(d.id)).map((d) => d.id),
          revised: material.filter(revised).map((d) => d.id),
        }
      : undefined,
    coverage,
    created,
    guided: !!draft?.guide,
  };
  const token = digest(
    JSON.stringify([
      path,
      revision,
      state,
      page,
      [...old],
      material.map((d) => [d.id, d.revision, d.status, d.projectVersion]).sort(),
    ]),
  );
  return { info, token, draft, sheet, prior, anchors, replacements, cited: new Set(old.keys()) };
}
// An approved synthesis may cite raw originals whose individual commentary
// hasn't been endorsed. Later unreviewed additions must not silently extend it.
function publishedMembers(docs: Map<string, Card>, sheet?: Sheet) {
  const cited = new Set(Object.values(sheet?.sources ?? {}).map((x) => x[0]));
  return new Map([...docs].filter(([id, d]) => d.status === 'approved' || cited.has(id)));
}
// Navigate with original addresses only. A draft can point to reading material
// without contributing any of its text to an answer.
export function readingAnchors(draft: ReturnType<typeof compile>) {
  if (!draft) return [];
  const { sections, guide } = draft;
  return [
    ...(guide?.course ?? []).map((c) => sections[c.section - 1].refs[c.pick - 1]),
    ...sections.map((chapter) => chapter.refs[0]),
  ];
}

// Build once per operation. The catalogue, topic membership and approved
// editions belong to one snapshot. Revalidate editions for each request.
export function studyIndex(db: DatabaseSync, dir: string, all = sourceDirectory(db, dir)) {
  const tree = topicTree(all);
  let current: ReturnType<typeof repository> | undefined;
  let published: ReturnType<typeof repository> | undefined;
  let prior: ReturnType<typeof studyBaseline> | undefined;
  const previous: ReturnType<typeof studyBaseline> = (...args) => (prior ??= studyBaseline(db))(...args);
  function view(path: string, approvedOnly = false) {
    const members = tree.get(path);
    if (!members) return;
    const load = approvedOnly
      ? (published ??= repository(db, dir, true))
      : (current ??= repository(db, dir));
    const record = load(path);
    if (approvedOnly && record.state !== 'approved') return;
    const docs = approvedOnly ? publishedMembers(members, record.sheet) : members;
    const result = topicInfo(db, record, path, docs, previous);
    if (approvedOnly && result.info.reviewOnly) return;
    return { ...result, docs };
  }
  function get(path: string, approvedOnly = false) {
    ensure(tree.has(path), approvedOnly ? '这个主题没有已收录的资料' : '找不到该主题，请查看专题目录');
    const result = view(path, approvedOnly);
    ensure(result, '该主题没有与当前已收录原文相符的已审综合');
    return result;
  }
  function list(approvedOnly: boolean, path?: string) {
    return [...tree.keys()]
      .filter((p) => !path || p === path || p.startsWith(path + '/'))
      .flatMap((p) => view(p, approvedOnly) ?? []);
  }
  return { get, view, list, tree };
}
// This is a read model over live sources, not another queue. It deliberately
// omits earlier prose, removed addresses and unreviewed interpretations.
type ChangeScope = { project?: string; id?: string; topic?: string };
export function studyChanges(db: DatabaseSync, dir: string, filter: ChangeScope = {}) {
  return snapshot(db, () => readChanges(db, dir, filter));
}
// A source can affect a different study without being enrolled in it.
// Follow explicit one-hop links only. Keep these leads separate from
// membership changes, and never substitute link text for cited evidence.
function relatedStudies(db: DatabaseSync, source: Card, candidates: Map<Card, string[]>) {
  if (!source.linked || !candidates.size || source.kind !== 'document') return;
  const byPath = new Map([...candidates.keys()].map((d) => [d.linked!.path, d]));
  const links: {
    path: string;
    direction: 'incoming' | 'outgoing';
    from: { id: string; revision: number; part: number };
    to: string;
  }[] = [];
  const seen = new Set<string>();
  let partial = source.parts > linkWindow;
  function record(from: Card, part: number, to: Card) {
    const direction = from === source ? 'outgoing' : 'incoming';
    for (const path of candidates.get(from === source ? to : from)!) {
      const key = direction + '/' + path;
      if (seen.has(key)) continue;
      if (links.length >= 8) {
        partial = true;
        return;
      }
      seen.add(key);
      links.push({ path, direction, from: { id: from.id, revision: from.revision, part }, to: to.id });
    }
  }
  for (const { path, part } of projectLinks(db, source)) {
    const to = byPath.get(path);
    if (to) record(source, part, to);
  }
  let remaining = 64;
  for (const doc of candidates.keys()) {
    if (!remaining-- || links.length >= 8) {
      partial = true;
      break;
    }
    if (doc.parts > linkWindow) partial = true;
    for (const { path, part } of projectLinks(db, doc)) {
      if (path !== source.linked.path) continue;
      record(doc, part, source);
      break;
    }
  }
  return { ...(links.length ? { links } : {}), ...(partial ? { linksPartial: true } : {}) };
}
function readChanges(db: DatabaseSync, dir: string, { project, id, topic }: ChangeScope) {
  const all = sourceDirectory(db, dir);
  const source =
    id === undefined
      ? undefined
      : all.find((d) => d.id === id && !d.superseded && (!project || d.linked?.project === project));
  ensure(id === undefined || source, '该原件不在可用范围');
  const index = studyIndex(db, dir, all);
  const versions = project ? sourceVersions(db, project) : undefined;
  const within = (path: string) => !topic || path === topic || path.startsWith(topic + '/');
  const entries = [];
  const names: string[] = [];
  const candidates = new Map<Card, string[]>();
  const first = readingStart(db);
  for (const [path, docs] of index.tree) {
    if (!within(path)) continue;
    if (project && ![...docs.values()].every((d) => d.linked?.project === project)) continue;
    const scope = index.get(path);
    const { info, cited } = scope;
    if (versions && [...cited].some((key) => !versions.has(key))) continue;
    if (
      source &&
      !docs.has(source.id) &&
      !cited.has(source.id) &&
      info.status !== 'withdrawn' &&
      cited.size &&
      [...docs.values()].every((d) => d.linked?.project === source.linked?.project)
    ) {
      names.push(path);
      if (source.linked) {
        for (const doc of docs.values()) {
          if (!doc.linked || !cited.has(doc.id) || doc.kind !== 'document') continue;
          if (!candidates.has(doc)) candidates.set(doc, []);
          candidates.get(doc)!.push(path);
        }
      }
    }
    if (!info.changes || !info.maintenance || !info.updates) continue;
    const moved = [...info.updates.added, ...info.updates.revised];
    if (id && !moved.includes(id) && !(cited.has(id) && !docs.has(id))) continue;
    const { revision, sourceCount, changes, maintenance } = info;
    const sample = id && moved.includes(id) ? id : !id ? moved[0] : undefined;
    const doc = sample && docs.get(sample);
    const edit = doc && id && studyEdits(db, scope, id).get(id)?.summary;
    entries.push({
      path,
      revision,
      sourceCount,
      changes,
      ...(info.fileChanges ? { fileChanges: info.fileChanges } : {}),
      ...maintenance,
      ...(doc
        ? { first: { id: doc.id, revision: doc.revision, part: (edit && edit.first) || first(doc.id) } }
        : {}),
      ...(edit ? { delta: edit } : {}),
    });
  }
  entries.sort(
    (a, b) =>
      Number(a.mode === 'supplement') - Number(b.mode === 'supplement') ||
      a.sourceCount - b.sourceCount ||
      a.path.localeCompare(b.path),
  );
  // A named concept outside a document's filing path is only a lead.
  // Match original turns, never tags, generated text, notes or instructions.
  const mentions: { path: string; part: number }[] = [];
  if (id && names.length) {
    const match = filingGuide([], names);
    const seen = new Set<string>();
    const rows = db.prepare(
      "SELECT n,text FROM parts WHERE item=? AND role NOT IN ('system','tool') ORDER BY n",
    );
    for (const row of rows.iterate(id)) {
      for (const path of match(fold(String(row.text)), [])) {
        if (seen.has(path)) continue;
        seen.add(path);
        mentions.push({ path, part: Number(row.n) });
        if (mentions.length === 8) break;
      }
      if (mentions.length === 8) break;
    }
  }
  return {
    navigationOnly: true,
    items: entries,
    ...(source
      ? {
          source: { id: source.id, revision: source.revision },
          mentions,
          ...relatedStudies(db, source, candidates),
        }
      : {}),
  };
}

// Only compare a visible immediate predecessor that this edition cited.
// The caller receives addresses in the current text, never earlier content.
export function studyEdits(db: DatabaseSync, scope: ReturnType<typeof scopeFor>, only?: string) {
  const edits = new Map<
    string,
    {
      added: number[];
      pins: Set<number>;
      summary: { added: number; removed: number; reordered: boolean; first?: number };
    }
  >();
  for (const [id, { previous, cited }] of scope.replacements) {
    if (only && only !== id) continue;
    const pins = new Set<number>();
    const { added, removed, reordered } = passageDelta(db, id, previous, (old, n) => {
      if (cited.has(old)) pins.add(n);
    });
    edits.set(id, {
      added,
      pins,
      summary: {
        added: added.length,
        removed: removed.length,
        reordered,
        ...(added.length ? { first: added[0] } : {}),
      },
    });
  }
  return edits;
}
// Check both the live membership and previously cited sources before
// revealing even the counts of changes inside a project connection.
export function projectStudy(db: DatabaseSync, scope: ReturnType<typeof scopeFor>, project: string) {
  const versions = sourceVersions(db, project);
  return (
    [...scope.docs.values()].every((doc) => doc.linked?.project === project) &&
    [...scope.cited].every((id) => versions.has(id))
  );
}

export function studyUpdates(db: DatabaseSync, dir: string, path: string, scope = scopeFor(db, dir, path)) {
  const { info, docs, token } = scope;
  const edits = studyEdits(db, scope);
  const first = readingStart(db);
  const rank = (id: string) =>
    info.updates?.added.includes(id) ? 0 : info.updates?.revised.includes(id) ? 1 : 2;
  return {
    path,
    token,
    state: info.status,
    navigationOnly: true,
    changes: info.changes,
    ...(info.fileChanges ? { fileChanges: info.fileChanges } : {}),
    ...(info.maintenance ? { maintenance: info.maintenance } : {}),
    documents: [...docs.values()]
      .sort((a, b) => rank(a.id) - rank(b.id) || b.created.localeCompare(a.created))
      .map((d) => ({
        id: d.id,
        title: d.label,
        revision: d.revision,
        part: edits.get(d.id)?.summary.first ?? first(d.id),
        ...(edits.has(d.id) ? { delta: edits.get(d.id)!.summary } : {}),
        reviewState: d.reviewState,
        change: edits.has(d.id) ? 'revised' : ['added', 'revised', 'current'][rank(d.id)],
      })),
  };
}
export function scopeFor(db: DatabaseSync, dir: string, path: string, approvedOnly = false) {
  return studyIndex(db, dir).get(path, approvedOnly);
}
export function studyList(db: DatabaseSync, dir: string, approvedOnly = false) {
  return studyIndex(db, dir)
    .list(approvedOnly)
    .map(({ info, draft }) => {
      return { ...info, brief: draft?.guide?.takeaway || draft?.intro };
    })
    .sort(
      (a, b) =>
        Number(b.guided) - Number(a.guided) ||
        b.sourceCount - a.sourceCount ||
        a.path.localeCompare(b.path, 'zh-CN'),
    );
}
function topicTree(all: Card[]) {
  const tree = new Map<string, Map<string, Card>>();
  for (const doc of all) {
    if (doc.superseded) continue;
    for (const topic of doc.topics) {
      const segments = topic.split('/');
      for (let i = 1; i <= segments.length; i++) {
        const path = segments.slice(0, i).join('/');
        if (!tree.has(path)) tree.set(path, new Map());
        tree.get(path)!.set(doc.id, doc);
      }
    }
  }
  return tree;
}
