import { tr, locale, unit } from './i18n.js';
import { coverageLine, readDraft, researchView, updatePlan, defaults, depths } from './research.js';
import { diagramText } from './diagrams.js';
import { $, $$, api, post, icon, esc, button, spin, toast, copy } from './ui.js';
import { reviewButtons, lessonReview } from './decisions.js';
import { roleLabel, reviewCaution } from './reader.js';
import { keepReadingPlace } from './navigation.js';
import { connectPanel, projectPanel, workspaceActions } from './project.js';

import { changeBrief, studyChangesLink } from './study.js';

const agent = (data) => post('agent', data);
const tabs = { ask: tr('对话'), research: tr('领域调研'), daily: tr('每日观察'), lessons: tr('审经验') };
const actions = {
  ...workspaceActions,
  request: tr('核对采集要求'),
  intake: tr('添加原件'),
  pending: tr('核对待审稿'),
  research: tr('继续调研'),
  study: tr('准备专题草稿'),
  organize: tr('整理这篇原文'),
};
const tools = {
  ask: tr('问助手'),
  find_sources: tr('查原文'),
  find_knowledge: tr('查已审判断'),
  find_experience: tr('查经验'),
  list_sources: tr('列出资料'),
  prepare_request: tr('拟采集要求'),
};
const dailyStatus = {
  pending: tr('等待审核'),
  approved: tr('已采纳'),
  withdrawn: tr('已撤回'),
  rejected: tr('已搁置'),
};
const scopeKey = (s) => JSON.stringify(s);
const cite = (id, part, label, revision, excerpt) =>
  `<button type="button" class="agent-ref" data-read-pin="${esc(id)}" data-pin="${Number(part)}" data-rev="${Number(revision) || ''}">${icon('file', 14)}<span>${excerpt ? `<small>${esc(label)}</small>${esc(excerpt)}` : esc(label)}</span>${icon('next', 13)}</button>`;
