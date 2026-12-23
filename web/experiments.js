import { $, esc, icon, api, post, copy, empty, openModal, closeButton, toast, spin } from './ui.js';
import { reviewButtons, experimentActions } from './decisions.js';
import { itemActions } from './collection.js';
import { projectURL } from './graph.js';

const statuses = {
  planned: '已计划',
  running: '进行中',
  completed: '已完成',
  failed: '失败',
  blocked: '受阻',
  inconclusive: '暂无定论',
  retest: '待复验',
};
const reviews = {
  pending: '待本人复核',
  approved: '研究已复核',
  withdrawn: '已撤回',
  weakened: '可信度降低',
  invalid: '已失效',
};
const origins = {
  external: '项目原件',
  pending: '原文已存',
  approved: '整理已审',
  source: '仅原文',
  withdrawn: '原文已撤回',
  rejected: '原文已移出',
  missing: '原文缺失',
};
const questionOf = (r) => r.group || r.question;
const unique = (items) => [...new Set(items)];
const groupBy = (items, key) => Map.groupBy(items, key);
const ordering = new Intl.Collator('zh-CN', { numeric: true });
const display = (value) => (value === true ? '是' : value === false ? '否' : (value ?? '未记录'));
const nameOf = (r) => [r.branch, r.version].filter(Boolean).join(' · ');
const valueOf = (value, unit, signed = false) =>
  Number.isFinite(value)
    ? `<span class="exp-number">${signed && value > 0 ? '+' : ''}${esc(value)}</span><span class="exp-unit">${esc(unit)}</span>`
    : '—';
const timeOf = (t) => new Date(t).toLocaleString('zh-CN', { hour12: false });
const stamp = (value) =>
  String(value).replace(
    /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d)(?::\d\d(?:\.\d+)?)?(Z|[+-]\d\d:\d\d)$/,
    (_, day, tm, tz) => day + ' ' + tm + ' UTC' + (tz === 'Z' ? '' : tz),
  );
const note = (label, text) => (text ? `<p><b>${esc(label)}</b>${esc(text)}</p>` : '');
const options = (items, selected) =>
  items
    .map(
      ([value, label]) =>
        `<option value="${esc(value)}" ${value === selected ? 'selected' : ''}>${esc(label)}</option>`,
    )
    .join('');
const choose = (field, title, items, selected) =>
  `<select aria-label="${esc(title)}" data-exp-choose="${field}">${options(items, selected)}</select>`;
const reviewName = (r) => (r.review === 'approved' && !r.effective ? '已审 · 暂停生效' : reviews[r.review]);
const statusTag = (r) =>
  `<span class="exp-status ${['failed', 'blocked'].includes(r.status) ? 'exp-alert' : ''}">${statuses[r.status]}</span>`;
const reviewTag = (r) =>
  `<span class="badge ${r.effective ? '' : r.review === 'pending' ? 'pending' : 'exp-off'}">${reviewName(r)}</span>`;
const nextSteps = {
  resolve: '排查失败或受阻原因',
  recheck: '重新核对判断',
  check_run: '核对运行进度',
  plan: '核对实验计划',
  replicate: '复验',
  check_controls: '核对比较条件',
  follow_up: '继续验证',
};
const recordPath = (project, id) =>
  `#experiments/${encodeURIComponent(project)}${id ? '/' + encodeURIComponent(id) : ''}`;
const recordLink = (r, label = r.title, metric = '') =>
  `<a href="${esc(recordPath(r.project, r.id))}${metric ? '?metric=' + encodeURIComponent(metric) : ''}" title="${esc(r.title)}">${esc(label)}</a>`;

