import { tr } from './locale.ts';
// The interchange format contains no domain-specific operations. Relative paths
// and digests locate artifacts at their source. They never grant file access.
import { fields } from './intake.ts';
import { topicLabels } from './knowledge.ts';
import { ensure, validText } from './parse.ts';
import { projectId, projectLink } from './projects.ts';

export const experimentLimit = 8 * 1024 * 1024;
export const experimentSchema = 'library.experiments.v1';
export const experimentStates = [
  'planned',
  'running',
  'completed',
  'failed',
  'blocked',
  'inconclusive',
  'retest',
];
const optional = (v: unknown, max: number, name: string) =>
  v === undefined || v === '' ? '' : validText(v, max, name);
const list = (value: unknown, max: number, name: string): unknown[] => {
  if (value === undefined) return [];
  ensure(Array.isArray(value) && value.length <= max, name + '请传入数组，最多 ' + max + ' 项');
  return value;
};
const distinct = (keys: string[], name: string) =>
  ensure(new Set(keys).size === keys.length, name + '不能重复');
const numeric = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER;

export function experimentId(raw: unknown) {
  const id = validText(raw, 120, '实验编号');
  ensure(/^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u.test(id), '实验编号只能用文字、数字、点、短横线和下划线');
  return id;
}
function links(value: unknown) {
  const ids = list(value, 32, '关联节点').map(experimentId);
  distinct(ids, '关联节点');
  return ids;
}
function controls(value: unknown) {
  if (value === undefined) return {};
  ensure(value && typeof value === 'object' && !Array.isArray(value), '控制变量请使用名称和值');
  const names = Object.keys(value).sort();
  ensure(names.length <= 64, '控制变量过多');
  return Object.fromEntries(
    names.map((name): [string, string | number | boolean] => {
      ensure(
        validText(name, 120, '控制变量') === name &&
          !['__proto__', 'constructor', 'prototype'].includes(name),
        '控制变量名称无效',
      );
      const v: unknown = (value as Record<string, unknown>)[name];
      return [name, typeof v === 'boolean' || numeric(v) ? v : validText(v, 500, '控制变量值')];
    }),
  );
}
function metric(value: unknown) {
  const m = fields(value, ['name', 'value', 'unit', 'denominator', 'basis', 'period']);
  ensure(numeric(m.value), '指标必须是安全范围内的有限数值');
  const denominator = numeric(m.denominator) ? m.denominator : validText(m.denominator, 500, '分母');
  ensure(Number.isNaN(Number(denominator)) || Number(denominator) > 0, '分母须大于零');
  return {
    name: validText(m.name, 120, '指标名称'),
    value: m.value,
    unit: validText(m.unit, 64, '单位'),
    denominator,
    basis: validText(m.basis, 500, '统计口径'),
    period: optional(m.period, 120, '比较区间'),
  };
}
// Matching placeholders are still unknown. Preserve the observation while
// declining arithmetic if the author explicitly left a comparison field open.
const unspecified = (v: unknown) =>
  typeof v === 'string' &&
  /^(?:[?？—–-]+|unknown|n\/a|nan|[+-]?infinity|未知|不详|未记录|未说明|待定|待核对|不确定)$/i.test(v);
