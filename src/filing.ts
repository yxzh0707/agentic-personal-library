// A reversible reading order, never a second taxonomy or an approval state.
// Recompute from current ordinary metadata. No source text, personal readings
// or bookmark signals enter this projection.
import type { DatabaseSync } from 'node:sqlite';
import { atlasSettings, shelfRoutes } from './atlas.ts';
import { digest, fold, topicLabels } from './knowledge.ts';
import { ensure, fields } from './parse.ts';
import { immutable, projection } from './read-model.ts';
import { sourceDirectory } from './reading.ts';
import { tx, writeEvent } from './storage.ts';

export const verdicts = [
  'clear',
  'working',
  'misfiled',
  'thin',
  'unsupported',
  'conflict',
  'overlap',
] as const;
type Check = 'unfiled' | 'uncited' | 'stale';
export type Finding = {
  code: (typeof verdicts)[number];
  part: number;
  quote: string;
  reason: string;
  target?: string;
  other?: { id: string; version: string; part: number; quote: string };
};
type Choice = { view: 'read' | 'working'; path?: string };
type Receipt = { version: string; finding?: Finding; choice?: Choice; previous?: { choice?: Choice } };
type Entry = {
  version: string;
  token: string;
  path: string;
  base: string;
  fold?: 'copy' | 'version' | 'working' | 'manual';
  sameAs?: string;
  check?: Check;
  flag?: Check | Finding['code'];
  finding?: Finding;
  choice?: Choice;
};
export type Filing = Record<string, Entry>;

// Resolve only explicit paths among this project's visible files. A short
// path can occur under two different channels. In that case the caller can
// list both destinations, but should not blend their text for an answer.
export function shelfSelection(
  files: Filing,
  docs: readonly { id: string; linked?: { path: string } }[],
  query: string,
) {
  const normal = (s: string) =>
    fold(s)
      .replace(/\s*\/\s*/gu, '/')
      .replace(/\s+/gu, ' ')
      .trim();
  const key = normal(query).replace(/[。？！?!]+$/u, '');
  if (!key || !/[\/的]/u.test(key) || key.includes('://')) return;
  const short = key.replace(
    /^(?:请)?(?:帮我)?(?:总结|概括|列出|查看|梳理|打开|查找|看一下|回看|(?:summari[sz]e|list|show|open|review)\s+)\s*/u,
    '',
  );
  const names = new Set([key, short]);
  const ids = new Set<string>(),
    exact = new Set<string>(),
    roots = new Set<string>();
  let requested = false;
  for (const { id, linked } of docs) {
    if (linked && names.has(normal(linked.path))) return; // literal file lookup
    const original = files[id]?.path;
    if (!original) continue;
    const path = normal(original),
      parts = path.split('/'),
      leaf = parts.at(-1)!;
    for (const name of names) {
      if (path === name && name.includes('/')) exact.add(id);
      if (name.endsWith('/' + leaf) || (/\d/u.test(name) && name.endsWith('的' + leaf))) requested = true;
      const natural = parts.length > 1 && name === parts.at(-2) + '的' + leaf;
      const offset = name.includes('/') ? ('/' + path + '/').indexOf('/' + name + '/') : -1;
      if (!natural && offset < 0) continue;
      roots.add(natural ? path : path.slice(0, offset + name.length));
      ids.add(id);
    }
  }
  if (exact.size) return { ids: exact, ambiguous: false };
  if (ids.size || requested) return { ids, ambiguous: roots.size > 1 };
}

const edition = /^(?:v|rev(?:ision)?[-_ ]?)(\d{1,5})$/i;
const preserve =
  /(?:^|[^\p{L}])(?:final|published|release|retrospective|postmortem)(?:[^\p{L}]|$)|定稿|成片|交付版|发布版|复盘/iu;
const working =
  /^(?:rough cuts?|work logs?|work[-_ ]in[-_ ]progress|wip|scratch|review logs?|run logs?|intermediate|过程稿|临时稿|工作回传|交审记录|制作记录|中间文件|运行日志|过程记录)$/iu;

function latest(db: DatabaseSync) {
  const versions = new Map(
    db
      .prepare(
        `SELECT i.id,i.sha,e.seq FROM items i LEFT JOIN
      (SELECT item,max(seq) AS seq FROM events WHERE action IN
       ('withdrawn','reopen','rejected','approved','source','draft-park','draft-resume') GROUP BY item) e
      ON e.item=i.id WHERE i.status IN ('pending','approved','source')`,
      )
      .all()
      .map((r) => [String(r.id), r]),
  );
  const events = new Map<string, { receipt: Receipt; seq: number }>();
  for (const row of db
    .prepare(
      `SELECT e.seq,e.item,e.action,e.data FROM events e JOIN
      (SELECT item,action,max(seq) AS seq FROM events WHERE action IN ('filing-choice','filing-audit') GROUP BY item,action) t
      ON t.seq=e.seq`,
    )
    .all())
    events.set(row.item + '/' + row.action, {
      receipt: JSON.parse(String(row.data)),
      seq: Number(row.seq),
    });
  return { versions, events };
}

