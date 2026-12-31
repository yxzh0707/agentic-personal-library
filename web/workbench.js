import { tr, locale } from './i18n.js';
import { installLinks } from './links.js';
import { mountEntries, preview } from './shelf.js';
import { installBookmarks, setBookmarks, collection } from './collection.js';
import {
  $,
  $$,
  esc,
  icon,
  heading,
  button,
  empty,
  copy,
  spin,
  api,
  setToken,
  post,
  toast,
  openModal,
  closeButton,
} from './ui.js';
import { readingFeed } from './feed.js';
import { readingQuery, author, timeLink, clipNote, assetURL } from './reader.js';
import { visits, wikiAddress, parseWiki } from './navigation.js';
import { atlas, atlasState, startAtlas, snapshotAtlas } from './atlas.js';
import { atlasDirectory, projectURL } from './graph.js';
import { installReview, reviewHistory } from './decisions.js';
import { intake, reflect, requestList, requestIntake, xIntake } from './intake.js';
import { study } from './study.js';
import { installAssistant } from './assistant.js';
import { installFiling } from './filing.js';
const main = $('#main'),
  look = $('#look'),
  root = document.documentElement;
const compact = matchMedia('(max-width: 590px)');
const fullHint = look.placeholder;
function hint() {
  const name =
    page === 'favorites'
      ? tr('收藏')
      : page === 'trash'
        ? tr('回收站')
        : page === 'wiki'
          ? tr('主题与原文')
          : page === 'pending'
            ? tr('待审内容')
            : page === 'experience'
              ? tr('实践经验')
              : topic && page === 'library'
                ? tr('主题内资料')
                : projectId
                  ? tr('项目内资料')
                  : '';
  const long = name ? tr('搜索{0}', name) : fullHint;
  look.placeholder = compact.matches
    ? tr(
        '搜索{0}',
        {
          favorites: tr('收藏'),
          trash: tr('回收站'),
          wiki: tr('主题'),
          pending: tr('待审'),
          experience: tr('经验'),
        }[page] || tr('资料'),
      )
    : long;
  look.setAttribute('aria-label', long);
  meaningButton();
}
compact.addEventListener('change', hint);
let stream, feedPlace;
const filing = installFiling({
  render: pageList,
  refresh: () => refresh('', false, true),
  read: inlineRead,
  locate(id) {
    selected = id;
    detail = 'text';
    pageList();
    openPreview();
  },
});
const pathNames = {
  feed: tr('阅读流'),
  library: tr('资料库'),
  favorites: tr('我的收藏'),
  trash: tr('回收站'),
  pending: tr('草稿与审核'),
  experience: tr('经验库'),
  study: tr('专题研读'),
  experiments: tr('实验研究'),
  strategies: tr('策略库'),
  wiki: tr('主题 Wiki'),
  requests: tr('采集任务'),
};
const needsReview = (d) => (d?.reviewState ?? d?.status) === 'pending';
let docs = [],
  sources = [],
  sourceTopics = [],
  directory = atlasDirectory([]),
  guides = [],
  pendingStudies = 0,
  pendingObservations = 0,
  lessons = [],
  topic = '',
  selected = '',
  filter = 'all',
  sort = 'added',
  searchOrder = 'match',
  detail = 'text',
  page = 'feed',
  current = null;
let tasks = [],
  projects = [],
  projectId = '',
  canX = false,
  collecting = '',
  mapView,
  closeResearch,
  record = { parked: [], log: [] };
let generation = 0,
  refreshingAtlas = false,
  querySeq = 0,
  queryTimer,
  loadSeq = 0,
  loadedRevision,
  checkingRevision = false,
  found = new Map(),
  hasIndex = false,
  topicsOpen = true;
