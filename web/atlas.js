import { tr, locale, unit } from './i18n.js';
import { diagramText } from './diagrams.js';
import { $, $$, esc, icon, empty, api, spin, button, openModal, closeButton } from './ui.js';
import { buildGraph, mountGraph, contour, groupURL, groupStats } from './graph.js';
import { reviewButtons } from './decisions.js';
import { itemActions } from './collection.js';
import { extent, sourceText, sourceRow } from './sources.js';
import { day, roleLabel, readingQuery } from './reader.js';
const initial = () => ({
  path: '',
  tab: 'intro',
  source: '',
  part: 0,
  scroll: 0,
  related: '',
  mode: 'graph',
  cluster: '',
  slice: 0,
  order: 'published',
  wide: false,
  focus: false,
  branchScroll: 0,
  filter: '',
  hideWork: false,
  changesOnly: false,
  wikiArea: '',
  wikiUse: '',
  wikiTheme: '',
  wikiAxis: 'use',
  useGraph: null,
  byUse: false,
  camera: { x: 0, y: 0, scale: 1 },
  matches: null,
  query: '',
});
const atlasState = initial();
export function startAtlas(path, { view, source = '', part = 0, tab }, saved) {
  const mode =
    view === 'list'
      ? 'list'
      : !path || ['project', 'all', 'graph', 'uses', 'folders', 'subjects'].includes(view)
        ? 'graph'
        : 'branch';
  Object.assign(atlasState, initial(), {
    path,
    mode,
    cluster: ['graph', 'project', 'uses', 'folders', 'subjects'].includes(view) ? path : '',
    useGraph: ['uses', 'folders', 'subjects'].includes(view) ? true : null,
    wikiAxis: view === 'folders' ? 'folder' : view === 'subjects' ? 'subject' : 'use',
    selectFirst: view === 'project',
    tab: tab || (mode === 'graph' ? 'overview' : 'intro'),
    ...saved,
    source,
    part,
    camera: saved ? { ...saved.camera } : { x: 0, y: 0, scale: 1 },
  });
}

export function snapshotAtlas(main) {
  const s = atlasState;
  return {
    ...s,
    matches: null,
    camera: { ...s.camera },
    scroll: s.source ? s.scroll : ($('.atlas-scroll', main)?.scrollTop ?? s.scroll),
    branchScroll: $('.branch-body', main)?.scrollTop ?? s.branchScroll,
  };
}

const leaf = (t) => t.split('/').at(-1);
const stateName = {
  draft: tr('待审草稿'),
  approved: tr('已审核'),
  missing: tr('待整理'),
  withdrawn: tr('已收起'),
  stale: tr('来源有变化'),
};
const trimNum = (s) => s.replace(/^\d{1,2}[\s.、]+/u, '');
function linked(text, graph) {
  return diagramText(String(text), (part, _, code) => (code ? esc(part) : linkedLinks(part, graph)));
}
function linkedLinks(text, graph) {
  return String(text)
    .split(/(\[\[[^\]\n]+\]\])/g)
    .map((t) => {
      if (!t.startsWith('[[') || !t.endsWith(']]')) return esc(t);
      const path = t.slice(2, -2);
      return graph.byPath.has(path)
        ? `<button class="text-topic" data-pick="${esc(path)}">${esc(leaf(path))}</button>`
        : esc(leaf(path));
    })
    .join('');
}
function readingOrder(p, byId) {
  const sequence = [];
  for (const step of p.draft?.guide?.course || []) {
    const id = p.draft.sections[step.section - 1].refs[step.pick - 1].id;
    if (!sequence.includes(id)) sequence.push(id);
  }
  for (const s of p.draft?.sections || [])
    for (const r of s.refs) if (!sequence.includes(r.id)) sequence.push(r.id);
  for (const id of p.ids) if (!sequence.includes(id)) sequence.push(id);
  return sequence.map((id) => byId.get(id)).filter(Boolean);
}
function titleFor(p) {
  return p.draft?.guide?.headline || leaf(p.path);
}
function diagram() {
  return `<div class="canvas-wrap" data-graph>
    <div data-canvas role="group" aria-label="${tr('知识图谱。用方向键选择，回车打开，加减键缩放，0 键复位。')}">
      <div data-transform></div>
    </div>
    <div class="map-console">
      <div class="map-links"></div>
      <div class="map-pages" data-map-pages hidden></div>
      <div class="map-zoom">
        ${button('minus', tr('缩小'), 'data-map="out"')}
        <button data-map="reset" title="${tr('复位')}" aria-label="${tr('复位')}" data-scale>100%</button>
        ${button('plus', tr('放大'), 'data-map="in"')}
      </div>
    </div>
  </div>`;
}
const sortOptions = {
  published: tr('最新发布'),
  added: tr('最近收录'),
  oldest: tr('最早收录'),
  title: tr('按标题'),
};
const titleOf = (d, g) => g.directory.titles[d.id] || d.label;
function listRow(d, index, graph, category) {
  const host = d.href ? new URL(d.href).hostname.replace(/^www\./, '') : '';
  const source =
    host ||
    d.author ||
    {
      code: tr('代码'),
      note: tr('笔记'),
      memory: tr('记忆'),
      conversation: tr('对话'),
      x: 'X',
      web: tr('网页'),
    }[d.kind] ||
    tr('文档');
  const date = day(d.published || d.created, true);
  return `<button class="glance-doc" data-atlas-source="${d.id}" title="${esc(d.title)}">
    <span class="doc-index">${String(index + 1).padStart(2, '0')}</span>
    <span class="doc-copy"><b>${esc(titleOf(d, graph))}</b><span class="doc-from"><span title="${esc(source)}">${esc(category || source)}</span><i></i><time>${esc(date)}</time>${d.hasPrevious ? `<i></i>${tr('已换版')}` : ''}</span></span>
    ${icon('next', 14)}</button>`;
}
function studyCard(page) {
  if (!page.draft && !page.published) return '';
  const source = page.draft ? page : page.published;
  const title = source.draft?.guide?.headline || leaf(page.path);
  const split = title.indexOf('，');
  const headline =
    split > 3 && split < 15
      ? esc(title.slice(0, split + 1)) + '<br>' + esc(title.slice(split + 1))
      : esc(title);
  return `<a class="map-study" href="#study/${encodeURIComponent(page.path)}${page.draft ? '' : '?rev=' + source.info.revision}">
    <span class="map-decor">${contour()}</span><span class="map-kicker">${icon('book', 15)}${tr('专题研读')} <em>${stateName[source.info.status]}</em></span>
    <strong>${headline}</strong>${icon('right', 19)}</a>`;
}
function updates(page, byId) {
  const u = page.info.updates;
  if (!u) return '';
  const links = [...u.added.map((id) => [id, tr('新增')]), ...u.revised.map((id) => [id, tr('修订')])];
  const removed = page.info.changes.removed;
  return `<details class="atlas-updates" open><summary>${tr('来源变动 · {0} 份待核对', links.length)}${removed ? ` · ${tr('移除')} ` + removed + ` ${unit('份', removed)}` : ''}</summary>
    <p>${page.info.maintenance?.mode === 'supplement' ? tr('有新资料尚未纳入。原来的引用仍能核对。') : tr('目录已更新，旧综合已隐藏。请回到原件核对变动。')}</p>
    <a class="continue-study" href="#study/${encodeURIComponent(page.path)}">${tr('对照专题与变动')}${icon('next', 14)}</a>
    ${links.map(([id, what]) => (byId.has(id) ? `<a href="#read/${esc(id)}"><small>${what} · v${byId.get(id).revision}</small>${esc(byId.get(id).label)}</a>` : '')).join('')}</details>`;
}
function readingLinks(p, byId) {
  if (!p.neighbours?.length) return '';
  const row = (link) => {
    const label = { candidate: tr('待辨别'), related: tr('内容相关'), emerging: tr('新主题候选') }[
      link.kind
    ];
    return `<section><strong>${label} · ${esc(link.path)}</strong>${link.members
      .map((id) =>
        byId.has(id) ? `<a href="#read/${esc(id)}">${icon('file', 14)}${esc(byId.get(id).label)}</a>` : '',
      )
      .join('')}</section>`;
  };
  const head = p.neighbours.slice(0, 5);
  const rest = p.neighbours.slice(head.length);
  return `<details class="atlas-updates"><summary>${tr('延伸阅读 · {0} 组', p.neighbours.length)}</summary>
    <p>${tr('仅供探索，未改变原件归属和问答范围。')}</p>${head.map(row).join('')}
    ${rest.length ? `<details><summary>${tr('其余 {0} 组', rest.length)}</summary>${rest.map(row).join('')}</details>` : ''}
    </details>`;
}
function askVisible(v, n, state) {
  if (!n) return '';
  if (
    n === v.page.ids.length &&
    !v.project &&
    !state?.filter &&
    state?.wikiAxis !== 'subject' &&
    !state?.wikiTheme &&
    !state?.wikiUse &&
    !state?.wikiArea &&
    !state?.hideWork &&
    !state?.changesOnly
  )
    return button('chat', tr('问这个主题'), `data-ask-topic="${esc(v.path)}"`);
  return n <= 500
    ? `<button class="ask-visible" data-ask-visible>${icon('chat', 15)}${tr('只问这 {0} 份', n)}</button>`
    : `<small>${tr('请先筛选 1 至 500 份当前原件。')}</small>`;
}

