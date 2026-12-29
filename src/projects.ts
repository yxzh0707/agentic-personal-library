// A link is provenance for a text snapshot, independent of business approval.
// Older studio snapshots used the note field.
import type { DatabaseSync } from 'node:sqlite';
import { projection } from './read-model.ts';
import { digest } from './knowledge.ts';
import { localData } from './local.ts';
import { ensure, validText } from './parse.ts';

export const legacyProject = 'studio';
export const legacyNote = '本地片场 · ';
export const projectRows = `SELECT item, json_extract(data,'$.project') AS project,
  json_extract(data,'$.path') AS path FROM events WHERE action='project-link'
  UNION ALL SELECT id,'${legacyProject}',substr(note, length('${legacyNote}')+1)
    FROM items WHERE note LIKE '${legacyNote}%'`;

export function projectId(value: unknown) {
  const id = validText(value, 64, '项目标识');
  ensure(/^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u.test(id), '项目标识只能用文字、数字、点、短横线和下划线');
  return id;
}
export function projectLink(project: unknown, locator: unknown) {
  const path = validText(locator, 500, '项目内位置');
  ensure(
    !/[\\:\u0000-\u001f]/.test(path) && !path.split('/').some((s) => ['', '.', '..', '~'].includes(s)),
    '项目内位置须为相对路径或业务编号',
  );
  return { project: projectId(project), path };
}
// A file can move back to a known snapshot without inserting a new item.
// Replay changes of the active binding independently of the time a blob was saved.
// A missing path or a withdrawn head must never make an older file current.
export type Head = { id: string | null; seq: number; at: string; origin?: string };
export type Snapshot = {
  id: string;
  sha: string;
  path: string;
  status: string;
  created: string;
  revision: number;
};
// A point lookup and a whole-shelf read use the same head resolution.
// Reading every project in one pass avoids a pair of scans per project.
// Keep only the immediately preceding distinct assignment. A mounted
// capture can write two consecutive events for the same snapshot. A missing
// path ends the chain, and a withdrawn predecessor must never be skipped.
type Earlier = Map<number, { id: string; at: string; before: string } | null>;
function rememberEarlier(earlier: Earlier | undefined, head: Head, id: string | null, at: string) {
  if (earlier && head.id && id !== head.id && !earlier.has(head.seq))
    earlier.set(head.seq, id ? { id, at: head.at, before: at } : null);
}
function readProjects(db: DatabaseSync, only?: string, earlier?: Earlier) {
  const states = new Map<string, { rows: Snapshot[]; heads: Map<string, Head> }>();
  function state(name: string) {
    if (!states.has(name)) states.set(name, { rows: [], heads: new Map() });
    return states.get(name)!;
  }
  if (only) state(only);
  for (const r of db
    .prepare(
      `SELECT json_extract(data,'$.project') AS project,item AS id,seq,time AS at,
        json_extract(data,'$.path') AS path,json_extract(data,'$.origin') AS origin
      FROM events WHERE action IN ('project-link','project-current')
        ${only ? "AND json_extract(data,'$.project')=?" : ''}
      ORDER BY seq DESC`,
    )
    .iterate(...(only ? [only] : []))) {
    const { heads } = state(String(r.project));
    const path = String(r.path);
    const top = heads.get(path);
    const id = r.id === null ? null : String(r.id);
    if (top) rememberEarlier(earlier, top, id, String(r.at));
    else
      heads.set(path, {
        id,
        seq: Number(r.seq),
        at: String(r.at),
        ...(r.origin ? { origin: String(r.origin) } : {}),
      });
  }
  const files = db
    .prepare(
      `SELECT p.project, i.id, i.sha, p.path, i.status, i.created,
      (SELECT max(revision) FROM drafts WHERE item=i.id) revision
    FROM (${projectRows}) p JOIN items i ON i.id=p.item
    ${only ? 'WHERE p.project=?' : ''} ORDER BY i.created DESC, i.rowid DESC`,
    )
    .all(...(only ? [only] : [])) as (Snapshot & { project: string })[];
  for (const { project, ...row } of files) {
    const { heads, rows } = state(project);
    rows.push(row);
    // Older local importers stored the locator in the note only.
    if (!heads.has(row.path)) heads.set(row.path, { id: row.id, seq: 0, at: row.created });
  }
  return states;
}

const projectSnapshot = projection((db, project: string) => {
  const { rows, heads } = readProjects(db, project).get(project)!;
  const active = (r: Snapshot) => heads.get(r.path)?.id === r.id;
  rows.sort((a, b) => Number(active(b)) - Number(active(a)));
  return { rows: rows as readonly Snapshot[], heads: heads as ReadonlyMap<string, Head>, active };
});
export function projectState(db: DatabaseSync, name: string) {
  return projectSnapshot(db, projectId(name));
}

type Version = {
  linked?: { project: string; path: string };
  projectVersion: number;
  superseded?: true;
};

// Never reconstruct "current" from visible documents. A missing or withdrawn
// head is still authoritative. A restored file has a new sequence, even A→B→A.
export const sourceHistory = projection((db, only?: string) => {
  const earlier: Earlier = new Map();
  // Project-scoped checks need neither the web index nor other projects' cards.
  const versions = new Map<string, Version>(only ? undefined : webVersions(db, earlier).versions);
  for (const [project, { rows, heads }] of readProjects(db, only, earlier)) {
    for (const { id, path } of rows) {
      const head = heads.get(path)!;
      versions.set(id, {
        linked: { project, path },
        projectVersion: head.seq,
        ...(head.id !== id ? { superseded: true as const } : {}),
      });
    }
  }
  return {
    versions: versions as ReadonlyMap<string, Version>,
    earlier: earlier as ReadonlyMap<number, { id: string; at: string; before: string } | null>,
  };
});
export function sourceVersions(db: DatabaseSync, only?: string) {
  return sourceHistory(db, only).versions;
}

