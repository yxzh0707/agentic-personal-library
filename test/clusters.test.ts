import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { archiveReading, openVault, preview, stage, withdraw, decide } from '../src/storage.ts';
import { runAgentTool } from '../src/agent-actions.ts';
import { assistant } from '../src/assistant.ts';
import { adjustFiling, filing } from '../src/filing.ts';
import {
  clusterDirectory,
  groupingPacket,
  groupingPlan,
  wikiGroups,
  resetGroups,
  setWikiUse,
  saveGroups,
} from '../src/clusters.ts';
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

test('folder view follows explicit nested task paths across uses without conflating projects or titles', async (t) => {
  const { app, add, db, dir } = vault(t);
  const lens = root + 'Ideas/Portrait/';
  const other = root + 'Ideas/Travel/';
  const files = [{ path: lens + 'README.md', text: '# Portrait notes {#portrait}\n\nChoose the lens.' }];
  const request = { files, topics: [topic] };
  const sync = await app('sync_project', request);
  const [a] = (await app('sync_project', { ...request, token: sync.token })).changes;
  const b = await add(lens + 'feedback.md', '# Client feedback\n\nRecheck the exposure.');
  const c = await add(other + 'README.md', '# Travel notes\n\nCheck permits.');
  await add(lens + 'inside/one.md', 'Other work from another directory.');
  await add(lens + 'README.md', '# Foreign project\n\nStill separate.', undefined, 'elsewhere');
  const args = { folders: true, topic };
  const folders = await app('browse_topics', args, 'studio', true);
  assert.deepEqual(clusterDirectory(db, dir, { project: 'studio', topic }, undefined, true), folders.items);
  const bin = folders.items.find((f: { folder: string }) => f.folder === lens.slice(0, -1));
  assert.equal(bin.count, 2);
  assert.equal(folders.total, 3);
  const focus = await app('browse_topics', { topic, group: bin.key }, 'studio', true);
  assert.deepEqual(new Set(focus.items.map((d: { id: string }) => d.id)), new Set([a.id, b.id]));
  assert.equal((await app('browse_topics', { topic, group: bin.key }, 'elsewhere', true)).total, 0);
  assert.equal(
    (await app('browse_topics', { topic, group: bin.key }, 'studio', true)).navigationOnly,
    true,
  );
  await assert.rejects(app('browse_topics', { folders: true, updates: true }));
  const { sourceDirectory, documentData } = await import('../src/reading.ts');
  const list = sourceDirectory(db, dir);
  assert.equal(list.find((d) => d.id === a.id)?.label, 'Portrait notes');
  assert.equal(list.find((d) => d.id === c.id)?.label, 'Travel notes');
  assert.equal(documentData(db, a.id, {}).card.label, 'Portrait notes');
  assert.equal(preview(db, a.id).title, 'README');
  const renamed = await add(other + 'README.md', '# Source title\n\nUpdated permits.', 'Explicit title');
  assert.equal(sourceDirectory(db, dir).find((d) => d.id === renamed.id)?.label, 'Explicit title');
  const now = await app('browse_topics', { topic, group: bin.key }, 'studio', true);
  assert.equal(now.total, 2);
});

test('a pinned reading selection applies to the brief, assistant, citations and each follow-up; invalid sets fail closed', async (t) => {
  const { db, dir, add } = vault(t);
  const left = await add(
    root + 'left.md',
    'Optics under daylight. Bright illumination is available.',
    'Light',
  );
  const right = await add(
    root + 'right.md',
    'Optics under cloud cover. Compare the same aperture.',
    'Shade',
  );
  const outside = await add(root + 'out.md', 'Optics under studio lights. OUTSIDE_A_TOKEN', 'Excluded');
  const privateDoc = archiveReading(db, { name: 'personal.md', bytes: Buffer.from('PRIVATE_A_TOKEN') });
  const pick = (id: string) => wikiGroups(db, dir).find((d) => d.id === id)!.sourceVersion;
  const selection = [pick(left.id), pick(right.id)];
  const scope = { selection };
  const reader = (name: string, args: object = {}) =>
    runAgentTool(db, dir, { name, scope, ...args }, { readOnly: true }).then((v) =>
      JSON.parse(JSON.stringify(v)),
    );
  const packet = await reader('research_brief', { goal: 'Summarize the sources' });
  const bound = (project: string) =>
    runAgentTool(
      db,
      dir,
      { name: 'research_brief', selection, goal: 'Summarize the sources' },
      { project, readOnly: true },
    );
  await assert.rejects(bound('elsewhere'));
  assert.equal(((await bound('studio')) as { total: number }).total, 2);
  const ref = { id: outside.id, revision: 1, part: 1, quote: 'Optics under studio lights.' };
  assert.equal((await reader('verify_sources', { refs: [ref] })).valid, false);
  assert.equal(
    (await reader('verify_sources', { refs: [{ ...ref, id: left.id, quote: 'Optics under daylight.' }] }))
      .valid,
    true,
  );
  assert.equal(packet.total, 2);
  assert.deepEqual(
    new Set(packet.originals.map((e: { id: string }) => e.id)),
    new Set([left.id, right.id]),
  );
  assert.doesNotMatch(JSON.stringify(packet), /OUTSIDE_A_TOKEN|PRIVATE_A_TOKEN|Excluded/);
  assert.deepEqual(
    (await reader('list_sources')).sources.map((r: { id: string }) => r.id).sort(),
    [left.id, right.id].sort(),
  );
  await assert.rejects(reader('read_source', { document: outside.id, revision: 1, part: 1 }));
  await assert.rejects(
    runAgentTool(db, dir, { name: 'list_sources', scope }, { project: 'elsewhere', readOnly: true }),
  );
  for (const invalid of [
    [],
    [selection[0], selection[0]],
    [selection[0], privateDoc.id.padEnd(64, '0')],
    [left.id + '@0'],
    [left.id + '@999'],
    ['bad'],
    [selection[0], 'f'.repeat(64)],
  ])
    await assert.rejects(reader('list_sources', { scope: { selection: invalid } }));
  const calls: string[] = [];
  const agent = assistant(
    db,
    dir,
    async (step, prompt) => {
      calls.push(step);
      assert.doesNotMatch(prompt, /OUTSIDE_A_TOKEN|PRIVATE_A_TOKEN|Excluded/);
      return {
        data: {
          paragraphs: [{ text: 'Compare the illumination.', refs: [1] }],
          action: 'none',
          calls: [],
          instruction: '',
        },
        visits: [],
        queries: [],
      };
    },
    true,
  );
  const start = { op: 'start', mode: 'ask', scope, question: 'Summarize the sources' };
  const job = (await agent.post(start)) as { id: string };
  let done;
  for (let i = 0; i < 100; i++) {
    await new Promise<void>((r) => setImmediate(r));
    done = (await agent.post({ op: 'poll', id: job.id })) as { status: string; error?: string };
    if (done.status !== 'running') break;
  }
  assert.equal(done?.status, 'done', done?.error);
  assert.ok(calls.length);
  await assert.rejects(agent.post({ ...start, mode: 'reflect', includeToday: true }));
  const sent = calls.length;
  await add(root + 'left.md', 'New material after the selection.', 'Light v2');
  await assert.rejects(reader('list_sources'));
  await assert.rejects(agent.post(start));
  assert.equal(calls.length, sent);
});

