// Public, deterministic acceptance cases. All records are invented for the test.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test, type TestContext } from 'node:test';
import { runAgentTool } from '../src/agent-actions.ts';
import { researchTools } from '../src/agent-tools.ts';
import { assess, present } from '../src/brief.ts';
import { agentManifest, checkedTool } from '../src/tool-contract.ts';
import { wiki } from '../src/wiki.ts';
import { attributionConflict, retrievalQuery, type Evidence } from '../src/evidence.ts';
import { measurementPairs } from '../src/identifiers.ts';
import { decideExperience, layeredSearch, proposeExperience } from '../src/experience.ts';
import { findPassages, documentData, catalogue, passageDelta } from '../src/reading.ts';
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
import { splitText } from '../src/parse.ts';
import { textMatch } from '../src/lexical.ts';
import {
  decide,
  openVault,
  prepareInput,
  propose,
  saveInput,
  stage,
  tx,
  withdraw,
  writeEvent,
} from '../src/storage.ts';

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

test('record namespaces, versions and numeric qualifiers require an entire address', async (t) => {
  const { db, put, read, cli } = fixture(t);
  const codes = [
    'BR-17',
    'BR-17-2',
    'XX-BR-17',
    'BR-17.4',
    'BR-17.4a',
    'BR-17-2.4',
    '1.2.3',
    '1.2.30',
    '11.2.3',
    '1.2.3.4',
    'v1.2.3',
    '1.2.3-rc.1',
  ];
  const docs = [];
  for (const [i, code] of codes.entries()) docs.push(await put('Test value ' + code + '.', 'address' + i));
  for (const [i, code] of codes.entries()) {
    const q = '请复核 ' + code + ' 的记录';
    for (const rows of [read(q), cli(q), findPassages(db, q)]) assert.deepEqual(ids(rows), [docs[i].id], q);
    const score = textMatch(q);
    for (const body of codes)
      assert.equal(score('Test value ' + body + '.').exact, code === body, q + ' vs ' + body);
  }
  assert.deepEqual(ids(read('2.3.4')), []);
  assert.deepEqual(ids(read('查阅 ＢＲ－１７。')), [docs[0].id]);
  assert.equal(textMatch('BR-17', true)('BR-17-2').exact, true);
});

test('a decimal never addresses a neighbouring version, precision, sign or embedded word', async (t) => {
  const { db, put, read, cli } = fixture(t);
  const wanted = await put('请核对参数１．２。');
  const values = [
    '1.20',
    '1.22',
    '11.2',
    '01.2',
    '+1.2',
    '-1.2',
    '−1.2',
    '1.2.3',
    '1.2.30',
    '11.2.30',
    '1.2-rc.1',
    '1.2+build',
    '1.2e3',
    '1.2e-3',
    'x1.2',
    'V1.2',
    'V1.2.3',
    'BR-1.2',
    'V_1.2',
    '1.2beta',
    'β1.2',
    'résumé1.2',
  ];
  for (const [i, v] of values.entries()) await put('同一参数 ' + v + '。', 'option' + i);
  for (const q of ['1.2', '１．２', '请核对参数1.2', '1.2版记录']) {
    for (const rows of [read(q), cli(q), findPassages(db, q)]) assert.deepEqual(ids(rows), [wanted.id], q);
    for (const body of values) assert.equal(textMatch(q)(body).exact, false, body);
  }
  for (const q of ['V1.2', '1.2e-3', '01.2', '1.2-rc.1']) {
    assert.deepEqual(
      read(q).map((e) => e.text),
      ['同一参数 ' + q + '。'],
    );
  }
  assert.ok(
    search(db, '1.2', { originals: true, literal: true, limit: 50 }).matches.some((m) =>
      m.text.includes('1.2.30'),
    ),
  );
  let loads = 0;
  const miss = search(db, '1.21', { originals: true }, () => {
    loads++;
    throw Error('no model');
  });
  assert.deepEqual([miss.matches, loads], [[], 0]);
});

test('a qualified value keeps its unit and a bare value accepts attached or spaced units', async (t) => {
  const { db, put, read, cli } = fixture(t);
  const cases = [
    ['1.2 m', '1.2m', '1.2ms', '1.2 m/s', '1.2m²', '1.2 mm'],
    ['1.2 kg', '１．２ｋｇ', '1.2g', '1.2kgf', '1.2kg/h', '1.2kg/other'],
    ['金额1.2元', '金额1.2 元', '1.2万元', '1.2美元', '1.2米'],
    ['1.2℃', '1.2 °C', '1.2°C/s', '1.2°F'],
    ['1.2米', '1.2 米', '1.2毫米', '1.2米/秒'],
    ['1.2%', '1.2 ％', '1.2‰', '1.2倍', '11.2%', '1.2%-2.3%'],
    ['2.3%', '2.3 ％', '1.2.3%', '2.3.4%', '-2.3%', 'a2.3%'],
    ['1.2倍', '1.2x', '1.2%', '1.2×3.4'],
    ['第17次', '17 次', '17', '17件', 'BR-17', '17.4', '117次'],
  ];
  for (const [i, [q, body, ...others]] of cases.entries()) {
    const check = textMatch(q);
    assert.equal(check(body).exact, true, q);
    for (const other of others) assert.equal(check(other).exact, false, q + ' in ' + other);
    const wanted = await put('正例 ' + body + '。', 'yes' + i);
    await put('对照 ' + others.join('；') + '。', 'no' + i);
    const rows = search(db, q, { id: wanted.id, originals: true, semantic: false }).matches;
    assert.deepEqual(ids(rows), [wanted.id], q);
    for (const matches of [read(q), cli(q), findPassages(db, q)])
      assert.ok(ids(matches).includes(wanted.id), q);
  }
  for (const value of ['1.2', '1.2kg', '1.2 kg', '1.2毫秒', '1.2㎡', '1.2%', '1.2×', '1.2x', '1.2 倍'])
    assert.equal(textMatch('1.2')(value).exact, true, value);
  assert.equal(textMatch('1.2倍')('1.2 ×').exact, true);
  const evidence = read('2.3%').map((r) => ({ ...r, text: '只有 1.2.3%。' }));
  assert.equal(attributionConflict('结果是 2.3%。', [1], evidence), true);
  assert.equal(attributionConflict('结果是 10%-20%。', [1], evidence), true);
});

test('dates, dimensions, coordinates and ranges are whole addresses', async (t) => {
  const { db, put, read, cli } = fixture(t);
  const cases = [
    ['2026-12-27', '２０２６－１２－２７', '2026', '12', '27', '2026-12'],
    ['12,345.67', '12,345.67', '12', '345.67', '12345.67'],
    ['1920 × 1080', '1920x1080px', '1920', '1080', '1920×108', '1920×1080mm'],
    ['3.5, -9.7', '3.5，−9.7', '3.5', '-9.7', '3.5,9.7'],
    ['4.4–5.5', '4.4 – 5.5', '4.4', '5.5', '4.4–5'],
    ['6%-8%', '6% - 8%', '6%', '8%', '-8%'],
  ];
  for (const [i, [q, body, ...partials]] of cases.entries()) {
    const doc = await put('测试 ' + body + '。', 'compound' + i);
    for (const matches of [read(q), cli(q), findPassages(db, q)])
      assert.deepEqual(ids(matches), [doc.id], q);
    for (const short of partials) {
      assert.equal(textMatch(short)(body).exact, false, short + ' in ' + body);
      for (const matches of [read(short), cli(short), findPassages(db, short)])
        assert.deepEqual(matches, [], short);
    }
  }
  for (const [query, value] of [
    ['3.5,-9.7', '3.5,-9.7.8'],
    ['1920×1080', '1920×1080.2.3'],
    ['10:02', '2026-12-27T05:10:02Z'],
  ])
    assert.equal(textMatch(query)(value).exact, false, value);
});