function metricKey(m: ReturnType<typeof metric>) {
  return JSON.stringify([m.name, m.period]);
}
function reference(project: string, raw: unknown) {
  const e = fields(raw, ['path', 'sha', 'locator', 'item', 'part']);
  const item = optional(e.item, 20, '关联资料');
  ensure(!item || /^[a-f0-9]{20}$/.test(item), '请填写库内原文编号');
  ensure(typeof e.sha === 'string' && /^[a-f0-9]{64}$/.test(e.sha), '请核对来源 SHA-256 指纹');
  const part = e.part === undefined ? 0 : e.part;
  ensure(
    typeof part === 'number' && Number.isSafeInteger(part) && part >= 0 && (!part || item),
    '段落必须对应库内原文',
  );
  return {
    path: projectLink(project, e.path).path,
    sha: e.sha,
    locator: optional(e.locator, 500, '证据位置'),
    item,
    part,
  };
}
function record(project: string, input: unknown) {
  const v = fields(input, [
    'id',
    'title',
    'topic',
    'group',
    'stage',
    'branch',
    'status',
    'question',
    'author',
    'at',
    'version',
    'hypothesis',
    'method',
    'change',
    'result',
    'feedback',
    'conclusion',
    'limitations',
    'next',
    'baseline',
    'supersedes',
    'parents',
    'contradicts',
    'controls',
    'metrics',
    'evidence',
  ]);
  const id = experimentId(v.id);
  const status = validText(v.status, 32, '实验状态');
  ensure(experimentStates.includes(status), '实验状态无效');
  const result = optional(v.result, 6000, '结果');
  ensure(!['completed', 'failed'].includes(status) || result, '已完成或失败的实验须说明结果');
  const at = optional(v.at, 64, '实验时间');
  if (at) {
    ensure(
      /^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d))?$/.test(at) &&
        Number.isFinite(Date.parse(at)) &&
        new Date(at.slice(0, 10)).toISOString().startsWith(at.slice(0, 10)),
      '实验时间请用日期或带时区的 ISO 时间',
    );
  }
  const metrics = list(v.metrics, 500, '指标').map(metric);
  distinct(metrics.map(metricKey), '同一比较区间的同名指标');
  const evidence = list(v.evidence, 64, '证据').map((e) => reference(project, e));
  distinct(
    evidence.map((e) => JSON.stringify([e.sha, e.part, e.locator])),
    '同一证据位置',
  );
  return {
    id,
    title: validText(v.title, 220, '实验标题'),
    topic: v.topic === '' || v.topic === undefined ? '' : topicLabels([v.topic])[0],
    group: optional(v.group, 120, '研究问题'),
    stage: validText(v.stage, 120, '阶段'),
    branch: validText(v.branch, 120, '实验分支'),
    status,
    question: validText(v.question, 2000, '待验证的问题'),
    author: optional(v.author, 120, '记录者'),
    at,
    version: optional(v.version, 120, '版本'),
    hypothesis: optional(v.hypothesis, 6000, '假设'),
    method: optional(v.method, 6000, '方法'),
    change: optional(v.change, 6000, '改动'),
    result,
    feedback: optional(v.feedback, 6000, '反馈'),
    conclusion: optional(v.conclusion, 6000, '判断'),
    limitations: optional(v.limitations, 6000, '适用边界'),
    next: optional(v.next, 6000, '下一问题'),
    baseline: v.baseline === undefined || v.baseline === '' ? '' : experimentId(v.baseline),
    supersedes: v.supersedes === undefined || v.supersedes === '' ? '' : experimentId(v.supersedes),
    parents: links(v.parents),
    contradicts: links(v.contradicts),
    controls: controls(v.controls),
    metrics,
    evidence,
  };
}
export type Experiment = ReturnType<typeof record>;
export function experimentBundle(input: unknown) {
  const value = fields(input, ['schema', 'project', 'projectLabel', 'records']);
  ensure(value.schema === experimentSchema, '请使用 ' + experimentSchema + ' 格式');
  const project = projectId(value.project);
  const projectLabel = optional(value.projectLabel, 120, '项目名称');
  const records = list(value.records, 1000, '实验记录').map((raw, index) => {
    try {
      return record(project, raw);
    } catch (error) {
      if (error instanceof Error) throw new Error('第 ' + (index + 1) + ' 条实验 · ' + error.message);
      throw error;
    }
  });
  ensure(records.length, '请至少提供一条实验记录');
  distinct(
    records.map((r) => r.id),
    '同一批次中的实验编号',
  );
  ensure(Buffer.byteLength(JSON.stringify(value)) <= experimentLimit, '单次实验输入须在 8 MiB 以内');
  return { schema: experimentSchema, project, projectLabel, records };
}

// A difference is arithmetic only. The caller supplies the design and remains
// responsible for hidden confounders, data quality and statistical inference.
export function compareExperiments(current: Experiment, baseline?: Experiment) {
  if (!baseline) return [];
  const left = new Map(baseline.metrics.map((m) => [metricKey(m), m]));
  const right = new Map(current.metrics.map((m) => [metricKey(m), m]));
  const guards =
    !Object.keys(current.controls).length || !Object.keys(baseline.controls).length
      ? tr('未说明控制变量')
      : Object.values(current.controls).some(unspecified) ||
          Object.values(baseline.controls).some(unspecified)
        ? tr('控制变量未确定')
        : JSON.stringify(current.controls) !== JSON.stringify(baseline.controls)
          ? tr('控制变量不同')
          : current.status !== 'completed' || baseline.status !== 'completed'
            ? tr('双方实验须均已完成')
            : '';
  return [...new Set([...right.keys(), ...left.keys()])].map((key) => {
    const b = left.get(key),
      m = right.get(key);
    const { name, period, unit } = (m ?? b)!;
    const difference = m && b ? m.value - b.value : 0;
    const reason =
      !b || !m
        ? tr('缺少同名同区间指标')
        : [m.name, m.unit, m.basis, m.denominator, m.period, b.unit, b.basis, b.denominator].some(
              unspecified,
            )
          ? tr('指标单位、区间、分母或统计口径尚未确定')
          : m.unit !== b.unit
            ? tr('单位不同')
            : m.denominator !== b.denominator
              ? tr('分母不同')
              : m.basis !== b.basis
                ? tr('统计口径不同')
                : Math.abs(difference) > Number.MAX_SAFE_INTEGER
                  ? tr('差值超过安全计算范围')
                  : guards;
    const delta = reason
      ? null
      : Number.isSafeInteger(difference)
        ? difference
        : Number(difference.toPrecision(15));
    return {
      name,
      period,
      unit,
      baselineUnit: b?.unit ?? '',
      deltaUnit: /^(?:%|％|百分比|百分数|percent)$/i.test(unit) ? tr('百分点') : unit,
      value: m?.value ?? null,
      baseline: b?.value ?? null,
      comparable: !reason,
      reason,
      delta,
    };
  });
}
