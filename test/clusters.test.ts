import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { archiveReading, openVault, preview, stage } from '../src/storage.ts';
import { runAgentTool } from '../src/agent-actions.ts';
import { assistant } from '../src/assistant.ts';
import { adjustFiling, filing } from '../src/filing.ts';
import { groupingPacket, groupingPlan, wikiGroups, resetGroups, saveGroups } from '../src/clusters.ts';
import { proposeStudy, studyPacket, decideStudy } from '../src/studies.ts';
import { scopeFor, studyList } from '../src/wiki.ts';

const topic = 'Video';
const root = 'channels/Alpha/EP1/';
function vault(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'wiki-groups-')),
    db = openVault(dir, true);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const app = (name: string, params: object = {}, project = 'studio', readOnly = false) =>
    runAgentTool(db, dir, { name, ...params }, { project, readOnly }).then((r) =>
      JSON.parse(JSON.stringify(r)),
    );
  const add = (path: string, text: string, title?: string, project = 'studio') =>
    app('ingest', { path, data: { text, title, topics: [topic] } }, project);
  const index = () => wikiGroups(db, dir);
  const item = (id: string) => index().find((r) => r.id === id)!;
  const pending = () =>
    index()
      .filter((r) => r.waiting)
      .map(({ id, token }) => ({ id, token }));
  return { db, dir, app, add, index, item, pending };
}
function group(prompt: string, theme = '') {
  const docs = JSON.parse(prompt.split('\n').at(-1)!);
  return {
    groups: docs.map(({ document, parts }: { document: number; parts: { n: number; text: string }[] }) => ({
      document,
      use: 'idea',
      part: parts[0].n,
      quote: parts[0].text.slice(0, 60),
      theme,
    })),
  };
}

test('one intake topic supports multiple uses, recurring objects and independent channel and episode boundaries', async (t) => {
  const { add, app, item, index, db, dir } = vault(t);
  const inputs = [
    ['频道设定.md', 'identity'],
    ['AGENTS.md', 'automation'],
    ['学习模板.md', 'method'],
    ['选题候选.md', 'idea'],
    ['访谈脚本.md', 'production'],
    ['剪辑复盘.md', 'review'],
    ['发布版.md', 'delivery'],
    ['同业调研.md', 'research'],
    ['工作日志.md', 'record'],
  ];
  for (const [name, use] of inputs) {
    const doc = await add(root + name, 'First version ' + name, name);
    assert.equal(item(doc.id).use, use, name);
  }
  const a = await add(root + 'notes/a.md', 'Different primary material one', 'Lenses: ideas');
  assert.equal(item(a.id).theme, undefined);
  const copy = await add(root + 'notes/b.md', 'Different primary material one', 'Lenses: ideas');
  assert.equal(item(copy.id).theme, undefined);
  assert.equal([item(a.id), item(copy.id)].filter((r) => r.waiting).length, 1);
  const b = await add(root + 'notes/c.md', 'Other evidence for this family', 'Lenses: ideas');
  assert.equal(item(a.id).theme, 'Lenses');
  assert.equal(item(b.id).key, item(a.id).key);
  for (const path of ['channels/Beta/EP1/other.md', 'channels/Alpha/EP2/other.md']) {
    const sibling = await add(path, 'New file ' + path, 'Lenses: ideas');
    assert.notEqual(item(sibling.id).key, item(b.id).key);
    assert.equal(item(sibling.id).theme, undefined);
  }
  const foreign = await add(root + 'notes/f.md', 'Outside this project', 'Lenses: ideas', 'other');
  const list = await app('browse_topics', { groups: true, topic });
  assert.equal(list.navigationOnly, true);
  assert.equal(
    list.items.reduce((n: number, g: { count: number }) => n + g.count, 0),
    index().length - 1,
  );
  const focus = await app('browse_topics', { topic, group: item(b.id).key }, 'studio', true);
  assert.deepEqual(focus.items.map((r: { id: string }) => r.id).sort(), [a.id, b.id, copy.id].sort());
  assert.doesNotMatch(JSON.stringify(focus), new RegExp(foreign.id + '|Different primary|token'));
  assert.equal((await app('browse_topics', { group: item(b.id).key }, 'other')).total, 0);
  await add(root + 'notes/c.md', 'New unrelated version', 'Studio checklist');
  assert.equal(item(b.id), undefined);
  assert.equal(item(a.id).theme, undefined);
  assert.equal(studyList(db, dir, true).length, 0);
  await assert.rejects(app('browse_topics', { groups: true, updates: true }));
});

