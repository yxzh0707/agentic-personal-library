// Project navigation is a view of ordinary originals. It never edits a topic,
// changes an evidence set, or substitutes a project for an Agent's source scope.
import type { DatabaseSync } from 'node:sqlite';
import { experimentLinks, experimentProjects } from './experiments.ts';
import { localData } from './local.ts';
import type { Card } from './reading.ts';

type Branch = {
  path: string;
  label?: string;
  hint?: string;
  icon?: string;
  questions?: string[];
  // Local view rules. Do not pass matchers to the browser or to an Agent.
  tasks?: Record<string, string[]>;
  working?: string[];
  retain?: string[];
  replaceLeaf?: string[];
};
type Place = {
  id: string;
  label?: string;
  icon?: string;
  include?: string[];
  aliases?: string[];
  branches?: Branch[];
};
type Settings = {
  home?: string;
  projects?: Place[];
  icons?: Record<string, string>;
  titles?: Record<string, string>;
};
export const atlasSettings = (dir: string) => localData<Settings>(dir, 'atlas', 65536) ?? {};
const clean = (s: unknown, cap = 64) =>
  typeof s === 'string' && s.trim().length && s.length <= cap && !/[\u0000-\u001f]/u.test(s)
    ? s.trim()
    : '';
const strings = (xs?: unknown) =>
  Array.isArray(xs) ? [...new Set(xs.map((x) => clean(x)).filter(Boolean))] : [];
const icon = (name?: unknown) => (/^[a-zA-Z]{1,20}$/.test(clean(name)) ? clean(name) : '');
const below = (path: string, parent: string) => path === parent || path.startsWith(parent + '/');

export function projectAtlas(
  db: DatabaseSync,
  dir: string,
  cards: Card[],
  tree: Map<string, Map<string, Card>>,
  studies: Set<string>,
) {
  const settings = atlasSettings(dir);
  const records = experimentProjects(db).filter((p) => p.total > 0);
  const known = new Set([
    ...records.map((r) => r.project),
    ...cards.flatMap((d) => (d.linked ? [d.linked.project] : [])),
  ]);
  const configured = Array.isArray(settings.projects) ? settings.projects : [];
  const used = new Set<string>();
  const related = new Map<string, Map<string, string>>();
  const claimed = new Set<string>();
  // Owner-supplied aliases take precedence. A project with a journal and
  // snapshots also works without configuration. Arbitrary text is not a rule.
  const projects = [...configured, ...records.map((r): Place => ({ id: r.project }))].flatMap((spec) => {
    const id = clean(spec?.id);
    if (!known.has(id) || used.has(id)) return [];
    const ids = new Set([id, ...strings(spec.include).filter((k) => known.has(k) && !used.has(k))]);
    const journals = records
      .filter((r) => ids.has(r.project))
      .sort((a, b) => Number(b.project === id) - Number(a.project === id));
    const own = cards.filter((d) => d.linked && ids.has(d.linked.project));
    const originals = new Set(own.map((d) => d.id));
    const branches: Branch[] = [];
    const add = (b: Branch, explicit: boolean) => {
      const path = clean(b?.path, 180);
      const docs = tree.get(path);
      if (!docs || [...claimed].some((other) => below(path, other) || below(other, path))) return;
      // A named reference may be unbound. A snapshot belonging to another
      // project cannot be pulled into a branch by sharing a topic prefix.
      if ([...docs.values()].some((d) => (d.linked ? !ids.has(d.linked.project) : !explicit))) return;
      claimed.add(path);
      for (const key of docs.keys()) originals.add(key);
      if (explicit && Array.isArray(b.questions)) {
        if (!related.has(id)) related.set(id, new Map());
        const questions = related.get(id)!;
        for (const name of b.questions.map((q) => clean(q, 120)).filter(Boolean))
          if (!questions.has(name)) questions.set(name, path);
      }
      branches.push({
        path,
        label: clean(b.label) || path.split('/').at(-1),
        hint: clean(b.hint),
        icon: icon(b.icon),
      });
    };
    if (Array.isArray(spec.branches)) for (const b of spec.branches) add(b, true);
    const paths = new Set(own.flatMap((d) => d.topics));
    for (const path of [...paths].sort((a, b) => a.length - b.length || a.localeCompare(b, 'zh-CN')))
      add({ path }, false);
    if (!originals.size) return [];
    for (const key of ids) used.add(key);
    const label = clean(spec.label) || journals.find((r) => r.project === id)?.projectLabel || id;
    return [
      {
        id,
        label,
        icon: icon(spec.icon),
        aliases: strings(spec.aliases),
        projects: [...ids],
        branches,
        ids: [...originals],
        journals,
      },
    ];
  });
  const icons = Object.fromEntries(
    [...tree.keys()].flatMap((path) => {
      const symbol = icon(settings.icons?.[path]);
      return symbol ? [[path, symbol]] : [];
    }),
  );
  const titles = Object.fromEntries(
    cards.flatMap((d) => {
      const title = clean(settings.titles?.[d.id], 160);
      return title ? [[d.id, title]] : [];
    }),
  );
  return {
    projects,
    icons,
    titles,
    home: projects.find((p) => p.id === settings.home)?.id,
    ...experimentLinks(db, studies, related, new Set(cards.map((d) => d.id))),
  };
}