// Opaque, local to one import and head assignment. A -> B -> A produces a
// different value even when the item and its editorial revision are identical.
// It is a freshness marker, never a permission or evidence of approval.
export function sourceVersion(d: {
  id: string;
  revision: number;
  created: string;
  projectVersion?: number;
}) {
  return digest(JSON.stringify(['source-v1', d.id, d.revision, d.created, d.projectVersion ?? 0]));
}

// Pin validity (document, revision, passage) and currency are separate.
// Restoring the same bytes cannot renew an earlier decision about them.
export function currentAt(versions: ReadonlyMap<string, Version>, id: string, event: number) {
  const v = versions.get(id);
  return !v || (!v.superseded && event >= v.projectVersion);
}

// An owner may leave a preview open while another client syncs files.
// Check the referenced heads under the write lock, including A → B → A.
// Unrelated writes elsewhere in the library do not invalidate this choice.
export function reviewPoint(db: DatabaseSync) {
  return Number(db.prepare('SELECT coalesce(max(seq),0) seq FROM events').get()!.seq);
}
export function verifyReviewedSources(db: DatabaseSync, ids: string[], point?: number) {
  if (point === undefined || point === reviewPoint(db)) return;
  const versions = sourceVersions(db);
  ensure(
    ids.every((id) => (versions.get(id)?.projectVersion ?? 0) <= point),
    '版本或状态已变化，请刷新后重新审阅',
  );
}

export const approvalEvents = projection(
  (db): ReadonlyMap<string, number> =>
    new Map(
      db
        .prepare("SELECT item,max(seq) seq FROM events WHERE action='approved' GROUP BY item")
        .all()
        .map((r) => [String(r.item), Number(r.seq)]),
    ),
);

// History belongs to the original. Freshness belongs to the decision that
// interpreted it. In particular a restored original can have an old review.
export function sourceReview(db: DatabaseSync) {
  const versions = sourceVersions(db);
  const reviews = versions.size ? approvalEvents(db) : undefined;
  return ({ id, status }: { id: string; status: string }) => ({
    ...versions.get(id),
    ...(status === 'approved' && !currentAt(versions, id, reviews?.get(id) ?? 0)
      ? { recheck: 'version' as const }
      : {}),
  });
}

export function snapshots(db: DatabaseSync, name: string) {
  const { rows, heads } = projectState(db, name);
  return rows.map(({ revision: _, ...r }) =>
    heads.get(r.path)?.id === null ? { ...r, missing: true } : r,
  );
}

// Ranking and the model's follow-up calls must agree on which versions
// are usable. A comparison can mention the present and still need old rows.
const present =
  /(?:最新(?:一?版(?:本)?)?|最近保存|最近入库|当前(?:版本)?|现行(?:版)?|目前|(?<![出发体表展实])现在)(?:的)?|\b(?:latest|newest|current)(?:\s+version)?\b/iu;
export function historyRequested(question: string) {
  return /对比|比较|变化|变更|沿革|历史|之前|以前|此前|过往|原先|上一?版|[旧老][稿版]|差异|区别|演变|\b(?:diff|compar\w*|previous|history|changed|older|old version)\b/iu.test(
    question,
  );
}
export function latestRequested(question: string) {
  return present.test(question) && !historyRequested(question);
}

export function currentKeyword(question: string) {
  return question.replace(present, '').trim();
}

// Optional navigation is owner configuration, never taken from incoming notes.
// Only a known project with a current snapshot can appear in this vault.
export function projectLinks(db: DatabaseSync, dir: string) {
  const settings = localData<Record<string, { label?: string; port?: number; fragment?: string }>>(
    dir,
    'projects',
    16384,
  );
  if (!settings) return [];
  const projects = db
    .prepare(
      `SELECT DISTINCT p.project FROM (${projectRows}) p
      JOIN items i ON i.id=p.item WHERE i.status IN ('pending','approved','source')`,
    )
    .all();
  return projects.flatMap(({ project }) => {
    const { label, port, fragment = '' } = settings[String(project)] ?? {};
    if (
      typeof label !== 'string' ||
      !label.trim() ||
      label.length > 20 ||
      typeof port !== 'number' ||
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65535 ||
      typeof fragment !== 'string' ||
      !/^[A-Za-z0-9/_-]{0,80}$/.test(fragment)
    )
      return [];
    return [
      {
        project: String(project),
        label,
        url: `http://127.0.0.1:${port}/` + (fragment ? '#' + fragment : ''),
      },
    ];
  });
}

// An imported web page can change or return to a previous version. Only
// snapshots made by automatic research share a head. Manually filed sources
// at the same URL stay independent, as do explicit project bindings.
export function webVersions(db: DatabaseSync, earlier?: Earlier) {
  const heads = new Map<string, { id: string; seq: number; at: string }>();
  const versions = new Map<string, { projectVersion: number; superseded?: true }>();
  for (const r of db
    .prepare(
      "SELECT item,seq,time,json_extract(data,'$.url') AS url FROM events WHERE action='research-current' ORDER BY seq DESC",
    )
    .iterate()) {
    const id = String(r.item),
      url = String(r.url);
    const head = heads.get(url) ?? { id, seq: Number(r.seq), at: String(r.time) };
    rememberEarlier(earlier, head, id, String(r.time));
    heads.set(url, head);
    versions.set(id, {
      projectVersion: head.seq,
      ...(id !== head.id ? { superseded: true as const } : {}),
    });
  }
  return { heads, versions };
}