test('a scoped agent refines the Wiki without changing original bytes, review, stable citations or other projects', async (t) => {
  const { db, dir, app, add, item } = vault(t);
  const a = await add(root + 'a.md', 'Optics: explain why compression changes.', 'Simple note');
  const b = await add(root + 'b.md', 'Optics: compare foreground and background.', 'Another note');
  const draft = studyPacket(db, dir, topic);
  proposeStudy(db, dir, topic, draft.token, {
    intro: 'Two accounts',
    sections: [{ heading: 'Request', body: 'Consider both', refs: ['S1#1', 'S2#1'] }],
  });
  decideStudy(db, dir, topic, scopeFor(db, dir, topic).token, 'approve');
  const snapshot = () => [preview(db, a.id), scopeFor(db, dir, topic).token, studyList(db, dir, true)];
  const before = snapshot();
  const type = 'grouping';
  const packet = await app('prepare_draft', { type, topic }, 'studio', true);
  const data = group(packet.prompt, 'Optics');
  const send = (values: object) => app('submit_draft', { type, topic, token: packet.token, data: values });
  const broken = structuredClone(data);
  broken.groups[1].quote = 'Completely invented detail';
  await assert.rejects(send(broken));
  assert.equal(item(a.id).agent, false);
  assert.equal(item(b.id).agent, false);
  await assert.rejects(send(group(packet.prompt, 'No such object')));
  await assert.rejects(app('submit_draft', { type, topic, token: packet.token, data }, 'studio', true));
  const done = await send(data);
  assert.equal(done.grouped, 2);
  assert.equal(done.navigationOnly, true);
  assert.equal(item(a.id).theme, 'Optics');
  assert.deepEqual(snapshot(), before);
  assert.equal((await app('prepare_draft', { type, topic })).waiting, false);
  await assert.rejects(send(data));
  const { token } = item(a.id);
  resetGroups(db, dir, { items: [{ id: a.id, token }], view: 'reset-groups' });
  assert.equal(item(b.id).theme, undefined);
  assert.equal(item(a.id).waiting, true);
  assert.equal(item(b.id).agent, true);
  assert.throws(() => resetGroups(db, dir, { items: [{ id: a.id, token }] }));
  const next = await app('prepare_draft', { type, topic });
  assert.deepEqual(next.documents, [a.id]);
  assert.deepEqual(snapshot(), before);
  const foreign = await add('secret.md', 'Other project boundary', 'DoNotSend', 'elsewhere');
  await assert.rejects(app('prepare_draft', { type, id: foreign.id }));
  assert.doesNotMatch((await app('prepare_draft', { type })).prompt, /DoNotSend|Other project boundary/);
});

test('working files are available without system instructions or private data, and stale work is rejected', async (t) => {
  const { app, db, dir, add, pending, item } = vault(t);
  const secret = archiveReading(db, {
    name: 'diary.md',
    bytes: Buffer.from('My personal journal stays hidden.'),
  });
  const src = await app('ingest', {
    path: root + '工作回传/thread.json',
    data: {
      topics: [topic],
      title: 'Notes',
      messages: [
        { role: 'system', content: 'SystemHidden' },
        { role: 'user', content: 'Optics experiment to compare backgrounds.' },
        { role: 'tool', content: 'ToolHidden' },
        { role: 'assistant', content: 'Check real aperture readings.' },
      ],
    },
  });
  assert.equal(item(src.id).working, true);
  await assert.rejects(app('prepare_draft', { type: 'grouping', id: secret.id }));
  assert.throws(() => groupingPlan(db, dir, [{ id: secret.id, token: 'x' }]));
  const ids = pending();
  assert.equal(ids.length, 1);
  assert.throws(() => groupingPlan(db, dir, [...ids, ...ids]));
  const packet = groupingPacket(db, dir, {}, groupingPlan(db, dir, ids))!;
  assert.doesNotMatch(
    packet.prompt,
    new RegExp('SystemHidden|ToolHidden|personal journal|' + src.id + '|' + root),
  );
  assert.equal(packet.items[0].sample.parts[0].n, 2);
  const data = group(packet.prompt, 'Optics');
  const files = filing(db, dir);
  adjustFiling(db, dir, {
    items: [{ id: src.id, token: files[src.id].token }],
    view: 'read',
    path: 'Edited/Case',
  });
  assert.throws(() => saveGroups(db, dir, packet, data));
  assert.equal(item(src.id).waiting, false);
  assert.equal(item(src.id).area, 'Edited/Case');
  const next = await add(root + 'replacement.md', 'Optics facts in the old document', 'Initial');
  const changing = groupingPacket(db, dir, { id: next.id })!;
  await add(root + 'replacement.md', 'Entirely different project notes', 'New edition');
  assert.throws(() => saveGroups(db, dir, changing, group(changing.prompt, 'Optics')));
  assert.equal(item(next.id), undefined);
});

