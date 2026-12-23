import { $, $$, esc, icon } from './ui.js';

export const depths = [
  ['快速查证', '核对一个关键问题，先确认原始出处。'],
  ['了解案例', '先复核关键概念，再找案例或反例。'],
  ['系统学习', '按目标分配给全貌、案例和反例。问题已解决时提前结束。'],
  ['交叉验证', '可追加一轮，查证会改变判断的证据缺口。'],
  ['深入追查', '可追加两轮，追查尚未核实的说法或相反案例。'],
];
export const defaults = () => ({
  archive: true,
  topic: '',
  channels: ['official', 'github', 'social', 'video'],
  rounds: 3,
});
export const roles = {
  foundation: '理解原理',
  case: '还原案例',
  counter: '查找反例',
  compare: '对比做法',
  verify: '核验条件',
};
export function coverageLine(c) {
  if (!c) return '';
  const count = c.available ? c.originals + ' / ' + c.available : c.originals;
  const details = [
    c.originals && count + ' 份原文（' + c.passages + ' 段）',
    c.approved && c.approved + ' 条已审判断或经验',
    c.web && c.web + ' 份公开选摘',
  ].filter(Boolean);
  return `<small class="agent-coverage-line">${details.length ? '本次查阅了 ' + details.join('、') : '当前问题尚无可核对的依据'}</small>`;
}

function taskCard(t, i, onlyLocal) {
  const n = i + 1;
  const online = t.enabled ?? !!t.search;
  return `<section data-research-task="${i}" data-independent="${!!t.independent}" class="research-task">
    <div class="research-line">
      <strong class="task-kind">${String(n).padStart(2, '0')} · ${roles[t.role]}</strong>
      <button type="button" class="quiet" data-remove-task="${i}" aria-label="移除问题 ${n}">移除</button>
    </div>
    <label><span>要回答的问题</span><textarea required data-task-field="question" rows="2" maxlength="300" aria-label="问题 ${n}">${esc(t.question)}</textarea></label>
    <label><span>怎样算查清</span><textarea required data-task-field="check" rows="2" maxlength="300" aria-label="问题 ${n} 的验证条件">${esc(t.check)}</textarea></label>
    <div class="research-line">
      <small data-task-match>${t.refs?.length ? '已有 ' + t.refs.length + ' 段相关依据' : '待查证'}</small>
      <label class="research-project"><input type="checkbox" data-search-toggle aria-label="问题 ${n} 联网补证" ${online ? 'checked' : ''} ${onlyLocal ? 'disabled' : ''}>联网补证</label>
    </div>
    <label class="public-search" ${online ? '' : 'hidden'}>公开检索题<textarea data-task-field="search" aria-label="问题 ${n} 的公开检索题" maxlength="600" rows="2" ${online ? 'required' : 'disabled'}>${esc(t.publicText ?? t.search)}</textarea></label>
  </section>`;
}

export function readDraft(form, prior) {
  const data = new FormData(form);
  const rows = $$('[data-research-task]', form);
  const tasks = rows.length
    ? rows.map((row, i) => {
        const old = prior.tasks[i];
        const value = (k) => $('[data-task-field="' + k + '"]', row).value.trim();
        const question = value('question'),
          check = value('check');
        const same = old.question === question && old.check === check;
        const publicText = value('search');
        const enabled = $('[data-search-toggle]', row).checked;
        return {
          ...old,
          question,
          check,
          publicText,
          search: enabled ? publicText : '',
          enabled,
          refs: same ? old.refs : [],
          independent: same && old.independent,
        };
      })
    : undefined;
  return {
    ...defaults(),
    ...prior,
    ...Object.fromEntries(data),
    goal: String(data.get('goal') ?? prior?.goal ?? ''),
    editing: true,
    channels: data.getAll('channels'),
    advanced: !!$('.research-options', form)?.open,
    project: data.has('project'),
    onlyLocal: data.has('onlyLocal'),
    archive: form.elements.archive ? data.has('archive') : (prior?.archive ?? true),
    parallel: data.has('parallel'),
    ready: !!prior?.ready,
    tasks,
  };
}