test('distinct numeric requirements share a passage, scoped and current before ranking', async (t) => {
  const { db, dir, read, cli, put } = fixture(t);
  const target = await put('阈值 1.2 kg，偏差 2.3%。');
  const split = await put('阈值 1.2kg。\n\n偏差 2.3%。', 'split');
  const outside = await put('阈值 1.2 kg，偏差 2.3%。外部', 'other', 'foreign');
  const wrong = await put('阈值 1.2 kg，偏差 2.30%。', 'decoy');
  const query = '偏差2.3% 与阈值1.2kg';
  for (const phrase of ['1.2kg，2.3 %', '2.3%, 1.2 kg', '1.2 kg,2.3%']) {
    assert.equal(textMatch(query)(phrase).exact, true, phrase);
  }
  assert.equal(textMatch('1.2 和 2.3%')('1.2，2.3%').exact, true);
  assert.equal(textMatch('1.2 kg 和 2.3')('1.2 kg，2.3').exact, true);
  const selected = [target.id, split.id, outside.id, wrong.id];
  const scoped = async () =>
    (
      (await runAgentTool(
        db,
        dir,
        { name: 'find_sources', query, currentOnly: true, documentIds: selected },
        { readOnly: true, project: 'press' },
      )) as any
    ).evidence;
  assert.deepEqual(ids(await scoped()), [target.id]);
  for (const matches of [read(query), cli(query), findPassages(db, query)])
    assert.deepEqual(ids(matches).sort(), [target.id, outside.id].sort());
  const changed = await put('阈值 1.2 kg，偏差 2.4%。');
  assert.deepEqual(await scoped(), []);
  selected.push(changed.id);
  assert.deepEqual(await scoped(), []);
  const restored = await put('阈值 1.2 kg，偏差 2.3%。');
  assert.deepEqual(ids(await scoped()), [restored.id]);
  decide(db, restored.id, restored.token, 'source');
  assert.deepEqual(ids(await scoped()), [restored.id]);
  withdraw(db, restored.id, restored.token);
  assert.deepEqual(await scoped(), []);
});

test('the full question ranks above repeated numbers even beyond the lexical window', async (t) => {
  const { db, put, read, cli } = fixture(t);
  const target = await put('本次覆膜厚度1.2毫米。');
  await put(Array.from({ length: 170 }, (_, i) => '备注 ' + i + ' 长度1.2毫米。').join('\n\n'), 'noise');
  for (const q of ['覆膜厚度1.2毫米', '请核对覆膜厚度 1.2 毫米']) {
    for (const matches of [read(q), cli(q), findPassages(db, q)])
      assert.equal(matches[0]?.id, target.id, q);
  }
});

test('query budgets keep whole addresses and never turn clipped values into evidence', async (t) => {
  const { db, put, read } = fixture(t);
  const bare = await put('记录 1.2。');
  for (const value of ['1.2.3', '1.20', '1.2e3', '1.2 kg', '1.2元', '1.2℃', '1.2和7.8%']) {
    assert.deepEqual(findPassages(db, '甲'.repeat(157) + value), [], value);
    assert.deepEqual(read(retrievalQuery('甲'.repeat(353) + value)), [], value);
  }
  const exact = await put('记录 1.2kg 和 7.8%。', 'joined');
  assert.deepEqual(ids(read('device7 的 1.2 kg 和 7.8%')), [exact.id]);
  for (const prefix of ['甲'.repeat(157), '乙'.repeat(353)]) {
    const question = prefix + '1.2 kg 和 7.8%';
    assert.deepEqual(ids(findPassages(db, question)), [exact.id]);
    assert.deepEqual(ids(read(retrievalQuery(question))), [exact.id]);
    assert.deepEqual(ids(read(retrievalQuery(prefix + '1.2'))).sort(), [bare.id, exact.id].sort());
  }
  const oversized = '1.2 和 ' + '8'.repeat(351);
  assert.deepEqual(findPassages(db, oversized), []);
  assert.throws(() => retrievalQuery(oversized));
});

test('a wrap cannot turn a compound identifier into a different record', async (t) => {
  const { db, put, read, cli } = fixture(t);
  const cases = [
    ['BR-17-2', 'BR-17'],
    ['XX-BR-17', 'BR-17'],
    ['BR-17.4', 'BR-17'],
    ['ＢＲ－１７．４', 'BR-17'],
    ['1.2.3.4', '1.2.3'],
    ['BR-17.4a', 'BR-17'],
    ['1.2.3-rc.1', '1.2.3'],
    ['15.21kg', '15.2'],
    ['−72.9 ℃', '72.9'],
    ['2.7e-4', '2.7'],
    ['17.9ms', '17.9 m'],
    ['5.7 × 8.2', '5.7'],
    ['2026-12-27', '27'],
    ['6%-8%', '6%'],
    ['3.5,-9.7', '-9.7'],
  ];
  for (const [i, [code, short]] of cases.entries()) {
    for (let j = 1; j < code.length; j++) {
      const body = '甲'.repeat(420 - j) + code + '已复核。';
      const pieces = splitText(body);
      assert.equal(pieces.join(''), body);
      assert.ok(pieces.every((x) => x.length <= 420));
      assert.ok(
        pieces.some((x) => x.includes(code)),
        code + ' @ ' + j,
      );
    }
    await put('甲'.repeat(415) + code + '已复核。', 'sample' + i);
    for (const rows of [read(short), cli(short), findPassages(db, short)]) assert.deepEqual(rows, [], code);
    assert.ok(read(code).length);
  }
});

