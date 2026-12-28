import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { archiveReading, openVault, stage, decide, withdraw, project } from '../src/storage.ts';
import { experiments, previewExperiments, appendExperiments } from '../src/experiments.ts';
import { resolveStrategy, strategyShelf, strategyStatus } from '../src/strategies.ts';
import { reviewDesk } from '../src/review-desk.ts';
import { invokeLibraryTool } from '../src/agent-tools.ts';
import { bookmark, bookmarks, collections } from '../src/collection.ts';
import { experimentFrontier } from '../src/experiment-frontier.ts';

const study = 'tutor';
const draft = {
  id: 'week-1',
  version: '1',
  title: '复习时间',
  rule: '复习前做检索练习',
  conditions: '仅独立练习',
  stop: '未完成例题',
  experiments: ['a'],
};
const grant = {
  agent: 'local-1',
  purpose: 'replay',
  expires: new Date(Date.now() + 86400_000).toISOString(),
};
async function setup(t: TestContext, source = true) {
  const dir = mkdtempSync(join(tmpdir(), 'strategy-vault-'));
  const db = openVault(dir, true);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const owner = reviewDesk(db, dir);
  const linked = { project: study, path: 'records/quiz.txt' };
  const doc = await stage(db, {
    name: 'quiz.txt',
    bytes: Buffer.from('第二次作答，十道题答对八道。'),
    linked,
  });
  if (source) decide(db, doc.id, doc.token, 'source');
  const evidence = [{ item: doc.id, sha: doc.sha, path: linked.path }];
  const add = (data: Record<string, unknown>) => {
    const record = {
      stage: '复验',
      branch: '计时',
      status: 'completed',
      result: '答对八题',
      conclusion: '暂适用',
      title: '课后测验',
      question: '练习有用吗',
      evidence,
      ...data,
    };
    const input = { schema: 'library.experiments.v1', project: study, records: [record] };
    return appendExperiments(db, input, previewExperiments(db, input).token);
  };
  add({ id: 'a' });
  const shelf = () => strategyShelf(db, study);
  const current = (id = draft.id) => shelf().records.find((v) => v.id === id)!;
  const proposal = (d: unknown = draft) => preview('propose', { draft: d });
  const preview = (action: string, extra: Record<string, unknown> = {}, id = draft.id) => {
    const c = current(id);
    const args = action === 'propose' ? {} : { id, token: c.token, revision: c.revision, status: c.status };
    return (
      owner('review-preview', { type: 'strategy', project: study, ...args, action, ...extra }) as {
        ticket: string;
      }
    ).ticket;
  };
  const confirm = (ticket: string, feedback = '核对原件、复核结论、用途与停用条件') =>
    owner('review-confirm', { ticket, feedback }) as { secret: string; grantId: string };
  const review = (id = 'a', action = 'approve') => {
    const { token, review: status, revision } = experiments(db, study, { id }).records[0];
    confirm(
      (
        owner('review-preview', {
          type: 'experiment',
          project: study,
          id,
          action,
          revision,
          status,
          token,
        }) as { ticket: string }
      ).ticket,
    );
  };
  const issue = (id = draft.id) => {
    const { secret, grantId } = confirm(preview('grant', { grant }, id));
    return {
      project: study,
      id,
      version: current(id).version,
      secret,
      grantId,
      agent: grant.agent,
      purpose: grant.purpose,
    };
  };
  const cli = (cmd: string, input: string) =>
    spawnSync(
      join(project, 'library'),
      ['inspect', cmd, ...(cmd === 'strategies' ? [study] : []), '--json'],
      { input, encoding: 'utf8', env: { ...process.env, LIBRARY_HOME: dir } },
    );
  return { db, dir, doc, preview, proposal, confirm, current, review, issue, add, shelf, cli };
}

