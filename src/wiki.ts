import { tr, sourceLocation } from './locale.ts';
// Wiki pages are a read-only projection. A short introduction can guide navigation but never replaces a source.
import { localData } from './local.ts';
import type { DatabaseSync } from 'node:sqlite';
import { catalogue, displayNames, readingStart } from './reading.ts';
import { provenance } from './storage.ts';
import { ensure } from './parse.ts';
import { digest } from './knowledge.ts';
import { projectAtlas } from './atlas.ts';
import { navigation, hasNavigation } from './navigation.ts';
import { relatedReading } from './groups.ts';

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
export type Card = ReturnType<typeof catalogue>[number];
type Reference = { id: string; part: number; text: string; role: string; location: string; time?: string };

const valid = (s: unknown, max: number) => typeof s === 'string' && s.trim() && s.length <= max;
const only = (obj: unknown, keys: string[]) =>
  !!obj &&
  typeof obj === 'object' &&
  !Array.isArray(obj) &&
  Object.keys(obj).every((k) => keys.includes(k));
const linkOk = (url: unknown) => {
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
function topicInfo(
  db: DatabaseSync,
  record: ReturnType<ReturnType<typeof repository>>,
  path: string,
  docs: Map<string, Card>,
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
  const info = {
    path,
    revision,
    sourceCount: docs.size,
    pendingDrafts: material.filter((d) => d.reviewState === 'pending').length,
    pending,
    reviewOnly: !approved,
    status: !active ? 'withdrawn' : !page ? 'missing' : !draft ? 'stale' : approved ? 'approved' : 'draft',
    changes,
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
  return { info, token, draft, sheet };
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
// editions belong to the same read, never to a cache shared across requests.
export function studyIndex(db: DatabaseSync, dir: string, all = catalogue(db, displayNames(dir))) {
  const tree = topicTree(all);
  let current: ReturnType<typeof repository> | undefined;
  let published: ReturnType<typeof repository> | undefined;
  function view(path: string, approvedOnly = false) {
    const members = tree.get(path);
    if (!members) return;
    const load = approvedOnly
      ? (published ??= repository(db, dir, true))
      : (current ??= repository(db, dir));
    const record = load(path);
    if (approvedOnly && record.state !== 'approved') return;
    const docs = approvedOnly ? publishedMembers(members, record.sheet) : members;
    const result = topicInfo(db, record, path, docs);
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
// Local, versioned reading order. Rebuilt on demand even without an editor
// or an LLM. It never increments, republishes or replaces an editorial study.
export function studyUpdates(db: DatabaseSync, dir: string, path: string) {
  const { info, docs, token } = scopeFor(db, dir, path);
  const first = readingStart(db);
  const rank = (id: string) =>
    info.updates?.added.includes(id) ? 0 : info.updates?.revised.includes(id) ? 1 : 2;
  return {
    path,
    token,
    state: info.status,
    navigationOnly: true,
    changes: info.changes,
    documents: [...docs.values()]
      .sort((a, b) => rank(a.id) - rank(b.id) || b.created.localeCompare(a.created))
      .map((d) => ({
        id: d.id,
        title: d.label,
        revision: d.revision,
        part: first(d.id),
        reviewState: d.reviewState,
        change: ['added', 'revised', 'current'][rank(d.id)],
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
export function reviewTopic(
  db: DatabaseSync,
  dir: string,
  path: string,
  part?: number,
  use?: string,
  approvedOnly = false,
  brief = false,
) {
  const { docs, draft, info: base } = scopeFor(db, dir, path, approvedOnly);
  ensure(draft, '此专题没有可用的研读草稿，请核对来源是否变动');
  const target = '/#study/' + encodeURIComponent(path) + '?rev=' + base.revision;
  const course = draft.guide?.course?.map(({ label, section, pick }) => {
    const chapter = draft.sections[section - 1];
    const anchor = chapter.refs[pick - 1],
      source = docs.get(anchor.id)!;
    return {
      label,
      section,
      heading: chapter.heading,
      id: source.id,
      part: anchor.part,
      title: source.title,
      url: source.href || undefined,
      ...(source.reading ? { reader: '/#wiki/' + encodeURIComponent(path) + '?source=' + source.id } : {}),
    };
  });
  if (brief)
    return {
      ...base,
      workbench: target,
      headline: draft.guide?.headline,
      brief: draft.guide?.takeaway || draft.intro,
      ...(course ? { course } : {}),
      uses: draft.guide?.applications.map((a) => a.label),
      scope: draft.guide?.scope,
    };
  if (use !== undefined) {
    const application = draft.guide?.applications.find((a) => a.label === use);
    ensure(part === undefined && application && draft.guide, '请按目录中的应用名称选择，不能同时指定章节');
    return {
      ...base,
      kind: 'application',
      workbench: target + '&use=' + encodeURIComponent(use),
      notice: application.sections?.length
        ? tr('由资料推导的应用设想，不能据此认定已经验证或本人实践')
        : tr('这项推演未关联章节，仅供练习，尚无可定位的推演依据。'),
      takeaway: draft.guide.takeaway,
      evidence: application.sections?.map((n) => ({ part: n, heading: draft.sections[n - 1].heading })),
      application,
    };
  }
  if (part === undefined)
    return {
      ...base,
      workbench: target,
      intro: draft.intro,
      ...(draft.guide
        ? {
            headline: draft.guide.headline,
            takeaway: draft.guide.takeaway,
            approach: draft.guide.steps,
            applications: draft.guide.applications.map((a) => ({ label: a.label, goal: a.title })),
            scope: draft.guide.scope,
            comparison: draft.guide.comparison,
            examples: draft.guide.examples,
            reading: draft.guide.reading,
            ...(course ? { course } : {}),
          }
        : {}),
      sections: draft.sections.map((s, i) => ({ part: i + 1, heading: s.heading, refs: s.refs.length })),
    };
  const section = draft.sections[part - 1];
  ensure(section, '找不到对应章节，请先查看目录');
  const refs = section.refs.map((r) => {
    const d = docs.get(r.id)!;
    const [m, s] = r.time?.split(':').map(Number) ?? [];
    const url = d.video && r.time ? d.href + '?t=' + (m * 60 + s) : d.href;
    return {
      reference: r.id + '#' + r.part,
      title: d.title,
      kind: d.kind,
      ...provenance(d),
      revision: d.revision,
      status: d.status,
      role: r.role,
      location: r.location,
      time: r.time,
      url: url || undefined,
      text: r.text,
    };
  });
  return {
    ...base,
    part,
    workbench: target + '&part=' + part,
    heading: section.heading,
    body: section.body,
    refs,
  };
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

// Imported records and review changes need not alter a document revision.
// Compare only the journal entries that affect this navigation projection.
function atlasRevision(db: DatabaseSync) {
  const row = db
    .prepare(
      "SELECT seq FROM events WHERE action IN ('experiment-record','experiment-review','project-link','project-current','research-current') OR action LIKE 'study-%' ORDER BY seq DESC LIMIT 1",
    )
    .get();
  return Number(row?.seq || 0);
}

// Reuse the catalogue on refresh. Only send a short, revision-checked preview to the reading pane.
export function shelfStudies(db: DatabaseSync, dir: string, all: Card[]) {
  const revision = atlasRevision(db);
  const index = studyIndex(db, dir, all);
  const entries = index.list(false);
  return {
    atlas: {
      revision,
      ...projectAtlas(
        db,
        dir,
        all.filter((d) => !d.superseded),
        index.tree,
        new Set(entries.filter((s) => s.draft).map((s) => s.info.path)),
      ),
    },
    guides: entries.flatMap(({ draft, info }) =>
      draft?.guide ? [{ path: info.path, takeaway: draft.guide.takeaway, approved: !info.reviewOnly }] : [],
    ),
    pendingStudies: entries.filter(({ info }) => info.status === 'draft').length,
  };
}

// Optional illustrations are presentation only, outside study versions and evidence.
type Figure = { png: string; caption: string; label?: string; url?: string };
function illustration(f?: Figure) {
  if (
    !f ||
    !valid(f.caption, 160) ||
    typeof f.png !== 'string' ||
    !/^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(f.png)
  )
    return;
  return {
    png: f.png,
    caption: f.caption,
    ...(valid(f.label, 100) && linkOk(f.url) ? { label: f.label, url: f.url } : {}),
  };
}

function pageSet(db: DatabaseSync, dir: string, figures?: Record<string, Figure>) {
  const all = catalogue(db, displayNames(dir)).filter((d) => !d.superseded);
  const index = studyIndex(db, dir, all);
  const { tree } = index;
  const pages = [...tree.entries()].map(([path, items]) => {
    const { draft, info } = index.get(path);
    const effective = info.reviewOnly ? index.view(path, true) : undefined;
    const published = effective && {
      info: effective.info,
      draft: effective.draft,
      ids: [...effective.docs.keys()],
    };
    const links = new Set<string>();
    if (draft) {
      const fields = [draft.intro, ...draft.sections.map((b) => b.body)];
      for (const field of fields)
        for (const [, dest] of field.matchAll(/\[\[([^[\]\n]+)\]\]/g)) {
          if (dest !== path && tree.has(dest)) links.add(dest);
        }
    }
    const key = draft?.guide?.figure;
    const art = key && figures && Object.hasOwn(figures, key) ? illustration(figures[key]) : undefined;
    return {
      path,
      ids: [...items.keys()],
      draft,
      info,
      published,
      links: [...links],
      ...(art ? { art } : {}),
    };
  });
  pages.sort((a, b) => b.ids.length - a.ids.length || a.path.localeCompare(b.path, 'zh-CN'));
  return { pages, all, index };
}

// The shell already has the shelf. The graph needs addresses and explanations,
// the directory needs only introductions. Only the selected study sends quotes.
export function wikiView(db: DatabaseSync, dir: string, study: string | null) {
  const atlas = study === null;
  const revision = atlas ? atlasRevision(db) : undefined;
  const { pages, all, index } = pageSet(
    db,
    dir,
    atlas || !study ? undefined : localData<Record<string, Figure>>(dir, 'figures'),
  );
  const selected = pages.find((p) => p.path === study);
  const members = new Set(selected?.ids);
  const docs = all
    .filter((d) => (atlas ? d.topics.length > 0 : members.has(d.id)))
    .map(({ id, revision, status }) => ({ id, revision, status }));
  return {
    revision,
    docs,
    related: atlas && hasNavigation(db) ? relatedReading(db, navigation(db, dir, all, index)) : undefined,
    pages: pages.map((p) => {
      if (p === selected) return p;
      const { path, info, draft, published } = p,
        guide = draft?.guide;
      return {
        path,
        info,
        published: published && { info: published.info },
        ...(atlas ? { ids: p.ids, links: p.links } : {}),
        draft: draft && {
          intro: draft.intro,
          guide: guide && {
            headline: guide.headline,
            takeaway: guide.takeaway,
            course: atlas ? guide.course : undefined,
          },
          sections: atlas
            ? draft.sections.map(({ heading, body, refs }) => ({
                heading,
                body,
                refs: refs.map(({ id, part }) => ({ id, part })),
              }))
            : undefined,
        },
      };
    }),
  };
}

export function wiki(db: DatabaseSync, dir: string) {
  const { pages, all } = pageSet(db, dir, localData<Record<string, Figure>>(dir, 'figures'));
  const docs = all
    .filter((d) => d.topics.length)
    .map((d) => ({
      id: d.id,
      label: d.label,
      coverFocus: d.coverFocus,
      title: d.title,
      kind: d.kind,
      author: d.author,
      handle: d.handle,
      href: d.href,
      published: d.published,
      clipping: d.clipping,
      video: d.video,
      revision: d.revision,
      status: d.status,
      assets: d.assets,
      brief: d.brief,
      tags: d.tags,
      citations: d.citations,
    }));
  return { pages, docs };
}