// One primary shelf per source. Additional subjects still appear in the Wiki.
// Match only literal local rules, and never borrow another project's rules.
export function shelfRoutes(settings: Settings) {
  const rules = (Array.isArray(settings.projects) ? settings.projects : [])
    .flatMap((spec) => {
      const id = clean(spec?.id);
      if (!id || !Array.isArray(spec.branches)) return [];
      const ids = new Set([id, ...strings(spec.include)]);
      return spec.branches.flatMap((branch) => {
        const path = clean(branch?.path, 180);
        if (!path) return [];
        const tasks = Object.entries(branch.tasks ?? {}).flatMap(([key, terms]) =>
          clean(key) && !key.includes('/') ? [{ key, terms: strings(terms) }] : [],
        );
        return [
          {
            path,
            ids,
            label: clean(spec.label) || id,
            name: clean(branch.label) || path.split('/').at(-1)!,
            tasks,
            working: strings(branch.working),
            retain: strings(branch.retain),
            replace: strings(branch.replaceLeaf),
          },
        ];
      });
    })
    .sort((a, b) => b.path.length - a.path.length);
  return (doc: Card) => {
    const project = doc.linked?.project;
    const topic = doc.topics[0] || '';
    const rule = rules.find((r) => below(topic, r.path) && (!project || r.ids.has(project)));
    const parts = rule
      ? [rule.label, rule.name, ...topic.slice(rule.path.length).split('/').filter(Boolean)]
      : [project && !below(topic, project) ? project : '', ...topic.split('/')].filter(Boolean);
    const file = doc.linked?.path || doc.filename;
    // With only a broad intake topic, use the project's directory headings
    // for channel, assignment and task. Opaque IDs and build numbers are not
    // subjects. A more precise topic always takes precedence over the path.
    if (project && (!topic || topic === rule?.path || !topic.includes('/'))) {
      for (const piece of file.split('/').slice(0, -1)) {
        const heading = clean(piece, 48);
        if (
          !heading ||
          parts.includes(heading) ||
          heading === topic ||
          /^(?:(?:v|rev(?:ision)?[-_ ]?)?\d+(?:\.\d+)*|[0-9a-f-]{12,}|\..*)$/i.test(heading)
        )
          continue;
        parts.push(heading);
        if (parts.length >= 5) break;
      }
    }
    const name = file.split('/').at(-1)!.toLowerCase();
    const match = (terms: string[], text: string) => terms.some((s) => text.includes(s.toLowerCase()));
    const replace = parts.length > 2 && rule?.replace.includes(parts.at(-1)!);
    const task = (!rule?.replace.length || replace) && rule?.tasks.find((t) => match(t.terms, name));
    if (task && !parts.includes(task.key)) {
      if (replace) parts.pop();
      parts.push(task.key);
    }
    const text = (topic + '/' + file).toLowerCase();
    return {
      path: parts.join('/'),
      working: !!rule && match(rule.working, text),
      retain: !!rule && match(rule.retain, text),
    };
  };
}
