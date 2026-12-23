import { $, esc, icon, api, post, copy, empty, toast, spin } from './ui.js';
import { itemActions } from './collection.js';

const labels = {
  candidate: '待本人审核',
  approved: '已批准',
  suspended: '已暂停',
  withdrawn: '已撤回',
  replaced: '已替换',
};
const actions = {
  trash: '移入回收站',
  restore: '恢复记录',
  propose: '提议候选策略',
  approve: '批准策略',
  withdraw: '撤回策略',
  grant: '授予只读权限',
  revoke: '撤销授权',
  replace: '由新版替换',
};
const purposes = { replay: '回放', analysis: '分析' };
const reviewed = {
  pending: '待复核',
  approved: '已复核',
  weakened: '可信度降低',
  invalid: '已失效',
  withdrawn: '已撤回',
};
const route = (project, id) =>
  '#strategies/' + encodeURIComponent(project) + (id ? '/' + encodeURIComponent(id) : '');
const sourcePath = (project, id) =>
  '#experiments/' + encodeURIComponent(project) + '/' + encodeURIComponent(id);
const time = (value) => new Date(value).toLocaleString('zh-CN', { hour12: false });
const active = (grant) => !grant.revoked && grant.active && Date.parse(grant.expires) > Date.now();
const tag = (row) =>
  `<span class="badge ${row.status === 'candidate' ? 'pending' : row.status === 'approved' ? '' : 'exp-off'}">${esc(labels[row.status])}</span>`;
const status = (e) =>
  e.effective ? '已复核' : e.review === 'approved' ? '复核暂停生效' : reviewed[e.review];
const describe = (row) => `${esc(row.title)} · ${esc(row.version)}`;
const restricted = '仅限指定 Agent 在有效期内按授权用途只读查询。禁止下单、执行或外发。';