// Nest under the first in-scope parent. Keep every additional edge in the record itself.
function lineage(records) {
  const ids = new Set(records.map((r) => r.id));
  const children = groupBy(records, (r) => r.parents.find((id) => ids.has(id)) || '');
  const order = [];
  const stack = (children.get('') || []).map((r) => ({ r, depth: 0 }));
  while (stack.length) {
    const { r, depth } = stack.pop();
    order.push({ r, depth });
    for (const child of children.get(r.id) || []) stack.push({ r: child, depth: depth + 1 });
  }
  return order;
}
const filters = {
  counter: (r) => r.counteredBy.length || r.contradicts.length,
  effective: (r) => r.effective,
  paused: (r) => !r.effective && r.review !== 'pending',
  pending: (r) => r.review === 'pending',
  failed: (r) => ['failed', 'inconclusive', 'blocked'].includes(r.status),
};
function timeline(records, active, branch, filter, address) {
  const items = lineage(records).filter(
    ({ r }) => (!branch || r.branch === branch) && (!filter || filters[filter](r)),
  );
  const branches = unique(records.map((r) => r.branch));
  return `<div class="exp-filters">
    ${choose('branch', '筛选分支', [['', '共 ' + branches.length + ' 条分支'], ...branches.map((b) => [b, b])], branch)}
    ${choose(
      'filter',
      '筛选实验状态',
      [
        ['', '全部状态'],
        ['pending', '待复核'],
        ['effective', '研究已复核'],
        ['paused', '已停用'],
        ['counter', '涉及反证'],
        ['failed', '失败或受阻'],
      ],
      filter,
    )}
  </div><nav class="exp-tree" aria-label="版本脉络">${
    items
      .map(
        ({ r, depth }) =>
          `<a class="exp-node exp-indent-${Math.min(depth, 3)}" href="${esc(address(r.id))}" ${r.id === active.id ? 'aria-current="step"' : ''}>
      <span class="exp-stem" aria-hidden="true"></span>
      <strong>${esc(r.title)}</strong>
      <small title="${esc(nameOf(r))}">${esc(branches.length > 1 ? nameOf(r) : r.version)}${r.parents.length > 1 ? ' · ' + r.parents.length + ' 个父版' : ''}</small>
      <span class="exp-meta">${statusTag(r)}<span class="${r.effective ? 'exp-good' : ''}">${reviewName(r)}</span>
      ${r.counteredBy.length ? '<span class="exp-alert">有反证</span>' : r.supersededBy.length ? '<span>已有新版</span>' : ''}</span>
    </a>`,
      )
      .join('') || '<div class="exp-muted">没有符合筛选条件的版本。</div>'
  }
    ${branch || filter ? '<button class="quiet" data-exp="reset">清除筛选</button>' : ''}
  </nav>`;
}
function relations(r, byId) {
  const links = (ids) => ids.map((id) => (byId.has(id) ? recordLink(byId.get(id)) : esc(id))).join('、');
  const row = (label, ids, warning = false) =>
    ids.length
      ? `<div class="${warning ? 'exp-alert' : ''}"><b>${label}</b><span>${links(ids)}</span></div>`
      : '';
  const content =
    row('父版', r.parents) +
    row('子版', r.children) +
    row('替代了', r.supersedes ? [r.supersedes] : []) +
    row('后续替代版', r.supersededBy) +
    row('本版反驳', r.contradicts, true) +
    row('来自反例', r.counteredBy, true);
  return content && `<div class="exp-relations">${content}</div>`;
}
function differences(r, base) {
  const before = base?.controls || {},
    now = r.controls;
  const keys = unique([...Object.keys(before), ...Object.keys(now)]);
  return keys.map((key) => {
    const a = Object.hasOwn(before, key) ? before[key] : undefined;
    const b = Object.hasOwn(now, key) ? now[key] : undefined;
    return { key, a, b, changed: !!base && a !== b };
  });
}
function controlPanel(r, base) {
  const vars = differences(r, base);
  const changed = vars.filter((v) => v.changed);
  const fixed = vars.filter((v) => !v.changed);
  const body = changed
    .map(
      ({ key, a, b }) =>
        `<li><b>${esc(key)}</b><span>${esc(display(a))} → <strong>${esc(display(b))}</strong></span></li>`,
    )
    .join('');
  const same = `<ul class="exp-vars">${fixed.map(({ key, b }) => `<li><b>${esc(key)}</b>${esc(display(b))}</li>`).join('')}</ul>`;
  return `<section class="exp-section exp-control"><header><h3>控制变量</h3>
    ${base ? `<small>相比${r.baseline ? '基线' : '父版'} ${recordLink(base)} · ${changed.length} 项有变动</small>` : '<small>本版设置</small>'}</header>
    ${note('本次改动', r.change)}
    ${!vars.length ? '<p class="exp-muted">未记录控制变量，无法核实其他条件是否一致。</p>' : ''}
    ${changed.length > 1 ? '<p class="exp-caution">多项条件有变动或缺少记录，不能把差异归因于单个变量。</p>' : ''}
    ${body ? `<ul class="exp-vars">${body}</ul>` : ''}
    ${
      !fixed.length
        ? ''
        : !base
          ? same
          : `<details ${fixed.length <= 3 ? 'open' : ''}><summary>${fixed.length} 项记录一致</summary>${same}</details>`
    }
  </section>`;
}

// Deltas and comparability come from the pinned experiment, never from adjacent table rows.
const metricKey = (m) => JSON.stringify([m.name, m.period || '']);
const indexMetrics = (items) => new Map(items.map((m) => [metricKey(m), m]));
function metricPairs(r, base) {
  const before = indexMetrics(base?.metrics || []),
    now = indexMetrics(r.metrics);
  const compared = indexMetrics(r.comparisons);
  return unique([...now.keys(), ...before.keys()]).map((k) => ({
    metric: now.get(k) || before.get(k),
    a: before.get(k),
    b: now.get(k),
    diff: compared.get(k),
  }));
}
function metricCell(m, { showBasis = false, diff, commonDenominator = false } = {}) {
  if (!m) return '<td class="exp-muted">未记录</td>';
  return `<td><strong>${valueOf(m.value, m.unit)}</strong>
    ${commonDenominator ? '' : `<small>分母 / 样本 ${esc(m.denominator)}</small>`}
    ${showBasis ? `<small>口径 ${esc(m.basis || '未注明')}</small>` : ''}
    ${diff && !diff.comparable ? `<small class="exp-caution">不可比 · ${esc(diff.reason)}</small>` : ''}</td>`;
}
function deltaCell(diff) {
  if (!diff?.comparable || !Number.isFinite(diff.delta))
    return `<td class="exp-caution">不可比<small>${esc(diff?.reason || '缺少成对数据')}</small></td>`;
  return `<td><strong>${valueOf(diff.delta, diff.deltaUnit || diff.unit, true)}</strong>${diff.reason ? `<small>${esc(diff.reason)}</small>` : ''}</td>`;
}
function scaleFor(pairs) {
  let min = 0,
    max = 0;
  for (const { a, b } of pairs) {
    for (const m of [a, b])
      if (m) {
        min = Math.min(min, m.value);
        max = Math.max(max, m.value);
      }
  }
  const span = Math.max(Math.abs(min), max) || 1;
  const x = (n) => 4 + 132 * ((n / span - min / span) / (max / span - min / span || 1));
  const zero = x(0);
  return ({ a, b }) => {
    const bar = (m, y, cls) =>
      !m
        ? ''
        : `<line class="${cls}" x1="${zero}" x2="${x(m.value)}" y1="${y}" y2="${y}" stroke-width="6"/>`;
    return `<td class="exp-plot"><svg viewBox="0 0 140 26" aria-hidden="true">
      <line x1="${zero}" x2="${zero}" y1="1" y2="25" stroke="currentColor"/>
      ${bar(a, 8, 'exp-ref-bar')}${bar(b, a ? 18 : 13, 'exp-now-bar')}</svg></td>`;
  };
}
function measurements(r, base, selection) {
  const all = metricPairs(r, base);
  if (!all.length) return '';
  const names = unique(all.map((x) => x.metric.name));
  const multiplePeriods = unique(all.map((x) => x.metric.period)).length > 1;
  const selected =
    names.includes(selection) || selection === ''
      ? selection
      : multiplePeriods || names.length > 6
        ? names[0]
        : '';
  const rows = all.filter((x) => !selected || x.metric.name === selected);
  const data = rows.flatMap(({ a, b }) => [a, b]).filter(Boolean);
  const bases = unique(data.map((m) => m.basis));
  const units = unique(data.map((m) => m.unit));
  const commonDenominator = unique(data.map((m) => m.denominator)).length === 1;
  const flags = { showBasis: bases.length > 1, commonDenominator };
  const comparable = rows.filter((p) => p.diff?.comparable).length;
  const chart =
    (selected || names.length === 1) &&
    rows.length > 1 &&
    bases.length === 1 &&
    units.length === 1 &&
    rows.every(({ diff }) => !base || diff?.comparable)
      ? scaleFor(rows)
      : null;
  const showName = !selected || rows.every(({ metric }) => !metric.period);
  const rowName = ({ name, period }) => [showName && name, period].filter(Boolean).join(' · ') || name;
  return `<section class="exp-section exp-values" aria-label="实验指标"><header><h3>${base ? '成对指标' : '实验指标'}</h3>
    ${
      names.length > 1
        ? choose('metric', '选择指标', [['', '全部指标'], ...names.map((n) => [n, n])], selected)
        : `<strong>${esc(names[0])}</strong>`
    }</header>
    <div class="exp-meta">
      ${base ? `<span>基线 ${recordLink(base)}</span>${reviewTag(base)}` : '<span>本版未指定比较基线</span>'}
      ${base ? `<span>可比 ${comparable} / ${rows.length} 组</span>` : ''}
      ${bases.length === 1 ? `<span>口径 ${esc(bases[0] || '未注明')}</span>` : ''}
      ${commonDenominator ? `<span>各组分母 / 样本 ${esc(data[0].denominator)}</span>` : ''}
    </div>
    <small class="exp-horizontal-hint" hidden>左右滑动表格查看完整数字。</small>
    <div class="exp-scroll" tabindex="0" role="region" aria-label="指标表">
    <table><thead><tr><th scope="col">${showName ? '指标' : '时期/分组'}</th>
    ${base ? '<th scope="col">基线</th>' : ''}<th scope="col">本版</th>
    ${base ? '<th scope="col">差值</th>' : ''}
    ${chart ? `<th class="exp-plot" scope="col">${base ? '<i class="exp-ref-bar"></i>基线 ' : ''}<i class="exp-now-bar"></i>本版</th>` : ''}
    </tr></thead><tbody>${rows
      .map(
        (pair) =>
          `<tr><th scope="row">${esc(rowName(pair.metric))}</th>
      ${base ? metricCell(pair.a, flags) : ''}${metricCell(pair.b, flags)}
      ${base ? deltaCell(pair.diff) : ''}${chart?.(pair) || ''}</tr>`,
      )
      .join('')}</tbody></table></div>
    ${base && rows.some((p) => !p.diff?.comparable) ? '<small>不可比的条目只列原始值，不计算差值。</small>' : ''}
  </section>`;
}