test('资料、实验、候选、升格和授权独立，精确到项目、调用者、版本和用途', async (t) => {
  const { db, dir, doc, current, review, proposal, confirm, preview, issue, cli } = await setup(t, false);
  assert.equal(strategyStatus(db, study).versions, 0);
  confirm(proposal());
  assert.deepEqual(current().actions, ['withdraw']);
  assert.throws(() => preview('approve'));
  review();
  assert.equal(current().status,'candidate');
  assert.throws(()=>preview('grant',{grant}));
  decide(db, doc.id, doc.token, 'source');
  assert.throws(() => preview('grant', { grant }));
  review();
  assert.equal(current().status, 'candidate');
  assert.throws(() => confirm(preview('approve'), ''));
  const ticket = preview('approve');
  confirm(ticket);
  assert.throws(() => confirm(ticket));
  assert.equal(current().usable, false);
  assert.equal(strategyStatus(db, study).activeGrants, 0);
  const cap = issue();
  assert.equal(current().usable, true);
  const result = resolveStrategy(db, cap);
  assert.equal(result.execution, false);
  assert.equal(result.rule, draft.rule);
  assert.deepEqual(result.allowed, ['replay']);
  assert.doesNotMatch(JSON.stringify(result), new RegExp(cap.secret));
  assert.doesNotMatch(JSON.stringify(current()), new RegExp(cap.secret));
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT data FROM events').all()), new RegExp(cap.secret));
  for (const other of [
    { agent: 'local-2' },
    { project: 'other' },
    { purpose: 'analysis' },
    { purpose: 'trade' },
    { id: 'b' },
    { version: '2' },
    { secret: undefined },
    { secret: 'f'.repeat(64) },
    { grantId: '' },
    { foo: true },
  ])
    assert.throws(() => resolveStrategy(db, { ...cap, ...other }), /没有适用授权/);
  const list = cli('strategies', '');
  assert.equal(list.status, 0, list.stderr);
  assert.doesNotMatch(list.stdout, new RegExp(draft.rule));
  assert.equal(JSON.parse(list.stdout).activeGrants, 1);
  const access = cli('strategy', JSON.stringify(cap));
  assert.equal(access.status, 0, access.stderr);
  assert.equal(JSON.parse(access.stdout).rule, draft.rule);
  const invalid = cli('strategy', JSON.stringify(cap) + ' typo');
  assert.equal(invalid.status, 1);
  assert.ok(!invalid.stderr.includes(cap.secret));
  assert.throws(() =>
    invokeLibraryTool(db, dir, { name: 'resolve_strategy', args: {}, scope: { project: study } }),
  );
  const other = issue();
  confirm(preview('revoke', { grantId: cap.grantId }));
  assert.throws(() => resolveStrategy(db, cap));
  assert.equal(resolveStrategy(db, other).id, draft.id);
  confirm(preview('withdraw'));
  assert.throws(() => resolveStrategy(db, other));
  assert.equal(current().status, 'withdrawn');
  assert.throws(() => preview('approve'));
});

test('新版必须另审，升格前不影响已授权前版，升格后旧授权不可复活', async (t) => {
  const { db, proposal, review, preview, confirm, issue, current } = await setup(t);
  review();
  confirm(proposal());
  confirm(preview('approve'));
  const old = issue();
  const second = { ...draft, id: 's2', previous: draft.id, version: '2', rule: '先复查已完成例题' };
  assert.throws(() => proposal({ ...second, version: '1' }));
  confirm(proposal(second));
  confirm(proposal({ ...second, id: 's3' }));
  const stale = preview('approve', {}, 's3');
  assert.equal(resolveStrategy(db, old).rule, draft.rule);
  confirm(preview('approve', {}, 's2'));
  assert.equal(current().status, 'replaced');
  assert.throws(() => confirm(stale));
  assert.throws(() => preview('approve', {}, 's3'));
  assert.throws(() => resolveStrategy(db, old));
  assert.throws(() => resolveStrategy(db, { ...old, id: 's2', version: '2' }));
  const cap = issue('s2');
  assert.equal(resolveStrategy(db, cap).rule, second.rule);
  confirm(preview('withdraw', {}, 's2'));
  assert.throws(() => resolveStrategy(db, cap));
  assert.throws(() => resolveStrategy(db, old));
});