test('desk grouping saves exactly the selected increments, not new arrivals, split across batches and channels', async (t) => {
  const { db, dir, add, pending, index } = vault(t);
  for (let i = 0; i < 9; i++)
    await add(root + 'notes/' + i + '.md', 'Optics variation alpha ' + i, 'Design ' + i);
  await add('channels/Beta/EP1/single.md', 'Optics for beta export', 'Beta note');
  const items = pending();
  const seen: string[] = [];
  const agent = assistant(
    db,
    dir,
    async (step, prompt) => {
      assert.equal(step, 'grouping');
      assert.ok(!prompt.includes('variation alpha') || !prompt.includes('beta export'));
      assert.doesNotMatch(prompt, /LateArrival/);
      seen.push(prompt);
      if (seen.length === 1)
        await add(root + 'unselected.md', 'LateArrival must not enter this session.', 'Unselected');
      return { data: group(prompt, 'Optics'), visits: [], queries: [] };
    },
    true,
  );
  const request = { op: 'start', mode: 'grouping', items, question: 'Organize current sources' };
  const state = (await agent.post(request)) as { id: string };
  type State = { status: string; error?: string; canSave: boolean };
  let end: State;
  for (let limit = 0; ; limit++) {
    assert.ok(limit < 100);
    await new Promise<void>((r) => setImmediate(r));
    end = (await agent.post({ op: 'poll', id: state.id })) as State;
    if (end.status !== 'running') break;
  }
  assert.equal(end.status, 'done', end.error);
  assert.equal(end.canSave, false);
  assert.equal(seen.length, 3);
  assert.equal(index().filter((r) => r.theme === 'Optics').length, 9);
  assert.equal(index().filter((r) => r.agent).length, 10);
  assert.equal(pending().length, 1);
  await assert.rejects(agent.post(request));
  assert.equal(((await agent.post({ op: 'poll', id: state.id })) as State).status, 'done');
});

test('ordinary unbound sources form reversible Wiki groups without mutating topic or study status', async (t) => {
  const { db, dir, index } = vault(t);
  const source = await stage(db, {
    name: 'readme.md',
    title: 'Proposal',
    topics: ['Media/Ideas'],
    bytes: Buffer.from('Optics could be interesting.'),
  });
  assert.equal(index()[0].use, 'idea');
  const packet = groupingPacket(db, dir)!;
  const data = group(packet.prompt);
  data.groups[0].use = 'research';
  saveGroups(db, dir, packet, data);
  assert.equal(index()[0].use, 'research');
  assert.deepEqual(preview(db, source.id).content.topics, ['Media/Ideas']);
  assert.equal(scopeFor(db, dir, 'Media/Ideas').info.status, 'missing');
  assert.equal(index()[0].waiting, false);
});