function canSplit(tasks) {
  const online = tasks?.filter((t) => t.enabled ?? !!t.search);
  return online?.length >= 2 && online.slice(0, 2).every((t) => t.independent && t.role !== 'counter');
}
export function updatePlan(form) {
  if (!form) return;
  const rows = $$('[data-research-task]', form);
  if (!rows.length) return;
  const local = form.elements.onlyLocal.checked;
  const enabled = [];
  for (const row of rows) {
    const toggle = $('[data-search-toggle]', row);
    toggle.disabled = local;
    const online = toggle.checked && !local;
    if (online) enabled.push(row);
    const input = $('[data-task-field=search]', row);
    input.disabled = !online;
    input.required = online;
    input.closest('label').hidden = !online;
    $('[data-remove-task]', row).hidden = rows.length === 1;
  }
  const parallel = form.elements.parallel;
  const available =
    enabled.length >= 2 && enabled.slice(0, 2).every((row) => row.dataset.independent === 'true');
  parallel.disabled = !available;
  if (!available) parallel.checked = false;
  parallel.closest('label').hidden = !available;
  const limit = Number(form.elements.rounds.value);
  const n = enabled.length;
  const policy = $('[data-archive-policy]', form);
  if (policy)
    policy.textContent = !form.elements.archive.checked
      ? '本次只显示调研结果，原件和合集均不自动保存。'
      : n
        ? '优先保存核对过的网页正文。只核对到原句时保存选摘，链接单列。综合结论仍需你采纳。'
        : '只把本次引用的库内原件编为合集，不新增资料。';
  $('[data-submit-label]', form).textContent = n ? '确认 ' + n + ' 个公开问题并调研' : '只用库内资料综合';
  $('[data-plan-cost]', form).textContent =
    n > limit
      ? '已选 ' + n + ' 个公开问题，超过 ' + limit + ' 轮上限。请减少联网问题或调整上限。'
      : n
        ? '将联网查证 ' + n + ' 个问题，最多 ' + limit + ' 轮。只发送勾选的公开检索题和后续公开发现。'
        : '本次不公开搜索。接入的 Agent 只用当前范围的片段和已审知识整理讨论稿。';
  $('[data-plan-cost]', form).classList.toggle('agent-warn', n > limit);
  const add = $('[data-add-task]', form);
  if (add) add.hidden = rows.length >= 5;
}