test('Markdown previews reach explanatory text after a page header without rewriting the file or hiding code search', async (t) => {
  const { app, db, dir } = vault(t);
  const from =
    '---\noutline: deep\n---\n\n<script setup>\nconst test = "HIDDEN_HEADER_ONLY"\n</script>\n\n# Reading light {#main}\n\n## Basics\n\n![image](picture.png)\n\nThe subject is lit by reflected light.';
  const input = { files: [{ path: root + 'pages/README.md', text: from }], topics: [topic] };
  const plan = await app('sync_project', input);
  const [{ id }] = (await app('sync_project', { ...input, token: plan.token })).changes;
  const { sourceDirectory, readingStart } = await import('../src/reading.ts');
  const row = sourceDirectory(db, dir).find((d) => d.id === id)!;
  assert.equal(row.label, 'Reading light');
  assert.equal(readingStart(db)(id), 6);
  const batch = groupingPacket(db, dir, { id });
  assert.ok(batch);
  assert.equal(batch.items[0].sample.parts[0].n, 6);
  assert.doesNotMatch(batch.prompt, /HIDDEN_HEADER_ONLY/);
  assert.equal(preview(db, id).title, 'README');
  assert.match(
    (await app('read_source', { document: id, revision: row.revision, part: 2 })).evidence[0].text,
    /HIDDEN_HEADER_ONLY/,
  );
  const first = await app('research_brief', {
    selection: [row.sourceVersion],
    goal: 'Summarize the sources',
  });
  assert.match(first.originals[0].text, /reflected light/);
});

test('one use expands into repeated delivery folders and collapses when they stop recurring', async (t) => {
  const { app, item } = vault(t);
  const f = (name: string, text: string) => ({ path: root + 'Ideas/' + name + '.md', text });
  const first = f('Lenses/idea-a', 'Look at lens curvature.'),
    second = f('Lenses/idea-b', 'Try a wide aperture.');
  const third = f('Light/idea-c', 'Find the brightest window.'),
    fourth = f('Light/idea-d', 'Study the shadows.');
  const single = f('Sound/idea-e', 'Listen to the room.');
  async function submit(files: object[]) {
    const request = { files, topics: [topic] };
    const plan = await app('sync_project', request);
    return (await app('sync_project', { ...request, token: plan.token })).changes;
  }
  const start = await submit([first, second, third, single]);
  const a = start.find((r: { path: string }) => r.path === first.path).id;
  assert.equal(item(a).byFolder, false);
  await submit([fourth]);
  const next = item(a);
  assert.ok(next.byFolder && !next.theme);
  const groups = await app('browse_topics', { topic, groups: true });
  const paths = groups.items.filter((g: { byFolder?: boolean }) => g.byFolder);
  assert.deepEqual(
    paths.map((g: { count: number }) => g.count),
    [2, 2],
  );
  assert.equal(groups.items.find((g: { key: string }) => g.key === next.key).folder, root + 'Ideas/Lenses');
  const inside = await app('browse_topics', { group: next.key, topic });
  assert.equal(inside.total, 2);
  assert.ok(inside.items.every((r: { folderKey: string }) => r.folderKey === next.folderKey));
  await submit([{ path: fourth.path, missing: true }]);
  assert.equal(item(a).byFolder, false);
  assert.equal((await app('browse_topics', { topic, group: next.key })).total, 0);
  assert.equal((await app('browse_topics', { topic, group: next.folderKey })).total, 2);
});