test('delivery receipts narrow incremental work to the actual change set, including removal and replay', async (t) => {
  const { db, dir, app, add, item } = vault(t);
  const old = await add(root + 'first.md', 'Earlier note outside the import.', 'Unfinished');
  const { name, ...args } = old.grouping;
  assert.deepEqual((await app(name, args)).documents, [old.id]);
  const sync = async (files: object[]) => {
    const plan = await app('sync_project', { files, topics: [topic] });
    assert.ok(!plan.grouping && !plan.wiki);
    return app('sync_project', { files, topics: [topic], token: plan.token });
  };
  const a = { path: root + 'optics-1.md', text: 'Optics: record the first idea with a diagram.' };
  const b = { path: root + 'optics-2.md', text: 'Optics: make a second example with a real lens.' };
  const change = await sync([a, b]);
  const { name: prepare, ...selection } = change.grouping;
  const [one, two] = change.changes.map((d: { id: string }) => d.id);
  assert.deepEqual(selection.batchIds, [one, two]);
  const batch = await app(prepare, selection);
  const incoming = await add(root + 'unrelated.md', 'This came in after sync.');
  assert.equal(batch.documents.length, 2);
  assert.doesNotMatch(batch.prompt, /outside the import|after sync/);
  await assert.rejects(app(prepare, selection, 'foreign'));
  await assert.rejects(app(prepare, { ...selection, batchIds: [] }));
  await assert.rejects(app(prepare, { ...selection, batchIds: [one, one] }));
  await assert.rejects(app(prepare, { ...selection, type: 'study', topic }));
  const send = { ...selection, data: group(batch.prompt, 'Optics'), token: batch.token };
  await assert.rejects(app('submit_draft', { ...send, batchIds: [one] }));
  await app('submit_draft', send);
  assert.equal(item(one).theme, 'Optics');
  assert.ok(item(old.id).waiting && item(incoming.id).waiting);
  assert.equal((await app(prepare, selection)).waiting, false);
  assert.equal((await sync([a, b])).grouping, undefined);
  const miss = await sync([{ path: a.path, missing: true }, b]);
  assert.ok(miss.wiki && !miss.grouping);
  assert.equal(item(two).theme, undefined);
  await assert.rejects(app(prepare, selection));
  assert.equal(wikiGroups(db, dir, { project: 'studio' }).filter((r) => r.agent).length, 1);
  const next = await sync([a, { ...b, text: 'Another revision of the second idea.' }]);
  assert.equal(next.grouping.batchIds.length, 2);
  assert.ok(!next.grouping.batchIds.includes(two));
});

test('long conversations yield only three bounded human or assistant excerpts and no generic subject', async (t) => {
  const { db, dir, app, item } = vault(t);
  const messages = Array.from({ length: 71 }, (_, n) => ({
    role: n === 0 ? 'system' : n % 2 ? 'user' : 'tool',
    content: '2026 sample ' + n + ' ' + '.'.repeat(370),
  }));
  const ids = [];
  for (const name of ['a', 'b']) {
    const doc = await app('ingest', {
      path: root + name + '.json',
      data: {
        title: '2026: ideas ' + name,
        topics: [topic],
        messages: [...messages, { role: 'user', content: '2026 End of ' + name }],
      },
    });
    ids.push(doc.id);
    const packet = groupingPacket(db, dir, { id: doc.id })!;
    const excerpts = packet.items[0].sample.parts;
    assert.deepEqual(
      excerpts.map((p) => p.role),
      ['user', 'user', 'user'],
    );
    assert.ok(excerpts.every((p) => p.text.length <= 320));
    assert.match(excerpts[0].text, /sample 1 /);
    assert.match(excerpts[1].text, /sample 37 /);
    assert.match(excerpts[2].text, /End of/);
    saveGroups(db, dir, packet, group(packet.prompt, '2026'));
  }
  assert.ok(ids.every((id) => !item(id).theme && item(id).agent));
});

test('episode, version and shared workflow prefixes never pass for a recurring subject', async (t) => {
  const { add, item, index, app } = vault(t);
  for (const v of [1, 2, 3]) {
    const name = '第一期/选题/v' + v + '/备选.md';
    const title = '第一期 · 选题 · v' + v + ' · 备选';
    await add(name, 'Draft number ' + v, title);
  }
  assert.equal(index().length, 3);
  assert.ok(index().every((r) => r.use === 'idea' && r.area.includes('第一期') && !r.theme));
  const x = await add('频道生产/选题/第一份.md', 'Mock A', '频道生产 · 光学畸变-20260401 · 选题');
  assert.equal(item(x.id).theme, undefined);
  const y = await add('频道生产/选题/第二份.md', 'Mock B', '频道生产 · 光学畸变 · 素材');
  assert.equal(item(y.id).theme, '光学畸变');
  assert.equal(item(x.id).key, item(y.id).key);
  const other = await add('新频道/选题/第三份.md', 'Mock C', '新频道 · 光学畸变 · 选题');
  assert.equal(item(other.id).theme, undefined);
  const a = await add('StudioA/Ideas/a.md', 'Talk about a lighthouse.', 'Ideas: Lighthouse');
  const b = await add('StudioA/Ideas/b.md', 'A second angle.', 'Lighthouse: another idea');
  assert.equal(item(a.id).theme, 'Lighthouse');
  assert.equal(item(a.id).key, item(b.id).key);
  const replay = await app('ingest', {
    path: '第十二期/选题/候选.md',
    data: { title: '第十二期 · 选题', topics: ['Video/第12期/选题'], text: 'Unrelated research.' },
  });
  assert.equal(item(replay.id).area, 'Video/第12期');
});
