// Recheck a whole batch in a single SQLite snapshot. Never echo an input,
// reveal an inaccessible id, or replace a missing revision with a similar item.
import type { DatabaseSync } from 'node:sqlite';
import type { Scope } from './agent-tools.ts';
import { ensure, fields, roles } from './parse.ts';
import { readingRestriction } from './personal.ts';
import { sourceVersion, sourceVersions } from './projects.ts';
import { snapshot } from './read-model.ts';
import { live } from './reading.ts';
import { studyIndex } from './study-index.ts';
import { contractLimits } from './agent-protocol.ts';

const uint = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x > 0;
function reference(input: unknown) {
  const { id, revision, part, quote, role, sourceVersion } = fields(input, [
    'id',
    'revision',
    'part',
    'quote',
    'role',
    'sourceVersion',
  ]);
  ensure(
    typeof id === 'string' && /^[a-f0-9]{20}$/.test(id) && uint(revision) && uint(part),
    '请核对原文版本及段落编号',
  );
  ensure(
    typeof quote === 'string' &&
      quote.trim() &&
      quote.isWellFormed() &&
      !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(quote) &&
      quote.length <= contractLimits.quoteCharacters * 2 &&
      [...quote].length <= contractLimits.quoteCharacters,
    '请提供 1 到 4096 个字符的逐字原文',
  );
  ensure(
    (role === undefined || roles.some((r) => role === r)) &&
      (sourceVersion === undefined ||
        (typeof sourceVersion === 'string' && /^[a-f0-9]{64}$/.test(sourceVersion))),
    '请核对来源版本和说话者',
  );
  return { id, revision, part, quote, role, sourceVersion };
}

// A version is opaque. Resolve it from head and revision metadata only.
// A stale member invalidates the entire selection, including uncited members.
function selectedIds(
  db: DatabaseSync,
  versions: ReturnType<typeof sourceVersions>,
  pins: string[],
  bound: boolean,
) {
  const pending = new Set(pins);
  const ids = new Set<string>();
  const rows = db.prepare(
    `SELECT id,created,(SELECT max(revision) FROM drafts WHERE item=i.id) AS revision
     FROM items i WHERE ${live}${bound ? ' AND id IN (SELECT value FROM json_each(?))' : ''}`,
  );
  for (const row of rows.iterate(...(bound ? [JSON.stringify([...versions.keys()])] : []))) {
    const id = String(row.id);
    const head = versions.get(id);
    if (head?.superseded) continue;
    const pin = sourceVersion({
      id,
      revision: Number(row.revision),
      created: String(row.created),
      projectVersion: head?.projectVersion,
    });
    if (pending.delete(pin)) ids.add(id);
    if (!pending.size) break;
  }
  if (ids.size !== pins.length) ids.clear();
  return ids;
}

export function verifySources(
  db: DatabaseSync,
  dir: string,
  scope: Scope,
  input: unknown,
  project?: string,
) {
  ensure(
    Array.isArray(input) && input.length >= 1 && input.length <= contractLimits.references,
    '请提供 1 至 16 条待核对的原文依据',
  );
  const refs = Array.from(input, reference);
  return snapshot(db, () => {
    const blocked = readingRestriction(db);
    const restricted = Object.values(scope).some((value) => typeof value === 'string' && blocked(value));
    const topic = !restricted && scope.topic ? studyIndex(db, dir).tree.get(scope.topic) : undefined;
    const versions = sourceVersions(db, scope.project ?? project);
    const selected = scope.selection && selectedIds(db, versions, scope.selection, !!project);
    // A short batch should not load the whole collection or the contents of
    // a document from another project. Read the single passage only after
    // validating visibility, status, project, head and revision in that order.
    const item = db.prepare(
      'SELECT created,status,(SELECT max(revision) FROM drafts WHERE item=i.id) revision FROM items i WHERE id=? AND ' +
        live,
    );
    const passage = db.prepare('SELECT role,text FROM parts WHERE item=? AND n=?');
    function check(ref: ReturnType<typeof reference>) {
      if (
        restricted ||
        blocked(ref.id) ||
        (scope.document && scope.document !== ref.id) ||
        (selected && !selected.has(ref.id)) ||
        (scope.topic && !topic?.has(ref.id))
      )
        return 'unavailable';
      const v = versions.get(ref.id);
      if (scope.project && v?.linked?.project !== scope.project) return 'unavailable';
      const row = item.get(ref.id);
      if (
        !row ||
        (!scope.raw &&
          !scope.project &&
          !scope.document &&
          !scope.topic &&
          !scope.selection &&
          row.status === 'pending')
      )
        return 'unavailable';
      if (v?.superseded) return 'superseded';
      if (
        row.revision !== ref.revision ||
        (ref.sourceVersion !== undefined &&
          ref.sourceVersion !==
            sourceVersion({
              id: ref.id,
              revision: ref.revision,
              created: String(row.created),
              projectVersion: v?.projectVersion,
            }))
      )
        return 'changed';
      const p = passage.get(ref.id, ref.part);
      if (!p || (ref.role !== undefined && ref.role !== p.role) || !String(p.text).includes(ref.quote))
        return 'mismatch';
      return blocked(ref.quote) ? 'unavailable' : 'current';
    }
    const checks = refs.map((ref, index) => {
      const reason = check(ref);
      return { index, valid: reason === 'current', reason };
    });
    return { valid: checks.every((r) => r.valid), checks };
  });
}
