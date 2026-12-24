import { tr } from './i18n.js';
import { $, $$, esc, icon } from './ui.js';

export const depths = [
  [tr('快速查证'), tr('核对一个关键问题，先确认原始出处。')],
  [tr('了解案例'), tr('先复核关键概念，再找案例或反例。')],
  [tr('系统学习'), tr('按目标分配给全貌、案例和反例。问题已解决时提前结束。')],
  [tr('交叉验证'), tr('可追加一轮，查证会改变判断的证据缺口。')],
  [tr('深入追查'), tr('可追加两轮，追查尚未核实的说法或相反案例。')],
];
export const defaults = () => ({
  archive: true,
  topic: '',
  channels: ['official', 'github', 'social', 'video'],
  rounds: 3,
});
export const roles = {
  foundation: tr('理解原理'),
  case: tr('还原案例'),
  counter: tr('查找反例'),
  compare: tr('对比做法'),
  verify: tr('核验条件'),
};
export function coverageLine(c) {
  if (!c) return '';
  const count = c.available ? c.originals + ' / ' + c.available : c.originals;
  const details = [
    c.originals && count + ` ${tr('份原文（')}` + c.passages + ` ${tr('段）')}`,
    c.approved && c.approved + ` ${tr('条已审判断或经验')}`,
    c.web && c.web + ` ${tr('份公开选摘')}`,
  ].filter(Boolean);
  return `<small class="agent-coverage-line">${details.length ? `${tr('本次查阅了')} ` + details.join(tr('、')) : tr('当前问题尚无可核对的依据')}</small>`;
}