function comparison(records, byId, selection) {
  const items = lineage(records)
    .map(({ r }) => r)
    .filter((r) => r.metrics.length);
  const names = unique(items.flatMap((r) => r.metrics.map((m) => m.name)));
  if (!names.length)
    return empty('list', '还没有可对照的指标', '记录了数值和单位后，就能按版本与分组查看。');
  const selected = names.includes(selection) ? selection : names[0];
  const values = items.flatMap((r) => r.metrics.filter((m) => m.name === selected).map((m) => ({ r, m })));
  const groups = groupBy(values, ({ m }) => JSON.stringify([m.unit, m.basis]));
  const table = (group) => {
    const { unit, basis } = group[0].m;
    const commonDenominator = unique(group.map(({ m }) => m.denominator)).length === 1;
    const periods = unique(group.map(({ m }) => m.period || '')).sort(ordering.compare);
    const rows = groupBy(group, ({ r }) => r.id);
    return `<section class="exp-section"><header><h3>${esc(selected)}${unit ? ' · ' + esc(unit) : ''}</h3>
      <small>${rows.size} 个版本</small></header>
      <p class="exp-muted">口径 ${esc(basis || '未注明')}${commonDenominator ? '　·　各组分母 / 样本 ' + esc(group[0].m.denominator) : ''}</p>
      <small class="exp-horizontal-hint" hidden>左右滑动表格查看所有分组和控制变量。</small>
      <div class="exp-scroll" role="region" aria-label="按版本对照" tabindex="0">
      <table class="exp-matrix"><thead><tr><th scope="col">分支与版本</th>
        ${periods.map((p) => `<th scope="col">${esc(p || '未分组')}</th>`).join('')}
        <th scope="col">控制变量变动</th></tr></thead><tbody>${[...rows.values()]
          .map((series) => {
            const { r } = series[0],
              base = byId.get(r.baseline);
            const lookup = new Map(series.map(({ m }) => [m.period || '', m]));
            const diffs = new Map(
              r.comparisons.filter((m) => m.name === selected).map((m) => [m.period || '', m]),
            );
            const vars = differences(r, base);
            const changed = vars.filter((v) => v.changed);
            return `<tr><th scope="row">${recordLink(r, nameOf(r), selected)}<small>${esc(r.title)}</small>
            <span class="exp-meta">${statusTag(r)}${reviewTag(r)}</span></th>
            ${periods.map((p) => metricCell(lookup.get(p), { commonDenominator, diff: diffs.get(p) })).join('')}
            <td>${base ? `<small>相对 ${recordLink(base, nameOf(base))}</small>` : ''}
            ${
              !base
                ? '未指定基线'
                : !vars.length
                  ? '未记录'
                  : !changed.length
                    ? '已记录项相同'
                    : changed
                        .map((v) => `<div>${esc(v.key)}　${esc(display(v.a))} → ${esc(display(v.b))}</div>`)
                        .join('')
            }
            ${r.change ? `<small>${esc(r.change)}</small>` : ''}</td></tr>`;
          })
          .join('')}</tbody></table></div>
    </section>`;
  };
  return `<article class="exp-wide"><header><h2>多版对照</h2>${choose(
    'compare',
    '对照指标',
    names.map((n) => [n, n]),
    selected,
  )}</header>
    <p class="exp-muted">按单位和口径分表，保留各版原值。样本和控制变量可能不同，点击版本核对与指定基线的差值。</p>
    ${[...groups.values()].map(table).join('')}</article>`;
}

