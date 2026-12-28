import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  memoryVault,
  stage,
  propose,
  decide,
  withdraw,
  archiveReading,
  parkDraft,
  preview,
} from '../src/storage.ts';
import { navigation, navigationStatus, refreshNavigation, route } from '../src/navigation.ts';
import { relatedReading } from '../src/groups.ts';
import { vectorKey } from '../src/semantic.ts';
import { search, type Encoder } from '../src/retrieval.ts';
import { invokeLibraryTool, researchTools } from '../src/agent-tools.ts';
import { proposeStudy, studyPacket } from '../src/studies.ts';
import { studyUpdates, wikiView } from '../src/wiki.ts';
import { localVector } from '../src/query.ts';

function axis(i = 0) {
  const v = new Float32Array(1024);
  v[i] = 1;
  return v;
}
function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'library-index-'));
  const db = memoryVault();
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const captured: string[] = [];
  const engine: Encoder = {
    key: vectorKey,
    encode: (texts, query) => {
      assert.equal(query, false);
      captured.push(...texts);
      return texts.map(() => axis());
    },
  };
  const refresh = () => refreshNavigation(db, dir, engine);
  const put = (name: string, text: string, topics?: string[], project?: string) =>
    stage(db, {
      name,
      bytes: Buffer.from(text),
      topics,
      ...(project ? { linked: { project, path: name } } : {}),
    });
  const ask = (scope: object, query = 'xylophone', name = 'find_sources', q = axis()) =>
    invokeLibraryTool(db, dir, { scope, query, name }, q).evidence;
  return { dir, db, captured, engine, refresh, put, ask };
}

test('one bounded description per source and topic, no raw or personal vector table entries', async (t) => {
  const { dir, db, captured, put, refresh, ask } = setup(t);
  const privateText = 'DoNotSendConfidentialContent';
  archiveReading(db, { name: 'sealed.txt', bytes: Buffer.from(privateText) });
  const raw = 'Complete prose paragraph is not supplied verbatim to the model. '.repeat(6);
  await put('one.txt', raw, ['World/Index']);
  const turns = await put(
    'chat.json',
    JSON.stringify([
      { role: 'system', content: 'SystemSecret' },
      { role: 'tool', content: 'ToolSecret' },
      { role: 'user', content: 'What happens during an eclipse?' },
    ]),
    ['World/Index'],
  );
  assert.equal(navigationStatus(db).enabled, false);
  assert.equal(refresh().indexed, 4);
  assert.equal(captured.length, 4);
  assert.ok(captured.every((x) => x.length <= 421));
  for (const phrase of [privateText, raw.trim(), 'sealed', 'SystemSecret', 'ToolSecret'])
    assert.ok(!captured.join('\n').includes(phrase));
  assert.equal(db.prepare('SELECT count(*) n FROM vectors').get()?.n, 0);
  assert.equal(refresh().indexed, 0);
  assert.equal(captured.length, 4);
  assert.deepEqual(navigationStatus(db), { enabled: true, documents: 2, topics: 2 });
  assert.deepEqual(ask({}), []);
  assert.deepEqual(ask({ raw: true }, 'xylophone', 'find_knowledge'), []);
  assert.equal(ask({ raw: true }).find((x) => x.id === turns.id)?.role, 'user');
  assert.throws(() => ask({ raw: true }, privateText), /特殊标记/);
  await assert.rejects(localVector(db, privateText), /特殊标记/);
  assert.deepEqual(ask({ raw: true }, 'xylophone', 'find_experience'), []);
  assert.equal(navigation(db, dir).topics().length, 2);
});