function build(db: DatabaseSync, dir: string, settings: ReturnType<typeof atlasSettings>) {
  const { versions, events } = latest(db);
  const routes = shelfRoutes(settings);
  const active = sourceDirectory(db, dir).filter((d) => !d.superseded);
  const files: Filing = {};
  const copies = new Map<string, string[]>();
  const editions = new Map<string, { id: string; n: number }[]>();
  // Retain a representative on the same shelf. Equal bytes across independent
  // projects, roles, or attribution are not permission to collapse them.
  for (const d of active) {
    const src = versions.get(d.id);
    if (!src) continue;
    const route = routes(d);
    const version = digest(
      JSON.stringify([d.id, d.revision, d.projectVersion, d.reviewState, d.topics, src.seq, route]),
    ).slice(0, 24);
    const owner = events.get(d.id + '/filing-choice');
    const audit = events.get(d.id + '/filing-audit');
    const choice = owner?.receipt.version === version ? owner.receipt.choice : undefined;
    const finding = audit?.receipt.version === version ? audit.receipt.finding : undefined;
    const token = digest(JSON.stringify([version, owner?.seq, audit?.seq])).slice(0, 24);
    const base = route.path;
    const entry: Entry = (files[d.id] = {
      version,
      token,
      base,
      path: choice?.path ?? base,
      choice,
      finding,
      check: d.recheck
        ? 'stale'
        : !d.topics.length
          ? 'unfiled'
          : d.reviewState === 'pending' && !!d.summary && !d.citations.length
            ? 'uncited'
            : undefined,
    });
    if (choice?.view === 'working') entry.fold = 'manual';
    if (!d.linked || d.status !== 'pending' || choice?.view === 'read' || entry.fold) continue;
    const parts = d.linked.path.split('/');
    if (route.retain || parts.some((p) => preserve.test(p))) continue;
    if (
      route.working ||
      [...parts.slice(0, -1), ...(d.topics[0]?.split('/') ?? [])].some((p) => working.test(p))
    ) {
      entry.fold = 'working';
      continue;
    }
    const key = JSON.stringify([
      d.linked.project,
      parts.slice(0, -1),
      entry.path,
      d.topics,
      d.kind,
      d.author,
      d.href,
      d.note,
      src.sha,
    ]);
    if (!copies.has(key)) copies.set(key, []);
    copies.get(key)!.push(d.id);
    const slot = parts.findLastIndex((p) => edition.test(p));
    if (slot < 0) continue;
    const n = Number(edition.exec(parts[slot])![1]);
    parts[slot] = '';
    const family = JSON.stringify([d.linked.project, entry.path, parts]);
    if (!editions.has(family)) editions.set(family, []);
    editions.get(family)!.push({ id: d.id, n });
  }
  for (const family of editions.values()) {
    const newest = family.reduce((n, item) => Math.max(n, item.n), 0);
    for (const { id, n } of family) if (n < newest) files[id].fold = 'version';
  }
  // Choose after folding prior editions, so a later import of an old file
  // cannot make the newest edition disappear.
  for (const group of copies.values()) {
    const [keep, ...rest] = group.filter((id) => !files[id].fold);
    for (const id of rest) {
      files[id].fold = 'copy';
      files[id].sameAs = keep;
    }
  }
  for (const entry of Object.values(files)) {
    const other = entry.finding?.other;
    if (other && files[other.id]?.version !== other.version) {
      // Reject an open bulk action if its comparison has since disappeared.
      entry.token = digest(entry.token + '/expired').slice(0, 24);
      delete entry.finding;
    }
    if (!entry.choice)
      entry.flag = entry.finding && entry.finding.code !== 'clear' ? entry.finding.code : entry.check;
  }
  return immutable(files);
}
const projected = projection(build);
export function filing(db: DatabaseSync, dir: string) {
  return projected(db, dir, atlasSettings(dir));
}

export function adjustFiling(db: DatabaseSync, dir: string, input: unknown) {
  const { items, view, path } = fields(input, ['items', 'view', 'path']);
  ensure(Array.isArray(items) && items.length && items.length <= 200, '请选择要整理的当前原件。');
  ensure(
    view === 'read' || view === 'working' || view === 'suggested' || view === 'undo' || view === 'reset',
    '请选择整理方式。',
  );
  ensure(path === undefined || view === 'read' || view === 'working', '请选择整理方式。');
  const target = path === undefined ? undefined : topicLabels([path])[0];
  return tx(db, () => {
    const index = filing(db, dir);
    const prior = db.prepare(
      "SELECT data FROM events WHERE item=? AND action='filing-choice' ORDER BY seq DESC LIMIT 1",
    );
    const seen = new Set<string>();
    for (const raw of items) {
      const { id, token } = fields(raw, ['id', 'token']);
      ensure(
        typeof id === 'string' && Object.hasOwn(index, id) && index[id].token === token && !seen.has(id),
        '资料或整理结果已变化，请刷新后重试。',
      );
      seen.add(id);
      const { version, choice, finding } = index[id];
      const next: Receipt = { version, previous: { choice } };
      if (view === 'undo') {
        const last = JSON.parse(String(prior.get(id)?.data ?? '{}')) as Receipt;
        ensure(last.version === version && last.previous, '资料或整理结果已变化，请刷新后重试。');
        next.choice = last.previous.choice;
        delete next.previous;
      } else if (view === 'suggested') {
        ensure(!choice && finding?.code === 'misfiled' && finding.target, '请核对建议分组。');
        next.choice = { view: 'read', path: finding.target };
      } else if (view !== 'reset') next.choice = { view, path: target ?? choice?.path };
      writeEvent(db, id, 'filing-choice', next);
    }
    const updated = filing(db, dir);
    return {
      changed: seen.size,
      undo: view === 'undo' ? [] : [...seen].map((id) => ({ id, token: updated[id].token })),
    };
  });
}