function proofPanel(r, sources) {
  const evidence = r.evidence.map((e) => {
    const d = sources.get(e.item);
    const accessible = d && ['pending', 'approved', 'source'].includes(e.status);
    const href = accessible ? `#read/${d.id}${e.part ? '/text/' + Number(e.part) : ''}` : '';
    return `<li><div>${href ? `<a href="${esc(href)}">${icon('book', 15)} ${esc(d.label)}${e.part ? ' · 第 ' + e.part + ' 段' : ''}</a>` : `<strong>${esc(e.path)}</strong>`}
      <small>${esc(origins[e.status])}</small></div>
      ${e.locator ? `<p>${esc(e.locator)}</p>` : ''}
      ${!accessible && e.item && !d && !['withdrawn', 'rejected', 'missing'].includes(e.status) ? '<small>原文不在当前视图，请刷新后重试。</small>' : ''}
      <details><summary>核对原件</summary>${href ? `<p>${esc(e.path)}</p>` : ''}
        <code>SHA-256　${esc(e.sha)}</code></details></li>`;
  });
  return `<section class="exp-section exp-proof"><header><h3>原始实验</h3>
      <small>${evidence.length} 条引用 · ${r.independentEvidence} 份不同原件</small></header>
      ${evidence.length ? `<ul>${evidence.join('')}</ul>` : '<p class="exp-muted">没有关联原件。</p>'}
      ${r.evidence.some((e) => e.status === 'external') ? '<small>项目原件只保留位置和指纹，需回原项目核对。</small>' : ''}
  </section>`;
}
function auditPanel(r) {
  return `<section class="exp-section exp-review"><header><h3>本人审核 ${reviewTag(r)}</h3>${reviewButtons(r, 'experiment')}</header>
    <p class="exp-muted">${r.effective ? '本版研究判断已由本人复核。' : '本版仅供核对，不能作为当前有效判断。'}
    ${!r.actions.includes('approve') && r.review === 'pending' ? '复核前需有结果、判断和可核对的正式来源。' : ''}
    复核实验不授权 Agent 使用策略，策略须在策略库单独审核。
    <a href="#strategies/${encodeURIComponent(r.project)}?evidence=${encodeURIComponent(r.id)}">查看关联策略</a></p>
    ${
      r.history.length
        ? `<details open><summary>审核记录 · ${r.history.length}</summary>
    ${r.history
      .map(
        (h) => `<div><small>${esc(timeOf(h.time))} · ${esc(experimentActions[h.action] || h.action)}</small>
      ${h.feedback ? `<p>${esc(h.feedback)}</p>` : ''}</div>`,
      )
      .join('')}</details>`
        : ''
    }</section>`;
}
function record(r, byId, sources, selection, atlas) {
  const place = atlas.projects.find((p) => p.projects.includes(r.project));
  const topic = atlas.locate(r.topic);
  const mentions = atlas.mentions.filter((m) => m.project === r.project && m.id === r.id);
  const baseline = byId.get(r.baseline);
  const reference = baseline || (r.parents.length === 1 ? byId.get(r.parents[0]) : null);
  const related = relations(r, byId);
  return `<article class="exp-record">
    <header><div class="exp-meta">${statusTag(r)}${reviewTag(r)}<span>${esc(r.stage)}</span><span class="record-version" title="${esc(nameOf(r))}">${esc(r.version)}</span></div>
      <div class="exp-meta">${itemActions(r, 'experiment')}<button class="quiet" data-exp="copy">${icon('link', 15)}复制链接</button></div></header>
    <h2>${esc(r.title)}</h2><p class="exp-question">${esc(r.question)}</p>
    <div class="exp-meta">
      ${r.at ? `<time title="${esc(r.at)}">${esc(stamp(r.at))}</time>` : ''}${r.author ? `<span>${esc(r.author)}</span>` : ''}
      ${place ? `<a href="${projectURL(place.id)}">${icon('network', 14)}${esc(place.label)}</a>` : ''}
      ${r.topic ? `<a title="${esc(r.topic)}" href="#wiki/${encodeURIComponent(r.topic)}">${esc(topic?.branch.label || r.topic.split('/').join(' / '))}</a>` : ''}
      ${mentions.map((m) => `<a href="#study/${encodeURIComponent(m.path)}">${icon('book', 14)}反馈中的研读稿 · ${esc(m.path.split('/').at(-1))}</a>`).join('')}
    </div>
    <nav class="exp-shortcuts" aria-label="实验内容">
      ${r.metrics.length || baseline?.metrics.length ? '<button class="quiet" data-exp="values">实验指标</button>' : ''}
      <button class="quiet" data-exp="control">控制变量</button>
      ${related ? '<button class="quiet" data-exp="links">版本关系</button>' : ''}
      <button class="quiet" data-exp="proof">${icon('book', 14)}原始实验 · ${r.evidence.length}</button>
      <button class="quiet" data-exp="review">审核记录</button>
      <a class="quiet" href="#strategies/${encodeURIComponent(r.project)}?from=${encodeURIComponent(r.id)}">${icon('target', 14)}提议升格为策略</a>
    </nav>
    ${r.warnings.length ? `<ul class="exp-warnings">${r.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
    <div class="exp-findings">
      ${note('结果', r.result)}
      ${note('阶段性判断' + (r.effective ? '' : '\n' + reviewName(r)), r.conclusion)}
      ${note('反馈', r.feedback)}
      ${note('限制与反例', r.limitations)}
      ${note('下一步', r.next)}
    </div>
    ${measurements(r, baseline, selection)}
    ${controlPanel(r, reference)}
    ${r.hypothesis || r.method ? `<section class="exp-section"><h3>实验设计</h3>${note('假设', r.hypothesis)}${note('方法', r.method)}</section>` : ''}
    ${related ? `<section class="exp-section exp-links"><h3>版本关系</h3>${related}</section>` : ''}
    ${proofPanel(r, sources)}
    ${auditPanel(r)}
    <footer class="exp-meta">记录于 ${esc(timeOf(r.created))}</footer>
  </article>`;
}
function followUps(items, queue, byId) {
  return `<article class="exp-wide"><h2>后续验证</h2>
    <p class="exp-muted">只列出仍需推进的实验，按记录回原项目核对进度。已撤回、失效或被替代的版本仍可从版本脉络查看。</p>
    ${queue.length ? `<section class="exp-section"><h3>等待本人复核</h3><p>${queue.map((r) => recordLink(r)).join('、')}</p></section>` : ''}
    ${
      items
        .map((task) => {
          const r = byId.get(task.id);
          return `<section class="exp-section"><div class="exp-meta"><strong>${esc(nextSteps[task.action])}</strong>${statusTag(r)}${reviewTag(r)}${esc(nameOf(r))}</div>
        <h3>${recordLink(r)} ${icon('next', 15)}</h3>${note('问题', r.question)}
        ${note('限制与反例', r.limitations)}${note('下一步', task.next)}
        ${note('可比性缺口', task.comparisonGaps.join('、'))}
        ${task.counteredBy.length ? `<p>反证　${task.counteredBy.map((id) => recordLink(byId.get(id))).join('、')}</p>` : ''}
        ${task.sourceHashes.length ? `<small>${task.sourceHashes.length} 份原件 · 相比前版有 ${task.newSourceHashes.length} 份不同文件，同一观测仍需去重</small>` : ''}</section>`;
        })
        .join('') ||
      (!queue.length ? empty('checkCircle', '暂未记录后续验证', '从版本脉络查看各版结果及反例。') : '')
    }
  </article>`;
}

// The confirmation sends the exact input checked by the server, never a new file selection.
// Limit this search to already-loaded records. It never calls the document or
// assistant APIs and does not put a private query into the shareable URL.
function findRecord(records) {
  const modal = openModal(
    `<div class="modal-h"><h2 id="modal-title">查找实验记录</h2>${closeButton()}</div>
    <div class="modal-body"><label>在当前项目中搜索<input type="search" placeholder="问题、标题、分支或版本" maxlength="180" autocomplete="off"></label>
    <small aria-live="polite"></small><nav aria-label="匹配的实验"></nav></div>`,
    'exp-search',
  );
  const field = $('input', modal),
    results = $('nav', modal);
  function render() {
    const terms = field.value.trim().toLocaleLowerCase().split(/\s+/);
    const matches = records.filter((r) => {
      const text = [r.group, r.title, r.question, r.version, r.branch].join(' ').toLocaleLowerCase();
      return terms.every((term) => text.includes(term));
    });
    $('small', modal).textContent = matches.length
      ? '共 ' + matches.length + ' 条记录'
      : '没有匹配的记录，请更换关键词。';
    results.innerHTML = matches
      .map(
        (r) => `<a href="${esc(recordPath(r.project, r.id))}"><strong>${esc(r.title)}</strong>
        <span>${esc(questionOf(r))} · ${esc(r.version)} · ${reviewName(r)}</span></a>`,
      )
      .join('');
    results.scrollTop = 0;
  }
  field.oninput = render;
  field.onkeydown = (e) => {
    if (e.isComposing) return;
    if (e.key === 'Escape' && field.value) {
      e.preventDefault();
      field.value = '';
      render();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      $('a', results)?.focus();
    }
    if (e.key === 'Enter') $('a', results)?.click();
  };
  results.onkeydown = (e) => {
    if (!['ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    if (e.key === 'ArrowUp') (e.target.previousElementSibling || field).focus();
    else e.target.nextElementSibling?.focus();
  };
  results.onclick = (e) => {
    if (e.target.closest('a')) modal.close();
  };
  render();
  field.focus();
}

function importRecords(move) {
  const modal = openModal(
    `<div class="modal-h"><h2 id="modal-title">导入实验记录</h2>${closeButton()}</div>
    <div class="modal-body exp-import"><p>选择项目导出的 JSON，或直接粘贴内容。预览不会写入资料库，新增记录仍需本人审核。</p>
      <label>本地文件<input type="file" accept=".json,application/json"></label>
      <label>实验记录<textarea rows="6" spellcheck="false" maxlength="8388608"></textarea></label>
      <div data-exp-preview aria-live="polite"></div><p class="exp-alert" role="alert"></p>
    </div><div class="modal-foot"><button class="secondary" data-do="close">取消</button>
    <button type="button" class="primary" data-submit>预览记录</button></div>`,
    'exp-modal',
  );
  const file = $('input', modal),
    field = $('textarea', modal),
    button = $('[data-submit]', modal);
  const error = $('[role=alert]', modal),
    preview = $('[data-exp-preview]', modal);
  let pending = null,
    busy = false;
  const preventCancel = (e) => {
    if (busy) e.preventDefault();
  };
  modal.addEventListener('cancel', preventCancel);
  modal.addEventListener('close', () => modal.removeEventListener('cancel', preventCancel), { once: true });
  function lock(value) {
    busy = value;
    file.disabled = field.disabled = value;
    button.disabled = value || pending?.added.length === 0;
    modal.querySelectorAll('[data-do=close]').forEach((node) => (node.disabled = value));
    button.innerHTML = busy
      ? spin()
      : pending
        ? pending.added.length
          ? '确认追加 ' + pending.added.length + ' 条'
          : '没有新增记录'
        : '预览记录';
  }
  function clear() {
    pending = null;
    preview.textContent = error.textContent = '';
    lock(false);
  }
  file.onchange = async () => {
    clear();
    field.value = '';
    const choice = file.files[0];
    if (!choice) return;
    lock(true);
    try {
      if (choice.size > 8388608) throw Error('单次文件不能超过 8 MiB。');
      field.value = await choice.text();
    } catch (err) {
      error.textContent = err.message;
    } finally {
      lock(false);
    }
  };
  field.oninput = () => {
    file.value = '';
    clear();
  };
  button.onclick = async (event) => {
    if (!event.isTrusted || busy) return;
    lock(true);
    error.textContent = '';
    try {
      if (pending) {
        const { token, data, added } = pending;
        const saved = await post('experiment-append', { data, token });
        modal.close();
        toast(
          saved.added.length
            ? '已追加 ' + saved.added.length + ' 条记录，研究判断待复核。'
            : '这些记录已保存，无需重复追加。',
        );
        move(recordPath(data.project, added.at(-1)).slice(1));
        return;
      }
      let data;
      try {
        data = JSON.parse(field.value.trim());
      } catch {
        throw Error('无法解析 JSON，请检查文件或粘贴内容。');
      }
      const { token, added, duplicates, project, projectLabel, records } = await post(
        'experiment-preview',
        data,
      );
      pending = { token, added, data };
      const fresh = new Set(added);
      preview.innerHTML = `<strong>${esc(projectLabel || project)} · 新增 ${added.length} 条 · 重复 ${duplicates.length} 条</strong>
        <ul>${records
          .map(
            (
              r,
            ) => `<li><small>${fresh.has(r.id) ? '新增' : '跳过重复'} · ${esc(nameOf(r))} · ${esc(statuses[r.status])}
        · ${r.metrics.length} 个数值 · ${r.evidence.length} 条依据</small><details><summary>${esc(r.title)}</summary>
          ${note('问题', r.question)}${note('改动', r.change)}${note('结果', r.result)}
          ${note('注意', r.warnings.join(' '))}</details></li>`,
          )
          .join('')}</ul>`;
      preview.scrollIntoView({ block: 'nearest' });
    } catch (err) {
      clear();
      error.textContent = err.message;
    } finally {
      lock(false);
    }
  };
}

// The overview is a reading aid, not a new synthesis. Do not mix outcomes of
// different trials, rank by a measure, or infer a comparison from their order.
function originals(rows, sources) {
  return unique(
    rows.flatMap((r) =>
      r.evidence.filter((e) => ['pending', 'source', 'approved'].includes(e.status)).map((e) => e.item),
    ),
  )
    .map((id) => sources.get(id))
    .filter(Boolean);
}
function files(title, docs, extra = '') {
  if (!docs.length) return '';
  return `<details class="exp-files"><summary>${icon('folder', 16)} ${title} <small>${docs.length}</small> ${icon('down', 14)}</summary>
    ${extra ? `<p class="exp-muted">${extra}</p>` : ''}
    ${docs.map((d) => `<a href="#read/${esc(d.id)}">${icon('file', 15)}<span>${esc(d.label || d.title)}</span></a>`).join('')}</details>`;
}
const hasPair = (r) => r.comparisons.some((c) => c.comparable);
function excerpt(rows, byId) {
  const r = rows.find(hasPair) || rows.find((v) => v.metrics.length);
  if (!r) return '';
  const base = byId.get(r.baseline);
  const paired = !!base && hasPair(r);
  const items = metricPairs(r, base).filter((p) => (paired ? p.diff?.comparable : p.b));
  const picked = items.slice(0, 3);
  return `<section class="exp-section exp-sample"><header><h3>${paired ? '基线对照' : '测量记录'}</h3>
    <a class="quiet" href="${recordPath(r.project, r.id)}?metric=">查看全部指标 ${icon('next', 14)}</a></header>
   <div class="exp-meta"><span>${paired ? '本版' : '记录'} · ${recordLink(r)}</span>${paired ? `<span>基线 · ${recordLink(base)}</span>` : ''}</div>
   ${base && !paired ? '<p class="exp-caution">基线口径不一致，仅显示本版原值。</p>' : ''}
   <small class="exp-horizontal-hint" hidden>左右滑动查看完整数字。</small>
   <div class="exp-scroll" role="region" tabindex="0" aria-label="测量摘录"><table>
    <thead><tr><th scope="col">指标${items.length > picked.length ? ` · 前 ${picked.length} / ${items.length} 项` : ''}</th>${paired ? '<th scope="col">基线</th>' : ''}<th scope="col">本版</th>${paired ? '<th scope="col">差值</th>' : ''}</tr></thead>
    <tbody>${picked
      .map(
        ({ metric: m, a, b, diff }) => `<tr>
      <th scope="row">${esc([m.name, m.period].filter(Boolean).join(' · '))}<small>分母 / 样本 ${esc(m.denominator)}${m.basis ? ' · ' + esc(m.basis) : ''}</small></th>
      ${paired ? metricCell(a, { commonDenominator: true }) : ''}${metricCell(b, { commonDenominator: true })}${paired ? deltaCell(diff) : ''}</tr>`,
      )
      .join('')}</tbody></table></div></section>`;
}
function brief(rows, byId, sources, atlas) {
  const last = rows[0],
    first = rows.at(-1),
    refs = originals(rows, sources);
  const place = atlas.projects.find((p) => p.projects.includes(last.project));
  const related = atlas.groups.find((g) => g.project === last.project && g.name === questionOf(last));
  return `<article class="exp-brief">
   <header><div class="exp-meta">${statusTag(last)}${reviewTag(last)}<span>${rows.length} 条记录</span></div>
     <a class="secondary" data-open-record href="${recordPath(last.project, last.id)}">查看记录 ${icon('next', 15)}</a></header>
   <h2>${esc(questionOf(last))}</h2>
   ${
     place
       ? `<div class="exp-meta"><a href="${projectURL(place.id)}">${icon('network', 14)}${esc(place.label)}</a>
    ${related ? `<a href="#wiki/${encodeURIComponent(related.path)}">${icon('book', 14)}${esc(atlas.locate(related.path)?.branch.label || related.path)}</a>` : ''}</div>`
       : ''
   }
   ${first.question !== questionOf(last) ? note('最初的问题', first.question) : ''}
   <section class="exp-observation"><div class="exp-meta">最近收录 · ${recordLink(last)}</div>
     <p>${esc(last.result || '尚未记录结果。')}</p>
     ${note(last.effective ? '已审判断' : '记录中的判断 · ' + reviewName(last), last.conclusion)}
     ${note('局限', last.limitations)}${note('下一步', last.next)}
     ${last.warnings.length ? `<p class="exp-muted">依据状态 · ${esc(last.warnings.join(' '))}</p>` : ''}</section>
   ${files('相关原文与数据', refs)}
   ${excerpt(rows, byId)}
   <section class="exp-section exp-milestones"><header><h3>研究经过</h3>
   <a class="quiet" href="${recordPath(last.project, last.id)}?view=compare">多版对照 ${icon('next', 14)}</a></header>
   ${rows
     .toReversed()
     .map(
       (r) => `<a href="${recordPath(r.project, r.id)}">
      <div class="exp-meta">${statusTag(r)}<span>${esc(r.stage || r.version)}</span>${r.counteredBy.length ? '<span class="exp-alert">有反证</span>' : ''}${r.supersededBy.length ? '<span>已有新版</span>' : ''}<span>${reviewName(r)}</span></div>
      <strong>${esc(r.title)}</strong>${r.result && r !== last ? `<p>${esc(r.result)}</p>` : ''}${icon('next', 16)}
    </a>`,
     )
     .join('')}</section></article>`;
}
function overview(project, records, groups, selected, byId, sources, atlas) {
  const all = originals(records, sources);
  const cited = new Set(records.flatMap((r) => r.evidence.map((e) => e.item)));
  const extra = [...sources.values()].filter((d) => d.linked?.project === project && !cited.has(d.id));
  return `<section class="exp-summary" aria-label="项目总览">
    <div class="exp-totals">${[
      [groups.size, '个问题'],
      [records.length, '条记录'],
      [all.length, '份引用原件'],
      [records.filter(filters.failed).length, '条失败或无定论'],
      [records.filter(filters.effective).length, '条已审生效'],
    ]
      .map(([n, t]) => `<span><b>${n}</b> ${t}</span>`)
      .join('')}</div>
    <a class="quiet" href="#library?project=${encodeURIComponent(project)}">项目资料 ${icon('next', 14)}</a></section>
    <div class="exp-index"><aside>
    ${files('配套数据', extra, '保存在这个项目中，未被当前实验直接引用。')}
    <header><strong>研究问题</strong><small>最近收录在前</small></header>
    ${groups.size > 6 ? `<label class="exp-narrow">${icon('search', 16)}<input type="search" placeholder="筛选研究问题" aria-label="筛选研究问题"></label>` : ''}
    <nav aria-label="研究问题">${[...groups]
      .map(([name, items]) => {
        const count = items.filter(filters.failed).length;
        return `<button data-exp="group" data-id="${esc(items[0].id)}" aria-pressed="${name === questionOf(selected)}"><strong>${esc(name)}</strong>
      <small>${items.length} 条记录 · ${originals(items, sources).length} 份原件${count ? ' · ' + count + ' 条失败或无定论' : ''}</small></button>`;
      })
      .join('')}<p class="exp-muted" hidden>没有匹配的问题</p></nav>
    ${choose(
      'overview',
      '研究问题',
      [...groups].map(([q, items]) => [items[0].id, q + ' · ' + items.length + ' 条']),
      groups.get(questionOf(selected))[0].id,
    )}
    </aside><div class="exp-detail">${brief(groups.get(questionOf(selected)), byId, sources, atlas)}</div></div>`;
}

export async function experiments(main, hash, move, docs, atlas) {
  const [path, rawParams] = hash.split('?');
  const [, explicitProject, id] = path.split('/').map(decodeURIComponent);
  const params = new URLSearchParams(rawParams);
  const waiting = main.firstElementChild;
  const { project, projects, records, frontier } = await api(
    'experiments' + (explicitProject ? '?project=' + encodeURIComponent(explicitProject) : ''),
  );
  if (!waiting?.isConnected) return;
  if (
    (explicitProject && !projects.some((p) => p.project === explicitProject)) ||
    (id && !records.some((r) => r.id === id)) ||
    (!id && params.has('group') && !records.some((r) => r.id === params.get('group')))
  ) {
    main.innerHTML = empty(
      'info',
      '找不到这个实验',
      '请核对项目和版本是否还在本机资料库中。',
      '<a href="#experiments" class="secondary">查看现有项目</a>',
    );
    return;
  }
  const byId = new Map(records.map((r) => [r.id, r]));
  const sources = new Map(docs.map((d) => [d.id, d]));
  const current = byId.get(id) || byId.get(params.get('group')) || records[0];
  const index = current && !id;
  const groups = groupBy(records, questionOf);
  const scope = current ? groups.get(questionOf(current)) : [];
  const ids = new Set(scope.map((r) => r.id));
  const next = (frontier?.tasks || []).filter((task) => ids.has(task.id));
  const queue = (frontier?.reviewQueue || []).filter((id) => ids.has(id)).map((id) => byId.get(id));
  let mode = ['compare', 'follow'].includes(params.get('view')) ? params.get('view') : 'line';
  let metric = params.get('metric') ?? undefined;
  let branch = scope.some((r) => r.branch === params.get('branch')) ? params.get('branch') : '';
  let filter = Object.hasOwn(filters, params.get('filter')) ? params.get('filter') : '';
  main.innerHTML = `<div class="exp-workspace"></div>`;
  const frame = $('.exp-workspace', main);
  const widths = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const hint = target.previousElementSibling;
      if (hint) hint.hidden = target.scrollWidth <= target.clientWidth + 1;
    }
  });
  function observeTables() {
    widths.disconnect();
    frame.querySelectorAll('.exp-scroll').forEach((table) => widths.observe(table));
  }
  function address(target = current.id) {
    const args = new URLSearchParams();
    if (mode !== 'line') args.set('view', mode);
    if (metric !== undefined && mode !== 'follow') args.set('metric', metric);
    if (mode === 'line' && branch) args.set('branch', branch);
    if (mode === 'line' && filter) args.set('filter', filter);
    return recordPath(project, target) + (args.size ? '?' + args : '');
  }
  function render() {
    frame.classList.remove('exp-open');
    const views = [
      ['line', '版本脉络'],
      ['compare', '多版对照'],
      ['follow', '后续验证 ' + (next.length + queue.length)],
    ];
    frame.innerHTML = `<header class="exp-top"><h1>实验研究</h1>
      ${
        projects.length
          ? choose(
              'project',
              '研究项目',
              projects.map((p) => [p.project, (p.projectLabel || p.project) + ' · ' + p.total + ' 条']),
              project,
            )
          : ''
      }
      <span class="spacer"></span>
      ${records.length > 1 ? `<button class="quiet" title="查找实验记录" aria-label="查找实验记录" data-exp="find">${icon('search', 16)}<span>查找记录</span></button>` : ''}
      <button class="secondary" data-exp="import" aria-label="导入实验记录">${icon('tray', 16)}导入记录</button></header>
      ${
        !current
          ? empty('flask', '还没有实验记录', '导入一个研究项目，按问题查看各个版本的改动、结果和原始依据。')
          : index
            ? (projects.length <= 5
                ? `<nav class="exp-projects" aria-label="切换项目">${projects.map((p) => `<a href="${recordPath(p.project)}" ${p.project === project ? 'aria-current="page"' : ''}>${esc(p.projectLabel || p.project)} <small>${p.total}</small></a>`).join('')}</nav>`
                : '') + overview(project, records, groups, current, byId, sources, atlas)
            : `<div class="exp-nav">
         <label><a class="exp-back" href="${recordPath(project)}?group=${encodeURIComponent(current.id)}">${icon('prev', 14)}项目总览</a>${choose(
           'question',
           '研究问题',
           [...groups].map(([q, items]) => [items[0].id, q + ' · ' + items.length + ' 版']),
           scope[0].id,
         )}</label>
         <div class="seg" role="group" aria-label="研究视图">${views.map(([v, label]) => `<button aria-pressed="${mode === v}" data-view="${v}">${label}</button>`).join('')}</div>
        </div>
        ${
          mode === 'line'
            ? `<button class="exp-browse" data-exp="browse" aria-expanded="false" aria-controls="exp-sidebar">${icon('list', 16)}查看版本 · ${scope.length} 版 · ${unique(scope.map((r) => r.branch)).length} 条分支 ${icon('down', 14)}</button>
        <div class="exp-body"><aside id="exp-sidebar">${timeline(scope, current, branch, filter, address)}</aside>
          <div class="exp-detail">${record(current, byId, sources, metric, atlas)}</div></div>`
            : `<div class="exp-detail">${mode === 'compare' ? comparison(scope, byId, metric) : followUps(next, queue, byId)}</div>`
        }
        `
      }`;
    const active = $('[aria-current=step], [data-exp=group][aria-pressed=true]', frame);
    if (active) active.scrollIntoView({ block: 'nearest' });
    const search = $('.exp-narrow input', frame);
    if (search)
      search.oninput = () => {
        const text = search.value.trim().toLocaleLowerCase();
        const list = $('.exp-index nav', frame);
        for (const b of list.querySelectorAll('button'))
          b.hidden = !$('strong', b).textContent.toLocaleLowerCase().includes(text);
        $('p', list).hidden = !!$('button:not([hidden])', list);
      };
    observeTables();
  }
  function selectGroup(id) {
    const set = groups.get(questionOf(byId.get(id)));
    if ($('.exp-index [aria-pressed=true]', frame)?.dataset.id === id) return;
    history.pushState(null, '', recordPath(project) + '?group=' + encodeURIComponent(id));
    for (const b of frame.querySelectorAll('[data-exp=group]'))
      b.setAttribute('aria-pressed', String(b.dataset.id === id));
    $('[data-exp-choose=overview]', frame).value = id;
    const view = $('.exp-detail', frame);
    view.innerHTML = brief(set, byId, sources, atlas);
    view.scrollTop = 0;
    observeTables();
  }
  function updateTree() {
    history.replaceState(history.state, '', address());
    $('#exp-sidebar', frame).innerHTML = timeline(scope, current, branch, filter, address);
    $('[aria-current=step]', frame)?.scrollIntoView({ block: 'nearest' });
  }
  frame.onclick = (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    const { view, exp } = button.dataset;
    if (exp === 'group') return selectGroup(button.dataset.id);
    if (view && view !== mode) {
      mode = view;
      history.pushState(null, '', address());
      render();
      $('[data-view="' + mode + '"]', frame).focus({ preventScroll: true });
    }
    if (exp === 'find') return findRecord(records);
    if (exp === 'import') return importRecords(move);
    if (exp === 'copy') return copy(location.origin + '/' + address());
    if (exp === 'reset') {
      branch = filter = '';
      updateTree();
    }
    if (exp === 'browse') {
      const open = frame.classList.toggle('exp-open');
      button.setAttribute('aria-expanded', String(open));
      if (open) $('[aria-current=step]', frame)?.scrollIntoView({ block: 'nearest' });
    }
    if (['proof', 'review', 'values', 'control', 'links'].includes(exp)) {
      const section = $('.exp-' + exp, frame);
      section.tabIndex = -1;
      section.focus({ preventScroll: true });
      section.scrollIntoView({ block: 'start' });
    }
  };
  frame.onchange = (event) => {
    const { value, dataset } = event.target;
    const field = dataset.expChoose;
    if (field === 'overview') return selectGroup(value);
    if (field === 'project') return move(recordPath(value).slice(1));
    if (field === 'question')
      return move(recordPath(project, value).slice(1) + (mode === 'line' ? '' : '?view=' + mode));
    if (field === 'branch' || field === 'filter') {
      if (field === 'branch') branch = value;
      else filter = value;
      updateTree();
    } else if (field === 'metric' || field === 'compare') {
      metric = value;
      history.replaceState(history.state, '', address());
      if (field === 'metric') {
        $('.exp-values', frame).outerHTML = measurements(current, byId.get(current.baseline), metric);
        updateTree();
      } else $('.exp-detail', frame).innerHTML = comparison(scope, byId, metric);
      observeTables();
    }
    $('[data-exp-choose="' + field + '"]', frame)?.focus({ preventScroll: true });
  };
  render();
  return () => widths.disconnect();
}
