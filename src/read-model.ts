import type { DatabaseSync } from 'node:sqlite';

// data_version sees other connections. total_changes sees our own writes,
// including reviews and index rebuilds. A transaction might still roll back.
export function vaultStamp(db: DatabaseSync) {
  const row = db.prepare('SELECT data_version, total_changes() AS writes FROM pragma_data_version').get()!;
  return row.data_version + ':' + row.writes;
}

// Only for internal, read-only projections. One entry per open connection,
// never query results, user choices, authorizations or uncommitted state.
export function projection<T, A extends unknown[] = []>(build: (db: DatabaseSync, ...args: A) => T) {
  const recent = new WeakMap<DatabaseSync, { key: string; value: T }>();
  return (db: DatabaseSync, ...args: A) => {
    if (db.isTransaction) return build(db, ...args);
    const key = vaultStamp(db) + JSON.stringify(args);
    const hit = recent.get(db);
    if (hit?.key === key) return hit.value;
    const value = build(db, ...args);
    recent.set(db, { key, value });
    return value;
  };
}

// Only for projected JSON records handed to other modules. Validators and
// formatters must not be able to change what a later reader will see.
export function immutable<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) immutable(child);
  }
  return value;
}

// Hold a consistent view of the journal and source versions across the reads.
// This also works on connections opened with PRAGMA query_only.
export function snapshot<T>(db: DatabaseSync, read: () => T): T {
  if (db.isTransaction) return read();
  db.exec('BEGIN');
  try {
    return read();
  } finally {
    db.exec('ROLLBACK');
  }
}
