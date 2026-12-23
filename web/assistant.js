import { coverageLine, readDraft, researchView, updatePlan, defaults, depths } from './research.js';
import { diagramText } from './diagrams.js';
import { $, $$, api, post, icon, esc, button, spin, toast, copy } from './ui.js';
import { reviewButtons } from './decisions.js';
import { roleLabel } from './reader.js';
import { keepReadingPlace } from './navigation.js';
import { connectPanel, projectPanel, workspaceActions } from './project.js';

const agent = (data) => post('agent', data);
const tabs = { ask: '对话', research: '领域调研', daily: '每日观察' };
const actions = {
  ...workspaceActions,
  request: '核对采集要求',
  intake: '添加原件',
  pending: '核对待审稿',
  research: '继续调研',
  study: '准备专题草稿',
  organize: '整理这篇原文',
};
const tools = {
  ask: '问助手',
  find_sources: '查原文',
  find_knowledge: '查已审判断',
  find_experience: '查经验',
  list_sources: '列出资料',
  prepare_request: '拟采集要求',
};
const dailyStatus = { pending: '等待审核', approved: '已采纳', withdrawn: '已撤回', rejected: '已搁置' };
const scopeKey = (s) => JSON.stringify(s);
const cite = (id, part, label, revision) =>
  `<button type="button" class="agent-ref" data-read-pin="${esc(id)}" data-pin="${Number(part)}" data-rev="${Number(revision) || ''}">${icon('file', 14)}<span>${esc(label)}</span>${icon('next', 13)}</button>`;
function evidenceCard(e, i, open = false) {
  const meta =
    e.kind === 'source'
      ? e.status === 'pending'
        ? '原文 · 来源观点'
        : e.status === 'source'
          ? '仅原文'
          : '原文 · 整理已审'
      : '';
  const details = [
    e.author,
    e.role && e.role !== 'author' && roleLabel(e.role),
    e.published && '发布于 ' + e.published.slice(0, 10),
    !e.published && e.accessed && '查阅于 ' + e.accessed,
    meta,
    e.revision && '第 ' + e.revision + ' 版',
    e.location,
  ].filter(Boolean);
  const name = e.originalTitle && e.originalTitle !== e.title ? e.originalTitle : '';
  const overview = e.kind === 'study' && !e.part;
  const pins = e.pins || [];
  return `<details data-evidence="${i + 1}"${open ? ' open' : ''}><summary><span class="ref-n">${i + 1}</span><span>${esc(e.title)}<small>${esc(details.join(' · '))}</small></span></summary>
   ${name ? `<p class="source-original">${esc(name)}</p>` : ''}
   ${e.kind === 'study' ? `<button class="quiet" data-view-edition="${esc(e.id)}" data-rev="${e.revision}" data-section="${e.part}">${overview ? '查看生效总览 · ' + pins.length + ' 处依据' : '核对生效章节'} ${icon('next', 13)}</button>` : ''}
   <blockquote>${esc(e.text)}</blockquote>${e.kind === 'source' ? cite(e.id, e.part, '定位原文 · 第 ' + e.part + ' 段', e.revision) : ''}
   ${e.url ? `<a class="quiet" href="${esc(e.url)}">${icon('link', 14)}核对出处</a>` : ''}
   ${(overview ? pins.slice(0, 3) : pins).map((p) => cite(p.id, p.part, p.label + ' · ' + p.part, p.revision)).join('')}</details>`;
}
function roundView(job, r, i) {
  return `<details class="agent-round"><summary>第 ${r.step} 轮 · ${esc(r.purpose)}<small>打开 ${r.opened} 页 · 核对 ${r.leads.filter((l) => l.matched && l.author).length} 份${r.duplicates ? ' · 去重 ' + r.duplicates + ' 份' : ''}</small></summary>
   ${r.queries.map((q) => `<small>${icon('search', 12)} ${esc(q)}</small>`).join('')}
   <p>${esc(r.finding)}</p>${r.gap ? `<p class="agent-gap">待查证 · ${esc(r.gap)}</p>` : ''}
   ${r.leads
     .map(
       (l, n) => `<article class="agent-lead">
      <a href="${esc(l.url)}">${esc(l.label)} ${icon('link', 13)}</a>
      <small>${esc(l.author || new URL(l.url).hostname)} · ${l.matched && l.author ? (l.verified === 'page' ? '原页逐字匹配' : '片段匹配') : l.opened ? '仅作线索 · 未进入回答依据' : '只见搜索结果'}</small>
      <p>${esc(l.contribution)}</p>
      ${l.quote ? `<blockquote>${esc(l.quote)}</blockquote>` : ''}
      ${l.saved ? cite(l.saved, 1, '原文已入库 · ' + l.label) : l.restricted ? '网页限制留存' : l.quote && l.author && job.status !== 'running' ? `<button class="quiet" data-candidate="${i}-${n}">${icon('plus', 14)}核对并保存选摘</button>` : ''}
      </article>`,
     )
     .join('')}</details>`;
}
const engineLabel = (info, text = false) => {
  const name = text ? info.model : info.primary;
  if (!name) return text ? '资料模型' : '主模型';
  const label = name.replace(
    /^gpt-([0-9.]+)-([a-z]+)$/,
    (_, v, f) => f[0].toUpperCase() + f.slice(1) + ' ' + v,
  );
  return esc(label) + (text ? ' · high' : ' · xhigh');
};
function archiveStatus(job) {
  if (job.archiveError) return `<p class="agent-warn" role="alert">${esc(job.archiveError)}</p>`;
  const b = job.batch;
  if (!b) return '';
  const fresh = b.items.filter((i) => i.state !== 'existing');
  const n = fresh.filter((i) => i.kind === 'page').length;
  const counts = [
    n && n + ' 篇网页正文',
    fresh.length - n && fresh.length - n + ' 份选摘',
    b.items.length - fresh.length && b.items.length - fresh.length + ' 份已有原件',
    b.links.length && b.links.length + ' 条线索',
  ].filter(Boolean);
  if (!counts.length) return '<small class="agent-status">本次没有可收录的原件或公开链接。</small>';
  return `<section class="agent-archive"><strong>${esc(b.topic)}</strong><small>${counts.join(' · ')}</small>
    <button type="button" class="secondary" data-open-batch="${esc(b.id)}">${icon('book', 15)}${b.items.length ? '阅读本次资料' : '查看调研线索'}</button></section>`;
}
function message(job, info) {
  const result = job.result,
    busy = job.status === 'running';
  const online = !!job.id;
  const engine = online ? engineLabel(info, job.mode === 'organize' || job.mode === 'reflect') : '本地工具';
  const used = new Set(result?.paragraphs.flatMap((p) => p.refs));
  return `<article class="agent-turn" data-turn="${esc(job.id || '')}">
   ${job.mode !== 'reflect' ? `<div class="agent-question">${esc(job.question)}</div>` : ''}
   <div class="agent-byline">${icon('spark', 15)} ${engine} ${job.scopeLabel ? `<small>${esc(job.scopeLabel)}</small>` : ''}</div>
   ${job.trace?.length ? `<details class="agent-trace"><summary>${busy ? spin() : icon('list', 14)}<span>${busy ? esc(job.trace.at(-1)) : '处理记录 · ' + job.trace.length}</span></summary>${job.trace.map((t) => `<small>${esc(t)}</small>`).join('')}</details>` : ''}
   ${
     busy && job.plan?.tasks
       ? `<ol class="research-progress">${job.plan.tasks
           .map((t, i) => {
             const w = job.rounds?.find((r) => r.task === i + 1);
             return `<li><small>${!t.search ? '库内' : w ? (w.problem ? '未完成' : w.leads.some((l) => l.matched && l.author) ? '已核对' : '缺依据') : '待核对'}</small>${esc(t.question)}</li>`;
           })
           .join('')}</ol>`
       : ''
   }
   ${busy ? `<div class="agent-busy">${job.trace?.length ? '' : spin()}正在处理，可以继续浏览资料。<button class="quiet" data-stop>停止</button></div>` : ''}
   ${job.error ? `<p class="agent-warn" role="alert">${esc(job.error)}</p>` : ''}
   ${archiveStatus(job)}
   ${job.canRetry ? `<div class="agent-retry"><button class="secondary" data-resynthesize>${icon('refresh', 15)}仅重新整理已有证据</button><small>沿用本次查证，不再搜索。仍会调用主模型。</small></div>` : ''}
   ${
     result
       ? `<div class="agent-response">
     ${coverageLine(result.coverage)}
     ${result.warning ? `<small class="agent-warn">${esc(result.warning)}</small>` : ''}
     ${result.paragraphs.map((p) => `${p.heading ? `<h4>${esc(p.heading)}${p.status ? `<small>${{ gap: '缺少依据', partial: '依据有限', supported: '有出处' }[p.status] || ''}</small>` : ''}</h4>` : ''}<p>${diagramText(p.text)}${p.refs.map((i) => `<button type="button" class="ref-n" data-ref="${Number(i)}" aria-label="查看依据 ${Number(i)}">${Number(i)}</button>`).join('')}</p>`).join('')}
     ${result.sources.map((d) => cite(d.id, 0, d.title + ' · ' + (d.path ? d.path + (d.latestSaved ? ' · 本库最近保存 · ' : ' · 历史快照 · ') + new Date(d.captured).toLocaleString('zh-CN') : d.parts + ' 段'), d.revision)).join('')}
     ${result.next && result.tool === 'list_sources' ? `<button class="quiet" data-next-sources="${result.next}" data-query="${esc(job.query || '')}">查看下一批原文 ${icon('next', 14)}</button>` : ''}
     ${job.rawAvailable && result.tool === 'find_sources' && !result.evidence.length ? '<button class="secondary" data-use-raw>切换到全部原文</button>' : ''}
     ${
       result.evidence.length
         ? `<details class="agent-evidence" ${!online ? 'open' : ''}><summary>${icon('quote', 14)}${online ? '核对依据' : '查到的内容'} · ${used.size || result.evidence.length}</summary>
       ${result.evidence.map((e, i) => (!used.size || used.has(i + 1) ? evidenceCard(e, i, !online && i === 0) : '')).join('')}</details>`
         : ''
     }
     ${job.mode === 'research' && job.plan?.tasks && !job.rounds?.length ? `<div class="agent-next"><button type="button" class="quiet" data-compose-topic>用原文整理专题草稿</button></div>` : ''}
     ${result.action !== 'none' ? `<button class="secondary" data-assist-next="${result.action}">${esc(actions[result.action])} ${icon('next', 14)}</button>` : ''}
     ${job.canSave ? `<button class="primary" data-save-proposal>保存为待审稿</button>` : ''}
     ${job.saved ? `<p class="agent-status">已保存待审稿，尚未批准。</p>` : ''}
   </div>`
       : ''
   }
   ${
     job.rounds?.length
       ? `<section class="agent-rounds"><h3>逐轮查证 · ${job.rounds.length} / ${job.plan.rounds} 轮</h3>
     <small>收录主题 · ${esc(job.plan.topic)}</small>
     ${job.trace?.some((m) => m.includes('提前结束查证')) ? `<p class="agent-gap">${esc(job.trace.find((m) => m.includes('提前结束查证')))}</p>` : ''}${job.rounds.map((r, i) => roundView(job, r, i)).join('')}
     ${!busy ? `<div class="agent-next"><button class="quiet" data-repeat>沿缺口继续查</button> <button class="quiet" data-compose-topic>整理该主题</button></div>` : ''}</section>`
       : ''
   }
   </article>`;
}
function observation(o, i) {
  return `<details class="agent-observe" ${!i ? 'open' : ''}>
    <summary><span><small>${esc([o.day, o.topics[0]?.split('/').at(-1), dailyStatus[o.status]].filter(Boolean).join(' · '))}</small>
    <strong>${esc(o.title)}</strong></span></summary><p>${esc(o.body)}</p>
    <p><b>边界</b> ${esc(o.limit)}</p><p><b>验证</b> ${esc(o.check)}</p>
    <details><summary>核对 ${o.refs.length} 处依据</summary>${o.refs.map((r) => `<blockquote>${esc(r.text)}</blockquote>${cite(r.id, r.part, r.title)}`).join('')}</details>
    ${reviewButtons(o, 'observation')}</details>`;
}
// The divider only adjusts layout. A change in width must never remount
// a document, reissue a query, or change the conversation's source scope.
function splitPane(dock) {
  const handle = $('.agent-split', dock);
  const stacked = matchMedia('(max-width:1023px)');
  const vertical = () => !stacked.matches;
  const key = () => (vertical() ? '--dock-width' : '--dock-height');
  const size = () => dock.getBoundingClientRect()[vertical() ? 'width' : 'height'];
  function describe() {
    if (dock.hidden) return;
    const css = getComputedStyle(dock);
    const dim = vertical() ? 'Width' : 'Height';
    handle.setAttribute('aria-orientation', vertical() ? 'vertical' : 'horizontal');
    handle.setAttribute('aria-valuemin', Math.round(parseFloat(css['min' + dim])));
    handle.setAttribute('aria-valuemax', Math.round(parseFloat(css['max' + dim])));
    handle.setAttribute('aria-valuenow', Math.round(size()));
    handle.setAttribute('aria-valuetext', (vertical() ? '宽 ' : '高 ') + Math.round(size()) + ' 像素');
  }
  const reset = () => keepReadingPlace(() => dock.style.removeProperty(key()));
  const resize = (n) => keepReadingPlace(() => dock.style.setProperty(key(), n + 'px'));
  const position = (e) => (vertical() ? e.clientX : e.clientY);
  let origin;
  const release = () => {
    origin = null;
    document.body.classList.remove('dragging');
  };
  handle.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    origin = { id: e.pointerId, offset: position(e) + size() };
    handle.setPointerCapture(e.pointerId);
    document.body.classList.add('dragging');
  });
  handle.addEventListener('pointermove', (e) => {
    if (origin?.id === e.pointerId) resize(origin.offset - position(e));
  });
  handle.addEventListener('lostpointercapture', release);
  handle.addEventListener('dblclick', reset);
  handle.addEventListener('keydown', (e) => {
    const keys = vertical() ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
    if (e.key === 'Enter') reset();
    else if (e.key === 'Home' || e.key === 'End') resize(e.key === 'Home' ? 0 : 10000);
    else if (keys.includes(e.key)) resize(size() + (keys[0] === e.key ? 24 : -24));
    else return;
    e.preventDefault();
  });
  stacked.addEventListener('change', release);
  new ResizeObserver(describe).observe(dock);
  return release;
}