function checksView(packet, mode) {
  const changes = (packet.updates || []).map(studyChangesLink).join('');
  const originals = packet.originals || (packet.evidence || []).filter((r) => r.kind === 'source');
  const links = (refs, excerpt = false) =>
    refs
      .map((n) => {
        const row = originals[n - 1];
        if (!row) return '';
        return cite(
          row.id,
          row.part,
          row.title + ' · ' + tr('第 {0} 段', row.part),
          row.revision,
          excerpt && row.text.length <= 160 ? row.text : '',
        );
      })
      .join('');
  // Put the first direct lead one tap away in the evidence inspector.
  // In a conversation keep the answer compact. Never expand a weak hit by default.
  const first = mode === 'brief' ? packet.questions?.findIndex((q) => q.refs.length) : -1;
  const canSearch = ['brief', 'ask', 'local'].includes(mode);
  const questions = (packet.questions || [])
    .map(({ question, refs, related }, i) => {
      const candidates = refs.length ? refs : related;
      const status = refs.length
        ? tr('原段线索') + ' · ' + refs.length
        : related?.length
          ? tr('仅有相近片段，仍需核对')
          : tr('本轮未定位到当前原段');
      const label = `<span>${esc(question)}<small>${status}</small></span>`;
      const inspect = candidates?.length
        ? `<details${i === first ? ' open' : ''}><summary>${label}</summary>${links(candidates)}</details>`
        : label;
      const search = canSearch
        ? `<button type="button" data-search-question="${esc(question)}" aria-label="${esc(tr('在当前范围单独查找「{0}」', question))}" title="${tr('只在当前范围查找，保留原问题')}">${icon('search', 13)}${tr('单独查')}</button>`
        : '';
      return `<div class="passage-lead${refs.length ? '' : ' gap'}">${inspect}${search}</div>`;
    })
    .join('');
  const term = originals.find((row) => row.term)?.term;
  const terms = term
    ? `<details class="passage-lead" open><summary>${tr('术语线索')} · ${esc(term)}</summary>${links(originals.flatMap((row, i) => (row.term === term ? [i + 1] : [])))}</details>`
    : '';
  return (
    changes +
    questions +
    terms +
    (packet.comparisons || [])
      .map(
        (pair) => `<div class="agent-comparison">
    ${links(pair, true)}
  </div>`,
      )
      .join('')
  );
}
function evidenceCard(e, i, open = false, preview = false) {
  const meta =
    e.kind === 'source'
      ? e.status === 'pending'
        ? tr('原文 · 来源观点')
        : e.status === 'source'
          ? tr('仅原文')
          : tr('原文 · 整理已审')
      : '';
  const details = [
    e.author,
    e.term && tr('术语线索') + ' · ' + e.term,
    e.templateHint && tr('可能是模板'),
    e.role && e.role !== 'author' && roleLabel(e.role),
    e.published && `${tr('发布于')} ` + e.published.slice(0, 10),
    !e.published && e.accessed && `${tr('查阅于')} ` + e.accessed,
    reviewCaution(e) || (e.latestSaved === false ? tr('历史版本') : meta),
    e.revision && `${tr('第 {0} 版', e.revision)}`,
    e.location?.replace(/\s+\{#[\w.-]+\}(?= · | \/ |$)/gu, ''),
  ].filter(Boolean);
  const name =
    e.originalTitle && e.originalTitle.toLowerCase() !== e.title?.toLowerCase() ? e.originalTitle : '';
  const overview = e.kind === 'study' && !e.part;
  const pins = e.pins || [];
  return `<details data-evidence="${i + 1}"${open ? ' open' : ''}><summary><span class="ref-n">${i + 1}</span><span>${esc(e.title)}<small>${esc(details.join(' · '))}</small>${preview ? `<span class="brief-snippet">${esc(e.text.slice(0, 140))}</span>` : ''}</span></summary>
   ${name ? `<p class="source-original">${esc(name)}</p>` : ''}
   ${e.kind === 'study' ? `<button class="quiet" data-view-edition="${esc(e.id)}" data-rev="${e.revision}" data-section="${e.part}">${overview ? `${tr('查看生效总览')} · ` + pins.length + ` ${tr('处依据')}` : tr('核对生效章节')} ${icon('next', 13)}</button>` : ''}
   <blockquote>${esc(e.text)}</blockquote>${e.kind === 'source' ? cite(e.id, e.part, `${tr('定位原文 · 第 {0} 段', e.part)}`, e.revision) : ''}
   ${e.linkedFrom ? cite(e.linkedFrom.id, e.linkedFrom.part, tr('查看引用处 · {0} · 第 {1} 段', e.linkedFrom.label, e.linkedFrom.part), e.linkedFrom.revision) : ''}
   ${e.challengePins?.map((p) => cite(p.id, p.part, tr('反例原文 · 第 {0} 段', p.part) + ' · ' + p.label, p.revision)).join('') || ''}
   ${e.url ? `<a class="quiet" href="${esc(e.url)}">${icon('link', 14)}${tr('核对出处')}</a>` : ''}
   ${(overview ? pins.slice(0, 3) : pins).map((p) => cite(p.id, p.part, p.label + ' · ' + p.part, p.revision)).join('')}</details>`;
}
// Both the conversation and research planner inspect the same local packet.
// A layer switch is a view change; it never triggers another search or approval.
function briefView(packet, mode) {
  if (packet.navigationOnly) return changeBrief(packet);
  const groups = [
    [tr('原文'), packet.originals],
    [tr('已审知识'), packet.knowledge],
    [tr('已审经验'), packet.experience],
  ];
  const compact = [tr('原段'), tr('判断'), tr('经验')];
  const active = groups.findIndex(([, rows]) => rows.length);
  const c = packet.coverage;
  const audit = [
    c.passages && tr('{0} 份原文 · {1} 段', c.originals, c.passages),
    c.pinned && tr('已展开引用 {0}/{1}', c.includedPins, c.pinned),
  ].filter(Boolean);
  let i = 0;
  return `<section class="brief-view" aria-label="${tr('库内依据')}">
    <div class="brief-head"><strong>${tr('库内依据')}</strong><small>${audit.join(' · ')}</small></div>
    ${(packet.checks || []).map((c) => `<div class="brief-note" data-note="${esc(c.code)}">${esc(c.message)}</div>`).join('')}
    ${checksView(packet, mode)}
    ${
      active < 0
        ? ''
        : `<div class="brief-layers" role="group" aria-label="${tr('按依据类型查看')}">
      ${groups.map(([title, rows], n) => `<button type="button" data-evidence-layer="${n}" aria-pressed="${active === n}" ${rows.length ? '' : 'disabled'} aria-label="${esc(title)} · ${rows.length}"><b>${title}</b><b>${compact[n]}</b><span>${rows.length}</span></button>`).join('')}
    </div>
    ${groups
      .map(
        (
          [title, rows],
          n,
        ) => `<div class="agent-evidence" data-evidence-list="${n}" aria-label="${title}" ${active === n ? '' : 'hidden'}>
       ${rows.map((e, j) => evidenceCard(e, i++, j === 0, true)).join('')}
    </div>`,
      )
      .join('')}`
    }
  </section>`;
}

function roundView(job, r, i) {
  return `<details class="agent-round"><summary>${tr('第 {0} 轮', r.step)} · ${esc(r.purpose)}<small>${tr('打开 {0} 页 · 核对 {1} 份', r.opened, r.leads.filter((l) => l.matched && l.author).length)}${r.duplicates ? ` · ${tr('去重')} ` + r.duplicates + ` ${unit('份', r.duplicates)}` : ''}</small></summary>
   ${r.queries.map((q) => `<small>${icon('search', 12)} ${esc(q)}</small>`).join('')}
   <p>${esc(r.finding)}</p>${r.gap ? `<p class="agent-gap">${tr('待查证')} · ${esc(r.gap)}</p>` : ''}
   ${r.leads
     .map(
       (l, n) => `<article class="agent-lead">
      <a href="${esc(l.url)}">${esc(l.label)} ${icon('link', 13)}</a>
      <small>${esc(l.author || new URL(l.url).hostname)} · ${l.matched && l.author ? (l.verified === 'page' ? tr('原页逐字匹配') : tr('片段匹配')) : l.opened ? tr('仅作线索 · 未进入回答依据') : tr('只见搜索结果')}</small>
      <p>${esc(l.contribution)}</p>
      ${l.quote ? `<blockquote>${esc(l.quote)}</blockquote>` : ''}
      ${l.saved ? cite(l.saved, 1, `${tr('原文已入库')} · ` + l.label) : l.restricted ? tr('网页限制留存') : l.quote && l.author && job.status !== 'running' ? `<button class="quiet" data-candidate="${i}-${n}">${icon('plus', 14)}${tr('核对并保存选摘')}</button>` : ''}
      </article>`,
     )
     .join('')}</details>`;
}
function archiveStatus(job) {
  if (job.archiveError) return `<p class="agent-warn" role="alert">${esc(job.archiveError)}</p>`;
  const b = job.batch;
  if (!b) return '';
  const fresh = b.items.filter((i) => i.state !== 'existing');
  const n = fresh.filter((i) => i.kind === 'page').length;
  const counts = [
    n && n + ` ${tr('篇网页正文')}`,
    fresh.length - n && fresh.length - n + ` ${tr('份选摘')}`,
    b.items.length - fresh.length && b.items.length - fresh.length + ` ${tr('份已有原件')}`,
    b.links.length && b.links.length + ` ${tr('条线索')}`,
  ].filter(Boolean);
  if (!counts.length)
    return `<small class="agent-status">${tr('本次没有可收录的原件或公开链接。')}</small>`;
  return `<section class="agent-archive"><strong>${esc(b.topic)}</strong><small>${counts.join(' · ')}</small>
    <button type="button" class="secondary" data-open-batch="${esc(b.id)}">${icon('book', 15)}${b.items.length ? tr('阅读本次资料') : tr('查看调研线索')}</button></section>`;
}
function message(job) {
  if (job.mode === 'brief')
    return `<article class="agent-turn" data-turn="">
    <div class="agent-question">${esc(job.question)}</div>
    <div class="agent-byline">${icon('search', 15)} ${tr('本机查找')}<small>${esc(job.scopeLabel)}</small></div>
    ${job.packet ? briefView(job.packet, job.mode) : `<small role="status">${tr('资料库已更新，请重新查依据。')}</small>`}
  </article>`;
  const result = job.result,
    busy = job.status === 'running';
  const online = !!job.id;
  const engine = online ? tr('已接入的 Agent') : tr('本地工具');
  const used = new Set(result?.paragraphs.flatMap((p) => p.refs));
  const canStudy =
    online &&
    job.mode === 'ask' &&
    job.scope?.topic &&
    ['none', 'study'].includes(result?.action) &&
    result.evidence.some((e, i) => e.kind === 'source' && used.has(i + 1));
  return `<article class="agent-turn" data-turn="${esc(job.id || '')}">
   ${job.mode !== 'reflect' ? `<div class="agent-question">${esc(job.question)}</div>` : ''}
   <div class="agent-byline">${icon('spark', 15)} ${engine} ${job.scopeLabel ? `<small>${esc(job.scopeLabel)}</small>` : ''}</div>
   ${job.trace?.length ? `<details class="agent-trace"><summary>${busy ? spin() : icon('list', 14)}<span>${busy ? esc(job.trace.at(-1)) : `${tr('处理记录')} · ` + job.trace.length}</span></summary>${job.trace.map((t) => `<small>${esc(t)}</small>`).join('')}</details>` : ''}
   ${
     busy && job.plan?.tasks
       ? `<ol class="research-progress">${job.plan.tasks
           .map((t, i) => {
             const w = job.rounds?.find((r) => r.task === i + 1);
             return `<li><small>${!t.search ? tr('库内') : w ? (w.problem ? tr('未完成') : w.leads.some((l) => l.matched && l.author) ? tr('已核对') : tr('缺依据')) : tr('待核对')}</small>${esc(t.question)}</li>`;
           })
           .join('')}</ol>`
       : ''
   }
   ${busy ? `<div class="agent-busy">${job.trace?.length ? '' : spin()}${tr('正在处理，可以继续浏览资料。')}<button class="quiet" data-stop>${tr('停止')}</button></div>` : ''}
   ${job.error ? `<p class="agent-warn" role="alert">${esc(job.error)}</p>` : ''}
   ${job.status === 'failed' && job.mode === 'ask' && job.question ? `<button class="secondary" data-recover-brief>${icon('search', 15)}${tr('仅查看这个问题的本地依据')}</button>` : ''}
   ${archiveStatus(job)}
   ${job.canRetry ? `<div class="agent-retry"><button class="secondary" data-resynthesize>${icon('refresh', 15)}${tr('仅重新整理已有证据')}</button><small>${tr('由接入的 Agent 整理本次证据，不再搜索。')}</small></div>` : ''}
   ${
     result
       ? `<div class="agent-response">
     ${coverageLine(result.coverage)}
     ${result.warning ? `<small class="agent-warn">${esc(result.warning)}</small>` : ''}
     ${result.paragraphs.map((p) => `${p.heading ? `<h4>${esc(p.heading)}${p.status ? `<small>${{ gap: tr('缺少依据'), partial: tr('依据有限'), supported: tr('有出处') }[p.status] || ''}</small>` : ''}</h4>` : ''}<p>${diagramText(p.text)}${p.refs.map((i) => `<button type="button" class="ref-n" data-ref="${Number(i)}" aria-label="${tr('查看依据')} ${Number(i)}">${Number(i)}</button>`).join('')}</p>`).join('')}
     ${checksView(result, job.mode)}
     ${result.sources.map((d) => cite(d.id, 0, d.title + ' · ' + (d.path ? d.path + (d.latestSaved ? ` · ${tr('本库最近保存')} · ` : ` · ${tr('历史快照')} · `) + new Date(d.captured).toLocaleString(locale) : d.parts + ` ${unit('段', d.parts)}`), d.revision)).join('')}
     ${result.next && result.tool === 'list_sources' ? `<button class="quiet" data-next-sources="${result.next}" data-query="${esc(job.query || '')}">${tr('查看下一批原文')} ${icon('next', 14)}</button>` : ''}
     ${job.rawAvailable && result.tool === 'find_sources' && !result.evidence.length ? `<button class="secondary" data-use-raw>${tr('切换到全部原文')}</button>` : ''}
     ${
       result.evidence.length
         ? `<details class="agent-evidence" ${!online ? 'open' : ''}><summary>${icon('quote', 14)}${online ? tr('核对依据') : tr('查到的内容')} · ${used.size || result.evidence.length}</summary>
       ${result.evidence.map((e, i) => (!used.size || used.has(i + 1) ? evidenceCard(e, i, !online && i === 0) : '')).join('')}</details>`
         : ''
     }
     ${job.mode === 'research' && job.plan?.tasks && !job.rounds?.length ? `<div class="agent-next"><button type="button" class="quiet" data-compose-topic>${tr('用原文整理专题草稿')}</button></div>` : ''}
     ${canStudy ? `<div class="agent-next"><button type="button" class="quiet" data-study-from-ask>${tr('按这个问题整理专题')}</button><small>${tr('只沿用问题，重新核对专题原文。回答不会成为证据。')}</small></div>` : ''}
     ${!canStudy && result.action !== 'none' ? `<button class="secondary" data-assist-next="${result.action}">${esc(actions[result.action])} ${icon('next', 14)}</button>` : ''}
     ${job.canSave ? `<button class="primary" data-save-proposal>${tr('保存为待审稿')}</button>` : ''}
     ${job.saved ? `<p class="agent-status">${tr('已保存待审稿，尚未批准。')}</p>` : ''}
   </div>`
       : ''
   }
   ${
     job.rounds?.length
       ? `<section class="agent-rounds"><h3>${tr('逐轮查证 · {0} / {1} 轮', job.rounds.length, job.plan.rounds)}</h3>
     <small>${tr('收录主题')} · ${esc(job.plan.topic)}</small>
     ${job.trace?.some((m) => /提前结束查证|Stopped early\./.test(m)) ? `<p class="agent-gap">${esc(job.trace.find((m) => /提前结束查证|Stopped early\./.test(m)))}</p>` : ''}${job.rounds.map((r, i) => roundView(job, r, i)).join('')}
     ${!busy ? `<div class="agent-next"><button class="quiet" data-repeat>${tr('沿缺口继续查')}</button> <button class="quiet" data-compose-topic>${tr('整理该主题')}</button></div>` : ''}</section>`
       : ''
   }
   </article>`;
}
function observation(o, i) {
  return `<details class="agent-observe" ${!i ? 'open' : ''}>
    <summary><span><small>${esc([o.day, o.topics[0]?.split('/').at(-1), reviewCaution(o) || dailyStatus[o.status]].filter(Boolean).join(' · '))}</small>
    <strong>${esc(o.title)}</strong></span></summary><p>${esc(o.body)}</p>
    <p><b>${tr('边界')}</b> ${esc(o.limit)}</p><p><b>${tr('验证')}</b> ${esc(o.check)}</p>
    <details><summary>${tr('核对 {0} 处依据', o.refs.length)}</summary>${o.refs.map((r) => `<blockquote>${esc(r.text)}</blockquote>${cite(r.id, r.part, r.title)}`).join('')}</details>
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
    handle.setAttribute(
      'aria-valuetext',
      (vertical() ? `${tr('宽')} ` : `${tr('高')} `) + Math.round(size()) + ` ${tr('像素')}`,
    );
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
  readerButton.innerHTML = icon('spark', 16) + `<span>${tr('问本文')}</span>`;
  readerButton.setAttribute('aria-label', tr('问知识助手'));
  readerButton.title = tr('问知识助手');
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
  const quick = lessonReview(cite, roleLabel);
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
    s.selection
      ? tr('已选 {0} 份原文', s.selection.length)
      : s.project
        ? `${tr('项目')} · ` + s.project
        : s.raw
          ? tr('全部原文与已审知识')
          : s.topic
            ? context.topicLabel(s.topic)
            : s.document
              ? context?.documentLabel(s.document) ||
                context?.docs.find((d) => d.id === s.document)?.label ||
                tr('单篇研读')
              : tr('仅已审');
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
    action.title = `${tr('仅切换提问范围')} · ` + title;
    action.innerHTML =
      icon(target.document ? 'file' : 'network', 14) +
      `<span>${tr('正在查看')} · ${esc(title)}</span><strong>${target.document ? tr('问本文') : target.project ? tr('问这个项目') : tr('问这个主题')}</strong>${icon('next', 14)}`;
  }
  const shortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ J' : 'Ctrl J';
  $('kbd', launch).textContent = shortcut;
  function visibility(visible) {
    if (dock.hidden === visible)
      keepReadingPlace(() => {
        dock.hidden = !visible;
      });
    launch.setAttribute('aria-expanded', String(visible));
    const name = visible ? tr('收起知识助手') : tr('打开知识助手');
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
    if (!info) return toast(tr('正在载入资料，请稍后重试。'));
    context = host.context();
    if (explicit?.document && (context.restricted || !context.docs.some((d) => d.id === explicit.document)))
      return toast(tr('当前原文不在可用范围内。'));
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
      if (next === 'ask' && (tab === 'daily' || tab === 'lessons')) tab = 'ask';
      if (!resume) {
        tab = next;
        if (next === 'lessons') quick.start();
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
      tab !== 'lessons' &&
      !busy() &&
      before === scopeKey(scope) &&
      win.childElementCount;
    seen = true;
    completedInBackground = false;
    if (preserve) changed();
    else render(before !== scopeKey(scope));
    if (busy() && explicit && scopeKey(explicit) !== scopeKey(scope))
      return notice(tr('当前任务仍在处理。完成后可切到正在查看的资料。'));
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
    if (badge && dailyRunning) badge.textContent = tr('处理中');
  }
  let choicesFor;
  function options() {
    choicesFor = context;
    const values = tab === 'lessons' ? [{ raw: true }] : [{ raw: true }, {}];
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
    if (scope.selection) values.push(scope);
    if (scope.document && !values.some((s) => s.document === scope.document)) values.push(scope);
    const projects = new Set(
      [scope.project, ...context.docs.map((d) => d.linked?.project)].filter(Boolean),
    );
    for (const project of projects) values.push({ project });
    const paths = new Set([scope.topic, ...context.topics].filter(Boolean));
    for (const path of paths) values.push({ topic: path });
    return `<label class="agent-scope">${icon(scope.document ? 'file' : scope.topic ? 'network' : 'library', 16)}
      <select aria-label="${tr('本轮资料范围')}" title="${esc(tab === 'lessons' && scope.raw ? tr('全部待审经验') : label(scope))}" ${busy() ? 'disabled' : ''} data-agent-scope>${values.map((s) => `<option value="${esc(scopeKey(s))}" ${scopeKey(s) === scopeKey(scope) ? 'selected' : ''}>${s.document ? `${tr('原文')} · ` : s.topic ? `${tr('主题')} · ` : ''}${esc(tab === 'lessons' && s.raw ? tr('全部待审经验') : s.raw && locale === 'en' ? tr('全部资料') : label(s))}</option>`).join('')}</select></label>`;
  }
  function selectionList() {
    const docs = new Map(context.docs.filter((d) => !d.superseded).map((d) => [d.sourceVersion, d]));
    const chosen = scope.selection.map((pin) => docs.get(pin));
    const current = chosen.every(Boolean);
    return `<details class="agent-selection"><summary>${icon('stack', 14)}
      ${current ? tr('查看本轮原件 · {0}', chosen.length) : tr('有原件已换版，请重新选择。')}</summary>
      <div>${chosen
        .filter(Boolean)
        .map((d) => cite(d.id, 1, (d.templateHint ? tr('可能是模板') + ' · ' : '') + d.label, d.revision))
        .join('')}</div></details>`;
  }
  function chatForm() {
    const local = mode !== 'ask';
    return `<form class="agent-compose" id="agent-form">
      <div class="agent-box" ${local ? 'data-local' : ''}>
       <textarea id="agent-question" aria-label="${tr('提问或描述操作')}" rows="3" maxlength="${local && mode !== 'prepare_request' ? 350 : 3000}" placeholder="${local ? (mode === 'list_sources' ? tr('按标题或作者筛选，可留空') : mode === 'prepare_request' ? tr('描述需要采集的资料') : tr('输入要查找的内容')) : tr('提问或描述任务…')}" ${busy() ? 'disabled' : ''}>${esc(compose)}</textarea>
       <div><button type="button" class="agent-attach" data-agent-attach aria-label="${tr('添加原文或文件')}" title="${tr('添加原文或文件，也可拖入文件')}" ${busy() || context.restricted ? 'disabled' : ''}>${icon('plus', 18)}</button>
       <select aria-label="${tr('选择助手工具')}" data-agent-tool ${busy() ? 'disabled' : ''}>${Object.entries(
         tools,
       )
         .filter(([id]) => info.online || id !== 'ask')
         .map(([k, l]) => `<option value="${k}" ${mode === k ? 'selected' : ''}>${l}</option>`)
         .join('')}</select>
       <span class="spacer"></span>
       <button type="button" class="agent-transfer inspect-evidence" data-inspect-evidence title="${tr('仅在本机查原文、已审知识和经验，保留输入内容')}" ${busy() || context.restricted ? 'disabled' : ''}>${icon('search', 15)}${tr('查依据')}</button>
       <button type="button" class="agent-transfer" data-handoff aria-label="${tr('外部 Agent')}" title="${tr('预览给外部 Agent 的只读任务')}" ${busy() || context.restricted ? 'disabled' : ''}>${icon('copy', 15)}<span>${tr('外部 Agent')}</span></button>
       <button class="agent-send" aria-label="${tr('发送')}" type="submit" ${busy() ? 'disabled' : ''}>${icon('up', 18)}</button></div>
      </div>
      <small data-private-hint ${context.restricted ? '' : 'hidden'}>${tr('特殊标记资料仅供本人阅读。请先离开当前原文，再添加资料或交给外部 Agent。')}</small>
      <small>${local ? (mode === 'prepare_request' ? tr('你确认后才会登记采集要求。') : tr('仅在本机查找，点击引用可查看原文。')) : tr('发送后，Agent 会收到问题、必要片段和近期对话。')}</small>
    </form>`;
  }
  function intro() {
    const selected = scope.topic || scope.document || scope.project || scope.selection;
    const formal = !selected && !scope.raw;
    const unfiled = context.docs.filter((d) => d.status === 'pending').length;
    const title = scope.selection
      ? label(scope)
      : formal && unfiled && context.docs.length === unfiled
        ? tr('从原文开始')
        : scope.topic
          ? label(scope).split('/').at(-1).trim()
          : scope.document
            ? tr('一起读这份原文')
            : scope.project
              ? tr('核对项目记录')
              : scope.raw
                ? tr('想了解什么？')
                : info.online
                  ? tr('想了解什么？')
                  : tr('查找库内资料');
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
      <p>${scope.selection ? tr('接下来只查这批原件。浏览其他页面不会改变本轮范围。') : formal && unfiled && context.docs.length === unfiled ? tr('当前筛选只查已审内容。切回全部原文，即可直接阅读、对照和总结。') : scope.project ? tr('按保存时间查看项目快照。最新进度请回原项目核对。') : scope.topic ? tr('在这个主题的 {0} 份原文中查找依据。点开引用可对照原文。', count) : scope.raw ? tr('可直接查阅 {0} 份普通原文。知识和经验只引用已采纳的版本。', context.docs.length) : selected ? tr('可直接总结原文，点开引用可核对出处。') : tr('只查已审来源、知识和经验。')}</p>
      ${
        formal && unfiled
          ? `<div class="agent-coverage">
        <strong>${tr('已核对来源 {0} 份', context.docs.length - unfiled)}</strong>
        <span>${tr('{0} 份其他原文可直接查阅', unfiled)}</span>
        <button type="button" class="secondary" data-use-raw>${icon('library', 15)}${tr('切换到全部原文')}</button></div>`
          : ''
      }
      ${info.online ? '' : `<p class="agent-offline">${tr('本机工具会列出依据。需要综合回答时，可将问题交给外部 Agent。')}</p>`}
      <div class="agent-shortcuts">
        ${scope.selection || scope.topic || scope.project || scope.raw ? `<button data-list-raw>${tr('{0}列出原文', icon('list', 16))}</button>` : ''}
        ${!formal && !scope.selection && !context.restricted ? `<button data-check-wiki>${icon('book', 16)}${tr('检查 Wiki')}</button>` : ''}
        ${info.online && pendingDoc ? `<button data-assist-next="organize">${icon('file', 16)}${tr('整理这篇原文')}</button>` : ''}
        ${info.online && scope.topic ? `<button data-assist-next="study">${icon('book', 16)}${tr('准备专题草稿')}</button>` : ''}
        <button data-assist-next="intake">${icon('plus', 16)}${tr('添加原件')}</button>
        <button data-assist-next="request">${icon('tray', 16)}${tr('登记采集')}</button>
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
      ? tr('当前工作台离线，增量分析已暂停。仍可核对已有观察和原文。')
      : info.onDemand
        ? tr(
            '本次按需运行。打开工作台不会自动分析。手动处理时会把新增资料和同主题的必要片段交给 Agent，结果仍需你审核。',
          )
        : r.enabled
          ? tr(
              '每天首次打开或回到工作台时，Agent 对照新旧原文，整理截至昨天的变化。你采纳后才能用于正式问答。',
            )
          : tr('开启后，Agent 会收到新增普通原文选段和少量同主题旧原文。特殊标记和仅原文不参与。');
    const latest = r.recent?.[0];
    const status = !r.enabled
      ? tr('未启用')
      : r.waiting
        ? tr('待处理 {0} 份 · 其中昨天及以前 {1} 份', r.waiting, r.due)
        : latest
          ? `${esc(latest.day)} · ${tr('已读 {0} 份 · {1} 条观察', latest.items, latest.count)}`
          : tr('暂无新增资料');
    return `<section class="daily-top">
      <div class="agent-next"><h3>${tr('增量观察')}</h3><button class="agent-switch" role="switch" aria-label="${tr('启用每日观察')}" aria-checked="${r.enabled}" data-policy ${dailyRunning || (!info.online && !r.enabled) ? 'disabled' : ''}><i></i></button></div>
      <p>${note}</p>
      ${r.enabled && r.projects?.some((p) => p.enabled) ? `<small>${tr('按项目、主主题和可识别的频道与期数分开。模板单独处理。同一文件有可用旧版时，优先看改动的段落。')}</small>` : ''}
      <div class="agent-next"><small>${status}</small>
        ${r.enabled && r.waiting ? `<button class="secondary" data-now ${dailyRunning || !info.online ? 'disabled' : ''}>${tr('处理到今天')}</button>` : ''}</div>
      ${
        r.enabled
          ? (r.projects ?? [])
              .map(
                (p, i) => `<div class="daily-row project-filter">
          <span>${esc(p.id)} · ${tr('同步稿 {0} 份', p.count)}${p.enabled ? '' : ` · ${tr('已暂停')}`}<small>${tr('开启后，本项目草稿也可用作新增材料和历史对照。')}</small></span>
          <button class="agent-switch" aria-label="${tr('将 {0} 同步稿用于每日观察', esc(p.id))}" role="switch" data-project-filter="${i}" aria-checked="${p.enabled}" ${dailyRunning || (!info.online && !p.enabled) ? 'disabled' : ''}><i></i></button></div>`,
              )
              .join('')
          : ''
      }
      ${
        r.enabled && r.groups?.length
          ? `<details class="daily-groups"><summary>${tr('按主主题处理或暂停')} · ${r.groups.length}</summary>
        <small>${tr('暂停会保留未处理的增量，并持续排除此主题。恢复后可以补做。')}</small>
        ${r.groups
          .map(
            (
              g,
              i,
            ) => `<div class="daily-row"><span>${esc(g.topic || tr('未分类'))} · ${g.count} ${unit('份', g.count)}</span>
        ${g.topic && !g.paused ? `<button class="quiet" data-today="${i}" ${!info.online || dailyRunning ? 'disabled' : ''}>${tr('处理')}</button>` : ''}
        <button class="quiet" data-pause="${i}" ${dailyRunning ? 'disabled' : ''}>${g.paused ? tr('恢复') : tr('暂停')}</button></div>`,
          )
          .join('')}</details>`
          : ''
      }
      <details class="daily-groups daily-history"><summary>${tr('取材范围与处理记录')}</summary>
        <small>${tr('只对照普通原件选段。排除特殊标记、仅原文和暂停的分组。关闭后再启用从新资料开始。暂停分组会保留积压。')}</small>
        ${r.recent.map((x) => `<small>${esc(x.day)}　${x.items} ${tr('份资料 · {0} 条观察', x.count)}${x.selected ? ' · ' + x.selected + ` ${tr('份仅选段')}` : ''}</small>`).join('')}</details>
    </section>${threadsDaily
      .slice(-1)
      .map((j) => message(j))
      .join('')}
    ${ordered.length ? `<div class="agent-next observe-count"><h3>${tr('观察记录')}</h3><small>${tr('待审 {0} · 共 {1} 条', waiting.length, ordered.length)}</small></div>` + ordered.map(observation).join('') : `<p class="agent-none">${tr('暂无观察。没有值得沉淀的变化时会跳过。')}</p>`}`;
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
        ? `<button class="agent-bridge" data-agent-tab="research">${icon('book', 15)}<span>${tr('正在讨论')} · ${esc(trail.plan.topic)}<small>${esc(trail.question)}</small></span>${icon('next', 14)}</button>`
        : '';
    const reviewing = tab === 'lessons';
    const edit = tab === 'research' && (!rows.length || researchDraft?.editing) && !busy();
    win.innerHTML = `<div class="agent-top"><header class="agent-head"><h2 id="agent-title">${icon('spark', 21)}<span>${tr('知识助手')}</span></h2>
      <small class="agent-service">${info.onDemand ? tr('Agent · 按需') : info.online ? tr('Agent · 已启用') : tr('离线')}</small>
      <div class="agent-controls">
      <button type="button" class="square language-button" data-language aria-haspopup="dialog" aria-label="${tr('助手回复语言')}" title="${tr('助手回复语言')}">${icon('globe', 17)}</button>
      ${tab !== 'daily' && !reviewing && rows.length && !busy() ? `<button class="quiet" data-clear-assistant aria-label="${tab === 'research' ? tr('新调研') : tr('新对话')}">${icon('plus', 16)}<span>${tab === 'research' ? tr('新调研') : tr('新对话')}</span></button>` : ''}
      ${button('minus', tr('收起助手'), 'data-agent-close')}</div></header>
      <nav class="agent-tabs" aria-label="${tr('助手功能')}">${Object.entries(tabs)
        .map(
          ([k, l]) =>
            `<button aria-pressed="${tab === k}" data-agent-tab="${k}">${k === 'ask' && !info.online ? tr('本机查找') : l}</button>`,
        )
        .join('')}</nav></div>
      ${tab === 'daily' || edit || (reviewing && context.restricted) ? '' : `<div class="agent-range">${options()}<span>${reviewing ? tr('仅供审核') : scopeKey(scope) === '{}' ? tr('已筛选') : tr('结论仅用已审')}</span>${tab === 'ask' ? `<button type="button" class="task-start" data-project-tools ${busy() || context.restricted ? 'disabled' : ''}>${tr('{0}项目工具', icon('folder', 15))}</button>` : ''}</div>`}
      ${tab === 'ask' ? '<button class="agent-current" type="button" data-current-scope hidden></button>' : ''}
      ${tab === 'ask' && scope.selection ? selectionList() : ''}
      <div class="agent-body">${reviewing ? '<div data-lesson-review></div>' : tab === 'daily' ? daily() : edit ? researchForm() : rows.length ? rows.map((j) => message(j)).join('') : tab === 'ask' ? (bridge ? '' : intro()) : `<p class="agent-none">${tr('助手正在处理另一项任务。')}</p>`}${bridge}</div>
      <div id="agent-notice" role="status" hidden></div>
      ${tab === 'ask' ? chatForm() : tab === 'research' && !edit && !busy() ? `<footer class="agent-follow"><button class="secondary" data-repeat>${tr('补充调研')}</button><button class="primary" data-discuss>${tr('讨论这次发现')}</button></footer>` : ''}`;
    follow();
    updatePlan($('#research-form', win));
    const body = $('.agent-body', win);
    if (reviewing) quick.mount($('[data-lesson-review]', body), scope, context.restricted);
    const latest = scroll && !edit && $('.agent-turn:last-of-type', body);
    const target = latest && body.clientHeight < 320 ? $('.brief-view', latest) || latest : latest;
    // Never scroll the document or adjacent reading pane to reveal an answer.
    body.scrollTop = target
      ? target.getBoundingClientRect().top - body.getBoundingClientRect().top - 8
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
  async function inspectEvidence(wiki = false, part = 1, originalQuestion) {
    if (busy() || context.restricted) return;
    if (wiki && scope.selection) return notice(tr('请先在上方选择一个已有主题。'));
    if (wiki && scopeKey(scope) === '{}')
      return notice(tr('检查 Wiki 需要普通原文。请先选择要查看的范围。'));
    capture();
    const question = wiki ? tr('检查 Wiki') : originalQuestion || compose.trim();
    if (!question) {
      focusComposer();
      return notice(tr('请写下你的问题或要求。'));
    }
    const rows = threads(),
      key = scopeKey(scope),
      revision = info.libraryRevision;
    pending = true;
    render();
    const trigger = $(wiki ? '[data-check-wiki]' : '[data-inspect-evidence]', win);
    if (trigger) trigger.innerHTML = spin();
    try {
      const packet = wiki
        ? await post('action', {
            name: 'browse_topics',
            updates: true,
            part,
            id: scope.document,
            topic: scope.topic,
            project: scope.project,
          })
        : await agent({ op: 'brief', question, scope });
      if (scopeKey(scope) !== key || revision !== info.libraryRevision || host.context().restricted) return;
      rows.push({ mode: 'brief', scopeLabel: label(scope), question, packet, status: 'done' });
    } finally {
      capture();
      pending = false;
      render(tab === 'ask' && scopeKey(scope) === key);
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
        ? tr('采集要求已拟好。确认后才会登记。')
        : count
          ? (count === 1 ? tr('找到 1 条。') : tr('找到 {0} 条。', count)) +
            (result.next ? tr('可继续翻阅或按标题、作者筛选。') : '')
          : name === 'find_sources' && !result.info.reviewOnly && !result.info.total
            ? tr('没有符合已审筛选的来源，可切回全部原文。')
            : tr('这个范围里没有匹配项。');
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
              previous: isDaily || kind === 'study' ? undefined : prev?.id,
              ...extra,
            }));
      if (!isDaily) active = job;
      if (kind !== 'reflect') rememberId(job.id);
      job.scopeLabel = kind === 'reflect' ? tr('增量') : label(selection);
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
          if (node && !$('details[open]', node)) node.outerHTML = message(job);
        }
      }
      if (kind === 'reflect') await updateInfo();
      if (job.batch?.items.length || job.batch?.links.length) {
        try {
          await host.refresh();
          context = host.context();
        } catch {
          toast(tr('资料已保存，请刷新查看本次合集。'));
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
        if (!resumed) toast(job.status === 'done' ? tr('知识助手已完成处理，打开助手查看。') : job.error);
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
    if (mode === 'study' && !scope.topic) return notice(tr('请先在上方选择一个已有主题。'));
    if (mode === 'organize' && !scope.document) return notice(tr('请先打开一篇资料，再点问本文。'));
    tab = 'ask';
    return start(
      mode,
      mode === 'study'
        ? compose.trim() || tr('依据当前主题原文，生成可核对的专题综合。')
        : tr('仅整理这份原文，生成待审预览。'),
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
      ? tr('也可以返回对话，选择「问助手」使用工作台已接入的 Agent。')
      : tr('已有 Agent 可以直接使用 CLI 或 MCP。要在此对话，请在本机配置 LIBRARY_AGENT 并按需启动工作台。');
    panel.innerHTML = `<button type="button" class="quiet" data-transfer-back>${icon('prev', 16)} ${tr('返回编辑')}</button>
      <h3>${tr('在其他 Agent 中继续')}</h3>
      <p>${tr('将下面的任务粘贴到能访问本机项目的 Agent 对话中。仅包含查阅步骤、范围{0}，不附原文和对话历史。', question ? tr('和当前问题') : '')}</p>
      <div class="agent-task-scope">${esc(label(scope))} · ${total} ${tr('份来源')}</div>
      ${!total && scopeKey(scope) === '{}' && context.docs.length ? `<p>${tr('当前没有已审来源，可切回全部原文直接提问。')}</p><button type="button" class="secondary" data-use-raw>${tr('切换到全部原文')}</button>` : ''}
      <pre tabindex="0">${esc(prompt)}</pre>
      <button class="primary" type="button" data-copy-transfer>${icon('copy', 15)} ${question ? tr('复制任务') : tr('复制接入说明')}</button>
      <details><summary>${tr('怎样直接在这里问答？')}</summary><p>${help} ${tr('提问时会把必要的资料片段交给你接入的 Agent。')}</p></details>`;
    connectPanel(panel, scope);
    body.hidden = form.hidden = true;
    body.after(panel);
    $('[data-transfer-back]', panel).focus({ preventScroll: true });
  }
  async function showProject(initial, job) {
    if (busy()) return notice(tr('请等本次任务完成后再操作。'));
    if (host.context().restricted) return notice(tr('请先离开仅供本人阅读的原件，再打开项目工具。'));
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
    if (busy() || host.context().restricted)
      return notice(tr('请先结束当前任务或离开仅供本人阅读的资料。'));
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
        notice(tr('已切换到这份原文。问题尚未发送，点上方范围可返回原对话。'));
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
    if (ds.checkWiki !== undefined || ds.moreStudies)
      return inspectEvidence(true, Number(ds.moreStudies || 1));
    if (ds.openStudy) {
      if (matchMedia('(max-width: 760px)').matches) close();
      return host.go('study', ds.openStudy);
    }
    if (ds.inspectEvidence !== undefined) return inspectEvidence();
    if (ds.searchQuestion && node && tab === 'ask') return inspectEvidence(false, 1, ds.searchQuestion);
    if (
      ds.recoverBrief !== undefined &&
      job?.status === 'failed' &&
      job.mode === 'ask' &&
      job.question &&
      scopeKey(job.scope) === scopeKey(scope)
    ) {
      return inspectEvidence(false, 1, job.question);
    }
    if (ds.evidenceLayer !== undefined) {
      const view = b.closest('.brief-view');
      for (const item of $$('[data-evidence-layer]', view))
        item.setAttribute('aria-pressed', String(item === b));
      for (const panel of $$('[data-evidence-list]', view))
        panel.hidden = panel.dataset.evidenceList !== ds.evidenceLayer;
      return;
    }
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
      if (scope.selection && ['research', 'lessons'].includes(ds.agentTab))
        return notice(tr('请先在上方切换到项目、主题或单篇原文。'));
      capture();
      tab = ds.agentTab;
      if (tab === 'lessons' && scopeKey(scope) === '{}') switchScope({ raw: true });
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
        return notice(`${tr('这条引用来自第')} ` + ds.rev + ` ${tr('版。资料已更新，请重新检索后核对。')}`);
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
      return start('reflect', tr('处理该主主题的增量'), { includeToday: true, scope: { topic } });
    }
    if (ds.pause !== undefined) {
      b.disabled = true;
      const group = info.reflection.groups[Number(ds.pause)];
      info.reflection = await agent({ op: 'reflection-filter', topic: group.topic, pause: !group.paused });
      render();
      $('.daily-groups', win).open = true;
      return;
    }
    if (ds.now !== undefined) return start('reflect', tr('处理未观察的新增资料'), { includeToday: true });
    if (ds.brief !== undefined) {
      const form = b.closest('form');
      const goal = form.elements.goal.value.trim();
      if (!goal) return form.elements.goal.reportValidity();
      const slot = $('[data-brief-result]', form);
      const key = scopeKey(scope),
        revision = info.libraryRevision;
      slot.innerHTML = spin();
      b.disabled = true;
      try {
        const packet = await agent({ op: 'brief', question: goal, scope });
        // Research uses the typed goal and its own ordinary scope. A personal
        // article open next to it cannot enter this request or be handed off.
        if (!slot.isConnected) return;
        if (
          scopeKey(scope) !== key ||
          revision !== info.libraryRevision ||
          form.elements.goal.value.trim() !== goal
        ) {
          slot.replaceChildren();
          return;
        }
        slot.innerHTML = `<div class="research-gap">${briefView(packet)}
          <button type="button" class="quiet" data-copy-brief disabled>${icon('copy', 14)}${tr('复制给外部 Agent 的任务')}</button>
          <small data-copy-hint></small></div>`;
        briefAccess(host.context().restricted);
      } catch (e) {
        slot.textContent = e.message;
      } finally {
        b.disabled = false;
      }
      return;
    }
    if (ds.copyBrief !== undefined && !host.context().restricted) {
      const goal = b.closest('form').elements.goal.value.trim();
      return copy(
        [
          tr('请在 Agentic Personal Library 使用只读工具 research_brief，参数如下。'),
          JSON.stringify({ name: 'research_brief', scope, goal }),
          tr(
            '先按目标拆解问题。核对库内原文、已审判断与经验，说明缺口和验收方式。提出脱敏的公开问题，等我确认后再查。新归纳仅供讨论。',
          ),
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
          goal: next ? (j.question + `\n${tr('继续查证')} ` + next).slice(0, 2600) : j.question,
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
    if (ds.studyFromAsk !== undefined) {
      if (
        busy() ||
        host.context().restricted ||
        job?.mode !== 'ask' ||
        !job.scope?.topic ||
        job.scope.topic !== scope.topic
      )
        return;
      capture();
      return start('study', job.question);
    }
    if (ds.composeTopic !== undefined && job?.plan) {
      if (!context.topics.includes(job.plan.topic))
        return notice(tr('该主题还没有原件。请先核对并保存需要使用的选摘。'));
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
      verify.innerHTML = `<label>${tr('请先对照出处核实这段原话')}<textarea rows="4" required maxlength="400">${esc(l.quote)}</textarea></label><small>${tr('仅保存署名和原文选摘。加入 {0} 会使不再匹配的综合需要更新。', esc(job.plan.topic))}</small><div class="agent-next"><button type="button" class="quiet">${tr('取消')}</button><button class="secondary">${tr('核对并保存原文')}</button></div>`;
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
          verify.innerHTML = cite(
            saved.id,
            1,
            (saved.duplicate ? `${tr('已存在')} · ` : `${tr('已保存')} · `) + l.label,
          );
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
      if (dock.hidden && host.context().restricted) return toast(tr('特殊标记原文仅供本人阅读。'));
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
      $('[data-task-match]', row).textContent = tr('已修改 · 将重新检索');
    }
    updatePlan(field.form);
    if (field.name === 'topic' && $('[data-route]', win))
      $('[data-route]', win).textContent =
        field.value.trim() ||
        researchDraft?.outline?.topic ||
        researchDraft?.previousTopic ||
        tr('自动归类');
    if (field.name === 'rounds') {
      const [depth, purpose] = depths[field.value - 1];
      $('[data-depth]', win).textContent = depth + ` · ${tr('最多')} ` + field.value + ` ${tr('轮')}`;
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
      if (
        /^(?:整理\s*wiki|wiki\s+(?:group|organize))$/iu.test(q) &&
        (mode === 'ask' || mode === 'find_sources')
      ) {
        if (context.restricted || scopeKey(scope) === '{}')
          return notice(tr('检查 Wiki 需要普通原文。请先选择要查看的范围。'));
        e.target.querySelector('#agent-question').value = compose = '';
        return host.groupWiki(scope);
      }
      if (
        /^(?:检查\s*wiki|wiki\s+(?:updates|lint))$/iu.test(q) &&
        (mode === 'ask' || mode === 'find_sources')
      ) {
        e.target.querySelector('#agent-question').value = compose = '';
        return inspectEvidence(true).catch((err) => notice(err.message));
      }
      // An explicit local review never sends the request or draft to the chat model.
      const review = /^(?:审经验|review lessons?)(?:[：:\s]+([^\n]*))?$/iu.exec(q);
      if (review && (mode === 'ask' || mode === 'find_sources')) {
        if (scope.selection) return notice(tr('请先在上方切换到项目、主题或单篇原文。'));
        if (context.restricted) return notice(tr('离开仅供本人阅读的原件后再审阅经验。'));
        const keywords = (review[1] || '').trim();
        if (keywords.length > 350) return notice(tr('任务关键词最多 350 个字符。'));
        quick.start(keywords);
        e.target.querySelector('#agent-question').value = compose = '';
        if (scopeKey(scope) === '{}') switchScope({ raw: true });
        tab = 'lessons';
        render(true);
        return focusComposer();
      }
      if (!q && mode !== 'list_sources') return notice(tr('请写下你的问题或要求。'));
      (mode === 'ask' ? start('ask', q) : local(q, mode)).catch((err) => notice(err.message));
    }
    if (e.target.id === 'research-form') {
      capture();
      const r = researchDraft;
      const goal = r.goal.trim();
      if (!goal) return notice(tr('请写下学习目标。'));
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
      if (!tasks && !r.publicQuery?.trim()) return notice(tr('请核对公开检索题。'));
      if ((!tasks || tasks.some((t) => t.search)) && !r.channels.length) {
        $('.research-options', win).open = true;
        return notice(tr('请至少选择一种公开渠道。'));
      }
      if (tasks && tasks.filter((t) => t.search).length > Number(r.rounds)) {
        $('.research-options', win).open = true;
        return notice(tr('公开问题超出上限，请减少联网问题或调整查证上限。'));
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
    if (d.updateStudy !== undefined) {
      if (busy()) return toast(tr('先完成当前任务，再更新专题。'));
      const topic = d.askTopic;
      const ctx = host.context();
      if (ctx.restricted || !info?.online || !ctx.topics.includes(topic))
        return toast(tr('专题或连接已变化，请刷新后重试。'));
      open('ask', { topic });
      if (scope.topic === topic)
        start('study', tr('请核对变动原文，说明对原有判断的影响，准备一份带出处的更新稿。')).catch((err) =>
          notice(err.message),
        );
      return;
    }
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
  function briefAccess(restricted) {
    const copyBrief = $('[data-copy-brief]', win);
    if (!copyBrief) return;
    copyBrief.disabled = !!restricted;
    $('[data-copy-hint]', win).textContent = restricted
      ? tr('请先离开仅供本人阅读的原件，再交给外部 Agent。')
      : tr('仅复制问题、限定范围和只读查询指令，不附原文。');
  }
  const changed = () => {
    const priorRestricted = context?.restricted;
    context = host.context();
    if (!dock.hidden && tab === 'lessons' && !!priorRestricted !== !!context.restricted) render(true);
    readerButton.hidden = !!context.restricted;
    if (context.restricted) hideTransfer();
    const projectTools = $('[data-project-tools]', win);
    if (projectTools) projectTools.disabled = busy() || !!context.restricted;
    const add = $('[data-agent-attach]', win);
    if (add) add.disabled = busy() || !!context.restricted;
    briefAccess(context.restricted);
    const inspect = $('[data-inspect-evidence]', win);
    if (inspect) inspect.disabled = busy() || !!context.restricted;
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
      ) {
        const refreshPins = choicesFor?.docs !== context.docs;
        current.outerHTML = options();
        const pinned = $('.agent-selection', win);
        if (pinned && scope.selection && refreshPins) pinned.outerHTML = selectionList();
      }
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
      start('reflect', tr('处理截至昨日的增量'), { includeToday: false }).catch((err) =>
        toast(err.message),
      );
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
    online: () => !!info?.online,
    reviewed: quick.reviewed,
    askSelection(docs) {
      const selection = docs.map((d) => d.sourceVersion).sort();
      if (
        !selection.length ||
        selection.length > 500 ||
        selection.some((v) => !v) ||
        host.context().restricted
      )
        return toast(tr('请先筛选 1 至 500 份当前原件。'));
      if (busy()) return toast(tr('先完成当前任务，再讨论这批原文。'));
      mode = info.online ? 'ask' : 'find_sources';
      open('ask', { selection });
    },
    askSource(id, selected) {
      if (busy()) {
        open();
        return notice(tr('先完成当前任务，再讨论这篇原文。'));
      }
      if (!info || !host.context().docs.some((d) => d.id === id)) return toast(tr('找不到这篇原文。'));
      mode = info.online ? 'ask' : 'find_sources';
      open('ask', { document: id });
      if (scope.document !== id) return;
      const quote = selected?.text?.trim();
      if (quote) {
        const line = info.online
          ? tr('〔原文第 {0} 段〕「{1}」\n', selected.part, quote.slice(0, 600))
          : quote.slice(0, 290);
        if (compose.length + line.length + 1 > (info.online ? 3000 : 350))
          return toast(tr('输入框已有草稿，请先整理后再引用。'));
        compose = [compose, line].filter(Boolean).join('\n');
      }
      render();
      focusComposer();
      const area = $('#agent-question', win);
      area?.setSelectionRange(compose.length, compose.length);
    },
    async configure(data, initialView) {
      const revised = info && data && info.libraryRevision !== data.libraryRevision;
      if (revised) {
        for (const rows of sessions.values())
          for (const turn of rows) if (turn.mode === 'brief') delete turn.packet;
        $('[data-brief-result]', win)?.replaceChildren();
      }
      info = data;
      if (!info) return;
      if (!info.online && mode === 'ask') mode = 'find_sources';
      // The atlas resolves a project link to a visible branch asynchronously.
      // Use the same scope as opening the assistant after that branch is visible.
      // A bookmarked study needs the connection state on its first render.
      await initialView?.();
      if (info !== data) return;
      changed();
      if (
        !dock.hidden &&
        (tab === 'daily' ||
          tab === 'lessons' ||
          (revised && tab === 'ask' && threads().some((t) => t.mode === 'brief')))
      ) {
        capture();
        render();
      }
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
