import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { invokeLibraryTool } from '../src/agent-tools.ts';
import { archiveReading, decide, openVault, stage, withdraw } from '../src/storage.ts';
import { refreshNavigation } from '../src/navigation.ts';
import { vectorKey } from '../src/semantic.ts';

function isolated(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'library-smoke-'));
  const db = openVault(dir, true);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { db, dir };
}

test('a topic opens original evidence without changing the formal knowledge base', async (t) => {
  const { db, dir } = isolated(t);
  const data = { name: 'sample.md', topics: ['A/B'], bytes: Buffer.from('# Source\n\nReference AB-172') };
  const doc = await stage(db, data);
  assert.equal((await stage(db, data)).duplicate, true);
  const look = (scope: object) =>
    invokeLibraryTool(db, dir, { name: 'find_sources', scope, query: 'AB-172' }).evidence;
  assert.equal(look({}).length, 0);
  const first = look({ topic: 'A/B' })[0];
  assert.equal(first.id, doc.id);
  assert.equal(first.text, 'Reference AB-172');
  assert.equal(first.revision, doc.revision);
  decide(db, doc.id, doc.token, 'source');
  assert.equal(look({})[0].part, first.part);
  withdraw(db, doc.id, doc.token);
  assert.equal(look({ raw: true }).length, 0);
});

test('a local navigation rebuild is incremental and excludes private readings', async (t) => {
  const { db, dir } = isolated(t);
  archiveReading(db, { name: 'private.txt', bytes: Buffer.from('local-only') });
  await stage(db, { name: 'index.txt', topics: ['A'], bytes: Buffer.from('visible text') });
  const stub = {
    key: vectorKey,
    encode(input: string[]) {
      assert.ok(input.every((s) => !s.includes('local-only') && !s.includes('private')));
      return input.map(() => Float32Array.from({ length: 1024 }, (_, i) => Number(i === 0)));
    },
  };
  assert.equal(refreshNavigation(db, dir, stub).indexed, 2);
  assert.equal(refreshNavigation(db, dir, stub).indexed, 0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM vectors').get()?.n, 0);
});
