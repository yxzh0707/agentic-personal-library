// Public, deterministic acceptance cases. All records are invented for the test.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test, type TestContext } from 'node:test';
import { runAgentTool } from '../src/agent-actions.ts';
import { researchTools } from '../src/agent-tools.ts';
import { agentManifest, checkedTool } from '../src/tool-contract.ts';
import { wiki } from '../src/wiki.ts';
import { attributionConflict } from '../src/evidence.ts';
import { decideExperience, layeredSearch, proposeExperience } from '../src/experience.ts';
import { findPassages, documentData, catalogue } from '../src/reading.ts';
import { reviewDesk } from '../src/review-desk.ts';
import { syncProject } from '../src/sync.ts';
import {
  reflectionSetting,
  reflectionInfo,
  includeProject,
  reflectionPacket,
  saveReflection,
  observations,
  reviewObservation,
} from '../src/reflection.ts';
import { search } from '../src/retrieval.ts';
import { decide, openVault, propose, stage, tx, withdraw, writeEvent } from '../src/storage.ts';

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'library-pipeline-'));
  const db = openVault(dir, true);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const put = (text: string, path = 'process', project = 'press', topic = 'Line/Intake') =>
    stage(db, {
      name: path + '.md',
      bytes: Buffer.from(text),
      topics: [topic],
      linked: { project, path },
    });
  const read = (query: string) => researchTools(db, dir).call({ name: 'find_sources', query }).evidence;
  const cli = (query: string) =>
    search(db, query, { originals: true, semantic: false, requireSignal: true }).matches;
  const brief = (goal: string, opts: object = {}) =>
    runAgentTool(db, dir, { name: 'research_brief', goal, ...opts }, { readOnly: true }) as Promise<any>;
  return { db, dir, put, read, cli, brief };
}
const ids = (rows: { id: string }[]) => [...new Set(rows.map((r) => r.id))];

test('tool bounds match discovery and invalid bindings never expand scope', () => {
  assert.throws(() => agentManifest({ project: '' }));
  const binding = { readOnly: true, project: 'press' };
  const check = (budget: number) =>
    checkedTool({ name: 'research_brief', goal: 'Transfer', budget }, binding);
  const entry = agentManifest(binding).tools.find((t) => t.name === 'research_brief')!;
  const { minimum, maximum } = (
    entry.inputSchema.properties as Record<string, { minimum: number; maximum: number }>
  ).budget;
  assert.deepEqual([minimum, maximum], [420, 21000]);
  for (const n of [minimum, maximum]) assert.equal(check(n).args.budget, n);
  for (const n of [minimum - 1, maximum + 1]) assert.throws(() => check(n));
});

test('a question, a record code and a measurement have the same address across readers', async (t) => {
  const { db, read, cli, put } = fixture(t);
  const doc = await put('Cover sheet\n\n镀膜缺陷归因。核对批次 ZX-7412 的露点。实测 7.25%。');
  await put('镀膜检查 ZX-74129 补签。实测 17.25%。', 'second');
  await put('对照 ZX-7412.1 上报 70.25%', 'third');
  for (const q of ['请核实 ZX-7412 对应的检查项', 'Where is ＺＸ－７４１２ recorded?', '实测 7.25 %']) {
    for (const rows of [read(q), cli(q), findPassages(db, q)]) {
      assert.deepEqual(ids(rows), [doc.id], q);
      assert.equal(rows[0].text, '镀膜缺陷归因。核对批次 ZX-7412 的露点。实测 7.25%。');
    }
  }
  const hit = cli('ZX-7412')[0];
  assert.equal(hit.part, 2);
  assert.equal(hit.revision, 1);
  assert.equal(hit.latestSaved, true);
  for (const q of [
    'ZX-741',
    '请核对 ZX-7410 的露点',
    '实测 8.25%',
    'Which phosphorescent isotope fluoresces underwater?',
  ]) {
    for (const rows of [read(q), cli(q), findPassages(db, q)]) assert.deepEqual(rows, [], q);
  }
});