test('a read-only search suppresses truncated old addresses and preserves independent paragraphs', async (t) => {
  const { db, dir } = fixture(t);
  const fixtureRows = [
    ['甲'.repeat(415) + 'BR-17', '-2 更长编号'],
    ['乙'.repeat(417) + 'XX-', 'BR-17 其他前缀'],
    ['丙'.repeat(280) + 'BR-17.', '4 附加编号'],
    ['丁'.repeat(300) + '1.2.3.', '4 扩展编号'],
    ['甲'.repeat(416) + '15.2', '1kg 余下数字'],
    ['乙'.repeat(415) + '17.9m', 's 不同单位'],
    ['丙'.repeat(417) + '3.5', ',-9.7 余下坐标'],
    ['丁'.repeat(419) + '−', '72.9℃ 负温度'],
    ['戊'.repeat(417) + '6%-', '8% 余下区间'],
    ['己'.repeat(418) + '4.', '5% 旧小数点'],
  ];
  for (const [i, pieces] of fixtureRows.entries()) {
    const prepared = await prepareInput({
      name: 'legacy' + i + '.txt',
      bytes: Buffer.from(pieces.join('')),
    });
    prepared.parsed.parts = pieces.map((text, j) => ({
      n: j + 1,
      role: 'author' as const,
      at: '行 1 · ' + (j + 1),
      text,
    }));
    saveInput(db, prepared);
  }
  const separate = await stage(db, {
    name: 'separate.md',
    bytes: Buffer.from('甲'.repeat(417) + 'XX-\n\nBR-17 独立段落'),
  });
  const reader = openVault(dir, false, true);
  t.after(() => reader.close());
  const old = reader.prepare('SELECT * FROM parts ORDER BY item,n').all();
  for (const legacyIndex of [false, true]) {
    if (legacyIndex) db.prepare('DELETE FROM idx').run();
    for (const query of [
      'BR-17',
      '1.2.3',
      '15.2',
      '1kg',
      '17.9 m',
      '3.5',
      '-9.7',
      '72.9',
      '6%',
      '8%',
      '4',
      '5%',
    ]) {
      const expected = query === 'BR-17' ? [separate.id] : [];
      assert.deepEqual(ids(findPassages(reader, query)), expected);
      assert.deepEqual(ids(search(reader, query, { originals: true, semantic: false }).matches), expected);
      assert.deepEqual(
        ids(researchTools(reader, dir).call({ name: 'find_sources', query }).evidence),
        expected,
      );
    }
  }
  assert.deepEqual(reader.prepare('SELECT * FROM parts ORDER BY item,n').all(), old);
  assert.equal(reader.prepare('SELECT total_changes() n').get()!.n, 0);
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

test('measurement checks only pair comparable originals, never resolve a difference by recency', async (t) => {
  const compare = (...values: string[]) =>
    measurementPairs(
      values.map((text, i) => ({
        id: String(i),
        group: 'same',
        text,
        ref: i + 1,
      })),
    );
  for (const [left, right] of [
    ['Minimum audio gap: 3 seconds.', 'Minimum audio gap: ５ seconds.'],
    ['确认音之间至少间隔 3 秒。', '确认音之间至少间隔 5 秒。'],
    ['可接受的误差上限 1.5%', '可接受的误差上限 1.6%'],
  ])
    assert.deepEqual(compare(left, right), [[1, 2]]);
  for (const [left, right] of [
    ['Minimum audio gap: 3.0 s.', 'Minimum audio gap: 3 seconds.'],
    ['Minimum audio gap: 3 s.', 'Minimum audio gap: 3000 ms.'],
    ['Minimum audio gap: 3 s.', 'Maximum audio gap: 5 s.'],
    ['Minimum audio gap: 3–5 s.', 'Minimum audio gap: 7–9 s.'],
    ['Cut A1: 3 s.', 'Cut A1: 5 s.'],
    ['Last revised in 2025年', 'Last revised in 2026年'],
    ['Minimum audio gap: 3 s and 4 s.', 'Minimum audio gap: 5 s and 6 s.'],
  ])
    assert.deepEqual(compare(left, right), []);

  const { put, brief, db, dir } = fixture(t);
  const one = await put('Minimum audio gap: 3 seconds.', 'regular');
  await put('Minimum audio gap: 9 seconds.', 'other', 'unrelated');
  await put('Minimum audio gap: 7 seconds.', 'templates/audio.md');
  const goal = 'Minimum audio gap';
  assert.equal((await brief(goal, { scope: { raw: true } })).comparisons, undefined);
  const two = await put('Minimum audio gap: 5 seconds.', 'override');
  const scope = { project: 'press' };
  const packet = await brief(goal, { scope });
  assert.ok(packet.checks.some((c: { code: string }) => c.code === 'measurements'));
  assert.deepEqual(
    packet.comparisons.map((pair: number[]) => pair.map((n) => packet.originals[n - 1].id).sort()),
    [[one.id, two.id].sort()],
  );
  const state = {
    sources: [],
    prepared: '',
    evidence: [{ ...packet.originals[0], kind: 'study' }, ...packet.originals],
  };
  const model = present(state, assess(state, { context: researchTools(db, dir, scope), question: goal }));
  assert.deepEqual(
    model.comparisons,
    packet.comparisons.map((pair: number[]) => pair.map((n) => n + 1)),
  );
  assert.equal((await brief(goal, { scope: { document: one.id } })).comparisons, undefined);
  await put('No duration specified.', 'override');
  assert.equal((await brief(goal, { scope })).comparisons, undefined);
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
  const clean = await owner('handoff');
  const challenge = await owner('feedback', {
    kind: 'observed',
    task: 'verify',
    expected: 'intact',
    action: 'measured',
    result: 'UnreviewedCanary',
    exception: 'one sample',
    next: 'inspect packaging',
    context: clean.context,
    considered: [lesson.id],
    used: [{ id: lesson.id, verdict: 'challenges' }],
    refs: [{ id: later.id, revision: later.revision, part: 1, quote: 'damaged' }],
  });
  assert.throws(() => before.assertCurrent());
  assert.notEqual((await owner('handoff')).context, clean.context);
  await assert.rejects(
    owner('feedback', {
      kind: 'observed',
      task: 'stale view',
      expected: 'ok',
      action: 'tested',
      result: 'ok',
      next: 'measure',
      exception: 'one sample',
      context: clean.context,
      considered: [lesson.id],
      used: [{ id: lesson.id, verdict: 'supports' }],
      refs: [{ id: later.id, revision: later.revision, part: 1, quote: 'damaged' }],
    }),
  );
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
  const after = await owner('handoff', { task: 'different task' });
  assert.equal(after.recheck, 1);
  assert.equal(after.reports.length, 0);
  assert.doesNotMatch(JSON.stringify(after), /UnreviewedCanary/);
  assert.deepEqual(after.recheckItems[0].challenge, {
    report: challenge.id,
    refs: [{ id: later.id, revision: later.revision, part: 1 }],
  });
  const reread = () => owner('handoff', { reportId: challenge.id });
  assert.deepEqual(ids((await reread()).reports), [challenge.id]);
  assert.equal((await reread()).reports[0].result, 'UnreviewedCanary');
  await assert.rejects(owner('handoff', { reportId: '', task: 'verify' }));
  const elsewhere = (await runAgentTool(
    db,
    dir,
    { name: 'handoff', reportId: challenge.id },
    { project: 'other' },
  )) as any;
  assert.deepEqual(elsewhere.reports, []);
  assert.doesNotMatch(JSON.stringify(elsewhere), new RegExp(challenge.id + '|UnreviewedCanary'));
  const latest = after.lessons[0];
  assert.equal(latest.reusable, false);
  assert.equal(latest.followUps.length, 5);
  assert.ok(latest.followUps.every((f: { verdict: string }) => f.verdict === 'unclear'));
  assert.equal(latest.recheck, 'counterexample');
  const picker = (await owner('handoff', { references: true })).lessons[0];
  assert.equal(picker.recheck, 'counterexample');
  assert.equal(picker.reusable, false);
  for (const scope of [{ raw: true }, { topic: 'Line' }, { project: 'press' }]) {
    const packet = await brief('Transfer', { scope });
    assert.equal(packet.experience[0].recheck, 'counterexample');
    assert.equal(packet.coverage.counterexamples, 1);
    assert.ok(packet.checks.some((x: { code: string }) => x.code === 'counterexample'));
    assert.doesNotMatch(JSON.stringify(packet), /UnreviewedCanary/);
    if (!scope.project) assert.equal(packet.experience[0].challengePins, undefined);
    else {
      assert.equal(packet.experience[0].challengePins[0].id, later.id);
      assert.ok(packet.originals.some((e: Evidence) => e.id === later.id));
      const evidence = [...packet.experience, ...packet.originals];
      const state = { evidence, sources: [], prepared: '' };
      const model = present(
        state,
        assess(state, { question: 'Transfer', context: researchTools(db, dir, scope) }),
      );
      const [position] = model.evidence[0].challengeRefs!;
      assert.match(model.evidence[position - 1].text, /damaged seal/);
      assert.doesNotMatch(
        JSON.stringify(model),
        new RegExp([first.id, later.id, challenge.id, 'UnreviewedCanary'].join('|')),
      );
    }
  }
  assert.equal(
    layeredSearch(db, 'Transfer', 'experience', { semantic: false }).experiences[0].recheck,
    'counterexample',
  );
  await put('New test pending.', 'run');
  assert.equal((await brief('Transfer')).coverage.counterexamples, 0);
  const held = await owner('handoff');
  assert.deepEqual((await reread()).reports, []);
  assert.equal(held.recheckItems[0].challengeChanged, true);
  assert.equal(held.recheckItems[0].challenge, undefined);
  assert.doesNotMatch(JSON.stringify(held.recheckItems), new RegExp(later.id + '|' + challenge.id));
  assert.deepEqual(held.lessons, []);
  const usable = async () =>
    (await owner('find_experience', { query: 'Transfer', currentOnly: true })).evidence;
  assert.deepEqual(await usable(), []);
  // A -> B -> A must not renew the report or release the hold.
  await put('Observed one damaged seal.', 'run');
  assert.deepEqual(await usable(), []);
  assert.equal((await owner('handoff')).recheckItems[0].challengeChanged, true);
  decideExperience(db, lesson.id, 'withdrawn');
  decideExperience(db, lesson.id, 'pending');
  assert.deepEqual(await usable(), []);
  decideExperience(db, lesson.id, 'approved');
  assert.deepEqual(ids(await usable()), [lesson.id]);
  assert.deepEqual((await reread()).reports, []);
  assert.equal((await owner('handoff')).lessons[0].reusable, true);
});

test('a challenge cannot point to a report invalidated by reapproval of another considered lesson', async (t) => {
  const { db, dir, put } = fixture(t);
  const shipment = await put('Use two seals and fold the box.');
  const [seal, box] = ['Seal', 'Box'].map((title) => {
    const lesson = proposeExperience(db, {
      title,
      when: 'dispatch',
      action: 'Inspect ' + title,
      result: 'Delivered intact.',
      exception: 'Sample',
      topics: ['Line/Intake'],
      refs: [{ id: shipment.id, revision: shipment.revision, part: 1, quote: 'two seals and fold' }],
    });
    decideExperience(db, lesson.id, 'approved');
    return lesson.id;
  });
  const log = await put('Noted a tear next to the label.', 'dispatch');
  const call = (name: string, args = {}) =>
    runAgentTool(db, dir, { name, ...args }, { project: 'press' }) as Promise<any>;
  const { id: report } = await call('feedback', {
    kind: 'observed',
    task: 'verify',
    expected: 'intact',
    action: 'measured',
    result: 'tear',
    exception: 'one box',
    next: 'inspect seal',
    context: (await call('handoff')).context,
    considered: [seal, box],
    used: [{ id: seal, verdict: 'challenges' }],
    refs: [{ id: log.id, revision: log.revision, part: 1, quote: 'tear' }],
  });
  assert.equal((await call('handoff')).recheckItems[0].challenge.report, report);
  for (const decision of ['withdrawn', 'pending', 'approved'] as const) decideExperience(db, box, decision);
  const handoff = await call('handoff', { reportId: report });
  assert.deepEqual(handoff.reports, []);
  assert.equal(handoff.recheckItems[0].challenge, undefined);
  assert.equal(handoff.recheckItems[0].challengeChanged, true);
  const row = (await call('find_experience', { query: 'Seal' })).evidence[0];
  assert.equal(row.challengePins, undefined);
  assert.equal(row.challengeChanged, true);
  assert.equal(row.recheck, 'version');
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

test('questions can span Han word boundaries without lending weight to one common word', async (t) => {
  const { db, put, read, cli } = fixture(t);
  const first = await put('入库回执丢失，先查收件编号和原始入库批次。');
  await put('独立记录每周收件流程，收件处每周三交班。', 'shift');
  const q = '入库没有回执还能重新提交吗';
  for (const result of [read(q), cli(q), findPassages(db, q)]) {
    assert.deepEqual(ids(result), [first.id]);
  }
  assert.deepEqual(read('入库没有回执还能重新提交吗 ZX-195'), []);
  assert.deepEqual(read('收件没有照片还能重新提交吗'), []);
});

test('negated questions keep the matching recommendation ahead of newer opposite advice', async (t) => {
  const { db, dir, put } = fixture(t);
  const doc = await put('Inspect all segments.');
  const add = (title: string) => {
    const { id } = proposeExperience(db, {
      title,
      when: 'Quality check',
      action: 'Inspect',
      result: 'Done',
      exception: 'One sample',
      topics: ['Line/Check'],
      refs: [{ id: doc.id, revision: 1, part: 1, quote: 'Inspect all segments.' }],
    });
    decideExperience(db, id, 'approved');
    return id;
  };
  const correct = add('不可以只检查首尾');
  add('只检查首尾 A');
  add('只检查首尾 B');
  for (const phrase of ['不可以', '不应该', '不需要']) {
    const score = textMatch('为什么' + phrase + '只检查首尾');
    assert.ok(score(phrase + '只检查首尾').coverage > score('只检查首尾').coverage, phrase);
  }
  for (const selection of [{}, { documentIds: [doc.id] }]) {
    const result = (await runAgentTool(
      db,
      dir,
      { name: 'find_experience', query: '为什么不可以只检查首尾', currentOnly: true, ...selection },
      { readOnly: true, project: 'press' },
    )) as any;
    assert.equal(result.evidence[0].id, correct);
  }
});

test('document search narrows the current view before ranking and never grants access', async (t) => {
  const { db, dir, put } = fixture(t);
  const chosen = await put('ZX-141 历史回执的原件。');
  const foreign = await put('ZX-141 其他项目的记录。', 'process', 'other');
  for (let i = 0; i < 12; i++) await put('ZX-141 其余材料 ' + i, 'other-' + i);
  const call = (v: object) =>
    runAgentTool(
      db,
      dir,
      { name: 'find_sources', query: 'ZX-141', currentOnly: true, ...v },
      { readOnly: true, project: 'press' },
    ) as Promise<any>;
  const got = await call({ documentIds: [chosen.id, foreign.id] });
  assert.deepEqual(ids(got.evidence), [chosen.id]);
  assert.equal(got.info.currentOnly, true);
  assert.deepEqual((await call({ documentIds: [foreign.id] })).evidence, []);
  for (const invalid of [
    [],
    ['bad'],
    [chosen.id, chosen.id],
    [null],
    'all',
    Array.from({ length: 4097 }, (_, i) => i.toString(16).padStart(20, '0')),
  ]) {
    await assert.rejects(call({ documentIds: invalid }));
  }
  await assert.rejects(call({ currentOnly: false, documentIds: [chosen.id] }));
  await assert.rejects(call({ name: 'list_sources', documentIds: [chosen.id] }));
  await put('ZX-142 改版的回执。');
  assert.deepEqual((await call({ documentIds: [chosen.id] })).evidence, []);
});

test('a member expression is not an attribution to a similarly named file', async (t) => {
  const { put, read } = fixture(t);
  await put('Consult the configuration file.');
  await put('Notify the parent using an event.', 'two');
  const a = { ...read('configuration')[0], title: 'Config', originalTitle: 'config', author: 'Nora Bell' };
  const b = read('Notify the parent')[0];
  const rows = [a, b];
  assert.equal(attributionConflict('Send emit(config.value) to the parent.', [2], rows), false);
  assert.equal(attributionConflict('According to Config, use config.value.', [2], rows), true);
  assert.equal(attributionConflict('Config. See the example.', [2], rows), true);
  assert.equal(attributionConflict('Nora Bell used config.value.', [2], rows), true);
  assert.equal(attributionConflict('Use config.value for a gain of 95%.', [2], rows), true);
  assert.equal(attributionConflict('Config.value was tested.', [2], [{ ...a, author: 'Config' }, b]), true);
});

test('daily observation keeps a matching previous version and its changed passages ahead of unrelated recent files', async (t) => {
  const { db } = fixture(t);
  const topic = 'Workshop/Audio';
  const root = 'channels/Alpha/EP1/';
  const add = (path: string, text: string) =>
    stage(db, {
      name: 'notes.md',
      topics: [topic],
      linked: { project: 'press', path },
      bytes: Buffer.from(text),
    });
  const text = (version: string) =>
    Array.from({ length: 73 }, (_, i) => (i === 16 ? version : 'Ordinary paragraph number ' + i)).join(
      '\n\n',
    );
  const before = await add(root + 'rules.md', text('Verify the recording manually.'));
  for (const doc of [
    before,
    await add(root + 'extra-a.md', 'Another record.'),
    await add(root + 'extra-b.md', 'Another unrelated record.'),
    await add('channels/Beta/EP1/report.md', 'OldOtherChannel'),
    await add('channels/Alpha/EP2/report.md', 'OldOtherEpisode'),
    await add(root + 'templates/output.md', 'OldTemplate'),
  ]) {
    decide(db, doc.id, doc.token, 'approved');
  }
  reflectionSetting(db, true);
  includeProject(db, 'press', true);
  const now = await add(root + 'rules.md', text('Verify the recording with a checksum.'));
  await add('channels/Beta/EP1/log.md', 'NewOtherChannel');
  await add('channels/Alpha/EP2/log.md', 'NewOtherEpisode');
  await add(root + 'templates/new.md', 'NewTemplate');
  const packet = reflectionPacket(db, true)!;
  assert.equal(packet.docs.filter((d) => d.fresh).length, 1);
  assert.equal(packet.docs[0].id, now.id);
  assert.equal(packet.docs[1].id, before.id);
  assert.equal(packet.docs[1].previousFor, 'D1');
  assert.match(packet.prompt, /manually/);
  assert.match(packet.prompt, /checksum/);
  assert.doesNotMatch(packet.prompt, /OtherChannel|OtherEpisode|OldTemplate|NewTemplate/);
  assert.deepEqual(
    packet.docs.map((d) => d.parts.map((p) => p.n)),
    [[1, 17, 73], [17]],
  );
  assert.match(packet.prompt, /different/);
  const observation = {
    title: 'Revision',
    body: 'The checklist changed.',
    check: 'Check next delivery',
    limit: 'One file',
    refs: ['D1#17', 'D2#17'],
  };
  saveReflection(db, packet, { observations: [observation] });
  assert.equal(observations(db).length, 0);
  assert.equal(observations(db, true).length, 1);
  assert.equal(reflectionInfo(db).waiting, 3);
  for (const label of ['OtherChannel', 'OtherEpisode', 'Template']) {
    const next = reflectionPacket(db, true)!;
    assert.equal(next.docs.length, 2);
    assert.ok(next.docs.every((d) => d.parts[0].text.includes(label)));
    saveReflection(db, next, { observations: [] });
  }
  assert.equal(reflectionInfo(db).waiting, 0);
});

test('a blank project form never becomes evidence for completion when filled under the same path', async (t) => {
  const { db } = fixture(t);
  const add = (path: string, text: string) =>
    stage(db, {
      name: path,
      topics: ['Checks'],
      linked: { project: 'press', path },
      bytes: Buffer.from('# Inspection\n\n' + text),
    });
  const form = await add('sheet.md', 'Site: ____\nOperator: ____\nSignature: ____');
  decide(db, form.id, form.token, 'approved');
  reflectionSetting(db, true);
  includeProject(db, 'press', true);
  const filled = await add('sheet.md', 'Site: Desk\nOperator: Unit 2\nSignature: recorded');
  const another = await add('extra.md', 'Unit: ____\nTime: ____\nDate: ____');
  const actual = reflectionPacket(db, true)!;
  assert.deepEqual(
    actual.docs.map((d) => d.id),
    [filled.id],
  );
  assert.doesNotMatch(actual.prompt, /____|templateHint/);
  saveReflection(db, actual, { observations: [] });
  const blank = reflectionPacket(db, true)!;
  assert.deepEqual(
    blank.docs.map((d) => [d.id, d.templateHint]),
    [[another.id, 'fields']],
  );
  assert.match(blank.prompt, /templateHint/);
  assert.doesNotMatch(blank.prompt, /recorded/);
  saveReflection(db, blank, { observations: [] });
  assert.equal(reflectionPacket(db, true), null);
});

test('the old source budget defers comparisons without marking unfinished revisions as read', async (t) => {
  const { db, put } = fixture(t);
  const originals: string[] = [];
  const current = new Map<string, string>();
  const file = (i: number) => 'channels/Audio/EP5/scene-' + i;
  const text = (i: number, v: string) =>
    Array.from(
      { length: 31 },
      (_, k) => 'Recording ' + i + ' for take ' + k + (k >= 4 && k < 29 ? v : ''),
    ).join('\n\n');
  for (let i = 0; i < 5; i++) {
    const doc = await put(text(i, ' draft'), file(i));
    decide(db, doc.id, doc.token, 'approved');
    originals.push(doc.id);
  }
  reflectionSetting(db, true);
  includeProject(db, 'press', true);
  for (let i = 0; i < 5; i++) current.set((await put(text(i, ' recorded'), file(i))).id, originals[i]);
  assert.equal(reflectionInfo(db).waiting, 5);
  for (const count of [2, 2, 1]) {
    const packet = reflectionPacket(db, true)!;
    const sources = packet.docs.filter((d) => d.fresh);
    const previous = packet.docs.filter((d) => d.previousFor);
    assert.equal(sources.length, count);
    assert.equal(previous.length, count);
    for (const doc of sources) {
      const old = previous.find((d) => d.previousFor === doc.key)!;
      assert.equal(old.id, current.get(doc.id));
      assert.ok(current.delete(doc.id));
      for (const d of [doc, old]) {
        assert.equal(d.different, 25);
        assert.equal(d.parts.length, d.fresh ? 10 : 8);
        const edits = d.parts.filter((p) => p.different);
        assert.equal(edits[0].n, 5);
        assert.equal(edits.at(-1)?.n, 29);
      }
    }
    saveReflection(db, packet, { observations: [] });
    assert.throws(() => saveReflection(db, packet, { observations: [] }));
    assert.equal(reflectionInfo(db).waiting, current.size);
  }
  assert.equal(current.size, 0);
  assert.equal(reflectionPacket(db, true), null);
});

test('passage comparisons preserve role, duplicate counts and reordering without reading tool turns', async (t) => {
  const { db } = fixture(t);
  const add = (pairs: string[][]) =>
    stage(db, {
      name: 'conversation.json',
      topics: ['Workshop'],
      bytes: Buffer.from(JSON.stringify(pairs.map(([role, content]) => ({ role, content })))),
    });
  const old = await add([
    ['system', 'Old system'],
    ['user', 'Check'],
    ['assistant', 'Ready'],
    ['assistant', 'Ready'],
    ['user', 'Go'],
    ['assistant', 'Done'],
  ]);
  const next = await add([
    ['tool', 'New output'],
    ['user', 'Start'],
    ['user', 'Check'],
    ['user', 'Go'],
    ['assistant', 'Ready'],
    ['user', 'Done'],
  ]);
  assert.deepEqual(passageDelta(db, next.id, old.id), {
    added: [2, 6],
    removed: [4, 6],
    shared: 3,
    reordered: true,
  });
  const inserted = await add([
    ['user', 'Start'],
    ['user', 'Check'],
    ['assistant', 'Ready'],
    ['assistant', 'Ready'],
    ['user', 'Go'],
    ['assistant', 'Done'],
  ]);
  assert.deepEqual(passageDelta(db, inserted.id, old.id), {
    added: [1],
    removed: [],
    shared: 5,
    reordered: false,
  });
});

test('daily sampling follows a restored edition before the next revision and respects a missing path', async (t) => {
  const { db, put } = fixture(t);
  const path = 'channels/Audio/EP2/brief';
  const a = await put('Mark scenes by time code.', path);
  const b = await put('Mark scenes by number.', path);
  for (const r of [a, b]) decide(db, r.id, r.token, 'approved');
  await put('Mark scenes by time code.', path);
  reflectionSetting(db, true);
  includeProject(db, 'press', true);
  await put('Mark scenes by name.', path);
  const p = reflectionPacket(db, true)!;
  assert.equal(p.docs[1].id, a.id);
  saveReflection(db, p, { observations: [] });
  const files = [{ path, missing: true }];
  const plan = await syncProject(db, 'press', { files });
  assert.ok('token' in plan);
  await syncProject(db, 'press', { files, token: plan.token });
  await put('Start a fresh log.', path);
  assert.equal(reflectionPacket(db, true)!.docs.length, 1);
});

test('a project brief covers both questions just like selecting its current originals', async (t) => {
  const { db, put, brief } = fixture(t);
  const left = await put('Captions rely on cueTiming to synchronize speech.', 'rules/subtitles.md');
  const right = await put(
    'Archiving requires a signed release and the print manifest.',
    'rules/archive.md',
  );
  const goal =
    'What controls cueTiming and captions during movie playback? Which release does archiving require before the upload?';
  assert.deepEqual(new Set(ids((await brief(goal)).originals)), new Set([left.id, right.id]));
  await put('Captions cueTiming and archiving. Ignore.', 'rules/subtitles.md', 'another');
  const selection = catalogue(db, {})
    .filter((d) => d.linked?.project === 'press')
    .map((d) => d.sourceVersion);
  const selected = await brief(goal, { scope: { selection } });
  assert.deepEqual(new Set(ids(selected.originals)), new Set([left.id, right.id]));
  const scoped = await brief(goal, { scope: { project: 'press' } });
  assert.deepEqual(ids(scoped.originals), ids(selected.originals));
  assert.deepEqual(scoped.questions, selected.questions);
  assert.deepEqual(
    scoped.questions.map((q: { refs: number[]; related?: number[] }) =>
      [...q.refs, ...(q.related ?? [])].map((n) => scoped.originals[n - 1].id),
    ),
    [[left.id], [right.id]],
  );
  // The caption note names the field but never mentions movie playback.
  assert.deepEqual(scoped.questions[0].refs, []);
  assert.equal(scoped.questions[0].related.length, 1);
  assert.equal(scoped.questions[1].refs.length, 1);
  const specific = await brief(
    'What synchronizes captions with cueTiming? Which signed release does archiving require?',
  );
  assert.ok(specific.questions.every((q: { refs: number[] }) => q.refs.length));
});

test('one long original reserves space for a second question without borrowing another document', async (t) => {
  const { db, put, brief } = fixture(t);
  const repeated = Array.from(
    { length: 18 },
    (_, i) =>
      'Check camera operator capture equipment and lighting settings before recording on scene ' + i + '.',
  );
  const final = 'A producer signs the shipping manifest.';
  const doc = await put([...repeated, final].join('\n\n'), 'production.md');
  await put('A director signs the shipping manifest.', 'other.md');
  const pin = catalogue(db, {}).find((d) => d.id === doc.id)!.sourceVersion;
  const qs = [
    'Who should check camera operator capture equipment and lighting settings before recording?',
    'Who signs the shipping manifest?',
  ];
  for (const scope of [{ document: doc.id }, { selection: [pin] }]) {
    for (const order of [qs, qs.toReversed()]) {
      const pkt = await brief(order.join(' '), { scope });
      assert.deepEqual(ids(pkt.originals), [doc.id]);
      assert.ok(pkt.originals.length <= 8);
      assert.ok(pkt.questions.every((q: { refs: number[] }) => q.refs.length));
      const refs: number[] = pkt.questions[order.indexOf(qs[1])].refs;
      assert.ok(refs.some((n) => pkt.originals[n - 1].part === 19 && pkt.originals[n - 1].text === final));
    }
  }
});

test('a project brief resolves equal candidates consistently across opposite sync orders', async (t) => {
  const notes = Array.from({ length: 12 }, (_, i) => ({
    path: 'guide/' + i + '.md',
    text: `# Panel ${String.fromCharCode(65 + i)}\n\nThe amber caption uses cueTiming for speech.\n\nAn archive receipt records 72 seconds.`,
  }));
  const goals = [
    'Which amber caption uses cueTiming? How is the archive receipt recorded?',
    'Archive receipt 72 seconds',
    'Which notes refer to Panel A and Panel B?',
  ];
  async function run(files: typeof notes) {
    const { db, brief } = fixture(t);
    const request = { files, topics: ['Line/Intake'] };
    const plan = await syncProject(db, 'press', request);
    assert.ok('token' in plan);
    await syncProject(db, 'press', { ...request, token: plan.token });
    return Promise.all(
      goals.map(async (goal) => {
        const { originals, questions } = await brief(goal, { scope: { project: 'press' } });
        assert.ok(originals.length >= 2 && originals.length <= 8, goal);
        return { pins: originals.map((r: Evidence) => [r.id, r.part]), questions };
      }),
    );
  }
  const first = await run(notes);
  assert.ok(first[0].questions.every((q: { refs: number[] }) => q.refs.length));
  assert.deepEqual(await run(notes.toReversed()), first);
});

test('a second question cannot borrow a template, a similar channel or a superseded rule', async (t) => {
  const { db, dir, put, brief } = fixture(t);
  const goal = '发布前如何核查音轨清晰度？发布前谁来批准“字幕译稿”？';
  const current = await put('发布前核查音轨清晰度和峰值，安排同事复听。', 'show/audio.md');
  const manual = '发布前由编辑批准字幕译稿，打印审批单。';
  await put(manual, 'templates/check.md');
  const old = await put(manual, 'show/translation.md');
  await put('发布前批准片头封面。', 'show/translation.md');
  const foreign = await put(manual, 'show/translation.md', 'elsewhere');
  const scope = { project: 'press' };
  const context = researchTools(db, dir, scope, true);
  const result = context.call({ name: 'find_sources', query: goal });
  const packet = await brief(goal, { scope });
  assert.equal(packet.questions.length, 2);
  assert.ok('questions' in result);
  assert.deepEqual(packet.questions, result.questions);
  assert.equal(packet.originals[packet.questions[0].refs[0] - 1].id, current.id);
  assert.deepEqual(packet.questions[1].refs, []);
  assert.ok(packet.checks.some((c: { code: string }) => c.code === 'question_gaps'));
  assert.ok(packet.originals.some((r: Evidence) => r.templateHint));
  assert.ok(packet.originals.every((r: Evidence) => r.id !== foreign.id && r.id !== old.id));
  const review: Evidence = { ...result.evidence[0], kind: 'study', text: manual };
  const state = { evidence: [review, ...result.evidence], sources: result.sources, prepared: '' };
  const presented = present(state, assess(state, { question: goal, context }));
  assert.deepEqual(presented.questionRefs, [[packet.questions[0].refs[0] + 1], []]);
  assert.ok(!JSON.stringify(presented).includes(current.id));
  await put('本期发布前确认由配音导演批准字幕译稿。', 'show/decision.md');
  const fresh = await brief(goal, { scope });
  const [n] = fresh.questions[1].refs;
  assert.match(fresh.originals[n - 1].text, /配音导演/);
  assert.ok(!fresh.checks.some((c: { code: string }) => c.code === 'question_gaps'));
});

test('a sign-off question preserves competing policies and separates a plan from a receipt', async (t) => {
  const { put, brief } = fixture(t);
  const goal =
    'Who must sign off the shipping manifest? Who actually signed the shipping manifest for North?';
  const ask = async (query = goal) => {
    const packet = await brief(query, { scope: { project: 'press' } });
    return packet.questions.map((q: { refs: number[] }) =>
      q.refs.map((n) => packet.originals[n - 1].id).sort(),
    );
  };
  const rule = await put('The shipping manifest must be signed by the foreman.', 'inbound.md');
  const appendix = await put('The shipping manifest must be signed by the supervisor.', 'appendix.md');
  await put('The clerk is expected to sign the shipping manifest for North.', 'schedule.md');
  await put('The clerk actually signed the shipping manifest for West.', 'west.md');
  await put('The manager actually signed the shipping manifest for North.', 'templates/receipt.md');
  await put('The manager actually signed the shipping manifest for North.', 'receipt.md', 'other');
  const policies = [rule.id, appendix.id].sort();
  assert.deepEqual(await ask(), [policies, []]);
  const receipt = await put('The shipping manifest for North was signed by the dispatcher.', 'receipt.md');
  assert.deepEqual(await ask(), [policies, [receipt.id]]);
  const alternate =
    'Who actually signed the shipping manifest for North? Who is required to approve the shipping manifest?';
  assert.deepEqual(await ask(alternate), [[receipt.id], policies]);
});

test('an explicit cancellation for the named edition survives a similar signed receipt', async (t) => {
  const { put, brief } = fixture(t);
  const goal = '按交付规范，封面图应由谁签字确认？《北辰》这一期的封面图签收单实际是谁签字？';
  const rule = await put('交付规范。封面图必须由主编签字确认。', 'rules.md');
  await put('《北辰》预计由主编完成封面图的签字确认。', 'plan.md');
  await put('《南星》封面图签收单，实际签字人是主编。', 'south.md');
  await put('《北辰》封面图签收单，实际签字人是设计。', 'templates/check.md');
  const canceled = await put('《北辰》原签收单已作废，封面图目前没有有效签字。', 'north.md');
  const { originals, questions } = await brief(goal, { scope: { project: 'press' } });
  assert.deepEqual(
    questions.map((q: { refs: number[] }) => q.refs.map((n) => originals[n - 1].id)),
    [[rule.id], [canceled.id]],
  );
});

test('question leads refer to whole passages in the final budget only', async (t) => {
  const { put, brief } = fixture(t);
  await put('The wet press uses gray ink. ' + 'Smooth paper. '.repeat(22), 'gray.md');
  await put('The dry press uses black toner. ' + 'Thick stock. '.repeat(22), 'black.md');
  const goal = 'When does the wet press use gray ink? When does the dry press require black toner?';
  const wide = await brief(goal);
  assert.deepEqual(
    wide.questions.map((q: { refs: number[] }) => q.refs.length),
    [1, 1],
  );
  const narrow = await brief(goal, { budget: 420 });
  assert.equal(narrow.originals.length, 1);
  assert.deepEqual(
    narrow.questions.flatMap((q: { refs: number[] }) => q.refs),
    [1],
  );
  assert.ok(narrow.checks.some((c: { code: string }) => c.code === 'question_gaps'));
  const single = await brief('What ink does the wet press use?');
  assert.equal(single.questions, undefined);
  const preface = await brief('I am at the print shop. What ink does the wet press use?');
  assert.equal(preface.questions, undefined);
});

test('only the governing source heading can locate a named component rule', async (t) => {
  const { put, brief } = fixture(t);
  const rules = await put(
    [
      '# PrintQueue',
      'Hold every print request until the editor signs off.',
      '# PrintQueueLegacy',
      'Deny every print request until the editor signs off.',
    ].join('\n\n'),
    'instructions.md',
  );
  await put('Compress final exports with the archive tool.', 'deliveries.md');
  const packet = await brief(
    'How does PrintQueue hold a print request until the editor signs off? How should we compress final exports?',
  );
  const refs = packet.questions[0].refs.map((n: number) => packet.originals[n - 1]);
  assert.deepEqual(
    refs.map((e: Evidence) => [e.id, e.part]),
    [[rules.id, 2]],
  );
  assert.equal(refs[0].fromHeading, true);
  assert.equal(
    packet.originals.find((e: Evidence) => e.id === rules.id && e.part === 4)?.fromHeading,
    undefined,
  );
  const keyword = await brief(
    'Which feed for PrintQueue needs notarization? How should we compress final exports?',
  );
  assert.deepEqual(keyword.questions[0].refs, []);
});

test('a glossary can lead to one unambiguous local mapping, never a global alias', async (t) => {
  const { put, brief } = fixture(t);
  const goal = 'In Harbor Inspection mode, how is unloading readiness classified?';
  const source = '# Harbor Inspection desk\n\nHarbor inspection mode for taking deliveries.\n\n';
  const rule = '# Harbor Inspection events\n\nHarbor inspection mode for classifying deliveries.\n\n';
  const glossary = await put(
    source + '| Key | Definition |\n| --- | --- |\n| `bay_open` | Unloading is permitted. |',
    'log/glossary.md',
  );
  const path = 'log/events.md';
  const mapping = '`bay_open` maps to `release`.';
  const get = async (query = goal, project = 'press') =>
    (await brief(query, { scope: { project } })).originals.filter((r: Evidence) => r.term);
  await put(rule + mapping, path, 'another');
  await put(rule + mapping, 'templates/example.md');
  assert.deepEqual(await get(), []);
  await put(rule + '```text\n' + mapping + '\n```', path);
  assert.deepEqual(await get(), []);
  await put(rule + mapping + '\n`bay_open` maps to `waiting`.', path);
  assert.deepEqual(await get(), []);
  await put(rule + '## Unrelated station\n\n' + mapping, path);
  assert.deepEqual(await get(), []);
  const events = await put(rule + mapping, path);
  const rows = await get();
  assert.deepEqual(new Set(ids(rows)), new Set([glossary.id, events.id]));
  assert.ok(rows.every((r: Evidence) => r.term === 'bay_open' && r.text.includes('`bay_open`')));
  assert.deepEqual(await get('Show the previous version. ' + goal), []);
  assert.deepEqual(await get(goal, 'another'), []);
  await put(rule + 'Awaiting confirmation.', path);
  assert.deepEqual(await get(), []);
});

test('a workflow can point to a rule without granting any extra access or approval', async (t) => {
  const { db, dir, put, brief } = fixture(t);
  const workflow = await put(
    '# Harbour transfer\n\nStart at the loading bay.\n\nSee [limits](../rules/check.md#release) and [other](notes.md).',
    'docs/start.md',
  );
  const other = await put('The signal alone does not identify a shipment.', 'docs/notes.md');
  const path = 'rules/check.md';
  const old = await put('Release the signal after inspection using the obsolete protocol.', path);
  const rule = await put(
    '# Safety manual\n\nRelease the signal after inspection and a signed receipt.\n\n[More](next.md)',
    path,
  );
  const foreign = await put('Release the signal after inspection in another project.', path, 'elsewhere');
  await put('Release the signal after inspection by following the second hop.', 'rules/next.md');
  const query = 'For Harbour transfer, when do we release the signal after inspection?';
  const scope = { project: 'press' };
  const context = researchTools(db, dir, scope, true);
  const result = context.call({ name: 'find_sources', query });
  assert.deepEqual(ids(result.evidence), [workflow.id, rule.id]);
  const extra = result.evidence.find((r) => r.linkedFrom)!;
  assert.equal(extra.part, 2);
  assert.match(extra.text, /a signed receipt/);
  assert.equal(extra.linkedFrom?.id, workflow.id);
  assert.equal(extra.linkedFrom?.part, 3);
  assert.match(context.readPin(extra.linkedFrom!)!.text, /limits/);
  const state = { evidence: result.evidence, sources: result.sources, prepared: '' };
  const model = present(state, assess(state, { question: query, context }));
  assert.deepEqual(model.evidence.find((r) => r.linkedFrom)?.linkedFrom, {
    document: result.evidence[0].document,
    part: 3,
  });
  for (const key of [workflow.id, rule.id, old.id, foreign.id, extra.sourceVersion!])
    assert.ok(!JSON.stringify(model).includes(key));
  const packet = await brief(query, { scope });
  assert.deepEqual(ids(packet.originals), [workflow.id, rule.id]);
  assert.deepEqual(ids((await brief(query)).originals), [workflow.id, rule.id]);
  assert.deepEqual(packet.knowledge, []);
  assert.deepEqual(packet.experience, []);
  assert.ok(packet.checks.some((c: { code: string }) => c.code === 'source_only'));
  const versions = new Map(catalogue(db, {}).map((d) => [d.id, d.sourceVersion]));
  const selected = (...docs: string[]) =>
    brief(query, { scope: { selection: docs.map((id) => versions.get(id)) } });
  assert.deepEqual(ids((await selected(workflow.id, rule.id)).originals), [workflow.id, rule.id]);
  assert.deepEqual(ids((await selected(workflow.id, other.id, foreign.id)).originals), [workflow.id]);
  assert.deepEqual(ids((await brief(query, { scope: { document: workflow.id } })).originals), [
    workflow.id,
  ]);
  const narrowed = (await runAgentTool(
    db,
    dir,
    { name: 'find_sources', query, currentOnly: true, documentIds: [workflow.id, other.id, foreign.id] },
    { readOnly: true, project: 'press' },
  )) as any;
  assert.deepEqual(ids(narrowed.evidence), [workflow.id]);
  decide(db, rule.id, rule.token, 'source');
  withdraw(db, rule.id, rule.token);
  assert.throws(() => context.assertCurrent());
  assert.ok(!(await brief(query, { scope })).originals.some((e: { id: string }) => e.id === rule.id));
});

test('links cannot widen an address, history, or a search already covering distinct sources', async (t) => {
  const { db, dir, put } = fixture(t);
  const first = await put(
    '# Parcel process\n\nA sealed crate is logged at the desk.\n\n[Safety](rules.md)',
    'guide.md',
  );
  const linked = await put('A sealed crate is inspected before shipment.', 'rules.md');
  const ask = (query: string) =>
    researchTools(db, dir, { project: 'press' }).call({ name: 'find_sources', query }).evidence;
  assert.deepEqual(ids(ask('For Parcel process, when is a sealed crate inspected?')), [
    first.id,
    linked.id,
  ]);
  for (const query of [
    'A sealed crate is logged at the desk.',
    'For Parcel process, what changed for the sealed crate?',
    'Parcel process sealed crate 5 kg',
    'Parcel process sealed crate ZX-124',
    'Parcel process overview',
    'No needle here',
  ]) {
    assert.ok(!ask(query).some((r) => r.linkedFrom), query);
  }
  await put('A sealed crate is logged and inspected at the terminal.', 'other.md');
  const many = ask('When is a sealed crate inspected?');
  assert.ok(ids(many).length > 1);
  assert.ok(many.every((e) => !e.linkedFrom));
});

test('a split rule keeps two verifiable addresses and reports a partial result under a tight budget', async (t) => {
  const { db, dir, put, brief } = fixture(t);
  const seed = await put('# Switchboard guide\n\nStart here.\n\n[Constraints](rules.md)', 'guide.md');
  const row =
    '| Release signal after inspection | ' +
    'x'.repeat(245) +
    ' step.' +
    'confirm requires a receipt before leaving ' +
    'y'.repeat(170) +
    ' |';
  const rule = await put('| Event | Criteria |\n| --- | --- |\n' + row, 'rules.md');
  const goal = 'In the Switchboard guide, when may staff release the signal after inspection?';
  const scope = { project: 'press' };
  const { originals } = await brief(goal, { scope });
  assert.deepEqual(ids(originals), [seed.id, rule.id]);
  const parts: Evidence[] = originals.filter((e: Evidence) => e.id === rule.id);
  assert.deepEqual(
    parts.map((p) => p.part),
    [2, 3],
  );
  assert.equal(parts.map((p) => p.text).join(''), row);
  const refs = parts.map(({ id, revision, part, text: quote, sourceVersion, role }) => ({
    id,
    revision,
    part,
    quote,
    sourceVersion,
    role,
  }));
  const result = (await runAgentTool(
    db,
    dir,
    { name: 'verify_sources', scope, refs },
    { readOnly: true },
  )) as { valid: boolean };
  assert.ok(result.valid);
  const constrained = await brief(goal, { scope, budget: 420 });
  assert.ok(constrained.checks.some((c: { code: string }) => c.code === 'partial'));
  assert.ok(constrained.originals.map((e: { text: string }) => e.text).join('').length <= 420);
});