function overview(v, { items: list, html }, graph, state, byId, filing) {
  const p = v.page,
    domain = graph.domainFor(v.path, state.cluster);
  const subtitle = v.project
    ? tr('项目资料 · 按原件编号去重')
    : v.hint
      ? v.hint
      : domain?.project
        ? domain.label
        : v.parent
          ? v.parent.path.split('/').join(' / ')
          : tr('领域资料');
  const subtopics = v.children.length && state.cluster !== v.path;
  const showRelated =
    !v.project &&
    (p.neighbours?.length ||
      p.links.length ||
      p.ids.some((id) =>
        graph.members
          .get(id)
          ?.some(
            (m) =>
              !m.path.startsWith(v.path + '/') && m.path !== v.path && !v.path.startsWith(m.path + '/'),
          ),
      ));
  const order = Object.entries(sortOptions)
    .map(([k, label]) => `<option value="${k}" ${k === state.order ? 'selected' : ''}>${label}</option>`)
    .join('');
  return `<div class="glance atlas-scroll" tabindex="0">
    <div class="glance-head"><h2>${esc(v.label)}</h2><small>${tr('{0} 份资料', list.length === p.ids.length ? list.length : list.length + ' / ' + p.ids.length)}</small></div>
    <div class="glance-meta"><span>${esc(subtitle)}</span>
      ${askVisible(v, list.length, state)}
    </div>
    ${studyCard(p)}
    ${updates(p, byId)}${readingLinks(p, byId)}
    ${
      subtopics || showRelated || (domain?.project && !v.project && !p.draft && !v.hint)
        ? `<div class="glance-extra">
     ${subtopics ? `<button class="quiet" data-scope="${esc(v.path)}">${icon('network', 15)}${tr('展开 {0} 个子主题', v.children.length)}${icon('next', 14)}</button>` : ''}
     ${showRelated ? `<button class="quiet" data-tab="links" data-edge>${icon('link', 15)}${tr('关联主题')}</button>` : ''}
     ${domain?.project && !v.project && !p.draft && !v.hint ? `<button class="quiet" data-rules>${icon('info', 15)}${tr('所属项目')}</button>` : ''}
    </div>`
        : ''
    }
    ${html}
    <div class="glance-list-head">
      <button data-show-branch title="${tr('展开资料与导读')}">${tr('原始资料')} ${icon('next', 14)}</button>
      <label class="glance-order">${icon('sort', 15)}${sortOptions[state.order]}<select aria-label="${tr('资料排序')}" data-atlas-order>${order}</select></label>
    </div>
    ${list.map((d, i) => listRow(d, i, graph, filing.clusterInfo(d))).join('') || `<p class="atlas-lead">${tr('没有匹配的原文。')}</p>`}
  </div>`;
}

const experimentLink = (id, record = '') =>
  '#experiments/' + encodeURIComponent(id) + (record ? '/' + encodeURIComponent(record) : '');
function explain(v, graph, experiments, reveal) {
  const group = v?.project;
  const branches = v?.children || graph.roots;
  const journals = group?.journals || [];
  const mentions = graph.mentions.filter(
    (m) =>
      group?.projects.includes(m.project) &&
      branches.some((b) => m.path === b.path || m.path.startsWith(b.path + '/')),
  );
  const names = !experiments && group ? group.aliases : [];
  const branchesHTML = branches
    .map(
      (b) => `<button data-reveal="${esc(b.path)}">
    ${icon(b.icon || 'folder')}<span><strong>${esc(b.label)}</strong>${!b.project && b.path !== b.label ? '<small>' + esc(b.path.split('/').join(' / ')) + '</small>' : ''}</span>
    <small>${tr('{0} 份', b.page.ids.length)}</small>${icon('next', 15)}</button>`,
    )
    .join('');
  const sources = journals
    .map(
      (j) =>
        `<a href="${experimentLink(j.project)}">${icon('flask')}<span>${esc(j.projectLabel || j.project)}</span><small>${tr('{0} 条记录', j.total)}</small>${icon('next', 15)}</a>`,
    )
    .join('');
  const links = [...Map.groupBy(mentions, (m) => m.path)]
    .map(
      ([path, rows]) => `<div class="mention">
    <a href="#study/${encodeURIComponent(path)}">${icon('book')}<span>${esc(leaf(path))}</span><small>${stateName[graph.byPath.get(path).page.info.status]}</small>${icon('next', 15)}</a>
    ${rows.map((m) => `<a href="${experimentLink(m.project, m.id)}">${icon('chat')}<span>${esc(m.title)}<small>${esc(m.version)}</small></span>${icon('next', 15)}</a>`).join('')}
    </div>`,
    )
    .join('');
  const questions = graph.directory.groups.filter((g) => group?.projects.includes(g.project));
  const related = questions.length
    ? `<section><h3>${tr('相关实验')} · ${groupStats(questions)}</h3>
    ${questions.map((g) => `<a href="${groupURL(g)}">${icon('flask')}<span>${esc(g.name)}<small>${esc(graph.visual(g.path)?.label)} · ${groupStats([g])}</small></span>${icon('next', 15)}</a>`).join('')}</section>`
    : '';
  const files = `<section><h3>${group ? tr('项目下的主题') : tr('主题与资料')}</h3>${branchesHTML}</section>`;
  const log = sources ? `<section><h3>${tr('实验研究')}</h3>${sources}</section>` : '';
  const win = openModal(
    `<div class="modal-h"><h2 id="modal-title">${esc(v?.label || tr('全部领域'))} · ${experiments ? tr('实验记录') : tr('归类说明')}</h2>${closeButton()}</div>
    <div class="modal-body map-rules">
    <p>${experiments ? tr('实验记录按研究问题分组。引用原件按编号去重，研读稿只用于理解方法。') : (group ? tr('项目汇集关联的原件和指定的参考主题。') : tr('同一篇资料可以关联多个主题。')) + tr('每份原件在当前范围内只计算一次，原文和审核状态保持不变。')}</p>
    ${names.length ? `<small>${tr('也可搜索')}　` + names.map(esc).join(tr('、')) + '</small>' : ''}
    ${experiments ? '' : files}
    ${related}
    ${links ? `<section><h3>${tr('直接提到研读稿的反馈 · {0} 条', mentions.length)}</h3>${links}</section>` : ''}
    ${log}
    </div>`,
    'map-explain',
  );
  win.onclick = (e) => {
    const b = e.target.closest('[data-reveal]');
    if (b || e.target.closest('a')) win.close();
    if (b) reveal(b.dataset.reveal);
  };
  win.addEventListener(
    'close',
    () => {
      win.onclick = null;
    },
    { once: true },
  );
}