test('the project and topic are applied before capping candidates, even on a read-only legacy vault', async (t) => {
  const { db, put, dir } = fixture(t);
  const first = await put('ZX-511 transfer batch: verify the cap');
  const decoys = Array.from({ length: 8 }, (_, i) => 'ZX-511 transfer batch ' + i);
  for (let i = 0; i < 48; i++)
    await put(decoys.join('\n\n') + '\n\nShelf ' + i, 'box-' + i, 'other', 'Annex/Intake');
  const reader = openVault(dir, false, true);
  t.after(() => reader.close());
  for (const legacy of [false, true]) {
    if (legacy) db.prepare('DELETE FROM idx WHERE item=?').run(first.id);
    for (const scope of [{ project: 'press' }, { topic: 'Line' }]) {
      assert.deepEqual(ids(findPassages(reader, 'ZX-511', scope)), [first.id]);
      const c = researchTools(reader, dir, scope);
      assert.deepEqual(ids(c.call({ name: 'find_sources', query: 'ZX-511' }).evidence), [first.id]);
    }
    assert.deepEqual(
      ids(search(reader, 'ZX-511', { topic: 'Line', originals: true, semantic: false }).matches),
      [first.id],
    );
    assert.equal(reader.prepare('SELECT total_changes() n').get()!.n, 0);
  }
});

test('a second connection, same-connection edits and rollbacks all invalidate safely', async (t) => {
  const { db, dir, put } = fixture(t);
  const d = await put('Transfer ZX-511 must include a seal.');
  const read = () => researchTools(db, dir);
  const current = read();
  const lookup = { name: 'find_sources', query: 'ZX-511' };
  assert.equal(current.call(lookup).evidence[0].revision, 1);
  const update = propose(db, d.id, d.token, { summary: 'Separate draft, not evidence.' });
  assert.throws(() => current.call(lookup));
  const fresh = read();
  assert.equal(fresh.call(lookup).evidence[0].revision, update.revision);
  assert.throws(
    () =>
      tx(db, () => {
        db.prepare("UPDATE items SET status='rejected' WHERE id=?").run(d.id);
        assert.deepEqual(read().call(lookup).evidence, []);
        throw Error('abort test write');
      }),
    /abort test/,
  );
  assert.deepEqual(ids(read().call(lookup).evidence), [d.id]);
  const writer = openVault(dir);
  try {
    decide(writer, d.id, update.token, 'rejected');
  } finally {
    writer.close();
  }
  assert.throws(() => fresh.call(lookup));
  assert.deepEqual(read().call(lookup).evidence, []);
  assert.deepEqual(findPassages(db, 'ZX-511'), []);
});