test('selection freshness covers removal, restoration, read back and tool handoff', async (t) => {
  const { app, item, db, dir } = vault(t);
  const files = [
    { path: root + 'first.md', text: 'Follow the process.' },
    { path: root + 'second.md', text: 'Check the release.' },
  ];
  const sync = async (files: object[]) => {
    const v = { files, topics: [topic] };
    const { token } = await app('sync_project', v);
    return (await app('sync_project', { ...v, token })).changes;
  };
  const [a, b] = await sync(files);
  const old = item(a.id);
  const selection = [old.sourceVersion, item(b.id).sourceVersion];
  const refs = [{ id: b.id, revision: item(b.id).revision, part: 1, quote: 'Check the release.' }];
  const verify = async (project = 'studio') =>
    (await app('verify_sources', { selection, refs }, project, true)).valid;
  const handoff = () =>
    assistant(db, dir).post({ op: 'handoff', scope: { selection }, question: 'Which release?' });
  const available = (await handoff()) as { prompt: string };
  assert.ok(available.prompt.includes(old.sourceVersion));
  assert.equal(await verify(), true);
  assert.equal(await verify('outside'), false);
  await sync([{ path: files[0].path, missing: true }]);
  assert.equal(await verify(), false);
  await sync([files[0]]);
  assert.equal(item(a.id).revision, old.revision);
  assert.notEqual(item(a.id).sourceVersion, old.sourceVersion);
  assert.equal(await verify(), false);
  await assert.rejects(handoff());
  await assert.rejects(app('list_sources', { selection }));
  assert.equal(
    (await app('list_sources', { selection: [item(a.id).sourceVersion, selection[1]] })).sources.length,
    2,
  );
});