function branchView(v, byId, graph, { items: list, html }, filing) {
  const trail = graph.breadcrumbs(v).slice(0, -1);
  const docs = readingOrder(v.page, byId);
  const count = docs.filter((d) => (d.reviewState ?? d.status) === 'pending').length;
  return `<div class="branch">
    <div class="branch-tools">
      <button data-all-topics class="quiet">${icon('prev', 15)}${tr('返回图谱')}</button>
      <span class="spacer"></span>
      <label>${icon('search', 15)}<input type="search" data-branch-filter maxlength="100" aria-label="${tr('筛选本主题资料')}" placeholder="${tr('筛选标题或作者')}"></label>
    </div>
    <div class="branch-body">
      <div class="branch-root">
        ${trail.length ? `<nav aria-label="${tr('上级主题')}">${trail.map((t) => `<button data-branch="${esc(t.path)}">${esc(t.label)}</button>`).join(icon('next', 12))}</nav>` : ''}
        <h2><i></i>${esc(v.label)}<small>${tr('{0} 份', docs.length)}</small></h2>
        ${v.children.length ? `<nav class="branch-children" aria-label="${tr('下级主题')}">${v.children.map((c) => `<button data-branch="${esc(c.path)}">${esc(c.label)} <small>${c.page.ids.length}</small></button>`).join('')}</nav>` : ''}
      </div>
      ${html}
      <div class="branch-leaves">${list
        .map((d, i) => {
          const other = (graph.members.get(d.id) || [])
            .filter((m) => m.path !== v.path)
            .map((m) => graph.visual(m.path));
          const info = [
            filing.clusterInfo(d),
            other.length ? other.map((m) => m.label).join(' / ') : '',
            d.author,
            extent(d),
          ].filter(Boolean);
          return `<div class="branch-fork">
          <button class="branch-doc" data-article="${d.id}" aria-pressed="false">
            <span class="branch-order">${String(i + 1).padStart(2, '0')}</span>
            <span><strong title="${esc(d.title)}">${esc(titleOf(d, graph))}</strong><small>${esc(info.join(' · '))}</small></span>
            ${icon('next', 15)}
          </button>
        </div>`;
        })
        .join('')}</div>
      <p class="branch-empty" hidden>${tr('没有匹配的资料')}</p>
    </div>
    <footer><span data-branch-count aria-live="polite">${tr('{0} 份原文', docs.length)}${count ? ' · ' + count + ` ${tr('篇整理待审')}` : ''}</span>
      ${v.project ? `<button class="quiet" data-rules>${tr('归类说明')}</button>` : `<button class="quiet" data-show-guide>${icon('book', 15)}${v.page.info.status === 'missing' ? tr('原文预览') : tr('主题导读')}</button>`}
      <span data-branch-ask>${askVisible(v, list.length)}</span>
    </footer>
  </div>`;
}
function topicList(graph, state) {
  const seen = new Set();
  const walk = (v, depth, owner) => {
    if (seen.has(v.path) || (!owner && graph.directory.locate(v.path))) return '';
    seen.add(v.path);
    const hit = !state.matches || state.matches.has(v.path);
    const row = hit
      ? `<button class="tree-row depth-${Math.min(depth, 4)}" title="${esc(v.project ? v.label : v.path)}" data-pick="${esc(v.path)}" aria-pressed="${v.path === state.path}">
      ${icon(depth ? 'next' : v.icon || 'folder', depth ? 13 : 16)}<span>${esc(v.label)}</span><small>${v.page.ids.length}</small></button>`
      : '';
    return row + v.children.map((c) => walk(c, depth + 1, owner)).join('');
  };
  const section = (v) => `<section>${walk(v, 0, v.project)}</section>`;
  const groups = graph.roots.map(section).join('');
  const original = graph.vertices
    .filter((v) => !seen.has(v.path))
    .map(section)
    .join('');
  return `<div class="atlas-index">${groups}${original ? '<details class="legacy-topics" ' + (state.matches ? 'open' : '') + `><summary>${tr('原始分类路径')}</summary>` + original + '</details>' : ''}</div>`;
}
function pageDetail(v, graph, byId) {
  const p = v.page,
    draft = p.draft,
    g = draft?.guide;
  const docs = readingOrder(p, byId);
  const first = docs[0];
  if (!draft) {
    const msg =
      p.info.status === 'stale'
        ? p.info.maintenance?.mode === 'supplement'
          ? tr('本页列出当前原件。上一版尚未包括新增内容。')
          : tr('该专题引用的资料有变化，旧综合已隐藏。以下是仍可核对的原始资料。')
        : p.info.status === 'withdrawn'
          ? tr('综合已收起，原始资料仍可查看。')
          : tr('还没有整理过这个主题。可以先看原始资料。');
    return `<h2>${esc(v.label)}</h2><p class="atlas-lead">${msg}</p>${updates(p, byId)}${docs.map((d) => sourceRow(d)).join('')}`;
  }
  const course = g?.course || [];
  const order = course.map((r) => r.section);
  const steps = course.length
    ? course
        .map(
          (step, i) =>
            `<button data-jump-section="${step.section}"><span>${String(i + 1).padStart(2, '0')}</span>${esc(step.label)}</button>`,
        )
        .join('<i></i>')
    : '';
  const section = (s, n, step) => {
    const lead = step ? s.refs[step.pick - 1].id : '';
    const other = [...new Map(s.refs.filter((r) => r.id !== lead).map((r) => [r.id, r])).values()].filter(
      (r) => byId.has(r.id),
    );
    return `<section data-outline="${n}" class="atlas-section">
      <h3>${esc(trimNum(s.heading))}</h3>
      <div class="atlas-body">${linked(s.body, graph)}</div>
      ${step && byId.has(lead) && n !== order[0] ? sourceRow(byId.get(lead), 'atlas', tr('对照原文')) : ''}
      ${other.length ? `<div class="source-inline">${other.map((r) => `<button class="mini-ref" data-atlas-source="${r.id}" data-part="${r.part}" title="${esc(byId.get(r.id).label)}">${icon('quote', 13)}<span>${esc(byId.get(r.id).label)}</span></button>`).join('')}</div>` : ''}
     </section>`;
  };
  const rest = draft.sections.map((s, i) => (order.includes(i + 1) ? '' : section(s, i + 1))).join('');
  return `<h2>${esc(titleFor(p))}</h2>
    <p class="atlas-lead">${linked(g?.takeaway || draft.intro, graph)}</p>
    ${first ? `<div class="first-source">${sourceRow(first, 'atlas', first.clipping && !first.reading ? tr('先看原始选摘') : tr('从这篇原文开始'))}</div>` : ''}
    ${steps ? `<nav class="atlas-steps" aria-label="${tr('学习顺序')}">${steps}</nav>` : ''}
    ${v.children.length && !course.length ? `<div class="wiki-children">${v.children.map((c) => `<button data-pick="${esc(c.path)}">${esc(c.label)} <small>${c.page.ids.length}</small></button>`).join('')}</div>` : ''}
    ${g && !course.length ? `<p class="atlas-body">${linked(draft.intro, graph)}</p>` : ''}
    ${course.map((step) => section(draft.sections[step.section - 1], step.section, step)).join('')}
    ${rest && course.length ? `<details class="more-chapters"><summary>${tr('深入阅读 · {0} 节', draft.sections.length - course.length)}</summary>${rest}</details>` : rest}
    ${course.length && v.children.length ? `<div class="wiki-children">${v.children.map((c) => `<button data-pick="${esc(c.path)}">${esc(c.label)} <small>${c.page.ids.length}</small></button>`).join('')}</div>` : ''}
    ${g ? `<a class="quiet continue-study" href="#study/${encodeURIComponent(v.path)}">${icon('book', 16)}${tr('专题研读与应用')} ${icon('next', 14)}</a>` : ''}`;
}
function related(v, graph) {
  const p = v.page;
  const visits = new Map();
  for (const id of p.ids)
    for (const to of graph.members.get(id) || []) {
      if (to.path === p.path || to.path.startsWith(p.path + '/') || p.path.startsWith(to.path + '/'))
        continue;
      if (!visits.has(to)) visits.set(to, []);
      visits.get(to).push(id);
    }
  const links = p.links.map((path) => graph.byPath.get(path)).filter((t) => t && !visits.has(t));
  return (
    `<h2>${tr('关联主题')}</h2><p class="atlas-lead">${tr('共用同一份资料的主题可以一起对照阅读。篇数只统计原件。')}</p>` +
    [...visits.entries()]
      .map(
        ([to, ids]) =>
          `<button class="rel-row" data-pick="${esc(to.path)}"><i></i><span>${esc(graph.directory.locate(to.path)?.label || to.path.replaceAll('/', ' / '))}</span>${icon('next', 14)}</button><button class="quiet" data-related="${esc(to.path)}">${tr('看 {0} 份共享资料', ids.length)}</button>`,
      )
      .join('') +
    links
      .map(
        (to) =>
          `<button class="rel-row" data-pick="${esc(to.path)}"><i></i><span>${esc(graph.directory.locate(to.path)?.label || to.path.replaceAll('/', ' / '))}</span><small>${tr('文内提及')}</small>${icon('next', 14)}</button>`,
      )
      .join('') +
    (visits.size + links.length || p.neighbours?.length
      ? ''
      : `<p class="atlas-lead">${tr('暂无跨主题关联。')}</p>`)
  );
}