export function researchView(r, { info, scopeName, scopeOptions, formal, previous, evidenceCard }) {
  const [depth, purpose] = depths[Number(r.rounds) - 1] || depths[2];
  const ready = !!r.ready;
  const outline = r.outline;
  const gap = outline?.paragraphs[0];
  const refs = [...new Set([...(gap?.refs || []), ...(r.tasks || []).flatMap((t) => t.refs || [])])].filter(
    (n) => outline?.evidence[n - 1],
  );
  const showPlan = ready && r.tasks?.length;
  const controls = `<label class="research-project"><input name="onlyLocal" type="checkbox" ${r.onlyLocal ? 'checked' : ''}>只用库内资料</label>`;
  const settings = `<details class="research-options" ${r.advanced ? 'open' : ''}>
    <summary>调研设置<span>范围、渠道与查证上限</span></summary>
    <div><div class="research-line">取材范围${scopeOptions}</div>
      <small>${formal ? '只使用已审来源与结论。' : '普通原文可直接总结，复用结论只用已审版本。'}切换范围后需重新拟定计划。</small>
      ${
        info.online
          ? `<label class="research-line">联网轮次上限<select name="rounds" aria-label="调研深度">${depths.map(([title], i) => `<option value="${i + 1}" ${Number(r.rounds) === i + 1 ? 'selected' : ''}>${title} · ${i + 1} 轮</option>`).join('')}</select></label>
        <div class="research-depth"><strong data-depth>${depth} · 最多 ${Number(r.rounds)} 轮</strong><p data-purpose>${purpose}</p>
        <small>一轮围绕一个公开问题，可搜索多次，最多选 3 个来源。库内查阅和最终综合不占轮次。</small></div>
        <fieldset><legend>优先查证渠道</legend><div class="channel-grid">${Object.entries(info.channels)
          .map(
            ([k, v]) =>
              `<label><input name="channels" type="checkbox" value="${k}" ${r.channels.includes(k) ? 'checked' : ''}>${esc(v)}</label>`,
          )
          .join('')}</div></fieldset>
        ${!ready ? controls : ''}
        <label class="research-project"><input type="checkbox" name="project" ${r.project ? 'checked' : ''}>对照本项目的设计说明</label>
        <label>指定归类 <small>可选，留空自动归类</small><input name="topic" maxlength="180" value="${esc(r.topic || '')}" autocomplete="off"></label>`
          : ''
      }
    </div>
  </details>`;
  const initial = `<h3>${previous ? '接下来想查清什么？' : '你想学会什么？'}</h3>
    <p>${info.online ? '先查原文和已审经验，再拆出要验证的问题。你看过计划后，才决定是否联网。' : '可以先在本机查阅相关原文与已审知识，或交给接入的 Agent 继续。'}</p>
    <label>学习目标<textarea aria-label="学习目标" name="goal" required rows="4" maxlength="2600">${esc(r.goal || '')}</textarea></label>
    <div class="research-line"><small>${icon('library', 14)} 参考 · ${esc(scopeName)}</small></div>`;
  const planned = `<div class="research-line"><h3>确认调研计划</h3><button type="button" class="quiet" data-edit-goal>修改目标</button></div>
    <p class="research-goal">${esc(r.goal)}</p>
    ${outline?.outcome ? `<div class="research-outcome"><strong>完成后能做到</strong><p>${esc(outline.outcome)}</p></div>` : ''}
    ${
      gap
        ? `<aside class="research-gap"><strong>已有依据与缺口</strong><p>${esc(gap.text)}</p>${coverageLine(outline.coverage)}
      ${(outline.updates || []).map((c) => `<small>${esc(c.path)} · 新增 ${c.added} · 改版 ${c.revised} · 移出 ${c.removed}</small>`).join('')}
      ${refs.map((n) => evidenceCard(outline.evidence[n - 1], n - 1)).join('')}</aside>`
        : ''
    }
    ${
      showPlan
        ? `<div class="research-line"><strong>分析任务 · ${r.tasks.length}</strong>${controls}</div>
      <div class="research-tasks">${r.tasks.map((t, i) => taskCard(t, i, r.onlyLocal)).join('')}</div>
      <button class="quiet" type="button" data-add-task>${icon('plus', 15)}补充问题</button>
      <label class="research-project" ${canSplit(r.tasks) ? '' : 'hidden'}><input type="checkbox" name="parallel" ${r.parallel ? 'checked' : ''}>前两个独立问题并行查证，分别核对出处</label>`
        : `<label>公开检索题 <small>可修改</small><textarea aria-label="公开检索题" name="publicQuery" required rows="3" maxlength="600">${esc(r.publicQuery || '')}</textarea></label>`
    }
    ${showPlan ? `<div class="research-archive"><label class="research-project"><input name="archive" type="checkbox" ${r.archive !== false ? 'checked' : ''}>收录原文并生成阅读合集</label><small data-archive-policy></small></div>` : ''}
    <div class="research-route">${icon('folder', 16)}<span>收录主题 ·  <strong data-route>${esc(r.topic?.trim() || outline?.topic || r.previousTopic || '自动归类')}</strong></span></div>`;
  return `<form id="research-form" class="research-form">
    ${ready ? planned : initial}
    ${settings}
    ${r.error ? `<p class="agent-warn" role="alert">${esc(r.error)}</p>` : ''}
    ${
      info.online
        ? `<small data-plan-cost aria-live="polite">${ready ? '请检查检索题中是否有私人信息。' : '拟定计划时，Agent 会收到目标和必要的库内片段。'}</small>
      <button class="primary" type="submit" ${!ready ? 'data-outline' : ''}>${icon(ready ? 'magnify' : 'spark', 16)}<span data-submit-label>${ready ? '确认并开始调研' : '生成调研计划'}</span></button>`
        : ''
    }
    ${
      !ready
        ? `<button type="button" class="${info.online ? 'quiet' : 'primary'}" data-brief>${icon('search', 15)}仅查看库内依据</button>
       <div data-brief-result aria-live="polite"></div>`
        : ''
    }
    ${!info.online ? '<button class="secondary" type="submit">准备采集要求</button>' : ''}
  </form>`;
}
