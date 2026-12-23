// A link is provenance for a text snapshot. No adapter opens a project file or
// adopts its release status. Older studio snapshots used the note field.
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
export function snapshots(db: DatabaseSync, name: string) {
  return db
    .prepare(
      `SELECT i.id, i.sha, p.path, i.status, i.created
    FROM (${projectRows}) p JOIN items i ON i.id=p.item
    WHERE p.project=? ORDER BY i.created DESC, i.rowid DESC`,
    )
    .all(projectId(name));
}

// Follow the same creation order as inspect project, including rowid ties.
// A withdrawn newest item must not silently make an older file current.
export function snapshotOrder(db: DatabaseSync, project: string) {
  const seen = new Set<string>();
  const order = new Map<string, boolean>();
  for (const row of snapshots(db, project)) {
    const path = String(row.path);
    order.set(String(row.id), !seen.has(path));
    seen.add(path);
  }
  return order;
}

export function latestRequested(question: string) {
  return (
    /最新|最近保存|最近入库|当前版本|现行版|\b(?:latest|newest|current version)\b/iu.test(question) &&
    !/对比|比较|变化|变更|沿革|历史|之前|此前|旧版|差异|区别|演变|\b(?:diff|compar\w*|previous|history|changed)\b/iu.test(
      question,
    )
  );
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