const mobile = matchMedia('(max-width: 930px)');
const desk = $('#desk');
const railInMenu = () => desk.clientWidth <= 930;
$$('[data-icon]').forEach((n) => (n.innerHTML = icon(n.dataset.icon)));
const switchRail = $('.rail-switch');
function collapseRail(collapse) {
  document.body.classList.toggle('compact-rail', collapse);
  switchRail.title = collapse ? tr('展开侧栏') : tr('收起侧栏');
  switchRail.setAttribute('aria-label', switchRail.title);
  switchRail.setAttribute('aria-expanded', String(!collapse));
}
try {
  collapseRail(localStorage.getItem('personal-library.rail') === 'compact');
} catch {}
switchRail.onclick = () => {
  const collapse = !document.body.classList.contains('compact-rail');
  collapseRail(collapse);
  try {
    localStorage.setItem('personal-library.rail', collapse ? 'compact' : 'open');
  } catch {}
};
const hideMenu = () => {
  root.classList.remove('menu-visible');
  $('[data-do=menu]').setAttribute('aria-expanded', 'false');
  $('#rail').inert = railInMenu();
  main.inert = false;
  $('.toolrow').inert = false;
};
mobile.addEventListener('change', () => {
  hideMenu();
  if (!mobile.matches) main.classList.remove('detail-open');
  helper.changed();
});
hideMenu();
let menuLayout = railInMenu();
new ResizeObserver(() => {
  if (menuLayout === railInMenu()) return;
  menuLayout = railInMenu();
  hideMenu();
}).observe(desk);
function markArea(domain) {
  helper.changed();
  $('.atlas-crumb strong').textContent = domain?.label || tr('全部领域');
  for (const link of $$('#navigation [data-area]')) {
    const active = link.dataset.area === domain?.path;
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  }
}
function areaLink(d) {
  const url = d.project ? projectURL(d.project.id) : '#wiki/' + encodeURIComponent(d.path) + '?view=graph';
  return `<a class="nav-row area-row" data-area="${esc(d.path)}" href="${esc(url)}">${icon(d.icon, 18)}<span>${esc(d.label)}</span><small>${d.ids.length}</small></a>`;
}
function nav() {
  hint();
  if (panel.hidden) document.title = pathNames[page] + ' · Agentic Personal Library';
  const inAtlas = page === 'wiki';
  const railScroll =
    document.body.classList.contains('wiki-open') === inAtlas ? $('#navigation').scrollTop : 0;
  document.body.classList.toggle('wiki-open', inAtlas);
  $('.atlas-crumb').hidden = !inAtlas;
  if (inAtlas) markArea(null);
  const paths = new Map();
  for (const d of sources) {
    if (d.superseded) continue;
    for (const t of new Set(d.topics.map((p) => p.split('/')[0]))) {
      if (d.status !== 'personal' && !d.refs && !directory.visible.has(t)) continue;
      paths.set(t, (paths.get(t) || 0) + 1);
    }
  }
  const row = (id, symbol, n) =>
    `<a class="nav-row ${page === id && !projectId && (!topic || id === 'study' || id === 'wiki') ? 'active' : ''}" href="#${id}" ${page === id && !projectId && (!topic || id === 'study' || id === 'wiki') ? 'aria-current="page"' : ''}>${icon(symbol, 19)}<span>${pathNames[id]}</span>${n !== undefined ? `<small>${n}</small>` : ''}</a>`;
  $('#navigation').innerHTML =
    (inAtlas && directory.roots.length
      ? `<div class="nav-group map-domains">
      <div class="eyebrow"><button data-do="all-areas">${tr('全部领域')}　${directory.roots.length}</button>
       <button data-do="nav-tools" title="${tr('前往工作台导航')}">${tr('工作台')} ${icon('down', 13)}</button></div>
      ${directory.roots.map(areaLink).join('')}</div>`
      : '') +
    `<div class="nav-group">${row('feed', 'book')}${row('library', 'library', docs.length)}${row('favorites', 'bookmark')}${row('wiki', 'network')}${row('pending', 'inbox')}${row('experience', 'idea', lessons.length)}
 ${row('requests', 'tray', tasks.filter((t) => ['queued', 'collecting'].includes(t.status)).length || undefined)}${row('trash', 'trash')}</div>
 <div class="nav-group"><div class="eyebrow">${tr('学习与调研')}</div>
 <button class="nav-row" data-agent="research">${icon('magnify', 19)}<span>${tr('领域调研')}</span></button>
 ${row('study', 'book')}
 ${row('experiments', 'flask')}
 ${row('strategies', 'target')}
 <button class="nav-row" data-agent="daily">${icon('clock', 19)}<span>${tr('每日观察')}</span><small data-daily-count></small></button></div>
 ${
   projects.length
     ? `<div class="nav-group"><div class="eyebrow">${tr('关联项目')}</div>
 ${projects.map((p) => `<a href="#library?project=${encodeURIComponent(p.project)}" class="nav-row ${p.project === projectId ? 'active' : ''}" ${p.project === projectId ? 'aria-current="page"' : ''}>${icon('folder', 19)}<span>${esc(p.label)}</span><small>${docs.filter((d) => d.status !== 'personal' && d.linked?.project === p.project).length}</small></a>`).join('')}</div>`
     : ''
 }
 ${
   !inAtlas && (paths.size || directory.projects.length)
     ? `<div class="nav-group topics"><button class="eyebrow" data-do="toggle-paths" aria-expanded="${topicsOpen}">${tr('主题目录')} ${icon(topicsOpen ? 'down' : 'next', 14)}</button>
 ${
   topicsOpen
     ? directory.roots
         .filter((r) => r.project)
         .map(areaLink)
         .join('') +
       [...paths]
         .map(
           ([t, n]) =>
             `<button class="nav-row folder ${page === 'library' && topic === t ? 'active' : ''}" data-do="topic" data-path="${esc(t)}" title="${esc(t)}"><i>${icon('folder', 17)}</i><span>${esc(t)}</span><small>${n}</small></button>`,
         )
         .join('')
     : ''
 }</div>`
     : ''
 }`;
  $('#navigation').scrollTop = railScroll;
  for (const link of $$('.nav-row', $('#navigation'))) {
    const label = $('span', link).textContent;
    link.title ||= label;
    link.setAttribute('aria-label', label);
  }
}
function projectHeader() {
  if (!projectId) return '';
  const i = projects.findIndex((p) => p.project === projectId);
  return `<div class="project-header"><small>${tr('库内快照 · 按保存版本查看')}</small>
    ${i >= 0 ? `<button class="quiet" data-do="project" data-value="${i}" title="${tr('离开资料库，前往本机项目工作台')}">${tr('前往项目')} ${icon('link', 13)}</button>` : ''}</div>`;
}
function filingContext() {
  return { page, query: look.value.trim(), roll: filter };
}
function visible() {
  const needle = look.value.trim();
  const { match, compare } = readingQuery(needle, found);
  const order = needle ? searchOrder : sort;
  const list =
    page === 'experience'
      ? lessons
      : page === 'pending'
        ? [...docs, ...lessons].filter(needsReview)
        : topic
          ? [...docs, ...lessons]
          : docs;
  const candidates = list
    .filter((d) => {
      if (projectId && (d.status === 'personal' || d.linked?.project !== projectId)) return false;
      if (needle && d.superseded && !found.has(d.id)) return false;
      if (topic && (d.superseded || !d.topics.some((t) => t === topic || t.startsWith(topic + '/'))))
        return false;
      if (
        (filter === 'approved' && !['approved', 'source'].includes(d.status)) ||
        (filter === 'personal' && d.status !== 'personal') ||
        (filter === 'pending' && !needsReview(d))
      )
        return false;
      if ((filter === 'experience' && !d.refs) || (filter === 'source' && d.refs)) return false;
      return (
        !needle ||
        found.has(d.id) ||
        [
          d.title,
          d.label,
          d.author,
          d.handle,
          d.brief,
          d.summary,
          d.when,
          d.action,
          d.result,
          d.exception,
          d.note,
          d.status !== 'personal' && !d.refs ? directory.keywords.get(d.id) : '',
          filing.index()[d.id]?.path,
          ...d.topics,
          ...(d.tags ?? []),
          ...(d.refs ?? []).map((x) => x.quote),
        ].some(match)
      );
    })
    .sort((a, b) => {
      if (order === 'title') return a.label.localeCompare(b.label, locale);
      if (order === 'recent') return (b.published ?? b.created).localeCompare(a.published ?? a.created);
      const byMatch = order === 'match' ? compare(a, b) : 0;
      return byMatch || b.created.localeCompare(a.created);
    });
  return filing.filter(candidates, filingContext());
}
function reviewLinks() {
  const hasLessons = lessons.some(needsReview);
  const pending = page === 'pending';
  if (
    (!pending && page !== 'experience') ||
    (!hasLessons && (!pending || (!pendingStudies && !pendingObservations)))
  )
    return '';
  return `<nav class="review-links" aria-label="${tr('其他待审内容')}">
    ${hasLessons ? `<button type="button" data-agent="lessons">${icon('idea', 15)}${tr('只审一条经验')} ${icon('next', 13)}</button>` : ''}
    ${pending && pendingStudies ? `<a href="#study?pending">${icon('book', 15)}${tr('专题')} ${pendingStudies} ${icon('next', 13)}</a>` : ''}
    ${pending && pendingObservations ? `<button type="button" data-agent="daily">${icon('clock', 15)}${tr('观察')} ${pendingObservations} ${icon('next', 13)}</button>` : ''}
  </nav>`;
}
let entriesView;
function pageList() {
  entriesView?.destroy();
  entriesView = null;
  generation++;
  current = null;
  main.className = 'shelf';
  const scope =
    topic || (projectId && (projects.find((p) => p.project === projectId)?.label || tr('项目资料')));
  const title = scope || (look.value.trim() ? tr('搜索结果') : pathNames[page]);
  const items = visible();
  const allReviews = page === 'pending' && !look.value.trim() && filter === 'all';
  if (!items.some((d) => d.id === selected)) {
    selected = items[0]?.id ?? '';
    detail = page === 'pending' ? 'summary' : 'text';
  }

  const tabs =
    page === 'pending' || topic
      ? [
          ['all', tr('全部类型')],
          ['source', page === 'pending' ? tr('单篇整理') : tr('原始资料')],
          ['experience', tr('经验')],
        ]
      : [
          ['all', tr('不限状态')],
          ['pending', tr('待审阅')],
          ['approved', tr('已核对来源')],
        ];
  if (page === 'library' && !topic && !projectId && docs.some((d) => d.status === 'personal'))
    tabs.push(['personal', tr('特殊标记')]);
  const isLessons = page === 'experience';
  const otherReviews = reviewLinks();
  const emptyReviews =
    allReviews && !items.length
      ? empty(
          'inbox',
          otherReviews ? tr('单篇整理与经验已处理完') : tr('没有待审内容'),
          otherReviews ? tr('可从上方进入其他待审内容。') : tr('新整理、专题、观察与经验会分别列在这里。'),
        )
      : '';
  main.innerHTML = `<section class="list-side">
  <div class="list-heading"><div class="title-line">${heading(title, allReviews ? '' : items.length)}${scope ? button('close', projectId ? tr('取消项目筛选') : tr('取消主题筛选'), 'data-do="clear-topic"') : ''}</div>
  <label class="sort">${icon('sortArrows', 15)}<select aria-label="${tr('排序方式')}" id="sort">${[
    ...(look.value.trim() ? [['match', tr('最相关')]] : []),
    ['added', tr('最近添加')],
    ['recent', tr('最新发布')],
    ['title', tr('标题排序')],
  ]
    .map(
      ([k, l]) =>
        `<option value="${k}" ${(look.value.trim() ? searchOrder : sort) === k ? 'selected' : ''}>${l}</option>`,
    )
    .join('')}</select>${icon('down', 13)}</label></div>
  ${projectHeader()}
  ${allReviews && (items.length || otherReviews) ? `<p class="review-help">${tr('原文随时可用。准备沿用某个判断时，再审对应的草稿。')}</p>` : ''}
  ${otherReviews}
  ${filing.tools(filingContext())}
  <div class="list-options"><div class="seg">${tabs.map(([v, name]) => `<button data-do="filter" data-value="${v}" aria-pressed="${filter === v}">${name}</button>`).join('')}</div>${page === 'pending' ? `<button class="quiet" data-do="history">${tr('审核记录')}</button>` : isLessons ? `<small>${tr('已绑定原文依据')}</small>` : ''}</div>
  <div class="entries" id="entries">${items.length ? '' : filing.emptyView(filingContext()) || emptyReviews || empty(isLessons ? 'idea' : 'book', look.value ? tr('没有匹配的资料') : isLessons ? tr('暂时没有经验') : tr('这里还没有资料'), look.value ? tr('可更换关键词，或清除当前筛选。') : isLessons ? tr('从原文中选择一段依据，再提交一条有适用条件的经验。') : tr('添加文字资料后，可在这里逐篇核对内容。'), look.value || filter !== 'all' ? `<button data-do="clear" class="secondary">${tr('清除筛选')}</button>` : isLessons ? `<a href="#library" class="secondary">${tr('查看原始资料')}</a>` : `<button data-do="add" class="secondary">${tr('添加资料')}</button>`)}</div>
  </section>
  <aside id="preview" class="preview" aria-label="${tr('资料检视')}"></aside>`;
  if (items.length) {
    entriesView = mountEntries(
      $('#entries'),
      items,
      () => selected,
      found,
      look.value.trim(),
      filing.rowLabel,
    );
    $('.entry.chosen')?.scrollIntoView({ block: 'nearest' });
    return showItem(selected);
  } else {
    helper.changed();
    $('#preview').innerHTML = isLessons
      ? empty('idea', tr('经验检视'), tr('选中一条经验后，可以核对适用条件、实际结果和原文依据。'))
      : empty('panel', tr('资料检视'), tr('选中左侧的资料后，在这里查看原文、出处和整理结果。'));
  }
}
function openPreview() {
  if (!mobile.matches || main.classList.contains('detail-open')) return;
  trail.enterPreview();
  main.classList.add('detail-open');
  helper.changed();
}
function returnToList(saved) {
  main.classList.remove('detail-open');
  helper.changed();
  // The list could not restore scrollTop while hidden during Forward.
  const entries = $('#entries', main);
  if (entries && saved?.list !== undefined) entries.scrollTop = saved.list;
  const row = $('.entry.chosen', main);
  row?.focus({ preventScroll: true });
  row?.scrollIntoView({ block: 'nearest' });
}
async function showItem(id, open = false, part = 0) {
  const panel = $('#preview');
  if (!panel) return;
  if (current?.card.id !== id) current = null;
  if (open) openPreview();
  selected = id;
  helper.changed();
  $$('.entry').forEach((el) => {
    el.classList.toggle('chosen', el.dataset.id === id);
    el.setAttribute('aria-pressed', String(el.dataset.id === id));
  });
  const key = ++generation;
  try {
    const lesson = lessons.find((d) => d.id === id);
    if (lesson) {
      current = { card: lesson };
      drawPanel();
      return;
    }
    if (current?.card.id !== id) {
      panel.innerHTML = `<div class="empty">${spin()}</div>`;
      const doc = await api('items/' + id);
      if (key !== generation) return;
      current = doc;
    }
    const target = part || found.get(id)?.n || 0;
    if (target) detail = 'text';
    drawPanel(target);
  } catch (e) {
    if (key === generation)
      panel.innerHTML = empty(
        'info',
        tr('暂时无法读取'),
        e.message,
        `<button class="secondary" data-do="sync">${tr('重新载入')}</button><button class="secondary" data-do="back">${tr('返回列表')}</button>`,
      );
  }
}
function enlargeFrame(d, n, stamp) {
  const frames = d.frames;
  const chosen = frames.indexOf(n);
  if (chosen === -1) return;
  const timeFor = (part) => d.citations.find((c) => c.part === part)?.time || (part === n ? stamp : '');
  const win = openModal(
    `<div class="modal-h"><h2 id="modal-title">${icon('video', 19)} ${esc(author(d))} · ${tr('关键帧')}</h2>${closeButton()}</div>
 <div class="film-strip"></div><div class="frame-stage"></div><div class="caption"></div>`,
    'frame-modal',
  );
  function paint(at) {
    const part = frames[at],
      time = timeFor(part),
      note = clipNote(d, time);
    $('.film-strip', win).innerHTML = frames
      .map(
        (x, i) =>
          `<button class="proof" data-slot="${i}" aria-pressed="${at === i}">${esc(timeFor(x) || `${tr('片段')} ` + x)}</button>`,
      )
      .join('');
    $('.frame-stage', win).innerHTML =
      `<button class="frame-zoom" type="button" aria-pressed="false" aria-label="${tr('放大或还原画面')}"><img src="/api/items/${d.id}/frames/${part}" alt="${esc(author(d) + ' ' + time)}"></button>`;
    const zoom = $('.frame-zoom', win);
    zoom.onclick = () =>
      zoom.setAttribute('aria-pressed', String(zoom.getAttribute('aria-pressed') !== 'true'));
    $('.caption', win).innerHTML =
      `<div>${timeLink(d, time)}<strong>${esc(d.label)}</strong></div>${note ? `<p>${esc(note)}</p>` : ''}`;
    $$('[data-slot]', win).forEach(
      (b) =>
        (b.onclick = () => {
          paint(Number(b.dataset.slot));
          $('[aria-pressed=true]', win)?.focus({ preventScroll: true });
        }),
    );
  }
  paint(chosen);
  win.onkeydown = (e) => {
    if (!win.classList.contains('frame-modal') || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    const at = Number($('.film-strip [aria-pressed=true]', win).dataset.slot);
    const i = (at + (e.key === 'ArrowLeft' ? -1 : 1) + frames.length) % frames.length;
    $(`[data-slot="${i}"]`, win).click();
  };
  win.addEventListener('close', () => (win.onkeydown = null), { once: true });
}
document.addEventListener('click', (e) => {
  const a = e.composedPath()[0]?.closest?.('a[data-image]');
  if (!a) return;
  e.preventDefault();
  const d = docs.find((doc) => doc.id === a.dataset.image);
  if (d?.frames?.includes(Number(a.dataset.frame))) {
    enlargeFrame(d, Number(a.dataset.frame), a.dataset.stamp);
  }
});

function drawPanel(part = 0) {
  const target = $('#preview');
  if (!current || !target) return;
  target.innerHTML = preview(current, { detail, docs, guides, part, query: look.value.trim() });
  $('.source-title', target)?.insertAdjacentHTML('beforeend', filing.describe(current.card.id));
  if (part > 0) {
    const node =
      $(`[data-row-parts~="${Number(part)}"]`, target) || $(`.part[data-at~="${Number(part)}"]`, target);
    if (node) {
      node.classList.add('target');
      const scroller = $('.panel-body', target);
      scroller.scrollTop +=
        node.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top -
        Math.max(72, (scroller.clientHeight - node.offsetHeight) / 2);
    }
  }
}
function draw() {
  const scroll = feedPlace ?? stream?.where();
  feedPlace = null;
  entriesView?.destroy();
  entriesView = null;
  stream?.destroy();
  stream = null;
  main.dataset.ready = '1';
  closeResearch?.();
  closeResearch = null;
  mapView?.destroy();
  mapView = null;
  nav();
  helper.changed();
  if (page === 'feed') {
    generation++;
    current = null;
    stream = readingFeed(
      main,
      {
        sources,
        filing: filing.index(),
        lessons,
        guides,
        found,
        query: look.value,
        changed: helper.changed,
        read: inlineRead,
        ask: helper.askSource,
        switch: (suffix, path) => go('feed', '', suffix, { feedPath: path }),
        experience: async (id) => {
          await go('experience');
          if (page === 'experience') await showItem(id, true);
        },
        image: (d, n) => {
          const a = d.assets.find((v) => v.n === n);
          if (!a) return;
          openModal(
            `<div class="modal-h"><h2 id="modal-title">${esc(d.title)}</h2>${closeButton()}</div>
        ${a.kind === 'video' ? `<video controls src="${assetURL(d, n)}"></video>` : `<img src="${assetURL(d, n)}" alt="${esc(d.title)}">`}`,
            'feed-picture',
          );
        },
      },
      scroll,
    );
    return stream.ready;
  }
  if (page === 'favorites' || page === 'trash') {
    const ticket = ++generation;
    current = null;
    main.className = 'tools collections';
    return collection(main, page, docs, lessons, record.parked, look.value, async (id) => {
      await go('experience');
      if (page === 'experience') await showItem(id, true);
    }).catch((error) => {
      if (ticket === generation)
        main.innerHTML = empty(
          'refresh',
          tr('暂时无法读取') + pathNames[page],
          error.message,
          `<button class="secondary" data-do="sync">${tr('重新载入')}</button>`,
        );
    });
  }
  if (page === 'experiments' || page === 'strategies') {
    const ticket = ++generation;
    const hash = panel.hidden ? location.hash : originHash;
    const route = page;
    current = null;
    main.className = 'tools ' + route;
    main.scrollTop = 0;
    main.innerHTML = `<div class="empty">${spin()}${tr('正在读取')}${pathNames[route]}</div>`;
    const view = route === 'strategies' ? import('./strategies.js') : import('./experiments.js');
    return view
      .then((module) => {
        if (ticket === generation) return module[route](main, hash, moveInline, sources, directory);
      })
      .then((close) => {
        if (ticket === generation) closeResearch = close;
        else close?.();
      })
      .catch((error) => {
        if (ticket === generation)
          main.innerHTML = empty(
            'refresh',
            tr('暂时无法读取') + pathNames[route],
            error.message,
            `<a class="secondary" href="#${route}">${tr('全部项目')}</a><button class="secondary" data-do="sync">${tr('重新载入')}</button>`,
          );
      });
  }
  if (page === 'wiki') {
    const ticket = ++generation;
    current = null;
    main.className = 'atlas';
    main.scrollTop = 0;
    return atlas(
      main,
      topic,
      sources.filter((d) => !d.superseded),
      look.value.trim(),
      new Map([...found].filter(([, hit]) => hit.status !== 'personal')),
      {
        filing,
        remember: trail.remember,
        sourceChanged: helper.changed,
        askSelection: helper.askSelection,
        push: trail.push,
        arrive: trail.arrive,
        mark: markArea,
        reconcile: refreshingAtlas
          ? undefined
          : async () => {
              if (generation !== ticket) return;
              refreshingAtlas = true;
              try {
                await refresh('', false, true);
              } finally {
                refreshingAtlas = false;
              }
            },
        choose(area) {
          topic = area;
          const url = wikiAddress(area, atlasState);
          if (url !== location.hash) {
            trail.push(url);
            trail.arrive();
          }
        },
      },
      directory,
    ).then((view) => {
      if (ticket === generation) mapView = view;
      else view?.destroy();
    });
  }
  if (page === 'requests') {
    generation++;
    current = null;
    main.className = 'tools';
    main.scrollTop = 0;
    requestList(main, tasks, sources, canX, collecting);
    return;
  }
  if (page === 'study') {
    generation++;
    current = null;
    main.className = 'tools';
    main.scrollTop = 0;
    return study(main, topic, sources, directory, helper.online());
  } else return pageList();
}

const panel = $('#read-panel');
let readerModule,
  readingToken = 0,
  returnFocus,
  originHash = '',
  readingTitle = '',
  parentView;
function dismissReader() {
  if (panel.hidden) return;
  ++readingToken;
  readerModule?.leaveReader();
  panel.hidden = true;
  root.classList.remove('reading-open');
  helper.changed();
  document.title = readingTitle;
  if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
  else main.focus({ preventScroll: true });
}
function returnFromReading() {
  if (panel.hidden) return;
  if (history.state?.readFrom === originHash && originHash) {
    history.back();
  } else {
    history.replaceState(null, '', '/' + (originHash || '#library'));
    dismissReader();
    if (!parentView?.isConnected) fromURL();
  }
}
panel.addEventListener('return', returnFromReading);

async function inlineRead(id, part = 0, view = 'text', wiki = null, restore = false) {
  if (!docs.some((d) => d.id === id)) {
    if (restore) {
      const previous = panel.hidden ? history.state?.readFrom : originHash;
      history.replaceState(null, '', '/' + (previous || '#library'));
      dismissReader();
      if (!parentView?.isConnected || location.hash !== originHash) fromURL();
    }
    return toast(tr('资料已移出当前视图，请刷新资料库'));
  }
  const key = ++readingToken;
  // Following a citation is a new reading step. Tab switches, section jumps
  // and refreshes still update the current document in place.
  const opening = panel.hidden;
  const nested = !opening && !restore && readingTarget()?.id !== id;
  if (opening) {
    if (!restore) parentView = main.firstElementChild;
    originHash = restore ? history.state?.readFrom || '#library' : location.hash || '#library';
    readingTitle = document.title;
    returnFocus = document.activeElement;
    panel.hidden = false;
    root.classList.add('reading-open');
    hideMenu();
  }
  if (!restore && (opening || nested)) {
    // Change only the fragment. Changing the query at the same time can
    // suppress hashchange on Back, leaving the reader over the study.
    if (!location.hash) history.replaceState(null, '', '#library');
    history.pushState({ readFrom: originHash, nested }, '', '#read/' + id + (part ? '/text/' + part : ''));
  }
  helper.changed();
  try {
    readerModule = await import('./app.js');
    if (key !== readingToken || panel.hidden) return;
    const originPage = originHash.slice(1).split(/[/?]/)[0];
    await readerModule.showReader(
      id,
      view,
      part,
      wiki,
      history.state?.nested ? tr('返回上一篇') : tr('返回') + (pathNames[originPage] || tr('资料库')),
      docs,
      topic,
    );
  } catch (err) {
    if (key !== readingToken) return;
    dismissReader();
    history.replaceState(null, '', '/' + originHash);
    if (!parentView?.isConnected) fromURL();
    toast(tr('暂时无法显示原文。') + err.message);
  }
}
function readingTarget() {
  const [hash, options] = location.hash.split('?');
  const m = hash.match(/^#(?:read\/)?([a-f0-9]{20})(?:\/(text|shot|assets))?(?:\/(\d+))?$/);
  if (!m) return;
  return {
    id: m[1],
    view: m[2] || 'text',
    part: Number(m[3]) || 0,
    wiki: new URLSearchParams(options || location.search).get('wiki'),
  };
}
function moveInline(fragment) {
  if (
    !/^(?:(?:wiki|library)\?project=|(?:feed|library|favorites|trash|requests|pending|experience|wiki|study|study\?(?:pending|updates)|experiments|strategies)$|(?:topic|study|wiki|experiments|strategies)\/)/.test(
      fragment,
    )
  )
    return;
  if (!panel.hidden && '#' + fragment === originHash) return returnFromReading();
  dismissReader();
  if (location.hash !== '#' + fragment) trail.push('#' + fragment);
  fromURL();
}
document.addEventListener('library:read', async (e) => {
  if (!docs.some((d) => d.id === e.detail.id)) await refresh('', false, true);
  inlineRead(e.detail.id);
});

// Enter a view through the same route for links, shortcuts and Back/Forward.
// Keep live documents out of the snapshot. A restored view rechecks the vault.
const trail = visits(main, () => ({
  page,
  topic,
  filing: filing.snapshot(),
  sort,
  searchOrder,
  selected,
  filter,
  detail,
  query: ['study', 'requests', 'experiments', 'strategies'].includes(page) ? '' : look.value,
  atlas: page === 'wiki' ? snapshotAtlas(main) : null,
  feed: page === 'feed' ? stream?.where() : null,
}));
async function go(key, area = '', suffix = '', wiki = {}) {
  dismissReader();
  clearTimeout(queryTimer);
  trail.remember();
  mapView?.destroy();
  mapView = null;
  const hash = wiki.project
    ? projectURL(wiki.project)
    : '#' +
      (area
        ? (key === 'study' ? 'study/' : key === 'wiki' ? 'wiki/' : 'topic/') + encodeURIComponent(area)
        : key) +
      suffix;
  if (location.hash !== hash) {
    if (location.hash) trail.push(hash);
    else history.replaceState(null, '', hash);
  }
  const visit = trail.arrive();
  const saved = !wiki.added && visit?.page === key && visit.topic === area ? visit : null;
  look.removeAttribute('aria-busy');
  page = key;
  if (key === 'feed')
    feedPlace = wiki.added
      ? { added: wiki.added }
      : wiki.feedPath
        ? { topic: wiki.feedPath }
        : saved?.feed || {};
  projectId = key === 'library' ? new URLSearchParams(suffix).get('project') || '' : '';
  filing.reset(saved?.filing || (projectId || area ? { view: 'all' } : undefined));
  topic = area;
  filter = saved?.filter ?? 'all';
  detail = saved?.detail ?? (page === 'pending' ? 'summary' : 'text');
  selected = saved?.selected ?? '';
  sort = saved?.sort ?? sort;
  searchOrder = saved?.searchOrder ?? 'match';
  look.value = saved?.query ?? '';
  found.clear();
  querySeq++;
  if (key === 'wiki') startAtlas(area, wiki, saved?.atlas);
  hideMenu();
  if (look.value) await searchHere();
  else await draw();
  if (saved && page === key && topic === area) {
    if (saved.mobileDetail && selected && mobile.matches && main.classList.contains('shelf'))
      main.classList.add('detail-open');
    trail.restore(saved);
  }
}

function fromURL() {
  const dest = readingTarget();
  if (dest) {
    if (!main.dataset.ready) {
      page = 'library';
      topic = '';
      nav();
    }
    return inlineRead(dest.id, dest.part, dest.view, dest.wiki, true);
  }
  if (!panel.hidden) {
    dismissReader();
    if (location.hash === originHash && parentView?.isConnected) return;
  }
  const hash = location.hash.slice(1);
  if (hash.startsWith('feed?')) {
    const search = new URLSearchParams(hash.slice(5));
    const id = search.get('batch'),
      tab = search.get('tab');
    return go(
      'feed',
      '',
      /^[a-f0-9]{20}$/.test(id)
        ? '?batch=' + id
        : ['later', 'topics', 'research'].includes(tab)
          ? '?tab=' + tab
          : '',
    );
  }
  if (hash.startsWith('library?project=')) {
    const id = new URLSearchParams(hash.slice(8)).get('project');
    return go('library', '', id ? '?project=' + encodeURIComponent(id) : '');
  }
  if (hash === 'study?pending' || hash === 'study?updates') return go('study', '', hash.slice(5));
  if (hash.startsWith('experiments/')) return go('experiments', '', hash.slice('experiments'.length));
  if (hash.startsWith('strategies/')) return go('strategies', '', hash.slice('strategies'.length));
  if (hash === 'wiki' || hash.startsWith('wiki/') || hash.startsWith('wiki?project=')) {
    const wiki = parseWiki(hash);
    const { name, source, part, suffix } = wiki;
    const returning =
      atlasState.source &&
      !source &&
      (name === atlasState.path || (!name && mapView?.origin === location.hash));
    if (page === 'wiki' && mapView && (returning || (source && atlasState.path === name))) {
      return mapView.restoreSource(source, part, trail.arrive());
    }
    return go('wiki', name, suffix, wiki);
  }
  if (hash.startsWith('study/')) {
    try {
      const [area, query] = hash.slice(6).split('?');
      return go('study', decodeURIComponent(area), query ? '?' + query : '');
    } catch {}
  }
  if (hash.startsWith('topic/')) {
    try {
      return go('library', decodeURIComponent(hash.slice(6)));
    } catch {}
  }
  if (hash === 'compare') history.replaceState(null, '', '#library');
  return go(Object.hasOwn(pathNames, hash) ? hash : hash ? 'library' : 'feed');
}
async function refresh(focusId = '', initial = false, afterReview = false) {
  const run = ++loadSeq;
  $('#sync').classList.add('busy');
  try {
    const [data, info] = await Promise.all([api('library?guides'), api('workbench')]);
    if (run !== loadSeq) return;
    docs = data.items;
    loadedRevision = info.agent.libraryRevision;
    hasIndex = !!info.navigation?.documents;
    meaningButton();
    // Build the shareable scope once per refresh, never on each navigation or drag.
    sources = docs.filter((d) => d.status !== 'personal');
    filing.configure(info, sources);
    sourceTopics = [
      ...new Set(
        sources
          .filter((d) => !d.superseded)
          .flatMap((d) =>
            d.topics.flatMap((p) => p.split('/').map((_, i, a) => a.slice(0, i + 1).join('/'))),
          ),
      ),
    ];
    directory = atlasDirectory(
      sources.filter((d) => !d.superseded),
      data.atlas,
    );
    guides = data.guides;
    pendingStudies = data.pendingStudies || 0;
    pendingObservations = info.agent.observations.filter(needsReview).length;
    record = info.history;
    setBookmarks(info.saved);
    current = null;
    tasks = info.requests || [];
    projects = (info.projects || []).filter((p) => p.project);
    canX = info.canCollectX;
    collecting = info.collecting;
    lessons = info.experiences.map((d) => ({ ...d, label: d.title }));
    setToken(info.token);
    $('#signal').textContent = tr('本机资料库');
    await helper.configure(info.agent, initial ? fromURL : undefined);
    if (run !== loadSeq) return;
    if (
      focusId &&
      page === 'feed' &&
      panel.hidden &&
      sources.some((d) => d.id === focusId && !d.superseded)
    ) {
      await go('feed', '', '', { added: focusId });
      return;
    }
    if (focusId) {
      trail.remember();
      const entry = [...docs, ...lessons].find((d) => d.id === focusId);
      filing.reset({ view: 'all' });
      projectId = '';
      page = needsReview(entry) ? 'pending' : 'library';
      topic = '';
      look.value = '';
      found.clear();
      querySeq++;
      filter = 'all';
      detail = page === 'pending' ? 'summary' : 'text';
      selected = focusId;
      if (entry?.reviewState === 'raw') detail = 'text';
      trail.push('#' + page);
      trail.arrive();
      await draw();
      if (selected === focusId && mobile.matches) main.classList.add('detail-open');
    } else if (!initial) {
      const detailOpen = main.classList.contains('detail-open');
      const list = $('#entries');
      const listTop = list?.scrollTop || 0;
      const previousRow = $('.entry.chosen', main);
      const index = previousRow ? Number(previousRow.dataset.index) : -1;
      const before = selected;
      const offset = $('.panel-body')?.scrollTop || 0;
      if (index >= 0) {
        const items = visible();
        if (!items.some((item) => item.id === selected)) {
          selected = items[Math.min(index, items.length - 1)]?.id || '';
          detail = page === 'pending' ? 'summary' : 'text';
        }
      }
      await searchHere();
      if (list && $('#entries')) {
        $('#entries').scrollTop = listTop;
        $('.entry.chosen')?.scrollIntoView({ block: 'nearest' });
        if (before === selected && $('.panel-body')) $('.panel-body').scrollTop = offset;
      }
      if (detailOpen && selected && mobile.matches && main.classList.contains('shelf'))
        main.classList.add('detail-open');
      if (!afterReview) toast(tr('已刷新本机资料'));
    }
  } catch (e) {
    $('#signal').textContent = tr('连接中断');
    main.innerHTML = empty(
      'refresh',
      tr('无法读取资料'),
      e.message,
      `<button class="secondary" data-do="sync">${tr('重新连接')}</button>`,
    );
  } finally {
    $('#sync').classList.remove('busy');
  }
}
// A workflow may import or regroup sources while the desk is in the
// background. Check a stamp on return, without polling or calling an agent.
async function resumeWiki() {
  const current = () =>
    page === 'wiki' &&
    !document.hidden &&
    panel.hidden &&
    !atlasState.source &&
    !document.querySelector('dialog[open],#assistant:not([hidden]),#sync.busy,[data-audit-progress]') &&
    !document.activeElement?.matches('input, textarea, select, [contenteditable]') &&
    !window.getSelection()?.toString();
  if (!loadedRevision || checkingRevision || !current()) return;
  const visit = generation,
    run = loadSeq;
  checkingRevision = true;
  try {
    const change = await api('workbench?revision', undefined, false).catch(() => null);
    if (
      !change?.revision ||
      change.revision === loadedRevision ||
      run !== loadSeq ||
      visit !== generation ||
      !current()
    )
      return;
    await refresh('', false, true);
  } finally {
    checkingRevision = false;
  }
}
window.addEventListener('focus', resumeWiki);
document.addEventListener('visibilitychange', resumeWiki);

function meaningButton() {
  const show =
    hasIndex &&
    !!look.value.trim() &&
    ['library', 'wiki'].includes(page) &&
    !['personal', 'experience'].includes(filter);
  const button = $('#by-meaning');
  button.hidden = !show;
  if (!button.disabled) button.textContent = compact.matches ? tr('语义') : tr('按语义找');
  $('.searchbar kbd').hidden = show;
}
$('#by-meaning').addEventListener('click', () => {
  clearTimeout(queryTimer);
  searchHere(true);
});
async function searchHere(byMeaning = false) {
  meaningButton();
  const key = ++querySeq;
  const q = look.value.trim();
  look.setAttribute('aria-busy', 'true');
  try {
    const project = projectId || (page === 'wiki' && topic.startsWith('/') ? topic.slice(1) : '');
    const params = new URLSearchParams({ q });
    if (project) params.set('project', project);
    else if (topic) params.set('topic', topic);
    if (page === 'pending' || filter === 'pending') params.set('filter', 'pending');
    else if (filter === 'approved') params.set('filter', filter);
    const hits =
      q && page !== 'favorites' && page !== 'trash'
        ? await api('find?' + params, undefined, page !== 'feed')
        : [];
    if (key !== querySeq) return;
    if (byMeaning === true && q && !$('#by-meaning').hidden) {
      const scope = project ? { project } : topic ? { topic } : filter === 'approved' ? {} : { raw: true };
      const button = $('#by-meaning');
      button.disabled = true;
      button.textContent = compact.matches ? '…' : tr('查找中…');
      try {
        const result = await post('tool', { scope, name: 'find_sources', query: q });
        if (key !== querySeq) return;
        result.evidence
          .filter((e) => e.via)
          .forEach((e, i) => hits.push({ id: e.id, n: e.part, text: e.text, via: e.via, rank: i }));
        if (!result.evidence.some((e) => e.via)) toast(tr('没有更多语义匹配，已保留原文检索结果。'));
      } finally {
        button.disabled = false;
        meaningButton();
      }
    }
    found = new Map();
    for (const h of hits) if (!found.has(h.id)) found.set(h.id, { rank: found.size, ...h });
    // A follow-up read must see the mounted view after the catalogue is refreshed.
    await draw();
  } catch (e) {
    if (key === querySeq) toast(e.message);
  } finally {
    if (key === querySeq) look.removeAttribute('aria-busy');
  }
}
look.addEventListener('compositionend', () => look.dispatchEvent(new Event('input')));
look.addEventListener('input', (e) => {
  if (e.isComposing) return;
  meaningButton();
  if (!look.value.trim()) searchOrder = 'match';
  else selected = '';
  if (['study', 'requests', 'experiments', 'strategies'].includes(page)) {
    trail.remember();
    page = 'library';
    projectId = '';
    topic = '';
    filter = 'all';
    trail.push('#library');
    trail.arrive();
  }
  detail = page === 'pending' ? 'summary' : 'text';
  querySeq++;
  clearTimeout(queryTimer);
  queryTimer = setTimeout(searchHere, 150);
});
main.addEventListener('change', (e) => {
  if (e.target.id === 'sort') {
    if (look.value.trim()) searchOrder = e.target.value;
    else sort = e.target.value;
    pageList();
  }
});
$('#navigation').addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="#"]');
  if (a) {
    e.preventDefault();
    moveInline(a.hash.slice(1));
  }
});
window.addEventListener('hashchange', fromURL);
window.addEventListener('popstate', () => {
  if (!panel.hidden || !main.classList.contains('shelf')) return;
  const transition = trail.previewTransition();
  if (transition === 'detail') return fromURL();
  if (transition === 'list') {
    trail.remember();
    returnToList(trail.arrive());
  }
});
window.addEventListener('keydown', async (e) => {
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || $('dialog[open]')) return;
  if (!panel.hidden) {
    if (e.key === 'Escape') returnFromReading();
    return;
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    hideMenu();
    look.focus();
    look.select();
    return;
  }
  if (e.key === 'Escape') {
    if (root.classList.contains('menu-visible')) {
      hideMenu();
      return $('[data-do=menu]').focus();
    }
    if (e.target.matches('input[type=search]') && e.target.value) {
      e.preventDefault();
      e.target.value = '';
      e.target.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    if (page === 'wiki' && mapView) return mapView.escape();
    if (main.classList.contains('detail-open')) return $('[data-do=back]')?.click();
    if (e.target === look) look.blur();
    return;
  }
  if (e.key === 'Enter' && e.target === look) {
    e.preventDefault();
    clearTimeout(queryTimer);
    const query = look.value;
    await searchHere();
    if (look.value !== query || document.activeElement !== look) return;
    const node = $(
      '#main [data-graph]:not([hidden]) :is([data-node],[data-center])[aria-pressed=true],#main [data-index]:not([hidden]) .tree-row[aria-pressed=true],#main [data-documents]:not([hidden]) .branch-fork:not([hidden]) [data-article]',
    );
    if (page === 'feed') return $('.feed-post', main)?.focus({ preventScroll: true });
    if (page === 'wiki') return node?.focus({ preventScroll: true });
    if (selected && main.classList.contains('shelf')) {
      if (mobile.matches) openPreview();
      else $('.entry.chosen')?.focus();
    }
    return;
  }
  const row = e.target.closest('.entry');
  if (!entriesView || !row || e.metaKey || e.altKey || e.ctrlKey || e.shiftKey) return;
  if (e.key === 'Enter' && row.classList.contains('chosen') && !mobile.matches && $('.full-read')) {
    e.preventDefault();
    return $('.full-read').click();
  }
  const i = Number(row.dataset.index);
  const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: entriesView.length - 1 }[e.key];
  if (!Number.isInteger(to)) return;
  const next = entriesView.at(to);
  if (!next) return;
  e.preventDefault();
  next.focus({ preventScroll: true });
  next.scrollIntoView({ block: 'nearest' });
  if (!mobile.matches) next.click();
});
document.addEventListener('click', async (e) => {
  const studySource = e.target.closest('[data-study-source]');
  if (studySource && page === 'study') return inlineRead(studySource.dataset.studySource);
  const check = e.target.closest('[data-check-sources]');
  if (check && page === 'study') {
    return go('wiki', check.dataset.checkSources, '', { tab: 'docs' });
  }
  const b = e.target.closest('[data-do]');
  if (!b) return;
  const { do: action, value, id, path, at } = b.dataset;
  if (action === 'skip') {
    e.preventDefault();
    main.focus();
    return;
  }
  if (action === 'history')
    return openModal(
      `<div class="modal-h"><h2 id="modal-title">${tr('审核记录')}</h2>${closeButton()}</div>${reviewHistory(record)}`,
      'history-modal',
    );
  if (action === 'project' && projects[value]) return location.assign(projects[value].url);
  if (action === 'hide') return hideMenu();
  if (action === 'all-areas') {
    hideMenu();
    if (!mapView) return go('wiki', directory.roots[0]?.path || '', '?view=all', { view: 'all' });
    mapView.allAreas();
    if (look.value) {
      clearTimeout(queryTimer);
      look.value = '';
      return searchHere();
    }
    return;
  }
  if (action === 'nav-tools') {
    const first = $('#navigation [href="#library"]');
    first?.scrollIntoView({ block: 'start' });
    return first?.focus({ preventScroll: true });
  }
  if (action === 'menu') {
    root.classList.add('menu-visible');
    $('[data-do=menu]').setAttribute('aria-expanded', 'true');
    $('#rail').inert = false;
    main.inert = true;
    $('.toolrow').inert = true;
    $('.identity button').focus();
    return;
  }
  if (action === 'close') return $('#modal').close();
  if (action === 'sync') return refresh();
  if (action === 'toggle-paths') {
    topicsOpen = !topicsOpen;
    nav();
    return;
  }
  if (action === 'topic') return go('library', path);
  if (action === 'clear-topic') return go('library');
  if (action === 'clear') {
    filing.reset();
    clearTimeout(queryTimer);
    filter = 'all';
    searchOrder = 'match';
    look.value = '';
    return searchHere();
  }
  if (action === 'select') {
    if (id === current?.card.id && id === selected) return openPreview();
    detail = page === 'pending' ? 'summary' : 'text';
    return showItem(id, true);
  }
  if (action === 'back') {
    if (history.state?.list) return history.back();
    return returnToList();
  }
  if (action === 'filter') {
    filter = value;
    if (filter === 'personal') filing.reset();
    meaningButton();
    if (look.value.trim()) return searchHere();
    detail = page === 'pending' ? 'summary' : 'text';
    return pageList();
  }
  if (action === 'tag') {
    look.value = b.dataset.text;
    return searchHere();
  }
  if (action === 'detail') {
    if (detail === value || !current) return;
    const panelScroll = (current.panelScroll ??= {});
    panelScroll[detail] = $('.panel-body').scrollTop;
    detail = value;
    drawPanel();
    $('.panel-body').scrollTop = panelScroll[detail] ?? 0;
    $('.slim-tabs button[aria-pressed=true]')?.focus({ preventScroll: true });
    return;
  }
  if (action === 'jump') {
    if (!current) return;
    (current.panelScroll ??= {})[detail] = $('.panel-body').scrollTop;
    detail = 'text';
    drawPanel(Number(at));
    return;
  }
  if (action === 'copy' && current) {
    const block = current.blocks.find((b) => b.positions.some((p) => p.n === Number(at)));
    if (block) copy(block.text);
    return;
  }
  if (action === 'task-add')
    return requestIntake(async () => {
      await refresh('', false, true);
      go('requests');
    });
  if (action === 'task-open') return inlineRead(id);
  const doneTask = async (id) => {
    if (page === 'feed' && typeof id === 'string') return refresh(id);
    await refresh('', false, true);
    if (typeof id === 'string' && docs.some((d) => d.id === id && d.status !== 'personal')) {
      go(needsReview(docs.find((d) => d.id === id)) ? 'pending' : 'library');
      await showItem(id, true);
    } else go('requests');
  };
  if (action === 'x-open') {
    const task = tasks.find((t) => t.requestId === id);
    if (task) return xIntake(refresh, doneTask, task.url, task);
  }
  if (action === 'add') return intake(refresh, doneTask, canX);
  if (action === 'reflect' && current && current.card.status !== 'personal')
    return reflect(current, refresh);
});
const helper = installAssistant({
  groupWiki(scope) {
    const path = atlasState.path;
    const same = scope.topic === path || (scope.project && path === '/' + scope.project);
    const filtered = page === 'wiki' && panel.hidden && same && !atlasState.source;
    filing.organizeScope(scope, filtered ? (mapView?.visibleSources() ?? []) : undefined);
  },
  observationsChanged(rows) {
    const count = rows.filter(needsReview).length;
    if (count === pendingObservations) return;
    pendingObservations = count;
    if (page === 'pending' && panel.hidden) pageList();
  },
  context() {
    const activePath = panel.hidden ? (page === 'wiki' ? atlasState.path : topic) : '';
    const place =
      page === 'wiki' && activePath.startsWith('/')
        ? directory.projects.find((p) => p.id === activePath.slice(1))
        : null;
    const path = activePath.startsWith('/') ? '' : activePath;
    const id = !panel.hidden
      ? readingTarget()?.id
      : page === 'feed'
        ? stream?.current()
        : page === 'wiki'
          ? atlasState.source
          : ['library', 'pending'].includes(page) &&
              (!mobile.matches || main.classList.contains('detail-open'))
            ? selected
            : '';
    const doc = id && docs.find((d) => d.id === id);
    return {
      path,
      reading: !panel.hidden || (page === 'wiki' && !!atlasState.source),
      topicLabel: (name) => directory.locate(name)?.label || name,
      documentLabel: (id) => directory.titles[id],
      project: panel.hidden
        ? place && sources.some((d) => d.linked?.project === place.id)
          ? place.id
          : projectId
        : '',
      doc: doc?.status === 'personal' ? null : doc,
      restricted: doc?.status === 'personal',
      topics: sourceTopics,
      docs: sources,
    };
  },
  hideMenu,
  refresh: () => refresh('', false, true),
  async read(id, part) {
    if (!docs.some((d) => d.id === id && d.status !== 'personal'))
      return toast(tr('资料已变化，请刷新后核对。'));
    hideMenu();
    if (panel.hidden && page === 'wiki' && mapView?.includes(id)) return mapView.openDoc(id, part);
    return inlineRead(id, part);
  },
  go,
  collect: (question, path, project) =>
    requestIntake(
      async () => {
        await refresh('', false, true);
        go('requests');
      },
      '',
      path,
      question,
      project,
    ),
  intake: (attach) => {
    const ready = async (id) => {
      await refresh('', false, true);
      if (typeof id === 'string') attach.ready(id);
      else if (id?.requestId) go('requests');
    };
    intake(ready, ready, canX, attach);
  },
});
panel.addEventListener('reader-change', helper.changed);
installBookmarks(() => {
  if (page !== 'favorites') return;
  if (panel.hidden) draw();
  else parentView = null;
});
installReview({
  onError: toast,
  onChange: async (change) => {
    helper.reviewed(change);
    if (change && $('#modal').classList.contains('history-modal')) $('#modal').close();
    if (
      change?.type === 'study' &&
      page === 'study' &&
      change.id === topic &&
      panel.hidden &&
      ['withdraw', 'discard', 'restore'].includes(change.action)
    ) {
      history.replaceState(null, '', location.hash.split('?')[0]);
    }
    if (change?.type === 'source' && page === 'wiki') {
      atlasState.source = '';
      atlasState.part = 0;
      if (location.hash.startsWith('#wiki/') && location.hash.includes('?source='))
        history.replaceState(null, '', location.hash.split('?')[0]);
      if (change.action === 'discard' || change.action === 'source') atlasState.tab = 'docs';
    }
    if (
      change?.manage === 'trash' &&
      ['experiment', 'strategy'].includes(change.type) &&
      page === (change.type === 'experiment' ? 'experiments' : 'strategies')
    )
      history.replaceState(history.state, '', '#' + page + '/' + encodeURIComponent(change.project));
    await refresh('', false, true);
    if (!panel.hidden) {
      const next = readingTarget();
      if (next && docs.some((d) => d.id === next.id))
        await inlineRead(next.id, next.part, next.view, next.wiki, true);
      else returnFromReading();
    }
    if (change) toast(change.message);
  },
});
installLinks(() => docs, inlineRead, moveInline);
// Old bookmarks address the same shell and are normalized without navigating.
const initialReader = readingTarget();
if (initialReader) {
  const { id, view, part, wiki } = initialReader;
  history.replaceState(
    history.state,
    '',
    '/#read/' +
      id +
      '/' +
      view +
      (part ? '/' + part : '') +
      (wiki ? '?wiki=' + encodeURIComponent(wiki) : ''),
  );
} else if (location.pathname === '/wiki' || new URLSearchParams(location.search).has('wiki')) {
  const name = new URLSearchParams(location.search).get('wiki');
  history.replaceState(
    null,
    '',
    '/#wiki' +
      (name
        ? '/' + encodeURIComponent(name)
        : location.hash.length > 1
          ? '/' + location.hash.slice(1)
          : ''),
  );
} else if (location.pathname === '/reader') history.replaceState(null, '', '/#library');
refresh('', true);