test('restoration keeps the original while earlier analysis and lessons need a fresh review', async (t) => {
  const { db, dir, put, brief, cli } = fixture(t);
  const text = 'Transfer inspection AX-312 passed with twin seals.';
  const first = await put(text);
  const draft = propose(db, first.id, first.token, {
    summary: 'Transfer inspection used twin seals.',
    claims: [{ part: 1, quote: 'twin seals', kind: 'result' }],
  });
  const fallback = () => wiki(db, dir).docs.find((d) => d.id === first.id)!;
  assert.equal(fallback().brief, '');
  assert.deepEqual(fallback().citations, []);
  decide(db, first.id, draft.token, 'approved');
  assert.equal(fallback().citations.length, 1);
  const lesson = proposeExperience(db, {
    title: 'Transfer inspection',
    when: 'dispatch',
    action: 'check twice',
    result: 'twin seals passed',
    exception: 'small sample',
    topics: ['Line/Intake'],
    refs: [{ id: first.id, revision: draft.revision, part: 1, quote: 'twin seals' }],
  });
  decideExperience(db, lesson.id, 'approved');
  const before = await brief('Transfer inspection');
  assert.equal(before.knowledge.length, 1);
  assert.equal(before.experience.length, 1);
  const next = await put('Transfer inspection checks a printed seal.');
  assert.deepEqual(ids(cli('Transfer inspection')), [next.id]);
  assert.deepEqual(ids(findPassages(db, 'Transfer inspection')), [next.id]);
  assert.equal(documentData(db, first.id, {}).card.superseded, true);
  assert.equal(
    cli('compare previous Transfer inspection').find((r) => r.id === first.id)?.latestSaved,
    false,
  );
  assert.deepEqual(
    layeredSearch(db, 'Transfer inspection', 'experience', { semantic: false }).experiences,
    [],
  );
  assert.equal((await put(text)).id, first.id);
  const restored = await brief('Transfer inspection');
  assert.notEqual(before.revision, restored.revision);
  assert.deepEqual(ids(restored.originals), [first.id]);
  assert.equal(documentData(db, first.id, {}).card.recheck, 'version');
  const info = (await runAgentTool(
    db,
    dir,
    { name: 'document_info', id: first.id },
    { project: 'press' },
  )) as any;
  assert.equal(info.latestSaved, true);
  assert.equal(info.recheck, 'version');
  assert.equal(info.citations, undefined);
  assert.equal(fallback().recheck, 'version');
  assert.equal(fallback().brief, '');
  assert.deepEqual(fallback().citations, []);
  assert.equal(catalogue(db, {}).find((r) => r.id === first.id)?.recheck, 'version');
  assert.deepEqual(restored.knowledge, []);
  assert.deepEqual(restored.experience, []);
  assert.deepEqual(
    layeredSearch(db, 'Transfer inspection', 'experience', { semantic: false }).experiences,
    [],
  );
  assert.equal(
    layeredSearch(db, 'previous Transfer inspection', 'experience', { semantic: false }).experiences[0]
      ?.recheck,
    'version',
  );
  withdraw(db, first.id, draft.token);
  assert.deepEqual(cli('Transfer inspection'), []);
  assert.deepEqual(findPassages(db, 'Transfer inspection'), []);
});

test('a contested lesson carries the caution to every evidence reader, never the unreviewed assertion', async (t) => {
  const { db, dir, put, brief } = fixture(t);
  const first = await put('Verified the amber seal.');
  const ref = { id: first.id, part: 1, revision: first.revision, quote: 'amber seal' };
  const lesson = proposeExperience(db, {
    title: 'Transfer',
    when: 'dispatch',
    action: 'Use two seals.',
    result: 'Arrived intact.',
    exception: 'One trial',
    topics: ['Line/Intake'],
    refs: [ref],
  });
  decideExperience(db, lesson.id, 'approved');
  const later = await put('Observed one damaged seal.', 'run');
  const owner = (name: string, params: object = {}) =>
    runAgentTool(db, dir, { name, ...params }, { project: 'press' }) as Promise<any>;
  const before = researchTools(db, dir);
  assert.equal((await brief('Transfer')).coverage.counterexamples, 0);
  await owner('feedback', {
    kind: 'observed',
    task: 'verify',
    expected: 'intact',
    action: 'measured',
    result: 'UnreviewedCanary',
    exception: 'one sample',
    next: 'inspect packaging',
    context: (await owner('handoff')).context,
    considered: [lesson.id],
    used: [{ id: lesson.id, verdict: 'challenges' }],
    refs: [{ id: later.id, revision: later.revision, part: 1, quote: 'damaged' }],
  });
  assert.throws(() => before.assertCurrent());
  for (let i = 0; i < 6; i++)
    await owner('feedback', {
      kind: 'observed',
      task: 'verify ' + i,
      expected: 'control',
      action: 'measured',
      result: 'No update',
      exception: 'small sample',
      next: 'inspect',
      context: (await owner('handoff')).context,
      considered: [lesson.id],
      used: [{ id: lesson.id, verdict: 'unclear' }],
      refs: [{ id: later.id, revision: later.revision, part: 1, quote: 'damaged' }],
    });
  const latest = (await owner('handoff')).lessons[0];
  assert.equal(latest.followUps.length, 5);
  assert.ok(latest.followUps.every((f: { verdict: string }) => f.verdict === 'unclear'));
  assert.equal(latest.recheck, 'counterexample');
  assert.equal((await owner('handoff', { references: true })).lessons[0].recheck, 'counterexample');
  for (const scope of [{ raw: true }, { topic: 'Line' }, { project: 'press' }]) {
    const packet = await brief('Transfer', { scope });
    assert.equal(packet.experience[0].recheck, 'counterexample');
    assert.equal(packet.coverage.counterexamples, 1);
    assert.ok(packet.checks.some((x: { code: string }) => x.code === 'counterexample'));
    assert.doesNotMatch(JSON.stringify(packet), /UnreviewedCanary/);
  }
  assert.equal(
    layeredSearch(db, 'Transfer', 'experience', { semantic: false }).experiences[0].recheck,
    'counterexample',
  );
  await put('New test pending.', 'run');
  assert.equal((await brief('Transfer')).coverage.counterexamples, 0);
});

