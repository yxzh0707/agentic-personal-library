import assert from 'node:assert/strict';
import { test } from 'node:test';
import { experimentFrontier } from '../src/experiment-frontier.ts';
const node = {
  project: 'learning',
  id: 'p',
  title: '课后测验',
  status: 'completed',
  question: '记得多久？',
  branch: '间隔',
  stage: '复验',
  review: 'pending',
  effective: false,
  actions: [],
  feedbackRequired: ['weaken', 'invalidate', 'withdraw'],
  evidence: [{ sha: 'x', status: 'pending' }],
};
const run = (rows: unknown[]) => experimentFrontier('learning', rows);
test('仅同路径推进可结束前序动作，分支、替代、反证及同源观测各自可追溯', () => {
  const rows = [
    node,
    { ...node, id: 'b', branch: '抽样', parents: ['p'], next: '核查' },
    { ...node, id: 'p2', parents: ['p'], status: 'inconclusive', next: '新增样本' },
    {
      ...node,
      id: 'c',
      branch: '抽样',
      supersedes: 'b',
      contradicts: ['p2'],
      status: 'planned',
      evidence: [{ sha: 'new', status: 'pending' }],
    },
  ];
  const result = run(rows);
  assert.deepEqual(result.archived, ['b']);
  assert.deepEqual(
    result.tasks.map((t) => [t.id, t.action, t.newSourceHashes]),
    [
      ['c', 'plan', ['new']],
      ['p2', 'recheck', []],
    ],
  );
  assert.equal(result.versions.find((v) => v.id === 'p')?.action, 'continued');
  assert.deepEqual(result.versions.find((v) => v.id === 'p2')?.counteredBy, ['c']);
  assert.deepEqual(result.sourceHashes, ['new', 'x']);
  assert.equal(result.snapshot, run([...rows].reverse()).snapshot);
  assert.notEqual(
    result.snapshot,
    run([...rows.slice(0, -1), { ...rows[3], question: '如何保持？' }]).snapshot,
  );
  assert.equal(run(rows.slice(0, 2)).versions.find((v) => v.id === 'p')?.action, 'recorded');
});
test('交接不自动批准，不解析下一步为动作，失效、差异和审核暂缓显式传达', () => {
  const result = run([
    node,
    { ...node, id: 'old', review: 'approved', effective: false },
    { ...node, id: 'new', actions: ['approve'] },
    { ...node, id: 'invalid', review: 'invalid', next: '不要执行' },
    { ...node, id: 'bad', comparisons: [{ comparable: false, reason: '单位不同' }] },
    { ...node, id: 'data', status: 'blocked', next: '须独立样本' },
    { ...node, id: 'pending', status: 'running' },
    { ...node, id: 'approved', review: 'approved', effective: true },
  ]);
  assert.deepEqual(result.reviewQueue, ['new']);
  assert.deepEqual(result.effective, ['approved']);
  assert.deepEqual(result.archived, ['invalid']);
  assert.deepEqual(
    result.tasks.map((t) => t.action),
    ['check_controls', 'resolve', 'recheck', 'check_run'],
  );
  assert.match(result.policy, /不授予/);
  assert.throws(() => run([node, { ...node, id: 'x', project: 'other' }]));
  assert.throws(() => run([node, node]));
  assert.throws(() => run([{ ...node, baseline: 'missing' }]));
  assert.throws(() => run([{ ...node, parents: ['missing'] }]));
  assert.equal(run([]).tasks.length, 0);
});

test('跨分支计划有人接续，近似核对不能替代严格质量门槛', () => {
  const data = run([
    { ...node, status: 'planned' },
    { ...node, id: 'q', branch: '覆盖率', status: 'blocked', parents: ['p'] },
    { ...node, id: 'r', branch: '覆盖率', parents: ['q'] },
  ]);
  assert.deepEqual(
    data.tasks.map((t) => [t.id, t.action]),
    [['q', 'resolve']],
  );
  assert.equal(data.versions.find((v) => v.id === 'p')?.action, 'continued');
});

test('上游撤回或有反证时不把原问题再交给领域 Agent 直接接续', () => {
  const rows = [
    { ...node, id: 'prior', basisChanged: true, next: '准备重做' },
    { ...node, id: 'report', basisBlocked: true, status: 'retest' },
    { ...node, id: 'plan', basisChanged: true, status: 'planned' },
    { ...node, id: 'ok', next: '下一阶段' },
  ];
  const result = run(rows);
  assert.deepEqual(
    result.tasks.map((r) => [r.id, r.action]),
    [
      ['ok', 'follow_up'],
      ['plan', 'recheck'],
      ['prior', 'recheck'],
      ['report', 'recheck'],
    ],
  );
  assert.equal(result.tasks.find((v) => v.id === 'report')?.basisBlocked, true);
});