function proposal(data, previous, from) {
  const selections = new Set([...(previous?.experiments || []), from].filter(Boolean));
  const experiments = [...data.experiments].sort(
    (a, b) => Number(selections.has(b.id)) - Number(selections.has(a.id)),
  );
  const field = (key, name) =>
    `<label>${name}<textarea name="${key}" rows="3" required maxlength="4000">${esc(previous?.[key])}</textarea></label>`;
  return `<p>${previous ? '基于「' + describe(previous) + '」提议新版。' : ''}保存后进入候选列表，不会批准策略或授予权限。</p>
    <div class="strategy-fields">
      <label>策略名称<input name="title" required maxlength="220" value="${esc(previous?.title)}"></label>
      <label>版本<input name="version" required maxlength="80"></label>
    </div>
    ${field('rule', '策略规则')}${field('conditions', '适用条件')}${field('stop', '停止条件')}
    <fieldset><legend>原始实验依据</legend>
      <small>选择 1 至 32 项。依据须全部复核有效，且至少有一项完成的实验，才能申请批准。</small>
      <div class="strategy-checks">${experiments
        .map(
          (e) =>
            `<label><input name="experiments" type="checkbox" value="${esc(e.id)}" ${selections.has(e.id) ? 'checked' : ''}>
        <span>${esc(e.title)}</span><small>${status(e)}</small></label>`,
        )
        .join('')}</div>
    </fieldset>`;
}
function grantFields(row) {
  return `<p>${describe(row)}。${restricted}</p>
    <label>Agent 名称<input name="agent" required maxlength="120" autocomplete="off"></label>
    <div class="strategy-fields">
      <label>用途<select name="purpose" required>
        <option value="">选择一项用途</option>
        <option value="analysis">仅分析</option><option value="replay">仅回放</option>
      </select></label>
      <label>截止时间（本机时区）<input type="datetime-local" name="expires" required></label>
    </div>`;
}
function prepare(action, data, row, form, grantId, draftId) {
  const request = { type: 'strategy', action, project: data.project };
  const values = new FormData(form);
  if (action === 'propose') {
    const experiments = values.getAll('experiments');
    if (!experiments.length || experiments.length > 32) throw Error('请选择 1 至 32 项实验依据。');
    const draft = { id: draftId, previous: row?.id || '', experiments };
    for (const field of ['title', 'version', 'rule', 'conditions', 'stop'])
      draft[field] = values.get(field).trim();
    return { ...request, draft };
  }
  const { id, token, status, revision } = row;
  Object.assign(request, { id, token, status, revision });
  if (action === 'revoke') request.grantId = grantId;
  if (action === 'grant') {
    const date = new Date(values.get('expires'));
    if (!(date.getTime() > Date.now())) throw Error('请选择将来的截止时间。');
    request.grant = {
      agent: values.get('agent').trim(),
      purpose: values.get('purpose'),
      expires: date.toISOString(),
    };
  }
  return request;
}
function summary(action, row, request, { title, detail }) {
  const messages = {
    propose: '本次只保存候选版本，实验复核与策略批准均保持原状。',
    approve:
      (row?.previous ? '这将替换上一版策略。' : '') + '批准本版不会授予任何 Agent 权限，旧版授权不会转移。',
    withdraw: '撤回后，本版和关联的只读授权将停止使用。',
    grant: restricted,
    revoke: '该凭证将立即失效，其他授权保持原状。',
  };
  const grant = request.grant || row?.grants.find((g) => g.id === request.grantId);
  return `<h3>${esc(title)}</h3>
    ${detail?.brief ? `<p>${esc(detail.brief)}</p>` : ''}
    ${grant ? `<strong>${esc(grant.agent)} · 仅${purposes[grant.purpose]} · 截至 ${esc(time(grant.expires))}</strong>` : ''}
    ${detail?.summary ? `<div class="strategy-summary">${esc(detail.summary)}</div>` : ''}
    <p class="advice">${messages[action]}</p>
    <label>审核反馈 <small>${action === 'propose' ? '可选' : '必填'}</small>
      <textarea rows="3" maxlength="600" ${action === 'propose' ? '' : 'required'}></textarea>
    </label>`;
}
// Keep the one-time credential only in the copy handler until this dialog closes.
function handoff(dialog, row, grant, result) {
  $('.modal-h h2', dialog).textContent = '只读授权已创建';
  $('.modal-body', dialog).innerHTML = `<h3>${esc(grant.agent)} · 仅${purposes[grant.purpose]}</h3>
    <p>截至 ${esc(time(grant.expires))}。${restricted}</p>
    <p>凭证仅本次可复制，关闭后无法再次读取。请交由获准的本机程序从标准输入传给 <code>./library inspect strategy --json</code>。请勿粘贴到命令行参数、聊天或模型输入。</p>
    <p role="status"></p>`;
  $('.modal-foot', dialog).innerHTML =
    '<button class="secondary" data-dismiss>关闭</button><button class="primary" data-credential>复制查询凭证</button>';
  const button = $('[data-credential]', dialog);
  button.onclick = async (event) => {
    if (!event.isTrusted) return;
    const payload = {
      project: row.project,
      id: row.id,
      version: row.version,
      agent: grant.agent,
      purpose: grant.purpose,
      grantId: result.grantId,
      secret: result.secret,
    };
    await copy(JSON.stringify(payload));
    if (dialog.open) $('[role=status]', dialog).textContent = '请按保密凭证处理，使用后清除剪贴板。';
  };
  dialog.addEventListener(
    'close',
    () => {
      button.onclick = null;
    },
    { once: true },
  );
  button.focus();
}