export function installAssistant(host) {
  const requestedView = new URLSearchParams(location.search).get('assistant');
  const dock = $('#assistant'),
    release = splitPane(dock),
    win = $('.agent-content', dock),
    launch = $('.agent-launch');
  const shadow = $('#read-panel')?.shadowRoot;
  const readerButton = document.createElement('button');
  readerButton.className = 'reader-ask';
  readerButton.innerHTML = icon('spark', 16) + '<span>问本文</span>';
  readerButton.setAttribute('aria-label', '问知识助手');
  readerButton.title = '问知识助手';
  readerButton.dataset.agent = 'ask';
  shadow?.querySelector('.head-tools')?.prepend(readerButton);

  let info,
    tab = 'ask',
    scope = { raw: true },
    mode = 'ask',
    active = null,
    pending = false,
    lastDay = '',
    context,
    compose = '',
    researchDraft,
    seen = false;
  let initialized = false,
    completedInBackground = false;
  let dailyRunning = false;
  const rememberId = (id) => {
    try {
      if (id) sessionStorage.setItem('library:turn', id);
      else sessionStorage.removeItem('library:turn');
    } catch {}
  };
  const researchMode = (job) => ['outline', 'research'].includes(job?.mode);
  const sessions = new Map();
  const threads = () => {
    const key = scopeKey(scope);
    if (!sessions.has(key)) sessions.set(key, []);
    return sessions.get(key);
  };
  const label = (s) =>
    s.project
      ? '项目 · ' + s.project
      : s.raw
        ? '全部原文与已审知识'
        : s.topic
          ? context.topicLabel(s.topic)
          : s.document
            ? context?.documentLabel(s.document) ||
              context?.docs.find((d) => d.id === s.document)?.label ||
              '单篇研读'
            : '仅已审';
  const busy = () => !!active || pending;
  const prior = () =>
    threads().findLast((t) => t.id && t.status === 'done' && ['ask', 'research'].includes(t.mode));
  function capture() {
    const prompt = $('#agent-question', win);
    if (prompt) compose = prompt.value;
    const form = $('#research-form', win);
    if (form) {
      researchDraft = readDraft(form, researchDraft);
    }
  }
  // Unsent text stays in memory with its own scope. Browsing another item
  // can offer a shortcut, but only an explicit choice switches the thread.
  const drafts = new Map();
  function switchScope(target) {
    if (scopeKey(target) === scopeKey(scope)) return;
    capture();
    if (compose || researchDraft) drafts.set(scopeKey(scope), { compose, researchDraft });
    else drafts.delete(scopeKey(scope));
    scope = target;
    ({ compose = '', researchDraft = null } = drafts.get(scopeKey(scope)) || {});
  }
  function nearby() {
    if (context.restricted) return;
    if (context.doc && context.reading) return { document: context.doc.id };
    if (context.project) return { project: context.project };
    if (context.path && context.topics.includes(context.path)) return { topic: context.path };
  }
  function follow() {
    const action = $('[data-current-scope]', win);
    if (!action) return;
    const target = context.doc ? { document: context.doc.id } : nearby();
    action.hidden = !target || scopeKey(target) === scopeKey(scope) || busy();
    if (action.hidden) {
      action.textContent = '';
      action.removeAttribute('title');
      return;
    }
    const title = label(target);
    action.title = '仅切换提问范围 · ' + title;
    action.innerHTML =
      icon(target.document ? 'file' : 'network', 14) +
      `<span>正在查看 · ${esc(title)}</span><strong>${target.document ? '问本文' : target.project ? '问这个项目' : '问这个主题'}</strong>${icon('next', 14)}`;
  }
  const shortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ J' : 'Ctrl J';
  $('kbd', launch).textContent = shortcut;
  function visibility(visible) {
    if (dock.hidden === visible)
      keepReadingPlace(() => {
        dock.hidden = !visible;
      });
    launch.setAttribute('aria-expanded', String(visible));
    const name = visible ? '收起知识助手' : '打开知识助手';
    launch.setAttribute('aria-label', name);
    launch.title = name + ' · ' + shortcut;
    readerButton.setAttribute('aria-expanded', String(visible));
  }
  visibility(false);
  let closedAt;
  function close() {
    hideTransfer();
    capture();
    closedAt = scopeKey(nearby() || {});
    release();
    const owned = dock.contains(document.activeElement);
    visibility(false);
    if (owned) {
      const back = $('#read-panel').hidden
        ? launch
        : readerButton.hidden
          ? shadow?.querySelector('#reader')
          : readerButton;
      back?.focus({ preventScroll: true });
    }
  }
  function open(next = 'ask', explicit) {
    if (!info) return toast('正在载入资料，请稍后重试。');
    context = host.context();
    if (explicit?.document && (context.restricted || !context.docs.some((d) => d.id === explicit.document)))
      return toast('当前原文不在可用范围内。');
    host.hideMenu();
    if (!dock.hidden) capture();
    const before = scopeKey(scope),
      priorTab = tab;
    const resume =
      !explicit &&
      next === 'ask' &&
      seen &&
      (busy() ||
        completedInBackground ||
        compose ||
        researchDraft?.editing ||
        (closedAt === scopeKey(nearby() || {}) && threads().length));
    if (!busy()) {
      if (next === 'ask' && tab === 'daily') tab = 'ask';
      if (!resume) {
        tab = next;
        if (next !== 'daily') switchScope(explicit || nearby() || { raw: true });
      }
      if (scope.document && !context.docs.some((d) => d.id === scope.document)) switchScope({ raw: true });
    } else {
      tab = next === 'daily' ? 'daily' : researchMode(active) ? 'research' : 'ask';
    }
    visibility(true);
    const preserve =
      seen &&
      !completedInBackground &&
      priorTab === tab &&
      tab !== 'daily' &&
      !busy() &&
      before === scopeKey(scope) &&
      win.childElementCount;
    seen = true;
    completedInBackground = false;
    if (preserve) changed();
    else render(before !== scopeKey(scope));
    if (busy() && explicit && scopeKey(explicit) !== scopeKey(scope))
      return notice('当前任务仍在处理。完成后可切到正在查看的资料。');
    focusComposer();
  }
  function toggle() {
    if (!dock.hidden) return close();
    open();
  }

  function focusComposer() {
    const field = $('#agent-question, #research-form [name=goal], #research-form [name=publicQuery]', win);
    if (field && !field.disabled && !matchMedia('(max-width:1023px)').matches)
      field.focus({ preventScroll: true });
    else $('[data-agent-tab][aria-pressed=true]', win)?.focus({ preventScroll: true });
  }
  function setBadge() {
    const count = info?.observations.filter((o) => o.status === 'pending').length || 0;
    const badge = $('[data-daily-count]');
    if (badge) badge.textContent = count || '';
    $('i', launch).hidden = !busy() && !dailyRunning && !count && !completedInBackground;
    launch.classList.toggle('busy', busy() || dailyRunning);
    if (badge && dailyRunning) badge.textContent = '处理中';
  }
  let choicesFor;
  function options() {
    choicesFor = context;
    const values = [{ raw: true }, {}];
    if (context.doc) values.push({ document: context.doc.id });
    for (const key of new Set([...sessions.keys(), ...drafts.keys()])) {
      const old = JSON.parse(key);
      if (
        old.document &&
        old.document !== context.doc?.id &&
        context.docs.some((d) => d.id === old.document)
      )
        values.push(old);
    }
    if (scope.document && !values.some((s) => s.document === scope.document)) values.push(scope);
    const projects = new Set(
      [scope.project, ...context.docs.map((d) => d.linked?.project)].filter(Boolean),
    );
    for (const project of projects) values.push({ project });
    const paths = new Set([scope.topic, ...context.topics].filter(Boolean));
    for (const path of paths) values.push({ topic: path });
    return `<label class="agent-scope">${icon(scope.document ? 'file' : scope.topic ? 'network' : 'library', 16)}
      <select aria-label="本轮资料范围" ${busy() ? 'disabled' : ''} data-agent-scope>${values.map((s) => `<option value="${esc(scopeKey(s))}" ${scopeKey(s) === scopeKey(scope) ? 'selected' : ''}>${s.document ? '原文 · ' : s.topic ? '主题 · ' : ''}${esc(label(s))}</option>`).join('')}</select></label>`;
  }
  function chatForm() {
    const local = mode !== 'ask';
    return `<form class="agent-compose" id="agent-form">
      <div class="agent-box" ${local ? 'data-local' : ''}>
       <textarea id="agent-question" aria-label="提问或描述操作" rows="3" maxlength="${local && mode !== 'prepare_request' ? 350 : 3000}" placeholder="${local ? (mode === 'list_sources' ? '按标题或作者筛选，可留空' : mode === 'prepare_request' ? '描述需要采集的资料' : '输入要查找的内容') : '提问或描述任务…'}" ${busy() ? 'disabled' : ''}>${esc(compose)}</textarea>
       <div><button type="button" class="agent-attach" data-agent-attach aria-label="添加原文或文件" title="添加原文或文件，也可拖入文件" ${busy() || context.restricted ? 'disabled' : ''}>${icon('plus', 18)}</button>
       <select aria-label="选择助手工具" data-agent-tool ${busy() ? 'disabled' : ''}>${Object.entries(tools)
         .filter(([id]) => info.online || id !== 'ask')
         .map(([k, l]) => `<option value="${k}" ${mode === k ? 'selected' : ''}>${l}</option>`)
         .join('')}</select>
       <span class="spacer"></span>
       <button type="button" class="agent-transfer" data-handoff title="预览给外部 Agent 的只读任务" ${busy() || context.restricted ? 'disabled' : ''}>${icon('copy', 14)} 外部 Agent</button>
       <button class="agent-send" aria-label="发送" type="submit" ${busy() ? 'disabled' : ''}>${icon('up', 18)}</button></div>
      </div>
      <small data-private-hint ${context.restricted ? '' : 'hidden'}>特殊标记资料仅供本人阅读。请先离开当前原文，再添加资料或交给外部 Agent。</small>
      <small>${local ? (mode === 'prepare_request' ? '你确认后才会登记采集要求。' : '仅在本机查找，点击引用可查看原文。') : '发送后，Codex 会收到问题、必要片段和近期对话。'}</small>
    </form>`;
  }
  function intro() {
    const selected = scope.topic || scope.document || scope.project;
    const formal = !selected && !scope.raw;
    const unfiled = context.docs.filter((d) => d.status === 'pending').length;
    const title =
      formal && unfiled && context.docs.length === unfiled
        ? '从原文开始'
        : scope.topic
          ? label(scope).split('/').at(-1).trim()
          : scope.document
            ? '一起读这份原文'
            : scope.project
              ? '核对项目记录'
              : scope.raw
                ? '想了解什么？'
                : info.online
                  ? '想了解什么？'
                  : '查找库内资料';
    const count = scope.topic
      ? context.docs.filter(
          (d) =>
            !d.superseded && d.topics.some((t) => t === scope.topic || t.startsWith(scope.topic + '/')),
        ).length
      : 0;
    const pendingDoc =
      scope.document && context.docs.find((d) => d.id === scope.document)?.status === 'pending';
    return `<section class="agent-intro">
      <div class="agent-emblem" aria-hidden="true">${icon('spark', 25)}</div>
      <h3>${esc(title)}</h3>
      <p>${formal && unfiled && context.docs.length === unfiled ? '当前筛选只查已审内容。切回全部原文，即可直接阅读、对照和总结。' : scope.project ? '按保存时间查看项目快照。最新进度请回原项目核对。' : scope.topic ? `在这个主题的 ${count} 份原文中查找依据。点开引用可对照原文。` : scope.raw ? `可直接查阅 ${context.docs.length} 份普通原文。知识和经验只引用已采纳的版本。` : selected ? '可直接总结原文，点开引用可核对出处。' : '只查已审来源、知识和经验。'}</p>
      ${
        formal && unfiled
          ? `<div class="agent-coverage">
        <strong>已核对来源 ${context.docs.length - unfiled} 份</strong>
        <span>${unfiled} 份其他原文可直接查阅</span>
        <button type="button" class="secondary" data-use-raw>${icon('library', 15)}切换到全部原文</button></div>`
          : ''
      }
      ${info.online ? '' : '<p class="agent-offline">本机工具会列出依据。需要综合回答时，可将问题交给外部 Agent。</p>'}
      <div class="agent-shortcuts">
        ${scope.topic || scope.project || scope.raw ? `<button data-list-raw>${icon('list', 16)}列出原文</button>` : ''}
        ${info.online && pendingDoc ? `<button data-assist-next="organize">${icon('file', 16)}整理这篇原文</button>` : ''}
        ${info.online && scope.topic ? `<button data-assist-next="study">${icon('book', 16)}准备专题草稿</button>` : ''}
        <button data-assist-next="intake">${icon('plus', 16)}添加原件</button>
        <button data-assist-next="request">${icon('tray', 16)}登记采集</button>
      </div></section>`;
  }
  function researchForm() {
    return researchView(researchDraft || defaults(), {
      info,
      scopeName: label(scope),
      scopeOptions: options(),
      formal: scopeKey(scope) === '{}',
      previous: threads().some((t) => t.mode === 'research'),
      evidenceCard,
    });
  }
  function daily() {
    const r = info.reflection;
    const list = info.observations;
    const waiting = list.filter((o) => o.status === 'pending');
    const ordered = [...waiting, ...list.filter((o) => o.status !== 'pending')];
    const note = !info.online
      ? '当前工作台离线，增量分析已暂停。仍可核对已有观察和原文。'
      : info.onDemand
        ? '本次按需运行。打开工作台不会自动分析。手动处理时会把新增资料和同主题的必要片段交给 Codex，结果仍需你审核。'
        : r.enabled
          ? '每天首次打开或回到工作台时，' +
            engineLabel(info, true) +
            ' 对照新旧原文，整理截至昨天的变化。你采纳后才能用于正式问答。'
          : '开启后，' +
            engineLabel(info, true) +
            ' 会收到新增普通原文选段和少量同主题旧原文。特殊标记和仅原文不参与。';
    const latest = r.recent?.[0];
    const status = !r.enabled
      ? '未启用'
      : r.waiting
        ? `待处理 ${r.waiting} 份 · 其中昨天及以前 ${r.due} 份`
        : latest
          ? `${esc(latest.day)} · 已读 ${latest.items} 份 · ${latest.count} 条观察`
          : '暂无新增资料';
    return `<section class="daily-top">
      <div class="agent-next"><h3>增量观察</h3><button class="agent-switch" role="switch" aria-label="启用每日观察" aria-checked="${r.enabled}" data-policy ${dailyRunning || (!info.online && !r.enabled) ? 'disabled' : ''}><i></i></button></div>
      <p>${note}</p>
      <div class="agent-next"><small>${status}</small>
        ${r.enabled && r.waiting ? `<button class="secondary" data-now ${dailyRunning || !info.online ? 'disabled' : ''}>处理到今天</button>` : ''}</div>
      ${
        r.enabled
          ? (r.projects ?? [])
              .map(
                (p, i) => `<div class="daily-row project-filter">
          <span>${esc(p.id)} · 同步稿 ${p.count} 份${p.enabled ? '' : ' · 已暂停'}<small>开启后，本项目草稿也可用作新增材料和历史对照。</small></span>
          <button class="agent-switch" aria-label="将 ${esc(p.id)} 同步稿用于每日观察" role="switch" data-project-filter="${i}" aria-checked="${p.enabled}" ${dailyRunning || (!info.online && !p.enabled) ? 'disabled' : ''}><i></i></button></div>`,
              )
              .join('')
          : ''
      }
      ${
        r.enabled && r.groups?.length
          ? `<details class="daily-groups"><summary>按主主题处理或暂停 · ${r.groups.length}</summary>
        <small>暂停会保留未处理的增量，并持续排除此主题。恢复后可以补做。</small>
        ${r.groups
          .map(
            (g, i) => `<div class="daily-row"><span>${esc(g.topic || '未分类')} · ${g.count} 份</span>
        ${g.topic && !g.paused ? `<button class="quiet" data-today="${i}" ${!info.online || dailyRunning ? 'disabled' : ''}>处理</button>` : ''}
        <button class="quiet" data-pause="${i}" ${dailyRunning ? 'disabled' : ''}>${g.paused ? '恢复' : '暂停'}</button></div>`,
          )
          .join('')}</details>`
          : ''
      }
      <details class="daily-groups daily-history"><summary>取材范围与处理记录</summary>
        <small>只对照普通原件选段。排除特殊标记、仅原文和暂停的分组。关闭后再启用从新资料开始。暂停分组会保留积压。</small>
        ${r.recent.map((x) => `<small>${esc(x.day)}　${x.items} 份资料 · ${x.count} 条观察${x.selected ? ' · ' + x.selected + ' 份仅选段' : ''}</small>`).join('')}</details>
    </section>${threadsDaily
      .slice(-1)
      .map((j) => message(j, info))
      .join('')}
    ${ordered.length ? `<div class="agent-next observe-count"><h3>观察记录</h3><small>待审 ${waiting.length} · 共 ${ordered.length} 条</small></div>` + ordered.map(observation).join('') : '<p class="agent-none">暂无观察。没有值得沉淀的变化时会跳过。</p>'}`;
  }
  const threadsDaily = [];
  function render(scroll = false) {
    if (!context) return;
    const pos = $('.agent-body', win)?.scrollTop || 0;
    const rows = threads().filter((t) =>
      tab === 'ask'
        ? !researchMode(t)
        : researchMode(t) && (t.mode !== 'outline' || t.status === 'running'),
    );
    const trail = prior();
    const bridge =
      tab === 'ask' && trail?.mode === 'research'
        ? `<button class="agent-bridge" data-agent-tab="research">${icon('book', 15)}<span>正在讨论 · ${esc(trail.plan.topic)}<small>${esc(trail.question)}</small></span>${icon('next', 14)}</button>`
        : '';
    const edit = tab === 'research' && (!rows.length || researchDraft?.editing) && !busy();
    win.innerHTML = `<div class="agent-top"><header class="agent-head"><h2 id="agent-title">${icon('spark', 21)}<span>知识助手</span></h2>
      <small class="agent-service">${info.onDemand ? 'Codex · 按需' : info.online ? 'Codex · 已启用' : '离线'}</small>
      <div class="agent-controls">
      ${tab !== 'daily' && rows.length && !busy() ? `<button class="quiet" data-clear-assistant aria-label="${tab === 'research' ? '新调研' : '新对话'}">${icon('plus', 16)}<span>${tab === 'research' ? '新调研' : '新对话'}</span></button>` : ''}
      ${button('minus', '收起助手', 'data-agent-close')}</div></header>
      <nav class="agent-tabs" aria-label="助手功能">${Object.entries(tabs)
        .map(
          ([k, l]) =>
            `<button aria-pressed="${tab === k}" data-agent-tab="${k}">${k === 'ask' && !info.online ? '本机查找' : l}</button>`,
        )
        .join('')}</nav></div>
      ${tab === 'daily' || edit ? '' : `<div class="agent-range">${options()}<span>${scopeKey(scope) === '{}' ? '已筛选' : '结论仅用已审'}</span>${tab === 'ask' ? `<button type="button" class="task-start" data-project-tools ${busy() || context.restricted ? 'disabled' : ''}>${icon('folder', 15)}项目工具</button>` : ''}</div>`}
      ${tab === 'ask' ? '<button class="agent-current" type="button" data-current-scope hidden></button>' : ''}
      <div class="agent-body">${tab === 'daily' ? daily() : edit ? researchForm() : rows.length ? rows.map((j) => message(j, info)).join('') : tab === 'ask' ? (bridge ? '' : intro()) : '<p class="agent-none">助手正在处理另一项任务。</p>'}${bridge}</div>
      <div id="agent-notice" role="status" hidden></div>
      ${tab === 'ask' ? chatForm() : tab === 'research' && !edit && !busy() ? `<footer class="agent-follow"><button class="secondary" data-repeat>补充调研</button><button class="primary" data-discuss>讨论这次发现</button></footer>` : ''}`;
    follow();
    updatePlan($('#research-form', win));
    const body = $('.agent-body', win);
    const latest = scroll && !edit && $('.agent-turn:last-of-type', body);
    // Never scroll the document or adjacent reading pane to reveal an answer.
    body.scrollTop = latest
      ? latest.getBoundingClientRect().top - body.getBoundingClientRect().top - 12
      : scroll
        ? 0
        : pos;
    setBadge();
  }
  function notice(msg) {
    if (dock.hidden) return;
    const box = $('#agent-notice', win);
    if (box) {
      box.textContent = msg;
      box.hidden = false;
    }
  }
  async function local(question, name, part, keepDraft = false) {
    if (busy()) return;
    pending = true;
    const data = { scope, name, query: question, part };
    const rows = threads();
    if (keepDraft) capture();
    else compose = '';
    render(true);
    try {
      const result = await post('tool', data);
      const count = result.evidence.length + result.sources.length;
      const text = result.request
        ? '采集要求已拟好。确认后才会登记。'
        : count
          ? '找到 ' + count + ' 条。' + (result.next ? '可继续翻阅或按标题、作者筛选。' : '')
          : name === 'find_sources' && !result.info.reviewOnly && !result.info.total
            ? '没有符合已审筛选的来源，可切回全部原文。'
            : '这个范围里没有匹配项。';
      rows.push({
        scopeLabel: label(scope),
        question: question || tools[name],
        query: question,
        rawAvailable: !result.info.reviewOnly && context.docs.some((d) => d.status === 'pending'),
        mode: 'local',
        status: 'done',
        result: {
          ...result,
          paragraphs: [{ text, refs: [] }],
          instruction: result.request,
          action: result.request ? 'request' : 'none',
        },
      });
    } catch (e) {
      if (!keepDraft) compose = question;
      throw e;
    } finally {
      pending = false;
      render(true);
    }
  }
  async function updateInfo() {
    const data = await api('workbench');
    info = data.agent;
    host.observationsChanged(info.observations);
    setBadge();
  }
  async function start(kind, question, extra = {}, resumed) {
    const isDaily = kind === 'reflect';
    if (isDaily ? dailyRunning : busy()) return;
    const rows = isDaily ? threadsDaily : threads();
    const selection = kind === 'reflect' ? extra.scope || {} : scope;
    const prev =
      kind === 'research'
        ? rows.findLast(
            (t) =>
              t.mode === 'research' &&
              t.plan?.topic === extra.plan?.topic &&
              (!extra.plan.tasks || t.id === researchDraft?.following),
          )
        : prior();
    if (isDaily) dailyRunning = true;
    else pending = true;
    setBadge();
    let job;
    try {
      job =
        resumed ||
        (extra.retryId
          ? await agent({ op: 'resynthesize', id: extra.retryId })
          : await agent({
              op: 'start',
              mode: kind,
              question,
              scope: selection,
              previous: isDaily ? undefined : prev?.id,
              ...extra,
            }));
      if (!isDaily) active = job;
      if (kind !== 'reflect') rememberId(job.id);
      job.scopeLabel = kind === 'reflect' ? '增量' : label(selection);
      if (isDaily) rows.length = 0;
      const priorIndex = rows.findIndex((t) => t.id === job.id);
      if (priorIndex >= 0) rows[priorIndex] = job;
      else rows.push(job);
      if (kind === 'ask') compose = '';
      if (kind === 'research' && researchDraft) researchDraft.editing = false;
      if (!dock.hidden && isDaily === (tab === 'daily')) render(true);
      while (job.status === 'running') {
        await new Promise((done) => setTimeout(done, 1200));
        const fresh = await agent({ op: 'poll', id: job.id });
        const changed =
          fresh.trace.length !== job.trace.length || fresh.rounds.length !== job.rounds.length;
        Object.assign(job, fresh);
        if (changed && !dock.hidden && job.status === 'running') {
          const node = $('[data-turn="' + job.id + '"]', win);
          if (node && !$('details[open]', node)) node.outerHTML = message(job, info);
        }
      }
      if (kind === 'reflect') await updateInfo();
      if (job.batch?.items.length || job.batch?.links.length) {
        try {
          await host.refresh();
          context = host.context();
        } catch {
          toast('资料已保存，请刷新查看本次合集。');
        }
      }
      if (kind === 'outline') {
        researchDraft = {
          ...defaults(),
          ...researchDraft,
          goal: question,
          editing: true,
          advanced: false,
          ready: job.status === 'done',
          error: job.error,
          outline: job.result,
          outlineId: job.id,
          tasks: job.result?.tasks?.map((t) => ({ ...t, publicText: t.search, enabled: !!t.search })),
          publicQuery: job.result?.instruction || '',
        };
      }
      if (dock.hidden) {
        if (kind !== 'reflect') completedInBackground = true;
        if (!resumed) toast(job.status === 'done' ? '知识助手已完成处理，打开助手查看。' : job.error);
      }
    } catch (e) {
      if (job) {
        job.status = 'failed';
        job.error = e.message;
      }
      throw e;
    } finally {
      if (isDaily) dailyRunning = false;
      else {
        active = null;
        pending = false;
      }
      setBadge();
      if (!dock.hidden && isDaily === (tab === 'daily')) {
        const within = win.contains(document.activeElement);
        render(kind !== 'reflect');
        if (within) focusComposer();
      }
    }
  }
  function resetPlan() {
    if (!researchDraft) return;
    researchDraft.ready = false;
    delete researchDraft.outline;
    delete researchDraft.outlineId;
    delete researchDraft.tasks;
    delete researchDraft.parallel;
    delete researchDraft.previousTopic;
    delete researchDraft.following;
    delete researchDraft.publicQuery;
    delete researchDraft.error;
  }
  function editResearch(initial = '') {
    tab = 'research';
    researchDraft = {
      ...defaults(),
      ...(initial ? { goal: initial } : researchDraft),
      editing: true,
    };
    render();
    $('.agent-body', win).scrollTop = 0;
    focusComposer();
  }
  function startDraft(mode) {
    if (mode === 'study' && !scope.topic) return notice('请先在上方选择一个已有主题。');
    if (mode === 'organize' && !scope.document) return notice('请先打开一篇资料，再点问本文。');
    tab = 'ask';
    return start(
      mode,
      mode === 'study'
        ? compose.trim() || '依据当前主题原文，生成可核对的专题综合。'
        : '仅整理这份原文，生成待审预览。',
    );
  }
  function hideTransfer() {
    const transfer = $('[data-transfer-panel]', win);
    if (!transfer) return;
    transfer.remove();
    $('.agent-body', win).hidden = false;
    $('#agent-form', win).hidden = false;
  }
  async function showTransfer() {
    if (busy() || host.context().restricted) return;
    capture();
    const form = $('#agent-form', win);
    const question = compose.trim();
    const { prompt, total } = await agent({
      op: 'handoff',
      scope,
      question,
      tool: mode === 'ask' ? 'find_sources' : mode,
    });
    if (
      !form.isConnected ||
      host.context().restricted ||
      dock.hidden ||
      busy() ||
      $('#agent-question', win).value.trim() !== question ||
      $('[data-transfer-panel]', win)
    )
      return;
    const body = $('.agent-body', win);
    const panel = document.createElement('section');
    panel.className = 'agent-body agent-task';
    panel.dataset.transferPanel = '';
    const help = info.online
      ? '也可以返回对话，选择「问助手」使用已配置的 Codex。'
      : info.primary && info.model
        ? '当前工作台以离线模式启动。如需内置问答，请在登录 Codex 后以 ./library workbench --on-demand 启动。'
        : '内置问答需登录 Codex 并配置 LIBRARY_MAIN_MODEL 和 LIBRARY_TEXT_MODEL，然后运行 ./library workbench --on-demand。';
    panel.innerHTML = `<button type="button" class="quiet" data-transfer-back>${icon('prev', 16)} 返回编辑</button>
      <h3>在其他 Agent 中继续</h3>
      <p>将下面的任务粘贴到能访问本机项目的 Agent 对话中。仅包含查阅步骤、范围${question ? '和当前问题' : ''}，不附原文和对话历史。</p>
      <div class="agent-task-scope">${esc(label(scope))} · ${total} 份来源</div>
      ${!total && scopeKey(scope) === '{}' && context.docs.length ? '<p>当前没有已审来源，可切回全部原文直接提问。</p><button type="button" class="secondary" data-use-raw>切换到全部原文</button>' : ''}
      <pre tabindex="0">${esc(prompt)}</pre>
      <button class="primary" type="button" data-copy-transfer>${icon('copy', 15)} 复制${question ? '任务' : '接入说明'}</button>
      <details><summary>怎样直接在这里问答？</summary><p>${help} 使用内置问答会把必要片段发给模型服务。</p></details>`;
    connectPanel(panel, scope);
    body.hidden = form.hidden = true;
    body.after(panel);
    $('[data-transfer-back]', panel).focus({ preventScroll: true });
  }
  async function showProject(initial, job) {
    if (busy()) return notice('请等本次任务完成后再操作。');
    if (host.context().restricted) return notice('请先离开仅供本人阅读的原件，再打开项目工具。');
    capture();
    hideTransfer();
    const body = $('.agent-body', win),
      panel = document.createElement('section');
    panel.className = 'agent-body agent-task task-panel';
    panel.dataset.transferPanel = '';
    body.hidden = $('#agent-form', win).hidden = true;
    body.after(panel);
    await projectPanel(panel, {
      host,
      scope,
      job,
      initial,
      notify: notice,
      select: (project) => {
        hideTransfer();
        switchScope({ project });
        render(true);
        focusComposer();
      },
    });
    $('[data-transfer-back]', panel)?.focus({ preventScroll: true });
  }
  function attach(files) {
    if (busy() || host.context().restricted) return notice('请先结束当前任务或离开仅供本人阅读的资料。');
    capture();
    const question = compose;
    const original = scopeKey(scope);
    return host.intake({
      project: scope.project,
      topic: scope.topic,
      files,
      ready(id) {
        context = host.context();
        if (
          busy() ||
          tab !== 'ask' ||
          original !== scopeKey(scope) ||
          context.restricted ||
          !context.docs.some((d) => d.id === id)
        )
          return;
        switchScope({ document: id });
        if (!compose) compose = question;
        mode = info.online && mode === 'ask' ? 'ask' : 'find_sources';
        render(true);
        notice('已切换到这份原文。问题尚未发送，点上方范围可返回原对话。');
        focusComposer();
      },
    });
  }
  win.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types.includes('Files')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = tab === 'ask' && !busy() && !context.restricted ? 'copy' : 'none';
    }
  });
  win.addEventListener('drop', (e) => {
    if (!e.dataTransfer?.files.length) return;
    e.preventDefault();
    if (tab === 'ask' && !$('#agent-form', win)?.hidden) attach(e.dataTransfer.files);
  });
  async function handle(e) {
    const b = e.target.closest('button');
    if (!b) return;
    const ds = b.dataset,
      node = b.closest('[data-turn]');
    const job = threads().find((t) => t.id === node?.dataset.turn);
    if (ds.openBatch) {
      if (matchMedia('(max-width: 760px)').matches) close();
      return host.go('feed', '', '?batch=' + encodeURIComponent(ds.openBatch));
    }
    if (b.hasAttribute('data-agent-close')) return close();
    if (ds.agentAttach !== undefined) return attach();
    if (ds.projectTools !== undefined) return showProject(scope.project ? 'handoff' : 'home');
    if (ds.handoff !== undefined) return showTransfer();
    if (ds.transferBack !== undefined) {
      hideTransfer();
      return focusComposer();
    }
    if (ds.copyTransfer !== undefined && !host.context().restricted)
      return copy($('[data-transfer-panel] pre', win).textContent);
    if (b.hasAttribute('data-current-scope')) {
      context = host.context();
      const target = context.doc ? { document: context.doc.id } : nearby();
      return target ? open('ask', target) : follow();
    }
    if (ds.agentTab) {
      capture();
      tab = ds.agentTab;
      render(true);
      if (tab !== 'ask') $('.agent-body', win).scrollTop = 0;
      return focusComposer();
    }
    if (ds.stop !== undefined && node?.dataset.turn) {
      b.disabled = true;
      return agent({ op: 'stop', id: node.dataset.turn });
    }
    if (ds.ref) {
      const target = $('[data-evidence="' + ds.ref + '"]', node);
      if (!target) return;
      target.parentElement.open = true;
      target.open = true;
      target.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (ds.resynthesize !== undefined && job?.canRetry) {
      b.disabled = true;
      return start('research', job.question, { retryId: job.id });
    }
    if (ds.nextSources) return local(ds.query || '', 'list_sources', Number(ds.nextSources), true);
    if (ds.useRaw !== undefined && !busy()) {
      capture();
      if (!compose && node) compose = $('.agent-question', node)?.textContent || '';
      scope = { raw: true };
      researchDraft = null;
      render(true);
      return focusComposer();
    }
    if (ds.viewEdition) {
      const part = Number(ds.section);
      return host.go('study', ds.viewEdition, '?rev=' + Number(ds.rev) + (part ? '&part=' + part : ''));
    }
    if (ds.readPin) {
      const current = host.context().docs.find((d) => d.id === ds.readPin);
      if (current && ds.rev && current.revision !== Number(ds.rev)) {
        return notice('这条引用来自第 ' + ds.rev + ' 版。资料已更新，请重新检索后核对。');
      }
      return host.read(ds.readPin, Number(ds.pin));
    }
    if (ds.clearAssistant !== undefined) {
      for (const t of threads().splice(0)) if (t.id) agent({ op: 'forget', id: t.id }).catch(() => {});
      rememberId();
      compose = '';
      researchDraft = null;
      render();
      return focusComposer();
    }
    if (ds.projectFilter !== undefined) {
      b.disabled = true;
      const p = info.reflection.projects[Number(ds.projectFilter)];
      info.reflection = await agent({ op: 'reflection-project', project: p.id, enabled: !p.enabled });
      return render();
    }
    if (ds.policy !== undefined) {
      b.disabled = true;
      info.reflection = await agent({ op: 'reflection-setting', enabled: !info.reflection.enabled });
      return render();
    }
    if (ds.today !== undefined) {
      const { topic } = info.reflection.groups[Number(ds.today)];
      return start('reflect', '处理该主主题的增量', { includeToday: true, scope: { topic } });
    }
    if (ds.pause !== undefined) {
      b.disabled = true;
      const group = info.reflection.groups[Number(ds.pause)];
      info.reflection = await agent({ op: 'reflection-filter', topic: group.topic, pause: !group.paused });
      render();
      $('.daily-groups', win).open = true;
      return;
    }
    if (ds.now !== undefined) return start('reflect', '处理未观察的新增资料', { includeToday: true });
    if (ds.brief !== undefined) {
      const form = b.closest('form');
      const goal = form.elements.goal.value.trim();
      if (!goal) return form.elements.goal.reportValidity();
      const slot = $('[data-brief-result]', form);
      const key = scopeKey(scope);
      slot.innerHTML = spin();
      b.disabled = true;
      try {
        const packet = await agent({ op: 'brief', question: goal, scope });
        if (!slot.isConnected || scopeKey(scope) !== key || form.elements.goal.value.trim() !== goal)
          return;
        const groups = [
          ['原文', packet.originals],
          ['已审知识', packet.knowledge],
          ['已审经验', packet.experience],
        ];
        let i = 0;
        slot.innerHTML = `<div class="research-gap"><strong>库内依据</strong>
          ${coverageLine(packet.coverage)}
          ${groups.map(([label, rows]) => (rows.length ? `<div><small>${label} · ${rows.length}</small>${rows.map((e) => evidenceCard(e, i++)).join('')}</div>` : '')).join('')}
          <button type="button" class="quiet" data-copy-brief>${icon('copy', 14)}复制给外部 Agent 的任务</button>
          <small>仅复制问题、限定范围和只读查询指令，不附原文。</small></div>`;
      } catch (e) {
        slot.textContent = e.message;
      } finally {
        b.disabled = false;
      }
      return;
    }
    if (ds.copyBrief !== undefined) {
      const goal = b.closest('form').elements.goal.value.trim();
      return copy(
        [
          '请在 Agentic Personal Library 使用只读工具 research_brief，参数如下。',
          JSON.stringify({ name: 'research_brief', scope, goal }),
          '先按目标拆解问题。核对库内原文、已审判断与经验，说明缺口和验收方式。提出脱敏的公开问题，等我确认后再查。新归纳仅供讨论。',
        ].join('\n'),
      );
    }
    if (ds.addTask !== undefined || ds.removeTask !== undefined) {
      capture();
      const tasks = researchDraft.tasks;
      if (ds.addTask !== undefined && tasks?.length < 5) {
        tasks.push({
          question: '',
          check: '',
          role: 'verify',
          search: '',
          enabled: false,
          independent: false,
          refs: [],
        });
      } else if (ds.removeTask !== undefined && tasks?.length > 1) tasks.splice(Number(ds.removeTask), 1);
      researchDraft.parallel = false;
      render();
      if (ds.addTask !== undefined)
        $('[data-research-task]:last-child [data-task-field=question]', win)?.focus();
      return;
    }
    if (ds.editGoal !== undefined) {
      capture();
      resetPlan();
      return editResearch();
    }
    if (ds.listRaw !== undefined) return local('', 'list_sources', undefined, true);
    if (ds.repeat !== undefined) {
      const j = job || threads().findLast((t) => t.mode === 'research');
      if (j?.plan?.tasks) {
        const next = j.result?.instruction || j.rounds?.findLast((r) => r.gap)?.gap || '';
        researchDraft = {
          ...defaults(),
          following: j.id,
          channels: j.plan.channels,
          rounds: j.plan.rounds,
          previousTopic: j.plan.topic,
          onlyLocal: !j.plan.publicQuery,
          goal: next ? (j.question + '\n继续查证 ' + next).slice(0, 2600) : j.question,
        };
      } else if (j?.plan)
        researchDraft = {
          ...j.plan,
          topic: '',
          previousTopic: j.plan.topic,
          goal: j.question,
          ready: true,
        };
      return editResearch();
    }
    if (ds.discuss !== undefined) {
      tab = 'ask';
      mode = 'ask';
      compose = '';
      render(true);
      return focusComposer();
    }
    if (ds.assistNext) {
      const action = ds.assistNext;
      if (Object.hasOwn(workspaceActions, action)) return showProject(action, job);
      if (action === 'intake') return attach();
      if (action === 'pending') {
        capture();
        return host.go('pending');
      }
      if (action === 'research') return editResearch(job?.result?.instruction || '');
      if (action === 'request') {
        const localIntent =
          threads().find((t) => t === job) ||
          threads().filter((t) => !t.id)[Array.from($$('[data-turn=""]', win)).indexOf(node)];
        capture();
        return host.collect(localIntent?.result?.instruction || compose, scope.topic || '', scope.project);
      }
      if (['study', 'organize'].includes(action)) return startDraft(action);
    }
    if (ds.composeTopic !== undefined && job?.plan) {
      if (!context.topics.includes(job.plan.topic))
        return notice('该主题还没有原件。请先核对并保存需要使用的选摘。');
      scope = { topic: job.plan.topic };
      compose = job.question;
      researchDraft = null;
      return startDraft('study');
    }
    if (ds.candidate && job) {
      const [r, n] = ds.candidate.split('-').map(Number),
        l = job.rounds[r].leads[n];
      const el = b.closest('article');
      b.hidden = true;
      const verify = document.createElement('form');
      verify.className = 'agent-check';
      verify.innerHTML = `<label>请先对照出处核实这段原话<textarea rows="4" required maxlength="400">${esc(l.quote)}</textarea></label><small>仅保存署名和原文选摘。加入 ${esc(job.plan.topic)} 会使不再匹配的综合需要更新。</small><div class="agent-next"><button type="button" class="quiet">取消</button><button class="secondary">核对并保存原文</button></div>`;
      el.append(verify);
      $('button[type=button]', verify).onclick = () => {
        verify.remove();
        b.hidden = false;
      };
      verify.onsubmit = async (ev) => {
        ev.preventDefault();
        const save = $('.secondary', verify);
        save.disabled = true;
        try {
          const saved = await agent({
            op: 'capture',
            id: job.id,
            url: l.url,
            quote: $('textarea', verify).value,
          });
          l.saved = saved.id;
          verify.innerHTML = cite(saved.id, 1, (saved.duplicate ? '已存在 · ' : '已保存 · ') + l.label);
          await host.refresh();
          context = host.context();
        } catch (err) {
          notice(err.message);
          save.disabled = false;
        }
      };
      return verify.scrollIntoView({ block: 'nearest' });
    }
    if (ds.saveProposal !== undefined && job) {
      b.disabled = true;
      await agent({ op: 'save', id: job.id });
      job.canSave = false;
      job.saved = true;
      await host.refresh();
      render();
      return job.scope.topic ? host.go('study', job.scope.topic) : host.read(job.scope.document, 0);
    }
  }
  win.addEventListener('click', (e) => {
    handle(e).catch((err) => {
      if (e.target.closest('button')) e.target.closest('button').disabled = false;
      notice(err.message);
    });
  });
  dock.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.isComposing && !e.defaultPrevented && !e.target.matches('select')) {
      e.preventDefault();
      if ($('[data-transfer-panel]', win)) {
        hideTransfer();
        focusComposer();
      } else close();
    }
    if (e.key === 'Escape') e.stopPropagation();
  });
  document.addEventListener(
    'keydown',
    (e) => {
      if (
        e.defaultPrevented ||
        e.repeat ||
        e.isComposing ||
        !(e.metaKey || e.ctrlKey) ||
        e.altKey ||
        e.shiftKey ||
        e.key.toLowerCase() !== 'j'
      )
        return;
      if (document.querySelector(':modal') || shadow?.querySelector(':modal')) return;
      e.preventDefault();
      if (dock.hidden && host.context().restricted) return toast('特殊标记原文仅供本人阅读。');
      toggle();
    },
    true,
  );
  win.addEventListener('keydown', (e) => {
    if (e.target.id === 'agent-question' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      e.target.form.requestSubmit();
    }
  });
  win.addEventListener('input', (e) => {
    const field = e.target;
    if (field.form?.id !== 'research-form') return;
    if (field.name === 'goal' && $('[data-brief-result]', win))
      $('[data-brief-result]', win).replaceChildren();
    if (field.dataset.taskField === 'question' || field.dataset.taskField === 'check') {
      const row = field.closest('[data-research-task]');
      row.dataset.independent = 'false';
      $('[data-task-match]', row).textContent = '已修改 · 将重新检索';
    }
    updatePlan(field.form);
    if (field.name === 'topic' && $('[data-route]', win))
      $('[data-route]', win).textContent =
        field.value.trim() || researchDraft?.outline?.topic || researchDraft?.previousTopic || '自动归类';
    if (field.name === 'rounds') {
      const [depth, purpose] = depths[field.value - 1];
      $('[data-depth]', win).textContent = depth + ' · 最多 ' + field.value + ' 轮';
      $('[data-purpose]', win).textContent = purpose;
    }
  });
  win.addEventListener('change', (e) => {
    const ds = e.target.dataset;
    if (ds.agentScope !== undefined) {
      const target = JSON.parse(e.target.value);
      if (tab === 'research') {
        capture();
        const edit = researchDraft?.editing ? researchDraft : null;
        switchScope(target);
        if (edit) {
          researchDraft = { ...edit };
          resetPlan();
        }
      } else switchScope(target);
      render(true);
      focusComposer();
    }
    if (ds.agentTool !== undefined) {
      capture();
      mode = e.target.value;
      render();
      focusComposer();
    }
  });
  win.addEventListener('submit', (e) => {
    e.preventDefault();
    if (busy()) return;
    if (e.target.id === 'agent-form') {
      capture();
      const q = compose.trim();
      if (!q && mode !== 'list_sources') return notice('请写下你的问题或要求。');
      (mode === 'ask' ? start('ask', q) : local(q, mode)).catch((err) => notice(err.message));
    }
    if (e.target.id === 'research-form') {
      capture();
      const r = researchDraft;
      const goal = r.goal.trim();
      if (!goal) return notice('请写下学习目标。');
      if (!info.online) {
        capture();
        return host.collect(goal, '');
      }
      if (!r.ready)
        return start('outline', goal, { limit: Number(r.rounds) }).catch((err) => notice(err.message));
      const tasks = r.tasks?.map((t) => ({
        question: t.question,
        check: t.check,
        role: t.role,
        independent: t.independent,
        search: !r.onlyLocal && t.enabled ? t.search.trim() : '',
      }));
      if (!tasks && !r.publicQuery?.trim()) return notice('请核对公开检索题。');
      if ((!tasks || tasks.some((t) => t.search)) && !r.channels.length) {
        $('.research-options', win).open = true;
        return notice('请至少选择一种公开渠道。');
      }
      if (tasks && tasks.filter((t) => t.search).length > Number(r.rounds)) {
        $('.research-options', win).open = true;
        return notice('公开问题超出上限，请减少联网问题或调整查证上限。');
      }
      const plan = {
        topic: r.topic.trim() || r.outline?.topic || r.previousTopic || '',
        ...(tasks
          ? { tasks, archive: r.archive !== false, parallel: !r.onlyLocal && !!r.parallel }
          : { publicQuery: r.publicQuery.trim() }),
        channels: r.channels,
        rounds: Number(r.rounds),
        project: !!r.project,
      };
      start('research', goal, { plan, ...(tasks ? { outlineId: r.outlineId } : {}) }).catch((err) =>
        notice(err.message),
      );
    }
  });
  document.addEventListener('click', (e) => {
    const b = e.composedPath()[0]?.closest?.('[data-agent],[data-ask-document],[data-ask-topic]');
    if (!b) return;
    if (b === launch) return toggle();
    const d = b.dataset;
    open(
      d.agent || 'ask',
      d.askDocument
        ? { document: d.askDocument }
        : d.askTopic
          ? { topic: d.askTopic }
          : b === readerButton && host.context().doc
            ? { document: host.context().doc.id }
            : undefined,
    );
  });
  const changed = () => {
    context = host.context();
    readerButton.hidden = !!context.restricted;
    if (context.restricted) hideTransfer();
    const projectTools = $('[data-project-tools]', win);
    if (projectTools) projectTools.disabled = busy() || !!context.restricted;
    const add = $('[data-agent-attach]', win);
    if (add) add.disabled = busy() || !!context.restricted;
    const handoff = $('[data-handoff]', win);
    if (handoff) {
      handoff.disabled = busy() || !!context.restricted;
      $('[data-private-hint]', win).hidden = !context.restricted;
    }
    if (!dock.hidden) {
      follow();
      const current = $('.agent-scope', win);
      if (
        current &&
        !current.contains(document.activeElement) &&
        (choicesFor?.doc !== context.doc || choicesFor?.docs !== context.docs)
      )
        current.outerHTML = options();
    }
    setBadge();
  };
  window.addEventListener('hashchange', changed);
  // A page refresh can reattach to an ephemeral turn on this server. No
  // conversation, evidence, file contents or credentials enter browser storage.
  async function restore() {
    if (!info.online) return;
    let id;
    try {
      id = sessionStorage.getItem('library:turn');
    } catch {
      return;
    }
    if (!id) return;
    try {
      const job = await agent({ op: 'poll', id });
      if (busy() || !dock.hidden) return;
      scope = job.scope;
      tab = researchMode(job) ? 'research' : 'ask';
      seen = true;
      await start(job.mode, job.question, {}, job);
    } catch {
      rememberId();
    }
  }
  let checkedDay = '';
  async function due() {
    const today = new Date().toDateString();
    if (!info?.online || info.onDemand || !info.reflection.enabled || dailyRunning || document.hidden)
      return;
    checkedDay = today;
    if (info.activeReflection) {
      lastDay = today;
      const current = await agent({ op: 'poll', id: info.activeReflection }).catch(() => null);
      if (current?.mode === 'reflect')
        start('reflect', current.question, {}, current).catch((err) => toast(err.message));
    } else if (info.reflection.due && lastDay !== today) {
      lastDay = today;
      start('reflect', '处理截至昨日的增量', { includeToday: false }).catch((err) => toast(err.message));
    }
  }
  function returned() {
    if (
      document.hidden ||
      !info?.online ||
      info.onDemand ||
      !info.reflection.enabled ||
      dailyRunning ||
      checkedDay === new Date().toDateString()
    )
      return;
    updateInfo()
      .then(due)
      .catch(() => {});
  }
  window.addEventListener('focus', returned);
  document.addEventListener('visibilitychange', returned);
  return {
    changed,
    askSource(id, selected) {
      if (busy()) {
        open();
        return notice('先完成当前任务，再讨论这篇原文。');
      }
      if (!info || !host.context().docs.some((d) => d.id === id)) return toast('找不到这篇原文。');
      mode = info.online ? 'ask' : 'find_sources';
      open('ask', { document: id });
      if (scope.document !== id) return;
      const quote = selected?.text?.trim();
      if (quote) {
        const line = info.online
          ? `〔原文第 ${selected.part} 段〕「${quote.slice(0, 600)}」\n`
          : quote.slice(0, 290);
        if (compose.length + line.length + 1 > (info.online ? 3000 : 350))
          return toast('输入框已有草稿，请先整理后再引用。');
        compose = [compose, line].filter(Boolean).join('\n');
      }
      render();
      focusComposer();
      const area = $('#agent-question', win);
      area?.setSelectionRange(compose.length, compose.length);
    },
    async configure(data, initialView) {
      info = data;
      if (!info) return;
      if (!info.online && mode === 'ask') mode = 'find_sources';
      // The atlas resolves a project link to a visible branch asynchronously.
      // Use the same scope as opening the assistant after that branch is visible.
      await initialView;
      if (info !== data) return;
      changed();
      if (!dock.hidden && tab === 'daily') render();
      if (!initialized) {
        initialized = true;
        // A bookmark only opens a panel, never a search or a submission.
        if (requestedView && Object.hasOwn(tabs, requestedView)) {
          const url = new URL(location.href);
          url.searchParams.delete('assistant');
          history.replaceState(history.state, '', url);
          if (!seen) open(requestedView);
        } else void restore();
      }
      due();
    },
  };
}