test('a narrow context shares space between layers and reports what it could not show', async (t) => {
  const { db, put, brief } = fixture(t);
  const block = 'Transfer ' + 'condition '.repeat(29);
  const d = await put(Array.from({ length: 12 }, (_, i) => block + i).join('\n\n'));
  const a = propose(db, d.id, d.token, {
    summary: 'Transfer needs a seal.',
    claims: [
      { part: 2, quote: 'condition', kind: 'decision' },
      { part: 3, quote: 'Transfer', kind: 'result' },
    ],
  });
  decide(db, a.id, a.token, 'approved');
  const lesson = proposeExperience(db, {
    title: 'Transfer',
    when: 'packing',
    action: 'double-check',
    result: 'delivered',
    exception: 'one attempt',
    topics: ['Line/Intake'],
    refs: [{ id: a.id, revision: a.revision, part: 1, quote: 'Transfer' }],
  });
  decideExperience(db, lesson.id, 'approved');
  const packet = await brief('Transfer', { budget: 600 });
  assert.ok(packet.coverage.characters <= 600);
  assert.ok(packet.originals.length && packet.knowledge.length && packet.experience.length);
  assert.equal(packet.coverage.pinned, 3);
  assert.ok(packet.coverage.includedPins < packet.coverage.pinned);
  assert.ok(packet.checks.some((x: { code: string }) => x.code === 'missing_pins'));
  const full = await brief('Transfer');
  assert.ok(full.coverage.includedPins > packet.coverage.includedPins);
  for (const budget of [419, 21001, 850.8, '1100']) await assert.rejects(brief('Transfer', { budget }));
});

test('multiple copies are not multiple independent confirmations', async (t) => {
  const { put, brief } = fixture(t);
  for (const path of ['a', 'b', 'c']) await put('Axle calibration used the same batch.', path);
  const packet = await brief('Axle calibration');
  assert.equal(packet.coverage.originals, 3);
  assert.equal(packet.coverage.sourceGroups, 1);
  assert.deepEqual(packet.checks.map((x: { code: string }) => x.code).sort(), ['copies', 'source_only']);
  const other = await put('Axle calibration failed on damp stock.', 'inspection');
  for (let i = 0; i < 16; i++) await put('Axle calibration used the same batch.', 'copy' + i);
  const diversified = await brief('Axle calibration');
  assert.equal(diversified.coverage.sourceGroups, 2);
  assert.ok(diversified.originals.slice(0, 2).some((e: { id: string }) => e.id === other.id));
  const miss = await brief('Check AX-11499.');
  assert.equal(miss.coverage.originals, 0);
  assert.equal(miss.checks[0].code, 'no_original');
});

test('a citation index cannot legitimize a different number or a fabricated measurement', async (t) => {
  const { put, read } = fixture(t);
  await put('ZX-311 measured 7.2%.');
  await put('ZX-312 measured 2.3%.', 'b');
  const evidence = [...read('ZX-311'), ...read('ZX-312')];
  assert.equal(attributionConflict('ZX-311 measured 2.3%.', [1, 2], evidence), true);
  assert.equal(attributionConflict('ZX-311 measured 7.2%.', [1, 2], evidence), false);
  assert.equal(attributionConflict('ZX-311 measured 7.2%.', [1], evidence), false);
  for (const claim of ['ZX-312 measured 7.2%.', 'ZX-311 measured 17.2%.', 'Measured 2.3%.']) {
    assert.equal(attributionConflict(claim, [1], evidence), true);
  }
  assert.equal(attributionConflict('Cannot verify ZX-312.', [], evidence), false);
  for (const split of ['。', '; ', ' and ', '，而', '\n']) {
    const combined = [{ ...evidence[0], text: evidence[0].text.slice(0, -1) + split + evidence[1].text }];
    const good = 'ZX-311 7.2%' + split + 'ZX-312 2.3%';
    const reversed = 'ZX-311 2.3%' + split + 'ZX-312 7.2%';
    assert.equal(attributionConflict(good, [1], combined), false);
    assert.equal(attributionConflict(reversed, [1], combined), true);
    assert.equal(attributionConflict(reversed, [1, 2], evidence), true);
  }
});

