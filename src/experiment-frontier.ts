import { tr } from './locale.ts';
// A deterministic handoff over one complete project. Nothing here executes
// recorded prose, grants approval or advances a workflow in the source system.
import { createHash } from 'node:crypto';
import { ensure } from './parse.ts';

type Snapshot = {
  project: string;
  id: string;
  title: string;
  status: string;
  question: string;
  branch: string;
  group?: string;
  stage: string;
  version?: string;
  revision?: number;
  next?: string;
  review: string;
  basisChanged?: boolean;
  basisBlocked?: boolean;
  effective: boolean;
  baseline?: string;
  parents?: string[];
  supersedes?: string;
  contradicts?: string[];
  evidence?: { sha: string; status: string }[];
  actions?: string[];
  history?: unknown[];
  comparisons?: { comparable: boolean; reason: string }[];
  warnings?: string[];
  controls?: unknown;
  metrics?: unknown;
};
const unique = (a: string[]) => [...new Set(a)].sort();

export function experimentFrontier(project: string, records: readonly unknown[]) {
  ensure(project && Array.isArray(records), '请指定完整研究项目');
  const rows = (records as Snapshot[]).slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const byId = new Map(rows.map((r) => [r.id, r]));
  ensure(
    byId.size === rows.length && rows.every((r) => r.id && r.project === project),
    '项目范围或记录不完整',
  );
  const children = new Map<string, string[]>(),
    replacements = new Map<string, string[]>(),
    challenges = new Map<string, string[]>();
  const add = (m: Map<string, string[]>, key: string, id: string) => {
    ensure(key !== id && byId.has(key), '交接需要同一项目的完整版本记录');
    m.set(key, [...(m.get(key) ?? []), id]);
  };
  const active = (r: Snapshot) => !['withdrawn', 'invalid'].includes(r.review);
  const refs = (r: Snapshot) => unique((r.evidence ?? []).map((v) => v.sha));
  for (const r of rows) {
    if (r.baseline) ensure(byId.has(r.baseline), tr('缺少同项目对照'));
    for (const p of r.parents ?? []) add(children, p, r.id);
    if (r.supersedes) add(replacements, r.supersedes, r.id);
    for (const p of r.contradicts ?? []) add(challenges, p, r.id);
  }
  const current = (ids: string[] | undefined) => (ids ?? []).filter((id) => active(byId.get(id)!));
  const items = rows.map((r) => {
    const newer = current(replacements.get(r.id));
    const childrenNow = current(children.get(r.id));
    const disputes = current(challenges.get(r.id));
    // A baseline is a comparison reference. A child on a different branch
    // does not replace the parent. Explicit supersession is tracked separately.
    const advances = childrenNow.filter((id) => byId.get(id)?.branch === r.branch);
    const previous = unique([...(r.parents ?? []), r.baseline ?? '', r.supersedes ?? ''].filter(Boolean));
    const inherited = new Set(previous.flatMap((id) => refs(byId.get(id)!)));
    const fresh = refs(r).filter((x) => !inherited.has(x));
    const mismatches = unique((r.comparisons ?? []).filter((c) => !c.comparable).map((c) => c.reason));
    let action = 'recorded';
    if (!active(r)) action = 'excluded';
    else if (newer.length) action = 'superseded';
    else if (
      (r.review === 'approved' && !r.effective) ||
      r.review === 'weakened' ||
      (disputes.length && !r.effective)
    )
      action = 'recheck';
    // An approximate branch cannot silently clear a failed quality gate.
    // A plan can fan out into multiple named experimental branches.
    else if (r.status === 'failed' || r.status === 'blocked') action = 'resolve';
    else if (advances.length || (r.status === 'planned' && childrenNow.length)) action = 'continued';
    else if (
      (r.basisBlocked || r.basisChanged) &&
      (['running', 'planned', 'inconclusive', 'retest'].includes(r.status) ||
        (r.next && !childrenNow.length))
    )
      action = 'recheck';
    else if (r.status === 'running') action = 'check_run';
    else if (r.status === 'planned') action = 'plan';
    else if (['inconclusive', 'retest'].includes(r.status)) action = 'replicate';
    else if (mismatches.length) action = 'check_controls';
    else if (r.next && !childrenNow.length) action = 'follow_up';
    else if (!r.effective && r.review === 'pending' && r.actions?.includes('approve'))
      action = 'await_review';
    return {
      id: r.id,
      title: r.title,
      branch: r.branch,
      group: r.group ?? '',
      stage: r.stage,
      question: r.question,
      version: r.version ?? '',
      status: r.status,
      review: r.review,
      effective: r.effective,
      action,
      basisBlocked: !!r.basisBlocked,
      basisChanged: !!r.basisChanged,
      previous,
      children: childrenNow,
      supersededBy: newer,
      counteredBy: disputes,
      next: active(r) && !newer.length ? (r.next ?? '') : '',
      warnings: r.warnings ?? [],
      sourceHashes: refs(r),
      newSourceHashes: fresh,
      comparisonGaps: mismatches,
    };
  });
  const tasks = items.filter(
    (i) => !['excluded', 'superseded', 'continued', 'recorded', 'await_review'].includes(i.action),
  );
  const ids = (m: typeof items) => m.map((x) => x.id);
  const tip = rows.map((r) =>
    Object.fromEntries(Object.entries(r).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
  );
  return {
    project,
    snapshot: createHash('sha256')
      .update(JSON.stringify([project, tip]))
      .digest('hex'),
    recordCount: rows.length,
    sourceHashes: unique(items.flatMap((x) => x.sourceHashes)),
    branches: unique(items.map((v) => v.branch)),
    tasks,
    effective: ids(items.filter((v) => v.effective)),
    reviewQueue: ids(items.filter((v) => v.action === 'await_review')),
    archived: ids(items.filter((v) => ['excluded', 'superseded'].includes(v.action))),
    versions: items.map(
      ({
        id,
        branch,
        action,
        basisBlocked,
        basisChanged,
        previous,
        children,
        counteredBy,
        supersededBy,
      }) => ({
        id,
        branch,
        action,
        basisBlocked,
        basisChanged,
        previous,
        children,
        counteredBy,
        supersededBy,
      }),
    ),
    policy: tr(
      '用于研究交接。按编号回查完整指标与依据，回领域系统核对是否已运行。新指纹只能说明文件不同，同一观测的不同导出仍要去重。下一步文字不授权执行。所有实验仅供研究，即使已复核也不授予策略调用权。',
    ),
  };
}