test('上游反证、旧预览与撤回导致暂停，实验重审不会复活已有授权', async (t) => {
  const { db, doc, proposal, review, preview, confirm, add, issue, current } = await setup(t);
  add({ id: 'child', parents: ['a'] });
  review();
  review('child');
  confirm(proposal({ ...draft, experiments: ['child'] }));
  confirm(preview('approve'));
  const cap = issue();
  const pending = preview('grant', { grant });
  add({ id: 'negative', contradicts: ['a'], result: '复测未通过' });
  assert.throws(() => confirm(pending));
  assert.equal(current().status, 'suspended');
  assert.throws(() => resolveStrategy(db, cap));
  review();
  review('child');
  assert.throws(() => preview('approve'));
  review('negative', 'invalidate');
  review();
  review('child');
  assert.equal(current().status, 'suspended');
  confirm(preview('approve'));
  assert.throws(() => resolveStrategy(db, cap));
  const newer = issue();
  assert.equal(resolveStrategy(db, newer).version, '1');
  withdraw(db, doc.id, doc.token);
  assert.equal(current().status, 'suspended');
  assert.throws(() => resolveStrategy(db, newer));
});

test('无效授权、过期、私人原文、越权字段以及同编号覆盖均拒绝', async (t) => {
  const { db, proposal, review, preview, confirm, issue } = await setup(t);
  const secret = '个人私阅原件，仅供本人。';
  const m = archiveReading(db, { name: '私阅.txt', bytes: Buffer.from(secret) });
  for (const rule of [m.id, secret]) assert.throws(() => proposal({ ...draft, rule }));
  assert.throws(() => proposal({ ...draft, experiments: [] }));
  assert.throws(() => proposal({ ...draft, experiments: ['other'] }));
  assert.throws(() => proposal({ ...draft, scope: 'all' }));
  confirm(proposal());
  assert.throws(() => proposal());
  review();
  confirm(preview('approve'));
  for (const patch of [
    { agent: '*' },
    { purpose: 'execute' },
    { expires: '2000-01-01T00:00:00Z' },
    { expires: '2099-02-30T00:00:00Z' },
    { expires: 'never' },
  ])
    assert.throws(() => preview('grant', { grant: { ...grant, ...patch } }));
  const cap = issue();
  t.mock.method(Date, 'now', () => Date.parse(grant.expires));
  assert.throws(() => resolveStrategy(db, cap));
  assert.equal(strategyStatus(db, study).activeGrants, 0);
});

test('历史规则或评语事后被设为仅本人阅读时，已发令牌与预览也要重新检查', async (t) => {
  for (const text of [draft.rule, '复核仅用于计时试验']) {
    const { db, proposal, review, preview, confirm, issue, shelf, cli } = await setup(t);
    confirm(proposal());
    review();
    confirm(preview('approve'), '复核仅用于计时试验');
    const cap = issue();
    const ticket = preview('grant', { grant: { ...grant, agent: 'local-2' } });
    assert.equal(resolveStrategy(db, cap).rule, draft.rule);
    archiveReading(db, { name: '新增私阅.txt', bytes: Buffer.from(text) });
    assert.throws(() => resolveStrategy(db, cap));
    assert.throws(() => confirm(ticket));
    assert.throws(shelf);
    const response = cli('strategy', JSON.stringify(cap));
    assert.notEqual(response.status, 0);
    assert.ok(!(response.stdout + response.stderr).includes(text));
    assert.ok(!(response.stdout + response.stderr).includes(cap.secret));
  }
});