test('questions can challenge a number without making it true, and identifiers bypass the encoder', async (t) => {
  const { db, put, brief } = fixture(t);
  await put('ZX-311 measured 7.2% in a dry room.');
  await put('ZX-312 measured 2.3% elsewhere.', 'second');
  const mismatch = await brief('Can you confirm ZX-311 measured 2.3%?');
  assert.ok(mismatch.checks.some((c: any) => c.code === 'missing_anchors' && c.message.includes('2.3%')));
  const ok = await brief('Is ZX-311 at 7.2%?');
  assert.ok(!ok.checks.some((c: any) => c.code === 'missing_anchors'));
  let loads = 0;
  const response = layeredSearch(db, 'ZX-311', 'both', { originals: true }, () => {
    loads++;
    throw Error('unexpected load');
  });
  assert.equal(response.sources.length, 1);
  assert.equal(loads, 0);
});

test('a complete phrase keeps priority over more recent rearrangements, including legacy originals', async (t) => {
  const { db, put, read, cli } = fixture(t);
  const phrase = 'copper gate';
  const text = [
    'Verify the copper gate.',
    ...Array.from({ length: 40 }, (_, i) => 'gate ' + i + ' and copper tray'),
  ].join('\n\n');
  const one = await put(text);
  for (let i = 0; i < 22; i++)
    await put(text.split('\n\n').slice(1).join('\n\n') + '\n\nBatch ' + i, 'noise-' + i);
  for (const legacy of [false, true]) {
    if (legacy) db.prepare('DELETE FROM idx WHERE item=?').run(one.id);
    for (const rows of [cli(phrase), read(phrase), findPassages(db, phrase)])
      assert.equal(rows[0]?.text, 'Verify the copper gate.');
  }
});

test('alternate spellings of the same multiplier match the same originals, never a neighbouring number', async (t) => {
  const { db, put, read, cli } = fixture(t);
  const originals = await Promise.all(
    ['15x', '15×', '１５ 倍'].map((x, i) => put('Ratio ' + x, 'copy' + i)),
  );
  await put('Ratio 115x', 'other');
  for (const q of ['15x', '15×', '15 倍']) {
    for (const rows of [cli(q), read(q), findPassages(db, q)])
      assert.deepEqual(ids(rows).sort(), ids(originals).sort(), q);
  }
});

test('sync rechecks edits made from a second connection during parsing and commits no partial batch', async (t) => {
  const { db, dir, put } = fixture(t);
  const seed = await put('Batches require a check.');
  const files = [
    { path: 'one.md', text: 'New checklist.' },
    { path: 'two.md', text: 'New record.' },
  ];
  const plan = await syncProject(db, 'press', { files });
  assert.ok('token' in plan);
  const writer = openVault(dir);
  try {
    const writing = syncProject(db, 'press', { files, token: plan.token });
    // An async parser yields before the transaction. This writer wins the race.
    decide(writer, seed.id, seed.token, 'source');
    await assert.rejects(writing, /同步|preview/i);
    assert.deepEqual(ids(catalogue(db, {})), [seed.id]);
    const retry = await syncProject(db, 'press', { files });
    assert.ok('token' in retry);
    await syncProject(db, 'press', { files, token: retry.token });
    assert.equal(catalogue(db, {}).length, 3);
  } finally {
    writer.close();
  }
});