function taskCard(t, i, onlyLocal) {
  const n = i + 1;
  const online = t.enabled ?? !!t.search;
  return `<section data-research-task="${i}" data-independent="${!!t.independent}" class="research-task">
    <div class="research-line">
      <strong class="task-kind">${String(n).padStart(2, '0')} · ${roles[t.role]}</strong>
      <button type="button" class="quiet" data-remove-task="${i}" aria-label="${tr('移除问题')} ${n}">${tr('移除')}</button>
    </div>
    <label><span>${tr('要回答的问题')}</span><textarea required data-task-field="question" rows="2" maxlength="300" aria-label="${tr('问题')} ${n}">${esc(t.question)}</textarea></label>
    <label><span>${tr('怎样算查清')}</span><textarea required data-task-field="check" rows="2" maxlength="300" aria-label="${tr('问题 {0} 的验证条件', n)}">${esc(t.check)}</textarea></label>
    <div class="research-line">
      <small data-task-match>${t.refs?.length ? `${tr('已有')} ` + t.refs.length + ` ${tr('段相关依据')}` : tr('待查证')}</small>
      <label class="research-project"><input type="checkbox" data-search-toggle aria-label="${tr('问题 {0} 联网补证', n)}" ${online ? 'checked' : ''} ${onlyLocal ? 'disabled' : ''}>${tr('联网补证')}</label>
    </div>
    <label class="public-search" ${online ? '' : 'hidden'}>${tr('公开检索题')}<textarea data-task-field="search" aria-label="${tr('问题 {0} 的公开检索题', n)}" maxlength="600" rows="2" ${online ? 'required' : 'disabled'}>${esc(t.publicText ?? t.search)}</textarea></label>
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
      ? tr('本次只显示调研结果，原件和合集均不自动保存。')
      : n
        ? tr('优先保存核对过的网页正文。只核对到原句时保存选摘，链接单列。综合结论仍需你采纳。')
        : tr('只把本次引用的库内原件编为合集，不新增资料。');
  $('[data-submit-label]', form).textContent = n
    ? `${tr('确认')} ` + n + ` ${tr('个公开问题并调研')}`
    : tr('只用库内资料综合');
  $('[data-plan-cost]', form).textContent =
    n > limit
      ? `${tr('已选')} ` +
        n +
        ` ${tr('个公开问题，超过')} ` +
        limit +
        ` ${tr('轮上限。请减少联网问题或调整上限。')}`
      : n
        ? `${tr('将联网查证')} ` +
          n +
          ` ${tr('个问题，最多')} ` +
          limit +
          ` ${tr('轮。只发送勾选的公开检索题和后续公开发现。')}`
        : tr('本次不公开搜索。接入的 Agent 只用当前范围的片段和已审知识整理讨论稿。');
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
  const controls = `<label class="research-project"><input name="onlyLocal" type="checkbox" ${r.onlyLocal ? 'checked' : ''}>${tr('只用库内资料')}</label>`;
  const settings = `<details class="research-options" ${r.advanced ? 'open' : ''}>
    <summary>${tr('调研设置')}<span>${tr('范围、渠道与查证上限')}</span></summary>
    <div><div class="research-line">${tr('取材范围')}${scopeOptions}</div>
      <small>${formal ? tr('只使用已审来源与结论。') : tr('普通原文可直接总结，复用结论只用已审版本。')} ${tr('切换范围后需重新拟定计划。')}</small>
      ${
        info.online
          ? `<label class="research-line">${tr('联网轮次上限')}<select name="rounds" aria-label="${tr('调研深度')}">${depths.map(([title], i) => `<option value="${i + 1}" ${Number(r.rounds) === i + 1 ? 'selected' : ''}>${title} · ${i + 1} ${tr('轮')}</option>`).join('')}</select></label>
        <div class="research-depth"><strong data-depth>${depth} · ${tr('最多 {0} 轮', Number(r.rounds))}</strong><p data-purpose>${purpose}</p>
        <small>${tr('一轮围绕一个公开问题，可搜索多次，最多选 3 个来源。库内查阅和最终综合不占轮次。')}</small></div>
        <fieldset><legend>${tr('优先查证渠道')}</legend><div class="channel-grid">${Object.entries(
          info.channels,
        )
          .map(
            ([k, v]) =>
              `<label><input name="channels" type="checkbox" value="${k}" ${r.channels.includes(k) ? 'checked' : ''}>${esc(v)}</label>`,
          )
          .join('')}</div></fieldset>
        ${!ready ? controls : ''}
        <label class="research-project"><input type="checkbox" name="project" ${r.project ? 'checked' : ''}>${tr('对照本项目的设计说明')}</label>
        <label>${tr('指定归类')} <small>${tr('可选，留空自动归类')}</small><input name="topic" maxlength="180" value="${esc(r.topic || '')}" autocomplete="off"></label>`
          : ''
      }
    </div>
  </details>`;
  const initial = `<h3>${previous ? tr('接下来想查清什么？') : tr('你想学会什么？')}</h3>
    <p>${info.online ? tr('先查原文和已审经验，再拆出要验证的问题。你看过计划后，才决定是否联网。') : tr('可以先在本机查阅相关原文与已审知识，或交给接入的 Agent 继续。')}</p>
    <label>${tr('学习目标')}<textarea aria-label="${tr('学习目标')}" name="goal" required rows="4" maxlength="2600">${esc(r.goal || '')}</textarea></label>
    <div class="research-line"><small>${icon('library', 14)} ${tr('参考')} · ${esc(scopeName)}</small></div>`;
  const planned = `<div class="research-line"><h3>${tr('确认调研计划')}</h3><button type="button" class="quiet" data-edit-goal>${tr('修改目标')}</button></div>
    <p class="research-goal">${esc(r.goal)}</p>
    ${outline?.outcome ? `<div class="research-outcome"><strong>${tr('完成后能做到')}</strong><p>${esc(outline.outcome)}</p></div>` : ''}
    ${
      gap
        ? `<aside class="research-gap"><strong>${tr('已有依据与缺口')}</strong><p>${esc(gap.text)}</p>${coverageLine(outline.coverage)}
      ${(outline.updates || []).map((c) => `<small>${esc(c.path)} · ${tr('新增 {0} · 改版 {1} · 移出', c.added, c.revised)} ${c.removed}</small>`).join('')}
      ${refs.map((n) => evidenceCard(outline.evidence[n - 1], n - 1)).join('')}</aside>`
        : ''
    }
    ${
      showPlan
        ? `<div class="research-line"><strong>${tr('分析任务')} · ${r.tasks.length}</strong>${controls}</div>
      <div class="research-tasks">${r.tasks.map((t, i) => taskCard(t, i, r.onlyLocal)).join('')}</div>
      <button class="quiet" type="button" data-add-task>${icon('plus', 15)}${tr('补充问题')}</button>
      <label class="research-project" ${canSplit(r.tasks) ? '' : 'hidden'}><input type="checkbox" name="parallel" ${r.parallel ? 'checked' : ''}>${tr('前两个独立问题并行查证，分别核对出处')}</label>`
        : `<label>${tr('公开检索题')} <small>${tr('可修改')}</small><textarea aria-label="${tr('公开检索题')}" name="publicQuery" required rows="3" maxlength="600">${esc(r.publicQuery || '')}</textarea></label>`
    }
    ${showPlan ? `<div class="research-archive"><label class="research-project"><input name="archive" type="checkbox" ${r.archive !== false ? 'checked' : ''}>${tr('收录原文并生成阅读合集')}</label><small data-archive-policy></small></div>` : ''}
    <div class="research-route">${icon('folder', 16)}<span>${tr('收录主题')} ·  <strong data-route>${esc(r.topic?.trim() || outline?.topic || r.previousTopic || tr('自动归类'))}</strong></span></div>`;
  return `<form id="research-form" class="research-form">
    ${ready ? planned : initial}
    ${settings}
    ${r.error ? `<p class="agent-warn" role="alert">${esc(r.error)}</p>` : ''}
    ${
      info.online
        ? `<small data-plan-cost aria-live="polite">${ready ? tr('请检查检索题中是否有私人信息。') : tr('拟定计划时，Agent 会收到目标和必要的库内片段。')}</small>
      <button class="primary" type="submit" ${!ready ? 'data-outline' : ''}>${icon(ready ? 'magnify' : 'spark', 16)}<span data-submit-label>${ready ? tr('确认并开始调研') : tr('生成调研计划')}</span></button>`
        : ''
    }
    ${
      !ready
        ? `<button type="button" class="${info.online ? 'quiet' : 'primary'}" data-brief>${icon('search', 15)}${tr('仅查看库内依据')}</button>
       <div data-brief-result aria-live="polite"></div>`
        : ''
    }
    ${!info.online ? `<button class="secondary" type="submit">${tr('准备采集要求')}</button>` : ''}
  </form>`;
}