test('删除策略即停用授权，恢复为候选。删除实验后从列表与交接移除，仍能约束关联版本', async (t) => {
  const { db, dir, add, review, confirm, preview, current, proposal, issue } = await setup(t);
  const owner = reviewDesk(db, dir);
  const restore = (type: string, id: string) => {
    const row = collections(db).rows.find((c) => c.type === type && c.id === id && c.status === 'trashed')!;
    assert.ok(row);
    const { ticket } = owner('review-preview', {
      type,
      id,
      project: study,
      token: row.token,
      revision: row.revision,
      status: 'trashed',
      action: 'restore',
    }) as { ticket: string };
    owner('review-confirm', { ticket });
    assert.throws(() => owner('review-confirm', { ticket }));
  };
  add({ id: 'b', baseline: 'a', parents: ['a'] });
  review();
  review('b');
  confirm(proposal());
  confirm(preview('approve'));
  const key = issue();
  const pendingGrant = preview('grant', { grant });
  assert.equal(resolveStrategy(db, key).version, '1');
  confirm(preview('trash'), '');
  assert.throws(() => confirm(pendingGrant));
  assert.throws(() => resolveStrategy(db, key));
  assert.equal(strategyShelf(db, study).records.length, 0);
  assert.equal(strategyStatus(db, study).activeGrants, 0);
  assert.ok(!JSON.stringify(collections(db)).includes(key.secret));
  restore('strategy', draft.id);
  assert.equal(current().status, 'candidate');
  confirm(preview('approve'));
  assert.throws(() => resolveStrategy(db, key));
  const granted = issue();
  review('a', 'trash');
  assert.throws(() => resolveStrategy(db, granted));
  assert.equal(current().status, 'suspended');
  assert.throws(() => add({ id: 'new', parents: ['a'] }));
  assert.throws(() => proposal({ ...draft, id: 'temp' }));
  const cut = experiments(db, study);
  assert.equal(cut.projects[0].total, 1);
  assert.equal(cut.records[0].effective, false);
  assert.deepEqual(cut.records[0].parents, []);
  assert.equal(cut.records[0].baseline, '');
  assert.equal(experimentFrontier(study, cut.records).recordCount, 1);
  assert.equal(experiments(db, study, { id: 'a' }).records.length, 0);
  restore('experiment', 'a');
  assert.equal(experiments(db, study, { id: 'a' }).records[0].review, 'pending');
  assert.equal(experiments(db, study, { id: 'b' }).records[0].baseline, 'a');
  assert.equal(experiments(db, study, { id: 'b' }).records[0].effective, false);
  review();
  confirm(preview('approve'));
  assert.throws(() => resolveStrategy(db, granted));
  review('a', 'invalidate');
  review('a', 'trash');
  restore('experiment', 'a');
  assert.equal(experiments(db, study, { id: 'a' }).records[0].review, 'invalid');
  confirm(preview('withdraw'));
  confirm(preview('trash'), '');
  restore('strategy', draft.id);
  assert.equal(current().status, 'withdrawn');
});

test('收藏按库、类型和项目区分，不改变任何审核、检索或交接结果', async (t) => {
  const { db, dir, proposal, confirm, doc } = await setup(t);
  confirm(proposal({ ...draft, id: 'a' }));
  const input = {
    schema: 'library.experiments.v1',
    project: 'other',
    records: [
      {
        id: 'a',
        stage: '预检',
        branch: '独立',
        status: 'planned',
        question: '是否可比',
        title: '不同项目',
      },
    ],
  };
  appendExperiments(db, input, previewExperiments(db, input).token);
  const first = experiments(db, study);
  const policy = strategyShelf(db, study);
  const keys = [
    { type: 'strategy', project: study, id: 'a' },
    { type: 'experiment', project: study, id: 'a' },
    { type: 'experiment', project: 'other', id: 'a' },
    { type: 'source', project: '', id: doc.id },
  ];
  for (const k of keys) for (let i = 0; i < 2; i++) bookmark(db, { ...k, saved: true });
  assert.equal(bookmarks(db).length, 4);
  assert.deepEqual(experiments(db, study), first);
  assert.deepEqual(strategyShelf(db, study), policy);
  const check = openVault(dir, false, true);
  try {
    assert.equal(collections(check).rows.length, 3);
  } finally {
    check.close();
  }
  assert.throws(() => bookmark(db, { type: 'source', project: study, id: doc.id, saved: true }));
  assert.throws(() => bookmark(db, { type: 'strategy', project: 'other', id: 'a', saved: true }));
  assert.throws(() => bookmark(db, { type: 'source', id: doc.id, saved: true, status: 'approved' }));
  bookmark(db, { ...keys[1], saved: false });
  assert.deepEqual(
    new Set(bookmarks(db).map((k) => JSON.stringify(k))),
    new Set(keys.filter((_, i) => i !== 1).map((k) => JSON.stringify(k))),
  );
});