test('bulk filing is order independent and skips stale paths, cross-project labels and ties', async (t) => {
  const { db, put } = fixture(t);
  const label = 'Plant/Packaging';
  const seed = await put('Line guide', 'manual', 'press', label);
  decide(db, seed.id, seed.token, 'source');
  await put('Remote packaging guide', 'other', 'manual', 'External/Packaging');
  const batch = async (files: { path: string; text: string }[]) => {
    const plan = await syncProject(db, 'press', { files });
    assert.ok('token' in plan);
    await syncProject(db, 'press', { files, token: plan.token });
    return catalogue(db, {}).filter((r) => files.some((f) => f.path === r.linked?.path));
  };
  const items = await batch([
    { path: 'one.md', text: 'Packaging schedule' },
    { path: 'two.md', text: 'Packaging review' },
  ]);
  assert.ok(items.length === 2 && items.every((i) => i.topics[0] === label));
  await put('New protocol', 'manual', 'press', 'Warehouse/Transfer');
  const next = await batch([{ path: 'three.md', text: 'Packaging review list.' }]);
  assert.ok(!next[0].topics.includes(label));
  for (const path of ['packing', 'training']) {
    const source = await put('Reference for ' + path, path, 'press', path + '/Control');
    const draft = propose(db, source.id, source.token, { tags: ['copper', 'roller'] });
    decide(db, source.id, draft.token, 'approved');
  }
  const tied = await batch([{ path: 'four.md', text: 'Copper roller replacement procedures.' }]);
  assert.ok(!tied[0].topics.some((x) => x.endsWith('/Control')));
});

test('daily comparisons require a paired baseline and never promote stale observations', async (t) => {
  const { db, put } = fixture(t);
  const old = await put('Before change: seal manually', 'log.md');
  const gone = await put('Obsolete manual', 'removed.md');
  for (const d of [old, gone]) decide(db, d.id, d.token, 'approved');
  const files = [{ path: 'removed.md', missing: true }];
  const plan = await syncProject(db, 'press', { files });
  assert.ok('token' in plan);
  await syncProject(db, 'press', { files, token: plan.token });
  reflectionSetting(db, true);
  includeProject(db, 'press', true);
  const head = await put('After change: seal by machine', 'log.md');
  await put('Other fresh source', 'another.md');
  const packet = reflectionPacket(db, true)!;
  assert.deepEqual(
    packet.docs.map((d) => [d.key, d.fresh, d.previousFor]),
    [
      ['D1', true, undefined],
      ['D2', true, undefined],
      ['D3', false, 'D1'],
    ],
  );
  assert.doesNotMatch(packet.prompt, /Obsolete manual/);
  const change = (key: string) => ({
    title: 'Sealing',
    body: 'Now by machine',
    check: 'Verify batch',
    limit: 'First run',
    refs: [key + '#1', 'D3#1'],
  });
  assert.throws(() => saveReflection(db, packet, { observations: [change('D2')] }), /对应新稿/);
  await put('Adjustment', 'log.md');
  assert.equal((await put('After change: seal by machine', 'log.md')).id, head.id);
  assert.throws(() => saveReflection(db, packet, { observations: [] }), /范围或资料版本/);
  const fresh = reflectionPacket(db, true)!;
  const report = change('D1');
  saveReflection(db, fresh, { observations: [report, { ...report, title: 'Scope' }] });
  const [a, b] = observations(db, true);
  assert.equal(a.recheck, undefined);
  reviewObservation(db, a.id, a.revision, 'approve');
  assert.equal(observations(db)[0].recheck, undefined);
  await put('Next change: check stamp', 'log.md');
  assert.equal(observations(db)[0].recheck, 'version');
  assert.throws(() => reviewObservation(db, b.id, b.revision, 'approve'), /重新核对/);
  assert.equal(reviewObservation(db, b.id, b.revision, 'discard').status, 'rejected');
});