function ownerAction(data, row, action, move, { from, grantId } = {}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'strategy-dialog';
  dialog.setAttribute('aria-labelledby', 'strategy-dialog-title');
  const edit = action === 'propose' || action === 'grant';
  const title = action === 'approve' && row.status === 'suspended' ? '重新审核策略' : actions[action];
  const draftId = action === 'propose' ? crypto.randomUUID() : '';
  dialog.innerHTML = `<div class="modal-h"><h2 id="strategy-dialog-title">${title}</h2>
    <button class="square" data-dismiss aria-label="关闭">${icon('close')}</button></div>
    <div class="modal-body">
      <form autocomplete="off" ${edit ? '' : 'hidden'}>${action === 'propose' ? proposal(data, row, from) : action === 'grant' ? grantFields(row) : ''}</form>
      <div data-plan hidden></div><div class="decision-error" role="alert"></div>
    </div>
    <div class="modal-foot"><button class="secondary" data-dismiss>取消</button>
      <button class="quiet" data-edit hidden>返回修改</button><div class="spacer"></div>
      <button class="primary" data-proceed>预览</button></div>`;
  document.body.append(dialog);
  const form = $('form', dialog),
    plan = $('[data-plan]', dialog),
    error = $('[role=alert]', dialog);
  const proceed = $('[data-proceed]', dialog),
    back = $('[data-edit]', dialog);
  let busy = false,
    ticket = '',
    request,
    after = '';
  function lock(state) {
    busy = state;
    dialog.querySelectorAll('button,form :is(input,textarea,select)').forEach((b) => (b.disabled = state));
    proceed.innerHTML = busy ? spin() : ticket ? '确认' + title : '预览';
  }
  async function preview() {
    if (busy || !form.reportValidity()) return;
    error.textContent = '';
    try {
      request = prepare(action, data, row, form, grantId, draftId);
      lock(true);
      const checked = await post('review-preview', request);
      ticket = checked.ticket;
      plan.innerHTML = summary(action, row, request, checked);
      plan.hidden = false;
      form.hidden = true;
      back.hidden = !edit;
      dialog.scrollTop = 0;
      $('textarea', plan).focus({ preventScroll: true });
    } catch (e) {
      error.textContent = e.message;
      if (!edit) proceed.hidden = true;
    } finally {
      lock(false);
    }
  }
  async function confirm() {
    const feedback = $('textarea', plan).value.trim();
    if (!feedback && action !== 'propose') {
      error.textContent = '请先说明本次审核或授权的依据。';
      $('textarea', plan).focus();
      return;
    }
    lock(true);
    try {
      const result = await post('review-confirm', { ticket, feedback });
      after = route(data.project, request.draft?.id || row.id).slice(1);
      document.dispatchEvent(new Event('library:reviewed'));
      if (action === 'grant') {
        if (!result?.secret || !result?.grantId) throw Error('请重新核对授权状态。凭证未返回。');
        handoff(dialog, row, request.grant, result);
      } else {
        dialog.close();
        toast(action === 'propose' ? '候选策略已保存，待本人审核。' : title + '已完成。');
      }
    } catch (e) {
      error.textContent = e.message + ' 请重新预览核对。';
      proceed.hidden = true;
    } finally {
      lock(false);
    }
  }
  form.onsubmit = (e) => {
    e.preventDefault();
    if (e.isTrusted && !ticket) preview();
  };
  dialog.oncancel = (e) => {
    if (busy) e.preventDefault();
  };
  dialog.onclick = (e) => {
    if (!e.isTrusted || busy) return;
    if (e.target.closest('[data-dismiss]')) return dialog.close();
    if (e.target.closest('[data-edit]')) {
      ticket = '';
      error.textContent = plan.textContent = '';
      plan.hidden = back.hidden = true;
      proceed.hidden = form.hidden = false;
      lock(false);
    }
    if (e.target.closest('[data-proceed]')) return ticket ? confirm() : preview();
  };
  dialog.onclose = () => {
    dialog.remove();
    if (after) move(after);
  };
  dialog.showModal();
  if (!edit) preview();
}