test('Wiki matching leads to the pinned original, with lexical, numerical, role and scope controls', async (t) => {
  const { db, dir, put, ask, refresh } = setup(t);
  const path = 'Workshop/Sound';
  const d = await put(
    'one.md',
    'Intro discusses recording specifications.\n\nUse a calibrated meter.\n\nNumber QA-1765',
    [path],
  );
  const other = await put('two.txt', 'Wind and rain.', ['Other']);
  const packet = studyPacket(db, dir, path);
  const opinion = 'This is not a reviewed conclusion';
  proposeStudy(db, dir, path, packet.token, {
    intro: opinion,
    sections: [{ heading: 'First', body: opinion, refs: ['S1#2'] }],
  });
  refresh();
  const hits = ask({ topic: path }, 'recording equipment');
  assert.equal(hits[0].via, 'wiki');
  assert.equal(hits[0].part, 2);
  assert.equal(hits[0].text, 'Use a calibrated meter.');
  assert.ok(hits.every((x) => x.id === d.id));
  assert.ok(!JSON.stringify(hits).includes(opinion));
  assert.equal(ask({ topic: path }, 'recording specifications')[0].part, 1);
  assert.equal(ask({ raw: true }, 'QA-1765')[0].part, 3);
  assert.deepEqual(ask({ raw: true }, 'ZZ-001'), []);
  assert.deepEqual(ask({ document: other.id }), []);
  assert.deepEqual(ask({ topic: path }, 'xylophone', 'find_knowledge'), []);
  assert.deepEqual(ask({}), []);
  decide(db, other.id, other.token, 'source');
  refresh();
  assert.deepEqual(
    ask({}).map((h) => h.id),
    [other.id],
  );
  let calls = 0;
  const get = () => ({
    key: vectorKey,
    encode: () => {
      calls++;
      return [axis()];
    },
  });
  assert.equal(search(db, 'xylophone', { directory: dir }, get).matches[0]?.id, other.id);
  assert.equal(search(db, 'xylophone', { directory: dir, role: 'user' }, get).matches.length, 0);
  assert.equal(search(db, 'xylophone', { directory: dir, literal: true }, get).matches.length, 0);
  assert.equal(calls, 1);
});

test('changed sources invalidate old vectors and Wiki text before refresh, retaining live addresses', async (t) => {
  const { db, dir, captured, refresh, put, ask } = setup(t);
  const path = 'Lab/Print';
  const a = await put('a.txt', 'Original paper', [path]);
  const b = await put('b.txt', 'Retiring paper', [path]);
  proposeStudy(db, dir, path, studyPacket(db, dir, path).token, {
    intro: 'ExpiredSynopsis',
    sections: [{ heading: 'Both', body: 'Two different records', refs: ['S1#1', 'S2#1'] }],
  });
  assert.equal(refresh().indexed, 4);
  assert.ok(captured.some((x) => x.includes('ExpiredSynopsis')));
  const original = researchTools(db, dir, { topic: path });
  const updated = propose(db, a.id, a.token, { summary: 'New summary for navigation only' });
  const c = await put('c.txt', 'Another reference', [path]);
  decide(db, b.id, b.token, 'rejected');
  assert.throws(() => original.assertCurrent(), /变化/);
  const info = studyUpdates(db, dir, path);
  assert.equal(info.state, 'stale');
  assert.deepEqual(info.changes, { added: 1, revised: 1, removed: 1 });
  assert.deepEqual(
    info.documents.map((x) => x.id),
    [c.id, a.id],
  );
  assert.ok(!JSON.stringify(info).includes(b.id));
  assert.ok(!JSON.stringify(wikiView(db, dir, null)).includes('ExpiredSynopsis'));
  assert.deepEqual(ask({ raw: true }), []);
  captured.length = 0;
  const stats = refresh();
  assert.equal(stats.removed, 1);
  assert.equal(stats.indexed, 4);
  assert.ok(!captured.join('').includes('ExpiredSynopsis'));
  assert.ok(!captured.join('').includes('New summary'), 'unapproved commentary stays out of document vectors');
  captured.length = 0;
  parkDraft(db, a.id, updated.token, true);
  assert.equal(refresh().indexed, 1);
  assert.ok(!captured.join('').includes('New summary'));
  assert.throws(() => decide(db, a.id, updated.token, 'source'), /变动/);
  const current = preview(db, a.id).token;
  decide(db, a.id, current, 'source');
  refresh();
  assert.deepEqual(
    ask({}).map((r) => r.id),
    [a.id],
  );
  withdraw(db, a.id, preview(db, a.id).token);
  assert.deepEqual(ask({}), []);
  assert.equal(refresh().removed, 1);
  assert.deepEqual(navigationStatus(db), { enabled: true, documents: 1, topics: 2 });
});