test('title matches and scoped previews start at human content without mistaking setup for evidence', async (t) => {
  const { db, brief } = fixture(t);
  const item = await stage(db, {
    name: 'handoff.json',
    title: '交接',
    bytes: Buffer.from(
      JSON.stringify([
        { role: 'system', content: 'Setup message' },
        { role: 'tool', content: 'Tool output' },
        { role: 'user', content: 'Check the receipt first.' },
        { role: 'assistant', content: 'Understood.' },
      ]),
    ),
  });
  const result = await brief('交接');
  assert.deepEqual(
    result.originals.map((v: any) => [v.part, v.role, v.match]),
    [[3, 'user', 'title']],
  );
  assert.ok(result.checks.some((v: any) => v.code === 'navigation'));
  const scope = { document: item.id };
  const preview = await brief('overview', { scope });
  assert.ok(preview.originals.length);
  assert.doesNotMatch(JSON.stringify(preview), /Setup message|Tool output/);
  const explicit = await brief('Setup message', { scope });
  assert.equal(explicit.originals[0].role, 'system');
});

test('the daily sample reserves eligible conversation endpoints and excludes system and tool turns', async (t) => {
  const { db } = fixture(t);
  reflectionSetting(db, true);
  const dialogue = Array.from({ length: 23 }, (_, i) => ({
    role: i % 2 ? 'assistant' : 'user',
    content: 'Tradeoff ' + i,
  }));
  const hidden = { role: 'tool', content: 'Hidden text' };
  const automated = await stage(db, {
    name: 'setup.json',
    bytes: Buffer.from(JSON.stringify([{ ...hidden, role: 'system' }, hidden])),
  });
  assert.equal(reflectionInfo(db).waiting, 0);
  assert.equal(reflectionPacket(db, true), null);
  decide(db, automated.id, automated.token, 'approved');
  const bytes = Buffer.from(JSON.stringify([{ ...hidden, role: 'system' }, ...dialogue, hidden]));
  await stage(db, { name: 'dialogue.json', bytes });
  assert.equal(reflectionInfo(db).waiting, 1);
  const packet = reflectionPacket(db, true)!;
  assert.equal(packet.docs.length, 1);
  assert.doesNotMatch(packet.prompt, /Hidden text/);
  const parts = packet.docs[0].parts;
  assert.equal(parts.length, 10);
  assert.equal(parts[0].text, 'Tradeoff 0');
  assert.equal(parts.at(-1)?.text, 'Tradeoff 22');
});

test('confirmation is tied to its own snapshot, not unrelated writes or a return to identical bytes', async (t) => {
  const { db, dir, put } = fixture(t);
  const text = 'Line shift required double inspection.';
  const item = await put(text);
  const draft = propose(db, item.id, item.token, {
    summary: text,
    claims: [{ kind: 'result', quote: text, part: 1 }],
  });
  const lesson = proposeExperience(db, {
    title: 'Line shift',
    when: 'handover',
    action: 'double inspection',
    result: 'intact',
    exception: 'one trial',
    topics: ['Line/Intake'],
    refs: [{ id: item.id, revision: draft.revision, part: 1, quote: text }],
  });
  const reader = openVault(dir, false, true);
  t.after(() => reader.close());
  const review = reviewDesk(reader, dir);
  const ticket = (type: 'source' | 'experience') => {
    const plan = review('review-preview', {
      type,
      status: 'pending',
      action: 'approve',
      ...(type === 'source' ? { id: item.id, revision: draft.revision } : { id: lesson.id }),
    });
    assert.ok(plan && typeof plan === 'object' && 'ticket' in plan);
    return () => review('review-confirm', { ticket: plan.ticket });
  };
  const source = ticket('source'),
    experience = ticket('experience');
  await put('Line shift: no inspection.');
  assert.equal((await put(text)).id, item.id);
  assert.throws(source, /重新审阅/);
  assert.throws(experience, /重新审阅/);
  assert.equal(catalogue(reader, {})[0].status, 'pending');
  assert.equal(
    layeredSearch(reader, 'Line shift', 'experience', { semantic: false }).experiences.length,
    0,
  );
  const currentSource = ticket('source'),
    currentExperience = ticket('experience');
  await put('Another handover', 'second');
  currentSource();
  currentExperience();
  assert.equal(documentData(reader, item.id, {}).card.status, 'approved');
  assert.equal(
    layeredSearch(reader, 'Line shift', 'experience', { semantic: false }).experiences[0].id,
    lesson.id,
  );
});