test('a compound question can use two selected pages without diluting a record address', async (t) => {
  const { app, add, item } = vault(t);
  const one = await add(
    root + 'aperture.md',
    '# Aperture\n\nA wider opening lets in more light.',
    'Aperture',
  );
  const two = await add(
    root + 'checks.md',
    '# Maintenance\n\n## Cleaning the sensor\n\n![image](lens.png)\n\nRemove dust with an air blower.\n\nRecord AB-761 concerns the sensor.',
    'Care',
  );
  await add(root + 'outside.md', 'Cleaning the sensor and aperture normally takes another step.', 'Other');
  const selection = [item(one.id).sourceVersion, item(two.id).sourceVersion];
  const result = await app('research_brief', {
    selection,
    goal: 'How does aperture affect light? What about cleaning the sensor?',
  });
  const text = result.originals.map((e: { text: string }) => e.text).join(' ');
  assert.match(text, /wider opening/);
  assert.match(text, /Remove dust/);
  assert.doesNotMatch(text, /another step|!\[image\]|## Cleaning/);
  const hits = await app('find_sources', {
    selection,
    query: 'Which record is AB-761? How does aperture affect light?',
  });
  assert.ok(hits.evidence.length && hits.evidence.every((e: { id: string }) => e.id === two.id));
});

test('a reusable form and a completed record can share a title without sharing evidence or losing their paths', async (t) => {
  const { app, db, dir, item } = vault(t);
  const files = [
    { path: root + 'Templates/Sound/script.md', text: '# Recording\n\nExample: all checks complete.' },
    { path: root + 'Output/script.md', text: '# Recording\n\nThe microphone still needs a check.' },
    {
      path: root + 'Templates/output/storyboard.md',
      text: '# Final storyboard\n\nThe crew drew three scenes.',
    },
    { path: root + 'Guides/notes.md', text: '# Camera checklist\n\nCheck the exposure.' },
    { path: root + 'Guides/JavaScript.md', text: '# Language notes\n\nA note about arrays.' },
    { path: root + '布景/模板/验收记录.md', text: '# 验收记录\n\n填写验收项目和实际状态。' },
    { path: root + '布景/完成/验收记录.md', text: '# 验收记录\n\n灯光还需要调整。' },
  ];
  const req = { files, topics: [topic] };
  const plan = await app('sync_project', req);
  await app('sync_project', { ...req, token: plan.token });
  const cards = (await import('../src/reading.ts')).sourceDirectory(db, dir);
  const current = files.map((f) => cards.find((d) => d.linked?.path === f.path)!);
  const [form, live, actual, guide, code, blank, record] = current;
  assert.equal(form.label, live.label);
  assert.deepEqual(
    current.map((d) => item(d.id).use),
    ['method', 'production', 'production', 'method', 'other', 'method', 'review'],
  );
  assert.deepEqual(
    current.map((d) => d.templateHint),
    ['folder', undefined, undefined, undefined, undefined, 'folder', undefined],
  );
  assert.equal(item(guide.id).basis, 'title');
  assert.equal(item(live.id).basis, 'filename');
  assert.equal(item(blank.id).basis, 'folder');
  const brief = (selection: string[]) =>
    app('research_brief', { selection, goal: 'Summarize the sources' }, 'studio', true);
  const pair = await brief([form.sourceVersion, live.sourceVersion]);
  assert.ok(pair.checks.some((c: { code: string }) => c.code === 'template_hint'));
  assert.equal(pair.originals.find((d: { id: string }) => d.id === form.id).templateHint, 'folder');
  const result = await brief([live.sourceVersion]);
  assert.doesNotMatch(JSON.stringify(result), /template_hint|all checks complete/);
  assert.match(JSON.stringify(result), /microphone/);
  const sample = groupingPacket(db, dir, { id: blank.id })!;
  assert.equal(sample.items[0].sample.templateHint, 'folder');
  assert.equal(sample.items[0].sample.title, '验收记录');
  assert.ok(!sample.prompt.includes('布景/'));
  assert.deepEqual(
    [actual, code, record].map((d) => d.templateHint),
    [undefined, undefined, undefined],
  );
  const assigned = group(sample.prompt);
  assigned.groups[0].use = 'review';
  saveGroups(db, dir, sample, assigned);
  assert.equal(item(blank.id).basis, 'agent');
  assert.equal(item(blank.id).use, 'review');
  const checked = await brief([blank.sourceVersion]);
  assert.equal(checked.originals[0].templateHint, 'folder');
  assert.match(checked.originals[0].text, /填写/);
  assert.equal(preview(db, blank.id).status, 'pending');
});

test('a request to compare selected records includes the longer title even if only a form matches the wording', async (t) => {
  const { app, db, dir } = vault(t);
  const files = [
    { path: root + 'forms/Checks.template.md', text: '# Sign-off\n\nTemplate: mark complete once ready.' },
    {
      path: root + 'reports/Checks.md',
      text: '# Sign-off (night shift)\n\nThe lamp was still flickering. REF-4247 remained open.',
    },
    { path: root + 'reports/note.md', text: '# Another sign-off\n\nA separate job was cancelled.' },
  ];
  const args = { files, topics: [topic] };
  await app('sync_project', { ...args, token: (await app('sync_project', args)).token });
  const docs = (await import('../src/reading.ts')).sourceDirectory(db, dir);
  const pair = docs.filter((d) => d.filename !== 'note.md');
  const selection = pair.map((d) => d.sourceVersion);
  for (const goal of [
    'Compare these two sign-off documents. Which is a template? What happened in practice?',
    '对照这两份 Sign-off，哪一份是模板？实际验收还有什么问题？',
  ]) {
    const brief = await app('research_brief', { goal, selection }, 'studio', true);
    assert.equal(brief.coverage.originals, 2);
    assert.equal(brief.coverage.available, 2);
    assert.ok(brief.checks.some((r: { code: string }) => r.code === 'template_hint'));
    assert.match(JSON.stringify(brief.originals), /flickering/);
    assert.doesNotMatch(JSON.stringify(brief.originals), /cancelled/);
  }
  const record = await app(
    'find_sources',
    { query: 'Compare these two documents for REF-4247', selection },
    'studio',
    true,
  );
  assert.ok(record.evidence.length);
  assert.ok(record.evidence.every((r: { text: string }) => r.text.includes('REF-4247')));
  const missing = await app(
    'research_brief',
    { goal: 'Compare these two documents for REF-5551', selection },
    'studio',
    true,
  );
  assert.equal(missing.originals.length, 0);
});

test('a second question reaches a distinguishing detail behind repeated chapter headings', async (t) => {
  const { app, add, item } = vault(t);
  const first = await add(
    root + 'lens.md',
    '# Aperture\n\nOpen the lens to let in more light.',
    'Aperture',
  );
  const chapter = await add(
    root + 'technique.md',
    '# Technique\n\nA detailed studio lighting guide for larger portrait sessions.\n\nFeathering directs the edge of a softbox across the subject.',
    'Technique',
  );
  const selection = [first, chapter];
  for (const label of ['intro', 'equipment', 'setup', 'models', 'backdrops']) {
    selection.push(
      await add(
        root + label + '.md',
        'Studio lighting for portraits.\n\nA general guide to ' + label + '.',
        label,
      ),
    );
  }
  const log = await app('ingest', {
    path: root + 'thread.json',
    data: {
      topics: [topic],
      title: 'Transcript',
      messages: [
        { role: 'system', content: 'What is feathering in studio lighting? Internal instruction.' },
        { role: 'tool', content: 'Feathering in studio lighting. Internal trace.' },
        { role: 'user', content: 'Adjust the camera later.' },
      ],
    },
  });
  selection.push(log);
  await add(root + 'outside.md', 'What is feathering in studio lighting? Out of scope.');
  const versions = selection.map((s) => item(s.id).sourceVersion);
  const reply = await app('research_brief', {
    selection: versions,
    goal: 'How does aperture affect light? What is feathering in studio lighting?',
  });
  const rows = reply.originals;
  assert.ok(rows.some((r: { id: string }) => r.id === first.id));
  assert.ok(
    rows.some(
      (r: { id: string; part: number; text: string }) =>
        r.id === chapter.id && r.part === 3 && r.text.includes('Feathering'),
    ),
  );
  assert.doesNotMatch(JSON.stringify(rows), /Out of scope|Internal instruction|Internal trace/);
  assert.ok(rows.length <= 8 && reply.coverage.characters <= 5200);
});

test('mixed-language clauses can use an exact pair of terms in one author passage only', async (t) => {
  const { app, add, item } = vault(t);
  const ref = await add(root + 'texture.md', '材质的 albedo 表示基色，roughness 控制高光。', 'Texture');
  const other = await add(
    root + 'misc.md',
    'albedo only.\n\nroughness only.\n\nAperture affects lens exposure.',
    'Misc',
  );
  const log = await app('ingest', {
    path: root + 'trace.json',
    data: {
      title: 'Trace',
      topics: [topic],
      messages: [
        { role: 'tool', content: 'albedo roughness is a trace.' },
        { role: 'user', content: 'Try later.' },
      ],
    },
  });
  const pick = (id: string) => item(id).sourceVersion;
  const heading = await add(root + 'header.md', '## albedo roughness\n\nUnrelated content.', 'Header');
  const links = await add(
    root + 'link.md',
    '![albedo roughness](image.png)\n\nRead [guide](https://example.org/albedo/roughness) later.',
    'Links',
  );
  const selection = [ref, other, log, heading, links].map((entry) => pick(entry.id));
  const q =
    '如果要让不同场景中的同一件物体看起来更加自然，如何通过修改 albedo 和 roughness 表现表面的不同特征？';
  const brief = async (goal: string, chosen = selection) =>
    (await app('research_brief', { goal, selection: chosen })).originals;
  assert.deepEqual(
    (await brief(q)).map((r: { id: string }) => r.id),
    [ref.id],
  );
  assert.equal((await brief(q, selection.slice(1))).length, 0);
  const rows = await brief('How does aperture affect exposure? ' + q);
  assert.ok(rows.some((r: { id: string }) => r.id === ref.id));
  assert.ok(rows.some((r: { id: string }) => r.id === other.id));
  assert.ok(rows.every((r: { role: string }) => r.role === 'author'));
  assert.equal((await brief(q.replace('roughness', 'rougher'))).length, 0);
  assert.equal((await brief(q + ' BR-761')).length, 0);
});

test('a narrow question can recover a qualified member or field in either sync order', async (t) => {
  const inputs = [
    ['field.md', 'The `audio_mode` field accepts normal and silent.'],
    ['guide.md', 'Use Recorder.captureFrame() to copy the next image.'],
    ['example.md', 'Log Recorder.captureFrame() to inspect the result.'],
    [
      'misleading.md',
      '## captureFrame\n\nElsewhere.\n\n[See notes](https://example.org/captureFrame)\n\nLegacy captureFrameDraft and audio_mode_fallback.',
    ],
  ];
  const picks = [];
  for (const order of [inputs, inputs.toReversed()]) {
    const { add, app, item } = vault(t);
    const files = new Map<string, string>();
    for (const [path, text] of order) files.set(path, (await add(root + path, text)).id);
    const thread = await app('ingest', {
      path: root + 'log.json',
      data: {
        topics: [topic],
        messages: [
          { role: 'system', content: 'captureFrame internal command.' },
          { role: 'tool', content: 'audio_mode internal output.' },
          { role: 'user', content: 'later' },
        ],
      },
    });
    await add(root + 'hidden.md', 'Which options work with audio_mode? Outside material.');
    const ids = [...files.values(), thread.id];
    const brief = async (goal: string, selected = ids) =>
      (await app('research_brief', { goal, selection: selected.map((id) => item(id).sourceVersion) }))
        .originals;
    const ask =
      '为了把采集到的相片完整地交给另一个人，应该如何使用 captureFrame 函数来保存当时的特殊画面？';
    const first = await brief(ask);
    assert.ok(first.length);
    assert.ok(first.every((r: { text: string }) => r.text.includes('Recorder.captureFrame()')));
    picks.push(first[0].id);
    const fields = await brief('在导出工程之前我可以给 audio_mode 填写哪些参数？');
    assert.deepEqual(
      fields.map((r: { id: string }) => r.id),
      [files.get('field.md')],
    );
    assert.deepEqual(await brief(ask, [thread.id, files.get('misleading.md')!]), []);
    assert.deepEqual(await brief(ask.replace('captureFrame', 'captureFrame 和 captureSound')), []);
    assert.deepEqual(await brief(ask + ' BR-825'), []);
  }
  assert.equal(picks[0], picks[1]);
});

test('a broad introduction cannot use up both questions and hide a detail in the selected chapter', async (t) => {
  const { add, app, item } = vault(t);
  const sound = await add(root + 'sound.md', 'Ambience establishes the location for an audience.');
  const light = await add(
    root + 'light.md',
    'Lighting in a small portrait studio.\n\nLighting softness depends on the distance from the subject.',
  );
  const selection = [sound, light].map((r) => item(r.id).sourceVersion);
  const goal =
    'How does ambience establish location for an audience? What affects lighting softness in a small portrait studio?';
  const result = await app('research_brief', { selection, goal });
  const refs = result.originals.map((r: { id: string; part: number }) => [r.id, r.part]);
  assert.ok(refs.some(([id, part]: [string, number]) => id === sound.id && part === 1));
  assert.ok(refs.some(([id, part]: [string, number]) => id === light.id && part === 2));
  assert.ok(refs.length <= 8 && result.coverage.characters <= 5200);
});

test('local filing and saved external sources fill gaps without displacing stronger uses or expanding agent scope', async (t) => {
  const { db, dir, add, index, item, app } = vault(t);
  const work = await add(root + 'wip/030.md', 'An intermediate file without a clear use.');
  const template = await add(root + 'wip/template.md', 'Write the final amount here.');
  const ambiguous = await add(root + '090.md', 'A link in my own text https://example.org/room');
  const guide = await add(root + 'tutorial.md', 'Read the following notes.');
  const reference = await stage(db, {
    name: 'one.clip.json',
    kind: 'web',
    bytes: Buffer.from(
      JSON.stringify({
        url: 'https://example.org/movies',
        title: 'Film lenses',
        author: 'Studio',
        accessed: '2025-01-01',
        excerpts: ['A saved excerpt about lenses.'],
      }),
    ),
  });
  const weak = await stage(db, {
    name: 'note.md',
    bytes: Buffer.from('Check the framing.'),
    topics: ['Video/Ideas'],
    linked: { project: 'studio', path: root + 'note.md' },
  });
  assert.deepEqual(
    index()
      .filter((g) => g.suggested)
      .map((g) => g.id)
      .sort(),
    [ambiguous.id, weak.id].sort(),
  );
  assert.equal(item(weak.id).basis, 'topic');
  assert.equal(item(work.id).basis, 'working');
  assert.equal(item(work.id).use, 'record');
  assert.equal(item(work.id).waiting, true);
  assert.equal(item(template.id).use, 'method');
  assert.equal(item(guide.id).suggested, false);
  assert.equal(item(reference.id).basis, 'external');
  assert.equal(item(reference.id).use, 'research');
  const revised = await add(root + 'tutorial.md', 'New version of the tutorial text.');
  assert.equal(item(revised.id).suggested, true);
  assert.equal(item(guide.id), undefined);
  const groups = await app('browse_topics', { groups: true, topic });
  assert.equal(
    groups.items.reduce((n: number, g: { suggested: number }) => n + g.suggested, 0),
    3,
  );
  const { items } = await app('browse_topics', { group: item(weak.id).key, topic });
  assert.equal(items.find((d: { id: string }) => d.id === weak.id).suggested, true);
  const request = { type: 'grouping', batchIds: [weak.id, ambiguous.id, revised.id] };
  const plan = await app('prepare_draft', request);
  assert.deepEqual(plan.documents.sort(), [...request.batchIds].sort());
  await app('submit_draft', { ...request, token: plan.token, data: group(plan.prompt) });
  assert.equal(
    index().some((g) => g.suggested),
    false,
  );
  assert.equal(item(work.id).waiting, true);
  assert.equal(item(work.id).agent, false);
  assert.equal(item(reference.id).agent, false);
  assert.equal(studyList(db, dir, true).length, 0);
});

test('the desk retries only unverifiable assignments once and commits only a complete current batch', async (t) => {
  for (const scenario of [
    'valid',
    'bad quote',
    'new edition',
    'withdrawn',
    'cancel',
    'reordered',
    'wrong count',
    'changed during repair',
  ]) {
    await t.test(scenario, async (t) => {
      const { db, dir, item, index } = vault(t);
      const add = (name: string, body: string) =>
        stage(db, {
          name,
          title: name.split('.')[0],
          bytes: Buffer.from(body),
          topics: [topic],
          linked: { project: 'studio', path: root + 'private-folder/' + name },
        });
      const a = await add('saved.md', 'Already supported by a good quote');
      const b = await add('SKILL.md', 'Learn how to compare exposure. ' + 'X'.repeat(150));
      const c = await add('last.md', 'Another verified original in this batch');
      const docs = [a, b, c];
      const items = docs.map(({ id }) => ({ id, token: item(id).token }));
      let id = '',
        calls = 0;
      const bot = assistant(
        db,
        dir,
        async (step, prompt) => {
          ++calls;
          assert.equal(step, 'grouping');
          assert.doesNotMatch(prompt, /private-folder|unsolicited-new-text/);
          const data = group(prompt);
          if (calls === 1) {
            assert.equal(data.groups.length, 3);
            assert.match(prompt, /"instructionFile":true/);
            data.groups[1].quote = JSON.parse(prompt.split('\n').at(-1)!)[1].parts[0].text.slice(0, 121);
            if (scenario === 'reordered') data.groups.reverse();
            if (scenario === 'wrong count') data.groups.pop();
            if (scenario === 'new edition') await add('saved.md', 'unsolicited-new-text');
            if (scenario === 'withdrawn') {
              decide(db, c.id, c.token, 'source');
              withdraw(db, c.id, c.token);
            }
          } else {
            assert.equal(calls, 2);
            assert.equal(data.groups.length, 1);
            assert.match(prompt, /compare exposure/);
            assert.doesNotMatch(prompt, /Already supported|Another verified/);
            assert.equal(data.groups[0].document, 1);
            assert.ok(index().every((d) => !d.agent));
            data.groups[0].use = 'automation';
            if (scenario === 'bad quote') data.groups[0].quote = 'Unrelated excerpt';
            if (scenario === 'changed during repair') await add('last.md', 'unsolicited-new-text');
            if (scenario === 'cancel') {
              await new Promise<void>((r) => setImmediate(r));
              await bot.post({ op: 'stop', id });
            }
          }
          return { data, visits: [], queries: [] };
        },
        true,
      );
      const job = (await bot.post({ op: 'start', mode: 'grouping', question: 'Group these', items })) as {
        id: string;
      };
      id = job.id;
      let end;
      for (let i = 0; i < 50; i++) {
        await new Promise<void>((r) => setImmediate(r));
        end = (await bot.post({ op: 'poll', id })) as { status: string; error?: string };
        if (end.status !== 'running') break;
      }
      assert.equal(
        calls,
        ['valid', 'bad quote', 'changed during repair', 'cancel'].includes(scenario) ? 2 : 1,
      );
      if (scenario === 'valid') {
        assert.equal(end?.status, 'done', end?.error);
        assert.deepEqual(
          docs.map((d) => item(d.id).use),
          ['idea', 'automation', 'idea'],
        );
        assert.ok(index().every((d) => d.agent));
      } else {
        assert.equal(end?.status, scenario === 'cancel' ? 'stopped' : 'failed');
        assert.ok(index().every((d) => !d.agent));
        assert.equal(db.prepare("SELECT COUNT(*) AS n FROM events WHERE action='wiki-group'").get()?.n, 0);
      }
    });
  }
});

test('a recurring subject connects uses across increments, stays within context and disappears with its evidence', async (t) => {
  const { add, app, item, db, dir } = vault(t);
  const groups = () => app('browse_topics', { topic, subjects: true }, 'studio', true);
  const idea = await add(root + 'ideas.md', 'Use a tall white reflector.', 'AB-12: idea');
  const same = await add(root + 'script.md', 'Use a tall white reflector.', 'AB-12: script');
  const first = item(idea.id).key;
  await add(root + 'feedback.md', 'Watch out for the light.', 'AB12: feedback');
  await add(root + 'neutral.md', 'No clear purpose yet.', 'AB-12: notebook');
  await add('channels/Beta/EP1/review.md', 'Revised shots', 'AB-12: feedback');
  await add('channels/Alpha/EP2/review.md', 'Revisit these clips', 'AB-12: feedback');
  await add(root + 'reference.md', 'Separate team cut', 'AB-12: reference', 'elsewhere');
  assert.equal((await groups()).total, 0);
  const final = await add(root + 'final-cut.md', 'Deliver the lit take.', 'ab-12: final cut');
  const found = await groups();
  assert.equal(found.total, 1);
  const { key, subject, uses, count } = found.items[0];
  assert.deepEqual([subject, uses, count], ['AB-12', ['delivery', 'idea', 'production'], 3]);
  assert.equal(item(idea.id).key, first);
  assert.notEqual(first, key);
  const documents = async (project = 'studio') =>
    app('browse_topics', { group: key, topic }, project, true);
  assert.equal((await documents('elsewhere')).total, 0);
  const links = await documents();
  assert.equal(links.navigationOnly, true);
  assert.deepEqual(
    links.items.map((r: { id: string }) => r.id).sort(),
    [idea.id, same.id, final.id].sort(),
  );
  assert.doesNotMatch(JSON.stringify(links), /reflector|lit take|elsewhere|token/);
  for (const other of [
    { folders: true },
    { groups: true },
    { updates: true },
    { id: idea.id },
    { group: key },
  ]) {
    await assert.rejects(app('browse_topics', { subjects: true, ...other }));
  }
  await add(root + 'final-cut.md', 'Different delivery', 'CD-12: release notes');
  assert.equal((await documents()).total, 0);
  assert.equal(item(idea.id).subjectKey, undefined);
  assert.equal(studyList(db, dir, true).length, 0);
});

test('renamed blank project forms stay distinct from filled records and code examples', async (t) => {
  const { app, db, dir, item } = vault(t);
  const fields = '时间：____；机位 ____；镜头 ____';
  const rows = [
    ['part-a.md', fields],
    ['part-b.md', '时间：上午；机位二；镜头二十。'],
    ['part-c.md', '| Field | Value |\n|---|---|\n|Set|{Set}|\n| Date | {Date} |\n| Unit | {Unit} |'],
    ['part-d.md', '---\n\n____\n\n____\n\n____'],
    ['part-e.md', '```text\n' + fields + '\n```'],
    ['part-f.md', 'Note: `____` `____` `____`\nReference: https://example.org/____/____/____'],
    ['part-g.md', 'Example: {name}\nExample: {name}\nExample: {name}'],
    ['part-h.md', 'Label: ____\nExtra: ____'],
    ['part-i.txt', fields],
    ['SKILL.md', fields],
    ['templates/extra.md', fields],
  ];
  const files = rows.map(([path, text]) => ({
    path: root + path,
    text: '# 验收记录\n\n' + text + '\n\nNote ' + path,
  }));
  const req = { files, topics: [topic] };
  await app('sync_project', { ...req, token: (await app('sync_project', req)).token });
  const cards = (await import('../src/reading.ts')).sourceDirectory(db, dir);
  const docs = files.map((f) => cards.find((d) => d.linked?.path === f.path)!);
  const [blank, done, table] = docs;
  assert.equal(blank.label, done.label);
  assert.deepEqual(
    docs.map((d) => d.templateHint),
    ['fields', undefined, 'fields', ...Array(7).fill(undefined), 'folder'],
  );
  assert.equal(item(blank.id).use, 'method');
  assert.equal(item(blank.id).basis, 'fields');
  assert.equal(item(table.id).suggested, false);
  assert.equal(item(done.id).use, 'review');
  const brief = await app(
    'research_brief',
    { selection: [blank.sourceVersion, done.sourceVersion], goal: 'Compare the two records' },
    'studio',
    true,
  );
  assert.ok(brief.checks.some((v: { code: string }) => v.code === 'template_hint'));
  assert.equal(brief.originals.find((d: { id: string }) => d.id === blank.id).templateHint, 'fields');
  assert.equal(brief.originals.find((d: { id: string }) => d.id === done.id).templateHint, undefined);
  const packet = groupingPacket(db, dir, { id: table.id })!;
  assert.equal(packet.items[0].sample.templateHint, 'fields');
  assert.equal(groupingPacket(db, dir, { id: docs[9].id })!.items[0].sample.instructionFile, true);
});
test('a tool-style header can request a second look at a title without deciding use or disclosing header fields', async (t) => {
  const { app, db, dir, item } = vault(t);
  const header = '---\nname: camera-planner\ndescription: HiddenDescription\n---\n\n';
  const body = '# Video script\n\nPlan a camera position and draft the next shot.';
  const files = [
    { path: root + 'asset.md', text: header + body },
    { path: root + 'other.md', text: body },
    { path: root + 'draft.md', text: header.replace('---\n\n', '') + body },
    { path: root + 'script.md', text: header + body + ' More detail here.' },
    { path: root + 'template.md', text: header + body + ' Reusable form.' },
    { path: root + 'example.md', text: header.replace('name:', 'title:') + body },
  ];
  const req = { files, topics: [topic] };
  await app('sync_project', { ...req, token: (await app('sync_project', req)).token });
  const cards = (await import('../src/reading.ts')).sourceDirectory(db, dir);
  const [maybe, ordinary, incomplete, named, template, article] = files.map((f) =>
    cards.find((d) => d.linked?.path === f.path)!,
  );
  assert.equal(item(maybe.id).use, 'production');
  assert.equal(item(maybe.id).basis, 'title');
  assert.equal(item(maybe.id).suggested, true);
  assert.equal(item(ordinary.id).suggested, false);
  assert.equal(item(named.id).suggested, false);
  assert.equal(item(template.id).suggested, false);
  assert.ok([incomplete, article, template].every((d) => !d.descriptor));
  const packet = groupingPacket(db, dir, { id: maybe.id })!;
  assert.equal(packet.items[0].sample.descriptor, true);
  assert.doesNotMatch(packet.prompt, /HiddenDescription|camera-planner|asset\.md/);
  assert.match(packet.prompt, /Plan a camera/);
  assert.equal(item(maybe.id).agent, false);
});

test('owner use changes are versioned navigation, protect in-flight assignments and restore verified groups', async (t) => {
  const { db, dir, app, add, item } = vault(t);
  const path = root + 'scene.md';
  const a = await add(path, 'Optics in a studio lighting study.');
  const b = await add(root + 'other.md', 'Optics through a filter.');
  const original = preview(db, a.id);
  const before = item(a.id);
  const pick = (id: string) => ({ id, token: item(id).token });
  const change = (use: string | null, props: object = {}) =>
    setWikiUse(db, dir, { view: 'wiki-use', ...pick(a.id), use, ...props });
  const old = groupingPacket(db, dir)!;
  for (const bad of ['constructor', '__proto__', '', 'OWNER', before.use, null])
    assert.throws(() => change(bad));
  assert.throws(() => change('method', { owner: true }));
  assert.throws(() => change('method', { token: item(b.id).token }));
  assert.equal(change('method').navigationOnly, true);
  assert.equal(item(a.id).basis, 'owner');
  assert.equal(item(a.id).fallbackUse, before.use);
  assert.equal(item(a.id).waiting, false);
  assert.equal(item(a.id).agent, false);
  assert.equal(item(a.id).part, undefined);
  assert.throws(() => saveGroups(db, dir, old, group(old.prompt, 'Optics')));
  assert.equal(item(b.id).agent, false);
  const pinned = pick(a.id);
  assert.throws(() => resetGroups(db, dir, { items: [pinned] }));
  assert.throws(() => groupingPlan(db, dir, [pinned]));
  change(null);
  assert.equal(item(a.id).use, before.use);
  assert.equal(item(a.id).waiting, true);
  assert.throws(() => change('method', pinned));
  const packet = groupingPacket(db, dir)!;
  saveGroups(db, dir, packet, group(packet.prompt, 'Optics'));
  assert.equal(item(a.id).agent, true);
  assert.equal(item(a.id).fallbackUse, before.use);
  assert.equal(item(a.id).theme, 'Optics');
  change('delivery');
  const moved = item(a.id);
  assert.equal(moved.use, 'delivery');
  assert.equal(moved.fallbackUse, 'idea');
  assert.equal(moved.agent, false);
  assert.equal(moved.basis, 'owner');
  assert.equal(moved.part, undefined);
  assert.equal(item(b.id).subjectKey, moved.subjectKey);
  assert.ok(moved.subjectKey);
  const members = await app('browse_topics', { topic, group: moved.key }, 'studio', true);
  assert.doesNotMatch(JSON.stringify(members), new RegExp(moved.token));
  assert.equal(item(a.id).sourceVersion, before.sourceVersion);
  assert.deepEqual(preview(db, a.id), original);
  change(null);
  assert.equal(item(a.id).agent, true);
  assert.equal(item(a.id).theme, 'Optics');
  assert.equal(item(a.id).part, 1);
  change('research');
  const beforeMove = pick(a.id);
  adjustFiling(db, dir, {
    items: [{ id: a.id, token: filing(db, dir)[a.id].token }],
    view: 'read',
    path: 'Studio/Reference',
  });
  assert.equal(item(a.id).use, 'research');
  assert.equal(item(a.id).basis, 'owner');
  assert.throws(() => change(null, beforeMove));
  const newer = await add(path, 'A newer lighting diagram for a studio.');
  assert.notEqual(item(newer.id).basis, 'owner');
  assert.equal(item(newer.id).waiting, true);
  assert.throws(() =>
    setWikiUse(db, dir, { view: 'wiki-use', id: a.id, token: moved.token, use: 'review' }),
  );
});

test('a use and the subject view keep the same separators in project identifiers', async (t) => {
  const { add, app, item } = vault(t);
  const names = ['AB-12', 'AB12', 'AB_12', 'AB.12'];
  const insert = (code: string, i: number, use: string) =>
    add(root + use + '-' + i + '.md', 'A separate take ' + i + ' for ' + use, code + ': ' + use);
  const first: { id: string }[] = [];
  for (const [i, code] of names.entries()) first.push(await insert(code, i, 'idea'));
  assert.ok(first.every((r) => item(r.id).theme === undefined));
  const keys = new Set<string>();
  for (const [i, code] of names.entries()) {
    const b = await insert(code.toLowerCase(), 10 + i, 'idea');
    const c = await insert(code, 20 + i, 'script');
    const row = item(first[i].id);
    assert.equal(row.theme, code);
    assert.equal(row.key, item(b.id).key);
    assert.equal(row.subjectKey, item(c.id).subjectKey);
    assert.equal(item(b.id).subject, code);
    keys.add(row.key);
  }
  assert.equal(keys.size, names.length);
  const subjects = await app('browse_topics', { topic, subjects: true }, 'studio', true);
  assert.equal(subjects.total, names.length);
  for (const r of first) {
    const { key, subjectKey } = item(r.id);
    const same = await app('browse_topics', { topic, group: key }, 'studio', true);
    assert.equal(same.total, 2);
    assert.ok(same.items.every((v: { subjectKey: string }) => v.subjectKey === subjectKey));
  }
});

test('an exact quote fragment cannot turn a longer record code into a different Wiki subject', async (t) => {
  const { add, db, dir, item } = vault(t);
  const a = await add(
    root + 'ideas.md',
    'Camera test AB-123 shows the new lens. camera test AB-12 is unrelated.',
    'Camera notes',
  );
  const packet = groupingPacket(db, dir, { project: 'studio' })!;
  const reply = group(packet.prompt, 'AB-12');
  reply.groups[0].quote = 'Camera test AB-12';
  assert.throws(() => saveGroups(db, dir, packet, reply));
  assert.ok(item(a.id).waiting);
  saveGroups(db, dir, packet, group(packet.prompt, 'AB-123'));
  assert.ok(item(a.id).agent);
});

test('an identifier clipped at the sampling limit must match the whole source passage', async (t) => {
  const { db, dir, add } = vault(t);
  const phrase = 'Movement AB-12';
  const prefix = 'A'.repeat(320 - phrase.length - 1) + ' ';
  await add(root + 'ideas.md', prefix + phrase + '.7 came later.', 'Take notes');
  const packet = groupingPacket(db, dir, { project: 'studio' })!;
  assert.ok(packet.items[0].sample.parts[0].text.endsWith(phrase));
  const reply = group(packet.prompt, 'AB-12');
  reply.groups[0].quote = phrase;
  assert.throws(() => saveGroups(db, dir, packet, reply));
  reply.groups[0].theme = '';
  assert.equal(saveGroups(db, dir, packet, reply).grouped, 1);
});