function grantsPanel(row) {
  const entries = row.grants
    .map((g) => {
      const state = g.revoked
        ? '已撤销'
        : Date.parse(g.expires) <= Date.now()
          ? '已到期'
          : active(g)
            ? '有效'
            : '已停用';
      return `<li><div><strong>${esc(g.agent)} · 仅${purposes[g.purpose]}</strong>
      <small>${state} · 截至 ${esc(time(g.expires))}</small></div>
      ${!g.revoked && Date.parse(g.expires) > Date.now() && row.actions.includes('revoke') ? `<button class="quiet" data-strategy="revoke" data-grant="${esc(g.id)}">撤销授权</button>` : ''}</li>`;
    })
    .join('');
  return `<section class="exp-section strategy-grants"><header><h3>Agent 只读授权</h3>
    ${row.actions.includes('grant') ? '<button class="secondary" data-strategy="grant">新增授权</button>' : ''}</header>
    <p class="exp-muted">${restricted}回放和分析须分别授权。</p>
    ${entries ? `<ul>${entries}</ul>` : '<p>暂无授权。</p>'}</section>`;
}
function strategy(row, data) {
  const evidence = new Map(data.experiments.map((e) => [e.id, e]));
  const previous = data.records.find((r) => r.id === row.previous);
  const newer = data.records.filter((r) => r.previous === row.id);
  const refs = row.experiments.map((id) => {
    const e = evidence.get(id);
    return e
      ? `<li><a href="${sourcePath(data.project, id)}">${icon('flask', 15)}${esc(e.title)}</a><small>${status(e)}</small></li>`
      : '<li class="exp-alert">关联实验已不可用。</li>';
  });
  const link = (r) => `<a href="${route(data.project, r.id)}">${describe(r)}</a>`;
  const count = row.grants.filter(active).length;
  return `<article class="exp-record strategy-record"><header><div class="exp-meta">${tag(row)}
    <span>${esc(row.version)}</span><span data-grant-count>${count ? count + ' 项有效只读授权' : '未向 Agent 开放'}</span></div>
    <div class="exp-meta">${itemActions(row, 'strategy')}<button class="quiet" data-strategy="copy">${icon('link', 14)}复制链接</button></div></header>
    <h2>${esc(row.title)}</h2>
    ${row.warnings.length ? `<ul class="exp-warnings">${row.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
    <div class="strategy-rule"><h3>策略规则</h3><p>${esc(row.rule)}</p></div>
    <section class="exp-section"><h3>适用条件</h3><p>${esc(row.conditions)}</p></section>
    <section class="exp-section"><h3>停止条件</h3><p>${esc(row.stop)}</p></section>
    <section class="exp-section strategy-evidence"><h3>实验依据 <small>${refs.length} 项</small></h3><ul>${refs.join('')}</ul></section>
    <section class="exp-section strategy-decisions"><header><h3>本人审核</h3>
      <div class="exp-meta">
        ${row.actions.includes('withdraw') ? '<button class="quiet exp-alert" data-strategy="withdraw">撤回策略</button>' : ''}
        ${row.replacedBy ? '' : '<button class="secondary" data-strategy="new-version">提议新版</button>'}
        ${row.actions.includes('approve') ? `<button class="primary" data-strategy="approve">${row.status === 'suspended' ? '重新审核策略' : '批准策略'}</button>` : ''}
      </div></header>
      <p class="exp-muted">策略批准和 Agent 授权分开办理。替换版本后需要重新授权。</p>
      ${previous ? `<p>上一版　${link(previous)}</p>` : ''}
      ${newer.length ? `<p>后续版本　${newer.map(link).join('、')}</p>` : ''}
    </section>
    <div data-grants>${grantsPanel(row)}</div>
    ${
      row.history.length
        ? `<section class="exp-section strategy-log"><h3>审核与授权记录</h3>
      ${row.history
        .map(
          (h) => `<div><small>${esc(time(h.time))} · ${esc(actions[h.action] || h.action)}</small>
      ${h.feedback ? `<p>${esc(h.feedback)}</p>` : ''}</div>`,
        )
        .join('')}</section>`
        : ''
    }
  </article>`;
}
export async function strategies(main, hash, move) {
  const [path, query] = hash.split('?');
  const [, requested, id] = path.split('/').map(decodeURIComponent);
  const params = new URLSearchParams(query);
  const from = params.get('from'),
    evidence = params.get('evidence');
  const waiting = main.firstElementChild;
  const data = await api('strategies' + (requested ? '?project=' + encodeURIComponent(requested) : ''));
  if (!waiting?.isConnected) return;
  const { project, projects, experiments } = data;
  const records = evidence ? data.records.filter((r) => r.experiments.includes(evidence)) : data.records;
  const row = id ? records.find((r) => r.id === id) : records[0];
  if (
    (requested && !projects.some((p) => p.project === requested)) ||
    (id && !row) ||
    [from, evidence].some((ref) => ref && !experiments.some((e) => e.id === ref))
  ) {
    main.innerHTML = empty(
      'info',
      '找不到该策略或实验',
      '请核对当前项目与版本。',
      '<a class="secondary" href="#strategies">查看策略库</a>',
    );
    return;
  }
  const link = (key) => route(project, key) + (evidence ? '?evidence=' + encodeURIComponent(evidence) : '');
  main.innerHTML = `<div class="exp-workspace strategy-space">
    <header class="exp-top"><h1>策略库</h1>
    ${projects.length ? `<select aria-label="策略项目" data-project>${projects.map((p) => `<option value="${esc(p.project)}" ${project === p.project ? 'selected' : ''}>${esc(p.projectLabel || p.project)}</option>`).join('')}</select>` : ''}
    ${experiments.length && row ? `<button class="secondary" data-strategy="new">${icon('plus', 15)}提议策略</button>` : ''}</header>
    <div class="strategy-nav">
      <p>${
        evidence
          ? `仅显示「${esc(experiments.find((e) => e.id === evidence).title)}」关联策略。<a href="${route(project)}">全部策略</a>`
          : '实验复核不会批准策略。策略获批后，还需单独授权 Agent 才能只读查询。'
      }</p>
      ${project ? `<a class="quiet" href="#experiments/${encodeURIComponent(project)}">${icon('flask', 14)}查看实验</a>` : ''}
    </div>
    ${
      row
        ? `<label class="strategy-picker">选择版本<select data-select-strategy>${records.map((r) => `<option value="${esc(r.id)}" ${row.id === r.id ? 'selected' : ''}>${describe(r)} · ${labels[r.status]}</option>`).join('')}</select></label>
      <div class="exp-body"><nav class="strategy-index" aria-label="策略版本">
       ${records
         .map(
           (r) => `<a href="${link(r.id)}" ${row.id === r.id ? 'aria-current="page"' : ''}>
       <strong>${esc(r.title)}</strong><div class="exp-meta"><span>${esc(r.version)}</span>${tag(r)}</div></a>`,
         )
         .join('')}
      </nav><div class="exp-detail">${strategy(row, data)}</div></div>`
        : empty(
            'target',
            evidence ? '暂无关联策略' : '暂无策略',
            experiments.length
              ? '选择实验依据，写明规则、适用条件和停止条件，提交给本人审核。'
              : '先在实验研究中保存可核对的实验。',
            experiments.length
              ? `<button class="primary" data-strategy="new">${icon('plus', 16)}提议策略</button>`
              : '<a class="secondary" href="#experiments">查看实验研究</a>',
          )
    }
  </div>`;
  const frame = $('.strategy-space', main);
  frame.onchange = (e) => {
    if (e.target.matches('[data-project]')) move(route(e.target.value).slice(1));
    if (e.target.matches('[data-select-strategy]')) move(link(e.target.value).slice(1));
  };
  frame.onclick = (event) => {
    const button = event.target.closest('[data-strategy]');
    if (!button || !event.isTrusted) return;
    const { strategy: action, grant } = button.dataset;
    if (action === 'copy') return copy(location.origin + '/' + route(project, row.id));
    if (action === 'new' || action === 'new-version')
      return ownerAction(data, action === 'new' ? null : row, 'propose', move, { from: evidence });
    if (row.actions.includes(action)) ownerAction(data, row, action, move, { grantId: grant });
  };
  $('.strategy-index [aria-current]', frame)?.scrollIntoView({ block: 'nearest' });
  if (from) {
    history.replaceState(history.state, '', route(project, id));
    ownerAction(data, id ? row : null, 'propose', move, { from });
  }
  // Update an open page when a read grant expires. Server-side checks remain authoritative.
  let timer;
  function onExpiry() {
    const live = row.grants.filter(active);
    const nearest = Math.min(...live.map((g) => Date.parse(g.expires)));
    if (!Number.isFinite(nearest)) return;
    timer = setTimeout(
      () => {
        if (!frame.isConnected) return;
        const count = row.grants.filter(active).length;
        $('[data-grant-count]', frame).textContent = count ? count + ' 项有效只读授权' : '未向 Agent 开放';
        $('[data-grants]', frame).innerHTML = grantsPanel(row);
        onExpiry();
      },
      Math.min(2147483647, nearest - Date.now() + 1),
    );
  }
  if (row) onExpiry();
  return () => clearTimeout(timer);
}