test('bad inference batches cannot poison the index and concurrent revisions must retry', async (t) => {
  const { db, dir, put, engine, refresh } = setup(t);
  const a = await put('source.txt', 'A quote', ['Example']);
  refresh();
  const r = propose(db, a.id, a.token, { summary: 'A new view' });
  const rows = () =>
    db.prepare('SELECT key,version,hex(vector) v FROM navigation_vectors ORDER BY key').all();
  const before = rows();
  for (const value of [
    new Float32Array(1024),
    Float32Array.of(1),
    axis().fill(NaN),
    axis().fill(Infinity),
  ]) {
    assert.throws(
      () => refreshNavigation(db, dir, { ...engine, encode: (ts) => ts.map(() => value) }),
      /格式/,
    );
    assert.deepEqual(rows(), before);
  }
  assert.throws(() => refreshNavigation(db, dir, { ...engine, encode: () => [] }), /数量/);
  assert.throws(
    () =>
      refreshNavigation(db, dir, {
        ...engine,
        encode: (ts) => {
          propose(db, a.id, r.token, { summary: 'Revised while encoding' });
          return ts.map(() => axis(1));
        },
      }),
    /变化/,
  );
  assert.deepEqual(rows(), before);
  const fresh = navigation(db, dir);
  assert.equal(fresh.docVector(fresh.docs[0]), undefined);
  assert.equal(refresh().indexed, 2);
  assert.notDeepEqual(rows(), before);
});

test('a project cannot inherit a neighbour, an older snapshot or mixed-project Wiki', async (t) => {
  const { db, dir, put, refresh, ask } = setup(t);
  const a = await put('guide.txt', 'Previous snapshot', ['Mixed'], 'a');
  const b = await put('guide.txt', 'Current snapshot', ['Mixed'], 'a');
  const c = await put('guide.txt', 'Independent text', ['Mixed'], 'b');
  await put('free.txt', 'Free material', ['Desk']);
  const packet=studyPacket(db, dir, 'Mixed');
  assert.equal(packet.documents.length,2);
  proposeStudy(db, dir, 'Mixed', packet.token, {
    intro: 'A mixed batch',
    sections: [{ heading: 'Records', body: 'A mixed view', refs: ['S1#1', 'S2#1'] }],
  });
  refresh();
  assert.deepEqual(
    ask({ project: 'a' }, '最新的情况').map((x) => x.id),
    [b.id],
  );
  const found = ask({ project: 'a' });
  assert.deepEqual(new Set(found.map((x) => x.id)), new Set([a.id, b.id]));
  assert.ok(found.every((x) => x.via !== 'wiki'));
  assert.deepEqual(
    ask({ project: 'b' }).map((x) => x.id),
    [c.id],
  );
  assert.deepEqual(relatedReading(db, navigation(db, dir)), []);
});

test('a related title may link two subjects without rewriting filing, approval or topic membership', async (t) => {
  const { db, dir, put, refresh, ask } = setup(t);
  const x = await put('bread.txt', 'Bread and seeds', ['Food/Baking']);
  const y = await put('music.txt', 'Rhythm and harmony', ['Art/Music']);
  const z = await put('new.txt', 'More grains.\n\nA concert on Saturday.');
  const before = preview(db, z.id);
  refresh();
  const links = relatedReading(db, navigation(db, dir)).filter((l) => l.members[0] === z.id);
  assert.deepEqual(new Set(links.map((x) => x.path)), new Set(['Food/Baking', 'Art/Music']));
  assert.ok(links.every((l) => l.kind === 'related'));
  assert.deepEqual(
    ask({ topic: 'Food/Baking' }).map((h) => h.id),
    [x.id],
  );
  assert.deepEqual(
    ask({ topic: 'Art/Music' }).map((h) => h.id),
    [y.id],
  );
  assert.deepEqual(preview(db, z.id), before);
  assert.deepEqual(ask({}), []);
});

