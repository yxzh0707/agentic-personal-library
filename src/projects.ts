// A link is provenance for a text snapshot, independent of business approval.
// Older studio snapshots used the note field.
import type { DatabaseSync } from 'node:sqlite';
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
export function projectState(db: DatabaseSync, name: string) {
  const project = projectId(name);
  const rows = db
    .prepare(
      `SELECT i.id, i.sha, p.path, i.status, i.created,
      (SELECT max(revision) FROM drafts WHERE item=i.id) revision
    FROM (${projectRows}) p JOIN items i ON i.id=p.item
    WHERE p.project=? ORDER BY i.created DESC, i.rowid DESC`,
    )
    .all(project) as Snapshot[];
  const heads = new Map<string, Head>();
  for (const r of db
    .prepare(
      `SELECT item AS id,seq,time AS at,json_extract(data,'$.path') AS path,
      json_extract(data,'$.origin') AS origin FROM events
      WHERE action IN ('project-link','project-current') AND json_extract(data,'$.project')=?
      ORDER BY seq DESC`,
    )
    .all(project)) {
    const path = String(r.path);
    if (!heads.has(path))
      heads.set(path, {
        id: r.id === null ? null : String(r.id),
        seq: Number(r.seq),
        at: String(r.at),
        ...(r.origin ? { origin: String(r.origin) } : {}),
      });
  }
  // Older local importers stored the locator in the note only.
  for (const r of rows) if (!heads.has(r.path)) heads.set(r.path, { id: r.id, seq: 0, at: r.created });
  const active = (r: Snapshot) => heads.get(r.path)?.id === r.id;
  rows.sort((a, b) => Number(active(b)) - Number(active(a)));
  return { rows, heads, active };
}

export function snapshots(db: DatabaseSync, name: string) {
  const { rows, heads } = projectState(db, name);
  return rows.map(({ revision: _, ...r }) =>
    heads.get(r.path)?.id === null ? { ...r, missing: true } : r,
  );
}

export function snapshotOrder(db: DatabaseSync, project: string) {
  const { rows, active } = projectState(db, project);
  return new Map(rows.map((r) => [r.id, active(r)]));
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
export function webVersions(db: DatabaseSync) {
  const heads = new Map<string, { id: string; seq: number }>();
  const versions = new Map<string, { projectVersion: number; superseded?: true }>();
  for (const r of db
    .prepare(
      "SELECT item,seq,json_extract(data,'$.url') AS url FROM events WHERE action='research-current' ORDER BY seq DESC",
    )
    .iterate()) {
    const id = String(r.item),
      url = String(r.url);
    const head = heads.get(url) ?? { id, seq: Number(r.seq) };
    heads.set(url, head);
    versions.set(id, {
      projectVersion: head.seq,
      ...(id !== head.id ? { superseded: true as const } : {}),
    });
  }
  return { heads, versions };
}
