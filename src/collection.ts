// Owner-only organization. Never mix bookmarks or private reading IDs into
// general events, search, model context, rankings, or experiment snapshots.
import type { DatabaseSync } from 'node:sqlite';
import { ensure } from './parse.ts';
import { fields } from './intake.ts';
import { tx } from './storage.ts';
import { projectId } from './projects.ts';
import { experimentId } from './experiment-format.ts';
import { experiences } from './experience.ts';
import { experiments } from './experiments.ts';
import { researchInventory, strategyShelf } from './strategies.ts';
import { hasReadings, readingRemoved, hasMarks } from './personal.ts';

type Key = { type: string; project: string; id: string };
const create = (db: DatabaseSync) =>
  db.exec(`CREATE TABLE IF NOT EXISTS desk_marks (
  type TEXT NOT NULL, project TEXT NOT NULL, id TEXT NOT NULL,
  saved TEXT NOT NULL DEFAULT '', removed INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(type,project,id)
) STRICT`);

export function bookmarks(db: DatabaseSync, personal = false) {
  if (!hasMarks(db)) return [];
  return db
    .prepare(
      "SELECT type,project,id FROM desk_marks WHERE saved<>'' AND (type<>'personal' OR ?=1) ORDER BY saved DESC, rowid DESC",
    )
    .all(Number(personal)) as Key[];
}

function privateTitle(db: DatabaseSync, id: string) {
  const row = hasReadings(db) && db.prepare('SELECT title FROM personal_readings WHERE id=?').get(id);
  ensure(row, '未找到此阅读原件');
  return String(row.title);
}

export function bookmark(db: DatabaseSync, input: unknown, personal = false) {
  const { type, id, project = '', saved } = fields(input, ['type', 'id', 'project', 'saved']);
  ensure(
    typeof type === 'string' &&
      typeof id === 'string' &&
      typeof project === 'string' &&
      typeof saved === 'boolean',
    '请指定收藏对象',
  );
  const research = type === 'strategy' || type === 'experiment';
  ensure(
    research
      ? projectId(project) === project && experimentId(id) === id
      : !project && /^[0-9a-f]{20}$/.test(id),
    '收藏编号有误',
  );
  return tx(db, () => {
    if (type === 'personal') {
      ensure(personal && !readingRemoved(db, id).removed, '无法管理此阅读原件');
      privateTitle(db, id);
    } else if (type === 'source') {
      ensure(
        db.prepare("SELECT 1 FROM items WHERE id=? AND status IN ('pending','source','approved')").get(id),
        '原件已移出资料库',
      );
    } else if (type === 'experience') {
      ensure(
        experiences(db, true).some((r) => r.id === id),
        '经验或原始依据不可用',
      );
    } else if (type === 'experiment') {
      ensure(experiments(db, project, { id }).records.length, '未找到此实验');
    } else if (type === 'strategy') {
      ensure(
        strategyShelf(db, project).records.some((r) => r.id === id),
        '未找到此策略',
      );
    } else throw new Error('不支持收藏此类型');
    create(db);
    if (saved)
      db.prepare(
        `INSERT INTO desk_marks(type,project,id,saved) VALUES(?,?,?,?)
        ON CONFLICT(type,project,id) DO UPDATE SET saved=excluded.saved WHERE desk_marks.saved=''`,
      ).run(type, project, id, new Date().toISOString());
    else {
      // Keep the revision guard on a previously removed private reading.
      db.prepare('DELETE FROM desk_marks WHERE type=? AND project=? AND id=? AND revision=0').run(
        type,
        project,
        id,
      );
      db.prepare("UPDATE desk_marks SET saved='' WHERE type=? AND project=? AND id=?").run(
        type,
        project,
        id,
      );
    }
    return { type, project, id, saved };
  });
}

// No body, comments, or ordinary review log for the private shelf.
export function privateDecision(db: DatabaseSync, input: unknown) {
  const { type, id, action, status } = fields(input, ['type', 'id', 'action', 'status']);
  ensure(type === 'personal' && typeof id === 'string' && /^[0-9a-f]{20}$/.test(id), '阅读编号无效');
  const remove = action === 'trash';
  ensure(
    (remove && status === 'personal') || (action === 'restore' && status === 'trashed'),
    '阅读操作无效',
  );
  const title = privateTitle(db, id);
  const prev = readingRemoved(db, id);
  ensure(prev.removed !== remove, '阅读状态已变化，请刷新');
  return {
    title,
    commit: (writer: DatabaseSync) =>
      tx(writer, () => {
        create(writer);
        privateTitle(writer, id);
        const current = readingRemoved(writer, id);
        ensure(prev.revision === current.revision && current.removed !== remove, '阅读状态已变化，请刷新');
        writer
          .prepare(
            `INSERT INTO desk_marks(type,project,id,removed,revision) VALUES('personal','',?,?,1)
     ON CONFLICT(type,project,id) DO UPDATE SET removed=excluded.removed, revision=desk_marks.revision+1`,
          )
          .run(id, Number(remove));
        return { id, status: remove ? 'trashed' : 'personal' };
      }),
  };
}

// Load research titles only when the owner opens favorites or the bin. No
// strategy text or deleted body belongs in the workbench's startup payload.
export function collections(db: DatabaseSync, personal = false) {
  const saved = bookmarks(db, personal);
  const projects = new Set(saved.map((r) => r.project).filter(Boolean));
  for (const r of db
    .prepare(
      `SELECT DISTINCT json_extract(data,'$.project') project
      FROM events WHERE action IN ('strategy-review','experiment-review') AND json_extract(data,'$.action')='trash'`,
    )
    .all())
    projects.add(String(r.project));
  const rows: Record<string, unknown>[] = [];
  if (personal && hasReadings(db) && hasMarks(db))
    rows.push(
      ...db
        .prepare(
          `SELECT 'personal' type, p.id, p.title, 'trashed' status
      FROM personal_readings p JOIN desk_marks m ON m.type='personal' AND m.id=p.id WHERE m.removed=1`,
        )
        .all(),
    );
  const names = projects.size ? experiments(db).projects : [];
  for (const project of projects) {
    const projectLabel = names.find((p) => p.project === project)?.projectLabel || project;
    const add = (
      type: string,
      r: {
        id: string;
        title: string;
        token: string;
        revision: number;
        version: string;
        effective?: boolean;
      },
      status: string,
    ) => {
      if (
        status === 'trashed' ||
        saved.some((v) => v.type === type && v.project === project && v.id === r.id)
      )
        rows.push({
          type,
          project,
          projectLabel,
          id: r.id,
          title: r.title,
          version: r.version,
          token: r.token,
          revision: r.revision,
          effective: r.effective,
          status,
        });
    };
    const inventory = researchInventory(db, project);
    for (const r of inventory.rows) add('experiment', r, r.review);
    for (const r of inventory.records) add('strategy', r, r.status);
  }
  return { saved, rows };
}