async function atlas(main, path, docs, query = '', found = new Map(), navigation, directory) {
  const state = atlasState;
  const byId = new Map(docs.map((d) => [d.id, d]));
  main.innerHTML = `<div class="empty" id="opening-map">${spin()}${tr('正在整理主题图')}</div>`;
  const loading = $('#opening-map', main);
  let pages;
  try {
    const view = await api('wiki?atlas');
    if (
      view.revision !== directory.revision ||
      view.docs.length !== docs.filter((d) => d.topics.length).length ||
      view.docs.some((d) => byId.get(d.id)?.revision !== d.revision || byId.get(d.id)?.status !== d.status)
    ) {
      if (loading.isConnected && navigation.reconcile) return navigation.reconcile();
      throw new Error(tr('资料有变化，请刷新后核对当前版本。'));
    }
    pages = view.pages;
    if (view.related?.length) {
      for (const p of pages) {
        const ids = new Set(p.ids),
          seen = new Set();
        // Reciprocal matches point to the same reading. Show a title once
        // and omit the sources already listed in this branch.
        p.neighbours = [];
        for (const link of view.related) {
          const emerging = link.kind === 'emerging';
          if (
            link.path !== p.path &&
            !(emerging ? link.members.some((id) => ids.has(id)) : ids.has(link.members[0]))
          )
            continue;
          const members = link.members.filter(
            (id) => !seen.has(id) && byId.has(id) && (!ids.has(id) || emerging),
          );
          if (!members.length) continue;
          members.forEach((id) => seen.add(id));
          const path = link.path === p.path ? byId.get(members[0]).topics[0] || link.path : link.path;
          p.neighbours.push({ ...link, path, members });
        }
      }
    }
  } catch (e) {
    if (loading.isConnected)
      main.innerHTML = empty(
        'info',
        tr('暂时无法显示主题'),
        e.message,
        `<button class="secondary" data-do="sync">${tr('重新读取')}</button>`,
      );
    return;
  }
  if (!loading.isConnected) return;
  if (!pages.length && !directory.projects.length) {
    main.innerHTML = empty(
      'stack',
      tr('还没有可显示的主题'),
      tr('为一份资料指定主题，图里就会出现它的分支。'),
      `<button class="primary" data-do="add">${tr('添加资料')}</button>`,
    );
    return;
  }
  const graph = buildGraph(pages, docs, directory);
  const { byPath, roots, domainFor, visual, home, centerOf } = graph;
  const first = roots[0]?.path || pages[0]?.path;
  const preferred = (v) => v?.children[0]?.path || v.path;
  if (state.path.startsWith('/') && !byPath.has(state.path) && !query) {
    main.innerHTML = empty(
      'folder',
      tr('这个项目当前没有可用资料'),
      tr('请核对项目入口，或从全部领域中选择。'),
      `<button class="secondary" data-do="all-areas">${tr('全部领域')}</button>`,
    );
    return;
  }
  // An old parent may now contain just one relocated branch. Show that
  // branch on the graph only when it has the exact same source membership.
  const legacy = byPath.get(state.path);
  if (
    legacy &&
    !legacy.project &&
    state.mode === 'graph' &&
    !state.source &&
    !directory.listed(legacy.page)
  ) {
    const child = legacy.children[0];
    if (
      legacy.children.length === 1 &&
      legacy.page.ids.length === child.page.ids.length &&
      directory.locate(child.path)
    ) {
      state.path = child.path;
      state.cluster = centerOf(child.path);
    }
  }
  if (!byPath.has(state.path) || state.selectFirst) {
    const start = byPath.get(state.path) || home;
    Object.assign(state, {
      mode: 'graph',
      focus: false,
      cluster: start?.path || '',
      slice: 0,
      wide: false,
      filter: '',
      branchScroll: 0,
      path: start ? preferred(start) : first,
      source: '',
      tab: 'overview',
      related: '',
      scroll: 0,
      selectFirst: false,
    });
  }
  if (state.source && (!byId.has(state.source) || !byPath.get(state.path)?.page.ids.includes(state.source)))
    state.source = '';
  if (!byPath.has(state.cluster)) state.cluster = '';
  if (state.cluster && !byPath.get(state.cluster).children.length)
    state.cluster = centerOf(state.path) || state.cluster;
  if (byPath.get(state.path)?.project) state.tab = 'overview';
  const key = query.toLocaleLowerCase();
  const { match } = readingQuery(query, found);
  const inSearch = (d) =>
    found.has(d.id) || [d.label, d.title, d.brief, d.author, directory.keywords.get(d.id)].some(match);
  const matchesName = (v) =>
    [v.path, v.label, v.hint, v.page.draft?.guide?.headline, ...(v.project?.aliases || [])].some(match);
  // A unique name of a project or a relocated topic opens it in context.
  // Ambiguous names still produce a normal result set across domains.
  const equals = (s) => s?.toLocaleLowerCase() === key;
  const named = query
    ? roots
        .filter((v) => v.project)
        .flatMap((v) => {
          if ([v.label, v.project.id, ...v.project.aliases].some(equals)) return [v];
          return v.children.filter(
            (c) =>
              [c.label, c.path, c.hint].some(equals) ||
              (!directory.visible.has(c.path.split('/')[0]) && equals(c.path.split('/')[0])),
          );
        })
    : [];
  const resolved = named.length === 1 ? named[0] : null;
  const hits = resolved
    ? [resolved]
    : query
      ? [...byPath.values()]
          .filter((v) => v.project || directory.listed(v.page))
          .map((v) => visual(v.path, ''))
          .filter(
            (v) =>
              matchesName(v) ||
              ((!v.project || !v.children.length) &&
                v.page.ids.some((id) => byId.has(id) && inSearch(byId.get(id)))),
          )
      : [];
  if (query && query !== state.query) {
    const exact =
      hits.find((v) => v.project && matchesName(v)) ||
      hits.find((v) => matchesName(v) && domainFor(v.path)?.project) ||
      hits.find(matchesName);
    const selected = exact || hits.find((v) => !v.children.length) || hits[0];
    const next =
      resolved?.project && state.mode === 'graph' ? preferred(resolved) : selected?.path || state.path;
    Object.assign(state, {
      filter: '',
      branchScroll: 0,
      source: '',
      related: '',
      cluster: resolved ? centerOf(next) : '',
      slice: 0,
      focus: false,
      wide: false,
      camera: { x: 0, y: 0, scale: 1 },
      tab: state.mode === 'graph' || selected?.project ? 'overview' : exact ? 'intro' : 'docs',
      scroll: 0,
      path: next,
    });
    if (selected) hits.unshift(...hits.splice(hits.indexOf(selected), 1));
  }
  if (!query && state.query) state.cluster = centerOf(state.path);
  state.matches = query && !resolved ? new Set(hits.map((p) => p.path)) : null;
  state.query = query;
  if (query && !hits.length) {
    main.className = 'atlas no-results';
    main.innerHTML = empty(
      'search',
      tr('没有找到对应主题'),
      tr('可查找主题名、标题、作者或正文。'),
      `<button data-do="clear" class="secondary">${tr('清除搜索')}</button>`,
    );
    return;
  }
  main.innerHTML = `<section class="atlas-map" aria-label="${tr('主题图谱')}">
     <div class="atlas-heading">
       <div class="seg">${[
         ['graph', tr('图谱'), 'network'],
         ['list', tr('目录'), 'list'],
         ['branch', tr('资料'), 'stack'],
       ]
         .map(
           ([key, label, glyph]) =>
             `<button data-layout="${key}" aria-pressed="${state.mode === key}">${icon(glyph, 16)}${label}</button>`,
         )
         .join('')}</div>
       <div class="map-tools">${button('info', tr('归类说明'), 'data-rules')}${button('expand', tr('展开图谱'), 'data-map-wide')}</div>
     </div>
     ${query ? `<div class="atlas-results"><strong>${resolved ? `${tr('定位到')} ` + esc(resolved.label) : `${tr('匹配')} ` + hits.length + ` ${unit('个主题', hits.length)}`}</strong><button data-do="clear" class="quiet">${tr('清除搜索')}</button></div>` : ''}
     <div class="map-path" hidden></div>
     <div class="atlas-view">${diagram()}<div data-index></div><div data-documents></div></div>
     </section><aside class="atlas-pane" aria-label="${tr('主题阅读')}"></aside>`;
  const pane = $('.atlas-pane', main),
    canvas = $('[data-graph]', main),
    index = $('[data-index]', main),
    branch = $('[data-documents]', main);
  let mounted,
    seq = 0;
  const current = () => visual(state.path, state.cluster);
  const activeDomain = () => domainFor(state.path, state.cluster);
  const listed = () => {
    const v = current();
    const items = readingOrder(v.page, byId).filter(
      (d) => !key || resolved || matchesName(v) || inSearch(d),
    );
    if (state.mode === 'graph')
      items.sort((a, b) =>
        state.order === 'published'
          ? (b.published || b.created).localeCompare(a.published || a.created)
          : state.order === 'title'
            ? titleOf(a, graph).localeCompare(titleOf(b, graph), locale)
            : state.order === 'oldest'
              ? a.created.localeCompare(b.created)
              : b.created.localeCompare(a.created),
      );
    return items;
  };
  function selectTitle(id = state.source) {
    for (const b of $$('[data-article]', branch))
      b.setAttribute('aria-pressed', String(b.dataset.article === id));
  }
  // For a branch with no study, preview one matching original. Never use a
  // draft summary here, or let a late response replace the current selection.
  async function sample() {
    const slot = $('[data-sample]', pane);
    if (!slot || branch.hidden || state.source) return;
    const id = $('.branch-fork:not([hidden]) [data-article]', branch)?.dataset.article;
    selectTitle(id);
    if (!id) {
      slot.dataset.sample = '';
      slot.textContent = tr('筛选范围内没有原文。');
      return;
    }
    if (slot.dataset.sample === id) return;
    slot.dataset.sample = id;
    slot.innerHTML = spin();
    const current = () => slot.isConnected && slot.dataset.sample === id;
    try {
      const { card, blocks } = await api('items/' + id);
      if (!current()) return;
      if (
        card.id !== id ||
        card.revision !== byId.get(id)?.revision ||
        card.status !== byId.get(id)?.status
      )
        throw Error();
      const title = card.clipping ? card.title : card.label;
      let body = '',
        left = 650;
      for (const b of blocks.slice(0, 10)) {
        const text = b.text.trim();
        if (!text || text.replace(/^#+\s*/, '') === title) continue;
        const role = b.role && b.role !== 'author' ? `<small>${esc(roleLabel(b.role))} · </small>` : '';
        body += `<p>${role}${esc(text.slice(0, left))}${text.length > left ? '…' : ''}</p>`;
        left -= text.length;
        if (left <= 0) break;
      }
      slot.innerHTML = `<small>${esc(extent(card))} · ${tr('预览')} · ${esc((card.published || card.created).slice(0, 10))}</small>
        <h2>${esc(title)}</h2>
        <button class="secondary" data-atlas-source="${id}">${tr('打开原件')} ${icon('next', 15)}</button>
        <div class="atlas-body">${body}</div>`;
    } catch {
      if (current())
        slot.innerHTML = `${tr('原文暂时无法预览。')}<button class="quiet" data-do="sync">${tr('重新读取')}</button>`;
    }
  }
  const grouped = () => navigation.filing.wiki(listed(), state);
  function purposeMap() {
    const center = current();
    state.byUse = false;
    if (!center || !(state.useGraph ?? (state.path === state.cluster && !center.children.length))) return;
    const { nodes, subjectOf, canMap } = grouped();
    if (!canMap) return;
    state.byUse = true;
    const icons = {
      identity: 'globe',
      automation: 'spark',
      method: 'book',
      idea: 'idea',
      research: 'search',
      production: 'video',
      delivery: 'outbound',
      review: 'quote',
      record: 'clock',
      other: 'folder',
    };
    return {
      path: center.path,
      label: subjectOf || center.label,
      byUse: true,
      byTheme: !!subjectOf,
      page: { ids: nodes.flatMap((n) => n.ids) },
      children: nodes.map(({ key, label, hint, context, ids }) => ({
        path: center.path,
        filter: subjectOf ? 'wikiTheme' : 'wikiUse',
        key,
        label,
        hint,
        context,
        icon: subjectOf ? (state.wikiAxis === 'subject' ? 'network' : 'folder') : icons[key],
        children: [],
        page: { ids },
      })),
    };
  }
  function filterTitles() {
    const filter = state.filter.toLowerCase().trim();
    let count = 0;
    const rows = $$('[data-article]', branch);
    for (const b of rows) {
      const d = byId.get(b.dataset.article);
      const keep = [d.label, d.title, d.author, directory.titles[d.id]].some((text) =>
        text?.toLowerCase().includes(filter),
      );
      b.parentElement.hidden = !keep;
      if (keep) {
        count++;
      }
    }
    $('.branch-empty', branch).hidden = count > 0;
    const total = current().page.ids.length;
    const status = $('[data-branch-count]', branch);
    $('[data-branch-ask]', branch).innerHTML = askVisible(current(), count, state);
    status.textContent =
      filter || count !== total
        ? `${tr('显示')} ` + count + ' / ' + total + ` ${unit('份原文', total)}`
        : status.dataset.all;
  }
  function showTitles() {
    if (branch.hidden) return;
    if (branch.dataset.path !== state.path) {
      branch.dataset.path = state.path;
      branch.innerHTML = branchView(current(), byId, graph, grouped(), navigation.filing);
      const field = $('[data-branch-filter]', branch),
        scroller = $('.branch-body', branch);
      const status = $('[data-branch-count]', branch);
      status.dataset.all = status.textContent;
      field.value = state.filter;
      field.oninput = () => {
        state.filter = field.value;
        filterTitles();
        scroller.scrollTop = 0;
        sample();
      };
      filterTitles();
      scroller.scrollTop = state.branchScroll;
      scroller.onscroll = () => {
        if (scroller.isConnected && !branch.hidden) state.branchScroll = scroller.scrollTop;
      };
    }
    selectTitle();
  }
  function showSelection() {
    const v = current();
    const domain = activeDomain();
    const focus = byPath.get(state.cluster);
    const visible = state.mode !== 'graph' || !!focus;
    navigation.mark(visible ? domain : null);
    const trail = $('.map-path', main);
    trail.hidden = state.mode !== 'graph' || !focus || focus === domain;
    if (!trail.hidden)
      trail.innerHTML = `<button data-scope="${esc(focus.parent?.path || domain?.path || '')}">${icon('prev', 14)}${esc(focus.parent?.label || domain?.label || tr('全部领域'))}</button>${icon('next', 14)}<span>${esc(focus.label)}</span>`;
    const journal = domain?.project?.journals[0];
    $('.map-links', main).innerHTML =
      journal && focus
        ? `<button data-log>${icon('flask', 16)}${tr('实验记录')} <b>${journal.total}</b>${icon('next', 14)}</button>`
        : `<button data-show-branch>${icon('folder', 16)}${tr('主题资料')} <b>${v.page.ids.length}</b>${icon('next', 14)}</button>`;
    if (!index.hidden) {
      const old = $('.atlas-index', index);
      const scroll = old?.scrollTop,
        open = $('.legacy-topics', index)?.open;
      index.innerHTML = topicList(graph, state);
      const active = $('[aria-pressed=true]', index);
      const original = $('.legacy-topics', index);
      if (original && (open || original.contains(active))) original.open = true;
      if (scroll != null) $('.atlas-index', index).scrollTop = scroll;
      else if (active) active.scrollIntoView({ block: 'center' });
    }
    showTitles();
    mounted?.update();
  }
  function resize() {
    // The overview has no expand button. Dropping an open source after a
    // review or refresh must also bring the graph back into view.
    if (!state.source && state.tab === 'overview') state.focus = false;
    main.classList.toggle('focus-reading', state.focus);
    main.classList.toggle('wide-map', state.wide && state.mode === 'graph' && !state.focus);
    main.dataset.layout = state.mode;
    main.classList.toggle('with-source', !!state.source);
    const wide = $('[data-map-wide]', main);
    wide.hidden = state.mode !== 'graph';
    wide.innerHTML = icon(state.wide ? 'shrink' : 'expand');
    wide.title = state.wide ? tr('显示资料栏') : tr('展开图谱');
    wide.setAttribute('aria-label', wide.title);
  }
  function layout() {
    index.hidden = state.mode !== 'list';
    canvas.hidden = state.mode !== 'graph';
    branch.hidden = state.mode !== 'branch';
    resize();
    showSelection();
    if (!branch.hidden) sample();
    for (const b of $$('[data-layout]', main))
      b.setAttribute('aria-pressed', String(state.mode === b.dataset.layout));
    if (!canvas.hidden && !mounted)
      mounted = mountGraph(canvas, graph, state, {
        uses: purposeMap,
        pick: (v) => {
          state.wide = false;
          if (v.filter) return narrowBy(v.filter, v.key);
          if (v.path === state.cluster && !v.children.length) return expand(v.path);
          const owner = directory.locate(v.path);
          if (
            v.project ||
            v.children.length ||
            (!state.cluster && !state.matches) ||
            (owner?.branch.path === v.path && centerOf(v.path) !== state.cluster)
          )
            return focusTopic(v.path);
          pick(v.path, 'overview', true);
          main.scrollTop = 0;
        },
        flip: (v) => {
          state.wide = false;
          if (v.filter) return narrowBy(v.filter, v.key);
          if (v.byUse) return narrowBy(state.wikiAxis === 'use' ? 'wikiUse' : 'wikiTheme', '');
          pick(v.path, 'overview', true);
        },
      });
  }
  function header(v, doc = false) {
    const trail = graph.breadcrumbs(v);
    return `<div class="atlas-bar">${
      doc
        ? `<button class="quiet" data-close-source title="${tr('返回{0}', esc(v.label))}">${icon('prev', 16)}<span>${tr('返回{0}', esc(v.label))}</span></button>`
        : `<div class="atlas-trail"><i></i>${trail.map((t) => `<button data-pick="${esc(t.path)}">${esc(t.label)}</button>`).join(icon('next', 12))}</div>`
    }
      <div class="spacer"></div>
      ${doc ? `<a class="quiet source-read" aria-label="${tr('阅读模式')}" title="${tr('阅读模式')}" href="#read/${state.source}${state.part ? '/text/' + state.part : ''}">${icon('book', 16)}<span>${tr('阅读模式')}</span></a><button class="quiet ask-current" aria-label="${tr('问本文')}" title="${tr('问本文')}" data-ask-document="${state.source}">${icon('chat', 15)}${tr('问本文')}</button>` : ''}
      <button type="button" class="quiet map-back" data-map-back>${icon(state.mode === 'graph' ? 'network' : 'list', 14)}${state.mode === 'graph' ? tr('图谱') : tr('列表')}</button>
      ${widthButton()}</div>`;
  }
  function widthButton() {
    return button(
      state.focus ? 'shrink' : 'expand',
      state.focus ? tr('恢复布局') : tr('展开阅读栏'),
      'data-wide',
    );
  }
  function resetPanel() {
    state.scroll = 0;
    state.related = '';
    state.source = '';
    state.part = 0;
  }
  function focusTopic(path) {
    if (path && !byPath.has(path)) return;
    const v = byPath.get(path);
    const target = v?.project ? preferred(v) : path || first;
    const center = v && !v.children.length ? centerOf(path) || path : path;
    Object.assign(state, { cluster: center, slice: 0, mode: 'graph', focus: false, wide: false });
    pick(target, 'overview', true);
    layout();
    main.scrollTop = 0;
    mounted?.reset();
  }
  function expand(path) {
    if (!byPath.has(path)) return;
    state.mode = 'branch';
    state.wide = state.focus = false;
    if (state.path !== path || state.source || state.tab !== 'intro') pick(path, 'intro', true);
    else navigation.choose(path);
    layout();
    main.scrollTop = 0;
  }
  function pick(path, tab = 'intro', stay = false) {
    if (!byPath.has(path)) return;
    resetPanel();
    if (state.path !== path)
      Object.assign(state, {
        filter: '',
        branchScroll: 0,
        hideWork: false,
        changesOnly: false,
        wikiArea: '',
        wikiUse: '',
        wikiTheme: '',
        wikiAxis: 'use',
        useGraph: null,
      });
    state.path = path;
    state.tab = byPath.get(path)?.project ? 'overview' : tab;
    navigation.choose(path);
    paint();
    if (!stay) narrowFocus();
  }
  function narrowFocus() {
    if (matchMedia('(max-width:780px)').matches && !state.focus) {
      const delta = pane.getBoundingClientRect().top - main.getBoundingClientRect().top;
      if (delta > 1) main.scrollBy({ top: delta, behavior: 'instant' });
    }
  }
  function saveScroll() {
    const last = $('.atlas-scroll', pane);
    if (last) state.scroll = last.scrollTop;
  }
  function closeDoc() {
    if (history.state?.fromAtlas) return history.back();
    history.replaceState(history.state, '', '#wiki/' + encodeURIComponent(state.path));
    returnToTopic();
  }
  let origin = history.state?.fromAtlas || '',
    beforeOpen = 0,
    beforeFocus = false,
    returnTo;
  function returnToTopic(saved) {
    const id = state.source;
    state.source = '';
    state.part = 0;
    state.focus = saved?.atlas?.focus ?? beforeFocus;
    paint();
    main.scrollTop = saved?.scroll ?? beforeOpen;
    const anchor = returnTo?.isConnected
      ? returnTo
      : $(`[data-atlas-source="${id}"]`, pane) || $('.atlas-scroll', pane);
    anchor?.focus({ preventScroll: true });
  }
  // Graph filters, directory text search, next/previous and both grouping
  // entry points must agree on the same visible originals.
  function visibleSources() {
    if (!current()) return [];
    return branch.hidden
      ? grouped().items
      : $$('.branch-fork:not([hidden]) [data-article]', branch).map((b) => byId.get(b.dataset.article));
  }
  function neighbors(id) {
    const order = visibleSources();
    const at = order.findIndex((d) => d?.id === id);
    if (at < 0 || order.length < 2) return '';
    const link = (d, name, arrow) =>
      d
        ? `<button data-neighbor="${d.id}"><small>${icon(arrow, 15)}${name}</small><span>${esc(titleOf(d, graph))}</span></button>`
        : '<span></span>';
    return `<nav class="reading-next" aria-label="${tr('主题内连续阅读')}">${link(order[at - 1], tr('上一篇'), 'prev')}${link(order[at + 1], tr('下一篇'), 'next')}</nav>`;
  }
  async function openDoc(id, part = 0, replay = false) {
    if (!byId.has(id) || !current()?.page.ids.includes(id)) return;
    if (!replay) {
      const destination =
        '#wiki/' + encodeURIComponent(state.path) + '?source=' + id + (part ? '&part=' + part : '');
      if (location.hash !== destination) {
        if (state.source) history.replaceState(history.state, '', destination);
        else {
          navigation.remember();
          beforeOpen = main.scrollTop;
          beforeFocus = state.focus;
          returnTo = document.activeElement;
          origin = location.hash;
          navigation.push(destination, { fromAtlas: origin });
          navigation.arrive();
        }
      }
    }
    if (!state.source) saveScroll();
    state.source = id;
    navigation.sourceChanged();
    state.wide = false;
    resize();
    state.part = part;
    selectTitle();
    const v = current(),
      ticket = ++seq;
    mounted?.update();
    pane.innerHTML = `${header(v, true)}<div class="empty">${spin()}${tr('正在读取资料')}</div>`;
    narrowFocus();
    try {
      const doc = await api('items/' + id);
      if (!pane.isConnected || ticket !== seq) return;
      const actions = reviewButtons(doc.card, 'source', true);
      const studies = directory.groups.filter((g) => g.originals.includes(id));
      const citations = studies
        .map(
          (g) =>
            `<a class="quiet continue-study" href="${groupURL(g)}">${icon('flask', 15)}${tr('引用这份原件的实验组')} · ${esc(g.name)}${icon('next', 14)}</a>`,
        )
        .join('');
      pane.innerHTML = `${header(v, true)}<div class="atlas-scroll" tabindex="0">${itemActions(doc.card)}${navigation.filing.groupOrigin(doc.card)}${citations}${sourceText(doc)}${neighbors(id)}</div>${actions ? `<footer class="atlas-review">${actions}</footer>` : ''}`;
      if (part) {
        const anchor =
          $(`[data-row-parts~="${Number(part)}"]`, pane) || $(`[data-anchor~="${Number(part)}"]`, pane);
        if (anchor) {
          anchor.classList.add('flash-part');
          const scroller = $('.atlas-scroll', pane);
          scroller.scrollTop =
            anchor.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 52;
        }
      }
    } catch (e) {
      if (ticket === seq)
        pane.innerHTML =
          header(v, true) +
          empty(
            'info',
            tr('资料已更新'),
            e.message,
            `<button class="secondary" data-do="sync">${tr('刷新')}</button>`,
          );
    }
  }
  function paint() {
    ++seq;
    const v = current(),
      p = v.page,
      active = state.tab;
    showSelection();
    if (state.source) return openDoc(state.source, state.part, true);
    resize();
    const groups = grouped();
    const list = groups.items;
    const preview = state.mode === 'branch' && p.info.status === 'missing';
    if (preview && v.project) {
      pane.innerHTML = `${header(v)}<div class="atlas-scroll" tabindex="0"><article data-sample></article></div>`;
      sample();
      return;
    }
    if (active === 'overview') {
      pane.innerHTML = overview(v, groups, graph, state, byId, navigation.filing);
      const order = $('[data-atlas-order]', pane);
      order.onchange = () => {
        state.order = order.value;
        const scroller = $('.atlas-scroll', pane);
        state.scroll = scroller.scrollTop;
        paint();
        $('[data-atlas-order]', pane)?.focus({ preventScroll: true });
      };
      $('.atlas-scroll', pane).scrollTop = state.scroll;
      return;
    }
    const pair = byPath.get(state.related);
    const summary =
      active === 'intro'
        ? preview
          ? '<article data-sample></article>'
          : pageDetail(v, graph, byId)
        : active === 'docs'
          ? `<h2>${tr('原始资料')}</h2>${state.mode === 'branch' ? '' : groups.html}<p class="atlas-lead">${tr('{0} 篇整理待审。原文可直接查阅，专题单独审核。', list.filter((d) => (d.reviewState ?? d.status) === 'pending').length)}</p>${list.map((d) => sourceRow(d)).join('')}`
          : pair
            ? `<button class="quiet" data-tab="links">${icon('prev', 14)}${tr('全部关联')}</button><h2>${esc(v.label)} × ${esc(pair.label)}</h2><p class="atlas-lead">${tr('下面的资料同时属于两个主题。')}</p>${list
                .filter((d) => pair.page.ids.includes(d.id))
                .map((d) => sourceRow(d))
                .join('')}`
            : readingLinks(p, byId) + related(v, graph);
    pane.innerHTML = `${header(v)}
       <nav class="atlas-tabs" aria-label="${tr('主题内容')}">${[
         ['intro', preview ? tr('预览') : tr('导读')],
         ['docs', tr('原文')],
         ['links', tr('关联')],
       ]
         .map(
           ([key, label]) =>
             `<button data-tab="${key}" aria-pressed="${active === key}">${label}${key === 'docs' ? `<small>${list.length}</small>` : ''}</button>`,
         )
         .join('')}<div class="spacer"></div>
       <span class="badge ${p.info.status === 'approved' ? 'approved' : 'pending'}">${stateName[p.info.status]}</span></nav>
       <div class="atlas-scroll" tabindex="0">${p.published && active === 'intro' ? `<a class="quiet continue-study" href="#study/${encodeURIComponent(p.path)}?rev=${p.published.info.revision}">${tr('核对生效版 · 第 {0} 版', p.published.info.revision)} ${icon('next', 14)}</a>` : ''}${summary}</div>
       ${reviewButtons(p, 'study') ? `<footer class="atlas-review">${reviewButtons(p, 'study')}</footer>` : ''}`;
    const scroll = $('.atlas-scroll', pane);
    if (preview && active === 'intro') sample();
    scroll.scrollTop = state.scroll;
  }
  function narrowBy(key, value) {
    if ((key === 'wikiUse' && state.wikiAxis === 'use') || key === 'wikiArea') state.wikiTheme = '';
    state[key] = value;
    const scroller = branch.hidden ? $('.atlas-scroll', pane) : $('.branch-body', branch);
    const scroll = scroller?.scrollTop || 0;
    state.scroll = state.branchScroll = scroll;
    delete branch.dataset.path;
    showTitles();
    if (!state.source) paint();
    else if (state.mode === 'graph') pick(state.path, 'overview', true);
    const scope = branch.hidden ? pane : branch;
    const next =
      key === 'wikiUse'
        ? $$('[data-usage]', scope).find((el) => el.dataset.usage === value)
        : key === 'hideWork'
          ? $('[data-toggle-work]', scope)
          : key === 'changesOnly'
            ? $('[data-toggle-editions]', scope)
            : $('[data-narrow="' + key + '"]', scope);
    next?.focus({ preventScroll: true });
  }
  function narrow(e) {
    const key = e.target.dataset.narrow;
    if (['wikiArea', 'wikiTheme'].includes(key)) narrowBy(key, e.target.value);
  }
  const handle = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const ds = b.dataset;
    if (ds.askVisible !== undefined) return navigation.askSelection(visibleSources());
    if (ds.resetDirectory !== undefined) return narrowBy('wikiTheme', '');
    if (ds.axis) {
      if (ds.axis === state.wikiAxis) return;
      if (ds.axis === 'subject') state.wikiUse = '';
      state.wikiAxis = ds.axis;
      state.slice = 0;
      if (state.mode === 'graph') {
        state.useGraph = true;
        if (!state.path.startsWith('/')) navigation.choose(state.path);
        mounted?.reset();
      }
      narrowBy('wikiTheme', '');
      return $('[data-axis="' + ds.axis + '"]', branch.hidden ? pane : branch)?.focus({
        preventScroll: true,
      });
    }
    if (ds.flipUsage !== undefined) {
      state.useGraph = !state.byUse;
      state.slice = 0;
      if (!state.path.startsWith('/')) navigation.choose(state.path);
      mounted?.reset();
      paint();
      return;
    }
    if (ds.clearWiki !== undefined) {
      if (state.wikiAxis === 'subject') state.wikiAxis = 'use';
      state.wikiArea = '';
      state.wikiTheme = '';
      state.hideWork = false;
      state.changesOnly = false;
      return narrowBy('wikiUse', '');
    }
    if (ds.toggleEditions !== undefined) return narrowBy('changesOnly', !state.changesOnly);
    if (ds.toggleWork !== undefined) return narrowBy('hideWork', !state.hideWork);
    if (ds.usage !== undefined) return narrowBy('wikiUse', ds.usage);
    if (ds.manageWiki !== undefined)
      return navigation.filing.organizeWiki(visibleSources(), ds.manageWiki === 'reset', {
        inspect: openDoc,
      });
    if (ds.rules !== undefined || ds.log !== undefined)
      return explain(activeDomain(), graph, ds.log !== undefined, focusTopic);

    if (ds.mapWide !== undefined) {
      state.wide = !state.wide;
      resize();
    }
    if (ds.scope !== undefined) return focusTopic(ds.scope);
    if (ds.layout === state.mode && !state.source) return;
    if (ds.layout || ds.allTopics !== undefined || ds.showBranch !== undefined) {
      const mode = ds.layout || (ds.allTopics !== undefined ? 'graph' : 'branch');
      if (mode === 'branch') return expand(state.path);
      state.mode = mode;
      state.wide = state.focus = false;
      if (mode === 'graph') {
        const center = byPath.get(state.cluster);
        if (
          !center ||
          (state.path !== state.cluster && !center.children.some((v) => v.path === state.path))
        ) {
          state.cluster = centerOf(state.path);
          state.slice = 0;
        }
        pick(state.path, 'overview', true);
        mounted?.reset();
      } else if (state.tab === 'overview' || state.source) pick(state.path, 'intro', true);
      layout();
      main.scrollTop = 0;
      return;
    }
    if (ds.branch) expand(ds.branch);
    if (ds.article) openDoc(ds.article);
    if (ds.neighbor) {
      openDoc(ds.neighbor);
      const selected = $('[data-article][aria-pressed=true]', branch);
      if (selected && !branch.hidden) selected.scrollIntoView({ block: 'nearest' });
      narrowFocus();
    }
    if (ds.showGuide !== undefined) pick(state.path);
    if (ds.pick) {
      state.cluster = centerOf(ds.pick);
      pick(ds.pick);
    }
    if (ds.tab) {
      if (state.tab === 'overview') {
        state.mode = 'branch';
        layout();
      }
      pick(state.path, ds.tab);
    }
    if (ds.related) {
      resetPanel();
      state.related = ds.related;
      paint();
    }
    if (ds.atlasSource) openDoc(ds.atlasSource, Number(ds.part) || 0);
    if (ds.closeSource !== undefined) closeDoc();
    if (ds.mapBack !== undefined) {
      main.scrollTop = 0;
      return;
    }
    if (ds.wide !== undefined) {
      const scroll = $('.atlas-scroll', pane);
      const top = scroll?.getBoundingClientRect().top;
      const anchor =
        scroll?.scrollTop > 0 &&
        $$('[data-row-parts], [data-anchor], [data-outline], [data-atlas-source]', scroll).find(
          (el) => el.getBoundingClientRect().bottom > top,
        );
      const offset = anchor && anchor.getBoundingClientRect().top - top;
      state.focus = !state.focus;
      resize();
      b.outerHTML = widthButton();
      $('[data-wide]', pane).focus({ preventScroll: true });
      main.scrollTop = 0;
      narrowFocus();
      if (anchor)
        scroll.scrollTop +=
          anchor.getBoundingClientRect().top - scroll.getBoundingClientRect().top - offset;
    }
    if (ds.checkSources) {
      const first = readingOrder(current().page, byId).find(
        (d) => (d.reviewState ?? d.status) === 'pending',
      );
      pick(ds.checkSources, 'docs');
      if (first) openDoc(first.id);
    }
    if (ds.jumpSection) {
      const section = $(`[data-outline="${Number(ds.jumpSection)}"]`, pane);
      if (section) {
        const scroller = $('.atlas-scroll', pane);
        scroller.scrollTop +=
          section.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 10;
      }
    }
  };
  // Capture the old camera, local filter and scroll *before* a node mutates state.
  const checkpoint = (e) => {
    if (e.type === 'click' || e.key === 'Enter' || e.key === ' ') navigation.remember();
  };
  main.addEventListener('click', checkpoint, true);
  main.addEventListener('keydown', checkpoint, true);
  main.addEventListener('click', handle);
  main.addEventListener('change', narrow);
  layout();
  paint();
  return {
    openDoc,
    visibleSources,
    allAreas() {
      navigation.remember();
      focusTopic('');
      state.query = '';
    },
    get origin() {
      return origin;
    },
    includes: (id) => current()?.page.ids.includes(id),
    restoreSource(id, part, saved) {
      if (id && current()?.page.ids.includes(id)) return openDoc(id, part, true);
      returnToTopic(saved);
    },
    escape() {
      if (state.focus) return $('[data-wide]', pane)?.click();
      if (state.wide) return $('[data-map-wide]', main)?.click();
      if (state.source) return closeDoc();
      if (state.mode !== 'graph') return $('[data-layout="graph"]', main)?.click();
      if (state.camera.scale !== 1 || state.camera.x || state.camera.y) return mounted?.reset();
      if (state.cluster)
        return focusTopic(
          activeDomain()?.path === state.cluster ? '' : byPath.get(state.cluster)?.parent?.path || '',
        );
    },
    destroy() {
      if (!state.source) saveScroll();
      main.removeEventListener('click', checkpoint, true);
      main.removeEventListener('keydown', checkpoint, true);
      main.removeEventListener('click', handle);
      main.removeEventListener('change', narrow);
      mounted?.destroy();
      seq++;
    },
  };
}

export { atlas, atlasState };