test('a new group needs two distinct origins, respects model identity and can abstain', async (t) => {
  const { db, dir, put, refresh } = setup(t);
  const a = await put('aleph.txt', 'Samples in the morning');
  const b = await put('bet.txt', 'Afternoon observations');
  refresh();
  const nav = navigation(db, dir);
  const group = relatedReading(db, nav).find((l) => l.kind === 'emerging');
  assert.deepEqual(new Set(group?.members), new Set([a.id, b.id]));
  assert.deepEqual(route(nav, nav.docs, axis(4), false), []);
  db.prepare("UPDATE navigation_vectors SET model='another-model' WHERE key=?").run('d:' + a.id);
  assert.deepEqual(relatedReading(db, navigation(db, dir)), []);
  assert.equal(refresh().indexed, 1);
  db.prepare("UPDATE navigation_vectors SET vector=x'00' WHERE key=?").run('d:' + b.id);
  assert.equal(refresh().indexed, 1);
  assert.deepEqual(route(navigation(db, dir), [], axis(), false), []);
});

test('a later chapter wins by source similarity, the topic alone cannot pull unrelated chapters in', async (t) => {
  const { db, dir, put, ask } = setup(t);
  const topic = 'Documentation';
  for (const name of ['alpha', 'beta', 'gamma', 'delta'])
    await put(name + '.txt', 'Cover page for ' + name + '.\n\nA requirement for ' + name + '.', [topic]);
  const p = studyPacket(db, dir, topic);
  const last = p.documents.at(-1)!;
  proposeStudy(db, dir, topic, p.token, {
    intro: 'Common overview',
    sections: p.documents.map((d) => ({
      heading: d.title,
      body: 'A summary to check',
      refs: [d.key + '#2'],
    })),
  });
  refreshNavigation(db, dir, {
    key: vectorKey,
    encode: (texts) =>
      texts.map((x) => (x.startsWith(topic) || x.startsWith(last.title) ? axis() : axis(3))),
  });
  const hits = ask({ raw: true });
  assert.equal(hits.length, 1);
  assert.deepEqual([hits[0].id, hits[0].part, hits[0].via], [last.id, 2, 'wiki']);
  assert.equal(hits[0].text, 'A requirement for ' + last.title + '.');
  assert.deepEqual(ask({}), []);
});

test('two contextual copies of one original cannot confirm a new topic or extend one another', async (t) => {
  const { db, dir, refresh } = setup(t);
  const copy = (note: string) =>
    stage(db, { name: 'same.txt', bytes: Buffer.from('Uniform measurements.'), note });
  const a = await copy('first context'),
    b = await copy('second context');
  assert.notEqual(a.id, b.id);
  refresh();
  assert.deepEqual(relatedReading(db, navigation(db, dir)), []);
});

test('a partially failed second batch keeps the previous complete index available', async (t) => {
  const { db, dir, refresh, put, ask } = setup(t);
  const first = await put('First.txt', 'A separate record', ['First']);
  refresh();
  for (let i = 0; i < 130; i++) await put('Record' + i + '.txt', 'Synthetic batch item ' + i, ['Batch']);
  let counter = 0;
  assert.throws(
    () =>
      refreshNavigation(db, dir, {
        key: vectorKey,
        encode: (texts) => {
          if (++counter === 2) throw Error('batch failed');
          return texts.map(() => axis(1));
        },
      }),
    /batch failed/,
  );
  assert.equal(counter, 2);
  assert.equal(navigationStatus(db).documents, 1);
  assert.equal(ask({ raw: true })[0].id, first.id);
  assert.equal(refresh().indexed, 131);
  assert.equal(refresh().indexed, 0);
});
