// Adapt the topic index for the reader and the optional visual map.
// A related item is a way to navigate, not part of the reviewed study.
import type { DatabaseSync } from 'node:sqlite';
import { tr } from './locale.ts';
import { localData } from './local.ts';
import { sourceDirectory, type Card } from './reading.ts';
import { provenance, viewParts } from './storage.ts';
import { ensure } from './parse.ts';
import { projectAtlas } from './atlas.ts';
import { navigation, hasNavigation } from './navigation.ts';
import { relatedReading } from './groups.ts';
import { studyIndex, scopeFor, valid, linkOk, studyEdits } from './study-index.ts';
export { scopeFor, studyList, studyUpdates } from './study-index.ts';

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

// Imported records and review changes need not alter a document revision.
// Compare only the journal entries that affect this navigation projection.
function atlasRevision(db: DatabaseSync) {
  const row = db
    .prepare(
      "SELECT seq FROM events WHERE action IN ('experiment-record','experiment-review','project-link','project-current','research-current','wiki-group','filing-choice') OR action LIKE 'study-%' ORDER BY seq DESC LIMIT 1",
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
  const all = sourceDirectory(db, dir).filter((d) => !d.superseded);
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
export function wikiView(db: DatabaseSync, dir: string, study: string | null, comparePrevious = false) {
  const atlas = study === null;
  const revision = atlas ? atlasRevision(db) : undefined;
  const { pages, all, index } = pageSet(
    db,
    dir,
    atlas || !study ? undefined : localData<Record<string, Figure>>(dir, 'figures'),
  );
  const selected = pages.find((p) => p.path === study);
  // The owner explicitly opened a single study. Only additive changes
  // permit comparison to the exact prior evidence. Never return that text
  // to the atlas, catalogue, agent tools or a current edition's review.
  const compare =
    comparePrevious && selected?.info.maintenance?.mode === 'supplement' && !selected.published
      ? index.get(selected.path)
      : undefined;
  const previous = compare?.prior && {
    ids: [...compare.cited],
    draft: compare.prior,
    info: { ...compare.info, status: 'previous', sourceCount: compare.cited.size, reviewOnly: true },
  };
  const members = new Set(selected?.ids);
  const docs = all
    .filter((d) => (atlas ? d.topics.length > 0 : members.has(d.id)))
    .map(({ id, revision, status }) => ({ id, revision, status }));
  return {
    revision,
    docs,
    related: atlas && hasNavigation(db) ? relatedReading(db, navigation(db, dir, all, index)) : undefined,
    pages: pages.map((p) => {
      if (p === selected) {
        const scope = index.get(p.path);
        const edits = p.info.updates && studyEdits(db, scope);
        const review = p.info.revision && p.info.status === 'draft' ? scope.sheet : undefined;
        const gaps = review?.gaps?.filter(({ id, part }) => {
          const doc = scope.docs.get(id);
          return doc && Number.isSafeInteger(part) && part > 0 && part <= doc.parts;
        });
        const comparisons = review?.comparisons
          ?.map((pair) =>
            pair.flatMap(({ id, part }) => {
              const doc = scope.docs.get(id);
              if (!doc || !Number.isSafeInteger(part) || part < 1 || part > doc.parts) return [];
              const [row] = viewParts(db, id, part, 1);
              return row?.role === 'author' ? [{ id, part, text: row.text }] : [];
            }),
          )
          .filter((pair) => pair.length === 2);
        return {
          ...p,
          ...(previous ? { previous } : {}),
          ...(comparisons ? { comparisons } : {}),
          ...(gaps?.length ? { gaps } : {}),
          ...(edits?.size
            ? { edits: Object.fromEntries([...edits].map(([id, e]) => [id, e.summary])) }
            : {}),
        };
      }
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
      recheck: d.recheck,
      reviewState: d.reviewState,
      // A fallback list is a route back to the source. Keep unreviewed
      // or invalidated commentary in the review panel, never in the topic.
      brief: d.recheck || d.reviewState === 'pending' ? '' : d.brief,
      tags: d.tags,
      citations: d.recheck || d.status !== 'approved' ? [] : d.citations,
    }));
  return { pages, docs };
}
