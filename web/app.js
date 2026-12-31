import { tr, locale, unit } from './i18n.js';
import { diagramText } from './diagrams.js';
import { loadWiki, showWiki, wikiSource, searchWiki, topicLead } from './wiki.js';
import {
  $,
  $$,
  root,
  surface,
  panel,
  reader,
  shelf,
  notes,
  readSetting,
  setting,
  count,
  drawer,
  alertUser,
  get,
  openDrawer,
  drawerNotes,
} from './common.js';
import { icon, esc, control } from './icons.js';
import {
  thumbnail,
  author,
  day,
  roleLabel,
  reviewCaution,
  readingQuery,
  bar,
  original,
  screenshots,
  gallery,
  lightbox,
} from './reader.js';

const pop = $('#popover'),
  finder = $('#finder'),
  viewer = $('#viewer');
const statuses = {
  raw: tr('原文已入库'),
  pending: tr('整理待审'),
  approved: tr('整理已审'),
  source: tr('仅原文'),
};
let docs = [],
  current = null,
  selected = '',
  tab = 'text',
  topic = '',
  filter = 'all',
  sort = 'latest',
  focus = false;
let showAllTopics = true,
  opened = new Set(),
  summaryOpen = false,
  viewIndex = 0,
  loadId = 0,
  refreshId = 0,
  highlightTimer;
let font = readSetting('font', 'sans'),
  fontSize = Math.max(16, Math.min(25, Number(readSetting('size', '18')) || 18));
let searchHits = [],
  searchIndex = 0,
  searchRequest = 0,
  searchDelay,
  found = [],
  foundAt = 0;
const remembered = new Map();
function typography() {
  reader.dataset.font = font;
  root.style.setProperty('--text-size', fontSize + 'px');
}
typography();
function popClose() {
  pop.hidden = true;
  pop.textContent = '';
  pop.dataset.name = '';
  $$('[aria-expanded="true"][data-popup]').forEach((x) => x.setAttribute('aria-expanded', 'false'));
}
function popOpen(btn, name, html, direction = 'right') {
  if (!pop.hidden && pop.dataset.name === name) {
    popClose();
    return;
  }
  popClose();
  pop.className = 'pop-' + name;
  pop.dataset.name = name;
  btn.dataset.popup = name;
  btn.setAttribute('aria-expanded', 'true');
  pop.innerHTML = html;
  pop.hidden = false;
  const box = btn.getBoundingClientRect();
  const left = direction === 'right' ? box.right - pop.offsetWidth : box.left;
  pop.style.left = Math.min(innerWidth - 12 - pop.offsetWidth, Math.max(12, left)) + 'px';
  const top = box.bottom + 9;
  pop.style.top =
    (top + pop.offsetHeight > innerHeight - 12 && box.top > pop.offsetHeight + 14
      ? box.top - pop.offsetHeight - 9
      : top) + 'px';
}
const menu = (options, value, action) =>
  options
    .map(
      ([key, title]) =>
        `<button class="menu-line ${value === key ? 'chosen' : ''}" data-action="${action}" data-value="${esc(key)}">${esc(title)} ${value === key ? icon('check', 16) : ''}</button>`,
    )
    .join('');
const filtered = () =>
  docs.filter(
    (d) =>
      filter === 'all' ||
      (filter === 'kept'
        ? ['approved', 'source'].includes(d.status)
        : (d.reviewState ?? d.status) === filter),
  );
const topicMatches = (d, name) => !name || d.topics.some((t) => t === name || t.startsWith(name + '/'));
function sorted() {
  const list = filtered().filter((d) => topicMatches(d, topic));
  if (sort === 'oldest') list.reverse();
  if (sort === 'created') list.sort((a, b) => b.created.localeCompare(a.created));
  if (sort === 'title') list.sort((a, b) => a.label.localeCompare(b.label, locale));
  return list;
}
function treeHTML() {
  const tree = new Map();
  for (const d of filtered()) {
    for (const path of d.topics) {
      const names = path.split('/');
      names.forEach((_, idx) => {
        const name = names.slice(0, idx + 1).join('/');
        if (!tree.has(name)) tree.set(name, new Set());
        tree.get(name).add(d.id);
      });
    }
  }
  const ordered = [...tree.keys()].sort(
    (a, b) => tree.get(b).size - tree.get(a).size || a.localeCompare(b, locale),
  );
  function branch(t, index, depth = 0) {
    const children = ordered.filter((p) => p.startsWith(t + '/') && p.split('/').length === depth + 2);
    return `<div class="branch tone-${index % 5} ${topic === t ? 'selected' : ''}">
      <button class="filter-topic" data-action="topic" data-topic="${esc(t)}" title="${esc(t)}" aria-pressed="${t === topic}">
      ${depth === 0 ? icon('folder', 18) : '<i></i>'}<span>${esc(t.split('/').at(-1))}</span><small>${tree.get(t).size}</small></button>
      ${children.length ? `<button data-action="branch" data-topic="${esc(t)}" aria-expanded="${opened.has(t)}" aria-label="${tr('展开或收起')} ${esc(t)}">${icon('next', 14)}</button>` : '<span></span>'}
      </div>${children.length && opened.has(t) ? '<div class="children">' + children.map((child) => branch(child, index, depth + 1)).join('') + '</div>' : ''}`;
  }
  return ordered
    .filter((t) => !t.includes('/'))
    .map((t, i) => branch(t, i))
    .join('');
}
function renderShelf() {
  const list = sorted(),
    label = { all: tr('全部资料'), pending: tr('待审阅'), kept: tr('已收录'), personal: tr('特殊标记') }[
      filter
    ];
  $('#library-bar').innerHTML =
    `<button class="bar-title" data-action="filter" aria-label="${tr('按收录状态筛选')}">${label}${count(list.length)}${icon('down', 15)}</button>
  <div class="actions">${control('sort', 'sort', tr('资料排序'), '', 19)}<button class="narrow icon-button" data-action="dismiss" aria-label="${tr('关闭资料列表')}">${icon('close')}</button></div>`;
  const topics = treeHTML();
  shelf.innerHTML = `${topic ? `<button class="filter-badge" data-action="clear-topic">${esc(topic)} ${icon('close', 14)}</button>` : ''}
  <div class="documents">${
    list
      .map(
        (d) => `
    <button class="doc ${selected === d.id ? 'active' : ''}" data-action="doc" data-id="${d.id}" aria-current="${selected === d.id}" title="${esc(d.title)}">
    ${thumbnail(d)}
    <span class="doc-text"><strong>${esc(d.label)}</strong><span class="doc-meta">${d.status === 'personal' ? tr('特殊标记') : esc(author(d))}<i></i>${day(d.published) || tr('日期未注明')}</span></span>
    </button>`,
      )
      .join('') ||
    `<div class="empty mini">${tr('当前没有匹配的资料')}<button data-action="clear-all" class="subbtn">${tr('查看全部')}</button></div>`
  }
  </div>
  ${topics ? `<section class="topic-list"><button class="section-toggle" aria-expanded="${showAllTopics}" data-action="toggle-topics">${tr('主题浏览')} ${icon(showAllTopics ? 'down' : 'next', 15)}</button>${showAllTopics ? topics : ''}</section>` : ''}`;
}
function related(d) {
  const result = [];
  for (const other of docs) {
    if (other.id === d.id || other.status === 'personal' || other.superseded) continue;
    const common = d.topics.filter((t) => other.topics.includes(t)).map((t) => t.split('/').at(-1));
    const tags = d.tags.filter((t) => other.tags.includes(t) && !common.includes(t));
    const roots = [...new Set(d.topics.map((t) => t.split('/')[0]).filter((t) => topicMatches(other, t)))];
    const same = d.handle && d.handle === other.handle;
    const why = common.length
      ? `${tr('共同主题')} · ` + common.join(tr('、'))
      : tags.length
        ? `${tr('共同标签')} · ` + tags.join(tr('、'))
        : roots.length
          ? `${tr('同一领域')} · ` + roots.join(tr('、'))
          : same
            ? `${tr('同一作者')} · ` + author(d)
            : '';
    if (why)
      result.push({
        other,
        why,
        score: common.length * 8 + tags.length * 4 + roots.length * 2 + (same ? 1 : 0),
      });
  }
  return result.sort((a, b) => b.score - a.score);
}
const wikiPanel = $('#wiki');
let wikiPath = '';
function switchPanel(wiki, path) {
  if (current?.card.status === 'personal') return;
  popClose();
  wikiPanel.hidden = !wiki;
  if (wiki) wikiPath = showWiki(path, current.card);
  notes.hidden = wiki;
  for (const button of $$('#notes-bar .tabs button'))
    button.setAttribute('aria-pressed', String((button.dataset.action === 'wiki') === wiki));
  $('#notes-bar .status').hidden = wiki;
}
function openWiki(path) {
  if (current?.card.status === 'personal') {
    const id = wikiSource(path) || docs.find((d) => d.status !== 'personal')?.id;
    if (!id) return alertUser(tr('还没有可研读的主题'));
    return go(id).then(() => {
      if (current?.card.id === id) openWiki(path);
    });
  }
  if (!current) return alertUser(tr('请先选择资料'));
  if (focus) readerMode(false);
  if (drawerNotes()) openDrawer('right');
  switchPanel(true, path);
  record(selected, tab, route().part, true);
}
function openStudy() {
  switchPanel(false);
  record(selected, tab, route().part, true);
}
function resetPanels() {
  root.classList.remove('personal-reading');
  wikiPanel.hidden = true;
  notes.hidden = false;
  notes.textContent = '';
  $('#notes-bar').textContent = '';
  wikiPath = '';
}
function renderNotes(d) {
  resetPanels();
  if (d.status === 'personal') {
    root.classList.add('personal-reading');
    return;
  }
  $('#notes-bar').innerHTML = `<div class="tabs" role="group" aria-label="${tr('研读视图')}">
    <button data-action="study" aria-controls="analysis" aria-pressed="true">${icon('spark', 17)}${tr('AI 研读')}</button>
    <button data-action="wiki" aria-controls="wiki" aria-pressed="false">${icon('stack', 17)}${tr('主题 Wiki')}</button>
    </div><div class="actions">
    <button class="status ${d.status}" data-action="review" aria-label="${statuses[d.reviewState ?? d.status]}，${tr('查看审阅说明')}" title="${tr('查看审阅说明')}"><i></i>${statuses[d.reviewState ?? d.status]}</button>
    <button data-action="dismiss" class="icon-button right-toggle" aria-label="${tr('关闭研读笔记')}">${icon('close')}</button></div>`;
  const relatedDocs = related(d);
  const quotes = d.citations
    .map(
      (
        c,
        i,
      ) => `<button class="quote-line" data-action="cite" data-index="${i}" aria-label="${tr('定位摘录')} ${i + 1}　${esc(c.quote)}" title="${esc(roleLabel(c.role) + ' · ' + tr(c.kind) + ' · ' + c.location + `　${tr('点击定位原文')}`)}">
    <span class="no">${String(i + 1).padStart(2, '0')}</span><span>${esc(c.quote)}<small class="attribution">${esc(roleLabel(c.role))} · ${esc(tr(c.kind))} · ${esc(c.location)}${d.video && c.time ? ' · ' + esc(c.time) : ''}</small></span>${icon('jump', 15)}</button>`,
    )
    .join('');
  const relatives = relatedDocs
    .map(
      ({
        other,
        why,
      }) => `<button class="relative" data-action="doc" data-id="${other.id}" title="${esc(other.title)}">
    ${thumbnail(other)}<span><strong>${esc(other.label)}</strong><small>${esc(why)}</small></span></button>`,
    )
    .join('');
  notes.innerHTML = `
  ${ownerReview ? `<div class="notes-approval">${ownerReview.reviewButtons(d)}</div>` : ''}
  ${reviewCaution(d) ? `<section class="plain"><h3>${esc(reviewCaution(d))}</h3><p>${tr('本版仅供核对，不能作为当前有效判断。')}</p></section>` : topicLead(d)}
  ${
    d.brief
      ? `<section class="brief-box">
    <div class="waves" aria-hidden="true"></div>
    <h3>${d.summary ? (d.video ? tr('本片简报') : tr('一句话简报')) : tr('原文开头')}</h3>
    <p>${esc(d.brief)}</p>
    ${d.summary ? `<div id="summary" hidden>${diagramText(d.summary)}</div><button class="text-button" data-action="summary" aria-controls="summary" aria-expanded="false">${tr('展开摘要')} ${icon('down', 14)}</button>` : ''}
    </section>`
      : `<section class="plain"><h3>${tr('原文资料')}</h3><p>${tr('此资料仅保留原文。')}</p></section>`
  }
  ${
    d.practice
      ? `<section class="note-section practice">
    <h3>${tr('我们能学到什么')}<button class="text-button" data-action="practice" title="${tr('定位原文')}">${d.kind === 'code' ? esc(d.citations.find((c) => c.part === d.practice.part)?.location || `${tr('片段')} ` + d.practice.part) : `${tr('第 {0} 段', d.practice.part)}`} ${icon('jump', 13)}</button></h3>
    <p>${esc(d.practice.lesson)}</p>
    <h3>${tr('我们可以做什么')}</h3>
    <p>${esc(d.practice.action)}</p>
    </section>`
      : ''
  }
  ${quotes ? `<section class="note-section quotes"><h3>${tr('关键摘录')} ${count(d.citations.length)}</h3>${quotes}</section>` : ''}
  ${relatives ? `<section class="note-section related"><h3>${tr('相关资料')} ${count(relatedDocs.length)}</h3>${relatives}</section>` : ''}
  ${d.topics.length ? `<section class="note-section tags"><h3>${d.status === 'pending' ? tr('建议主题') : tr('所属主题')}</h3>${d.topics.map((t) => `<button data-action="wiki" data-topic="${esc(t)}" title="${tr('查看主题 Wiki')}">${esc(t)} ${icon('next', 13)}</button>`).join('')}<div>${d.tags.map((t) => `<button data-action="tag" data-term="${esc(t)}"># ${esc(t)}</button>`).join('')}</div></section>` : ''}
  ${d.note ? `<section class="note-section"><h3>${tr('随附说明')}</h3><p>${esc(d.note)}</p></section>` : ''}
  <section class="note-section provenance"><h3>${tr('资料来源')}</h3>
    ${d.source ? `<p>${tr('外部文章　@')}${esc(d.handle)}<br>${tr('获取自')} ${esc(d.source.provider)}</p>` : ''}
    <p>${day(d.created, true)}${tr('导入 · {0} 个片段', d.parts)}</p>
    ${d.warnings.map((w) => `<p>${esc(w)}</p>`).join('')}
    <a class="text-button" download href="/api/items/${d.id}/original">${icon('download', 15)}${tr('下载')}${d.source ? tr('原始快照') : tr('原始文件')}</a>
  </section>`;
  notes.scrollTop = 0;
  summaryOpen = false;
}
function tabBar() {
  if (current) $('#reader-bar').innerHTML = bar(current.card, tab, focus);
}
function readerMode(enabled) {
  focus = enabled;
  root.classList.toggle('focused', enabled);
  openDrawer();
  tabBar();
  scrollProgress();
}
function scrollProgress() {
  const max = reader.scrollHeight - reader.clientHeight;
  $('#meter-fill').style.transform =
    'scaleX(' + (max > 0 ? Math.min(1, Math.max(0, reader.scrollTop / max)) : 0) + ')';
  $('#back-top').hidden = reader.scrollTop < 500;
}
reader.addEventListener('scroll', scrollProgress, { passive: true });
new ResizeObserver(scrollProgress).observe(reader);
function hit(id, part, quote = null) {
  const mark = quote === null ? null : reader.querySelector('mark[data-cite="' + quote + '"]');
  const place = mark || surface.getElementById(part ? 'p-' + part : id);
  if (!place) return;
  if (mark) mark.closest('library-diagram')?.source();
  clearTimeout(highlightTimer);
  for (const p of $$('.emphasis')) p.classList.remove('emphasis');
  const line = place.closest('[data-row-parts],.block') || place;
  if (line.matches('[data-row-parts],.block')) line.classList.add('emphasis');
  jumpTo(mark || place.closest('library-diagram') || place);
  highlightTimer = setTimeout(() => line.classList.remove('emphasis'), 4500);
}
function jumpTo(node) {
  const dest = node.getBoundingClientRect().top - reader.getBoundingClientRect().top + reader.scrollTop;
  reader.scrollTop = dest - reader.clientHeight * 0.27;
}
function updateQuote(i) {
  $$('.quote-line').forEach((x, index) => x.classList.toggle('selected', index === i));
  $$('mark[data-cite]').forEach((x) => x.classList.toggle('chosen', Number(x.dataset.cite) === i));
}
function renderReader() {
  if (!current) return;
  const d = current.card;
  if (!d.assets.length) tab = 'text';
  if (tab === 'shot' && !d.assets.some((a) => a.kind === 'shot')) tab = 'text';
  tabBar();
  reader.innerHTML = tab === 'text' ? original(current) : tab === 'shot' ? screenshots(d) : gallery(d);
  if (ownerCollection && tab === 'text')
    reader.querySelector('h1')?.insertAdjacentHTML('afterend', ownerCollection.itemActions(d));
  scrollProgress();
}
function route(url = location) {
  const [, id, t, p] =
    url.hash.split('?')[0].match(/^#(?:read\/)?([0-9a-f]{20})(?:\/(assets|shot|text))?(?:\/(\d+))?$/) || [];
  return { id, view: t || 'text', part: p ? Number(p) : 0 };
}
function record(id, view, part, replace = false) {
  const hash = '#' + id + (view === 'text' && !part ? '' : '/' + view) + (part ? '/' + part : '');
  const query = !wikiPanel.hidden && wikiPath ? '?wiki=' + encodeURIComponent(wikiPath) : '';
  const url = panel
    ? location.pathname + location.search + '#read/' + hash.slice(1) + query
    : '/' + query + hash;
  if (url !== location.pathname + location.search + location.hash)
    history[replace || panel ? 'replaceState' : 'pushState'](panel ? history.state : null, '', url);
  panel?.dispatchEvent(new Event('reader-change'));
  if (!wikiPanel.hidden) {
    for (const link of wikiPanel.querySelectorAll('a[data-wiki-topic]')) {
      if (panel)
        link.setAttribute(
          'href',
          '#read/' + hash.slice(1) + '?wiki=' + encodeURIComponent(link.dataset.wikiTopic),
        );
      else link.hash = hash;
    }
  }
}
async function go(id, view = 'text', opts = {}) {
  const target = docs.find((d) => d.id === id);
  if (!target) return;
  const seq = ++loadId;
  popClose();
  openDrawer();
  closeFind();
  if (current) remembered.set(current.card.id + '/' + tab, reader.scrollTop);
  if (!sorted().some((d) => d.id === id)) {
    topic = '';
    filter = 'all';
  }
  const changed = current?.card.id !== id || opts.reload;
  const needsRender = changed || view !== tab;
  selected = id;
  renderShelf();
  reader.removeAttribute('aria-busy');
  if (changed) {
    reader.setAttribute('aria-busy', 'true');
    try {
      const data = await get('/api/items/' + id);
      if (seq !== loadId) return;
      current = data;
      renderNotes(data.card);
    } catch {
      if (seq !== loadId) return;
      current = null;
      resetPanels();
      $('#reader-bar').textContent = '';
      reader.innerHTML = `<div class="empty">${tr('未能读取这份资料。')}<button class="subbtn" data-action="refresh">${tr('刷新资料库')}</button></div>`;
      return;
    } finally {
      if (seq === loadId) reader.removeAttribute('aria-busy');
    }
  }
  if (seq !== loadId || !current) return;
  tab = view;
  document.title = target.label + ' · Agentic Personal Library';
  if (needsRender) renderReader();
  const anchor = opts.part || 0;
  const quote = opts.quote ?? (anchor ? current.card.citations.findIndex((c) => c.part === anchor) : -1);
  updateQuote(quote);
  if (opts.wiki !== undefined) switchPanel(opts.wiki !== null, opts.wiki);
  record(id, tab, anchor, opts.replace);
  if (anchor) hit('', anchor, quote >= 0 ? quote : null);
  else if (needsRender || opts.restore) reader.scrollTop = remembered.get(id + '/' + tab) ?? 0;
  scrollProgress();
}
async function refresh(user = false) {
  const seq = ++refreshId;
  const btn = $('[data-action="refresh"]');
  btn.classList.add('busy');
  try {
    const [list, wiki] = await Promise.all([get('/api/library'), get('/api/wiki').catch(() => null)]);
    if (seq !== refreshId) return;
    docs = list;
    loadWiki(wiki);
    if (!wiki) alertUser(tr('主题加载失败，请刷新重试'));
    $('#mode').classList.remove('offline');
    $('#mode').innerHTML = ownerReview ? `<i></i>${tr('本机资料库')}` : `<i></i>${tr('本地只读')}`;
    if (!sorted().length) {
      filter = 'all';
      topic = '';
    }
    if (!docs.length) {
      clearReader(`<div class="empty">${tr('尚无可检视的资料')}</div>`);
      renderShelf();
      return;
    }
    const dest = route();
    let path = new URLSearchParams(panel ? location.hash.split('?')[1] || '' : location.search).get('wiki');
    if (location.pathname === '/wiki') {
      path = '';
      try {
        path = decodeURIComponent(location.hash.slice(1));
      } catch {}
    }
    const doc =
      docs.find((d) => d.id === (dest.id || wikiSource(path))) ||
      (path !== null && docs.find((d) => d.status !== 'personal'));
    await go(doc?.id || docs[0].id, doc ? dest.view : 'text', {
      replace: true,
      reload: true,
      wiki: path,
      part: doc ? dest.part : 0,
    });
    if (!user && path !== null && drawerNotes()) openWiki(path);
    if (user && wiki) alertUser(`${tr('已刷新，共')} ` + docs.length + ` ${unit('份资料', docs.length)}`);
  } catch (err) {
    console.error(err);
    $('#mode').innerHTML = `<i></i>${tr('连接中断')}`;
    $('#mode').classList.add('offline');
    alertUser(tr('无法连接资料库，请检查本机服务后刷新'));
  } finally {
    btn.classList.remove('busy');
  }
}

function openSearch(term = '') {
  openDrawer();
  popClose();
  if (!finder.open) finder.showModal();
  $('#query').value = term;
  $('#query').focus();
  $('#query').select();
  searchGlobal();
}
finder.addEventListener('close', () => {
  searchRequest++;
  clearTimeout(searchDelay);
});
const folded = (s) => s.toLowerCase();
function snippet(text, term, width = 84) {
  if (!term) return esc(text.slice(0, width));
  const at = folded(text).indexOf(folded(term));
  if (at < 0) return esc(text.slice(0, width)) + (text.length > width ? '…' : '');
  const before = Math.max(0, at - 28),
    after = at + term.length;
  return (
    (before ? '…' : '') +
    esc(text.slice(before, at)) +
    '<mark>' +
    esc(text.slice(at, after)) +
    '</mark>' +
    esc(text.slice(after, after + width)) +
    (text.length > after + width ? '…' : '')
  );
}
async function searchGlobal() {
  const seq = ++searchRequest;
  const term = $('#query').value.trim(),
    box = $('#results');
  let rows = [];
  if (term) {
    try {
      rows = await get('/api/find?q=' + encodeURIComponent(term));
    } catch {
      if (seq === searchRequest) box.textContent = tr('查找失败，请刷新后重试');
      return;
    }
    if (seq !== searchRequest) return;
  }
  searchHits = [];
  searchIndex = 0;
  const passages = Map.groupBy(rows, (r) => r.id);
  const first = new Map([...passages.keys()].map((id, rank) => [id, { rank }]));
  const { match, compare } = readingQuery(term, first);
  for (const d of docs) {
    if (term && d.superseded && !passages.has(d.id)) continue;
    const direct = [
      d.title,
      d.label,
      d.author,
      d.handle,
      d.brief,
      d.summary,
      d.practice?.lesson,
      d.practice?.action,
      d.note,
      ...d.topics,
      ...d.tags,
    ].find(match);
    const matches = passages.get(d.id) || [];
    if (!direct && !matches.length && term) continue;
    if (!term || !matches.length) {
      searchHits.push({
        d,
        part: 0,
        text: term ? snippet(direct, term) : esc(author(d) + ' · ' + day(d.published, true)),
      });
    } else
      for (const r of matches.slice(0, 4)) searchHits.push({ d, part: r.n, text: snippet(r.text, term) });
  }
  if (term) {
    searchHits.sort((a, b) => compare(a.d, b.d));
    for (const { path, text } of searchWiki(match))
      searchHits.push({ path, text: snippet(text.replaceAll('[[', '').replaceAll(']]', ''), term) });
  }
  box.innerHTML = searchHits.length
    ? '<div class="search-title">' +
      (term ? tr('匹配资料、片段与主题') : tr('全部资料')) +
      '</div>' +
      searchHits
        .map(
          (
            { d, part, text, path },
            n,
          ) => `<button class="search-result ${!n ? 'chosen' : ''}" data-action="result" data-index="${n}">${path ? icon('stack', 17) : thumbnail(d)}
    <span><strong>${path ? 'Wiki · ' + esc(path) : esc(d.label)}</strong><small>${d?.status === 'personal' ? `${tr('特殊标记')} · ` : ''}${part ? `${tr('原文 · 第 {0} 段', part)}　` : ''}${text}</small></span>${icon('jump', 17)}</button>`,
        )
        .join('')
    : `<div class="empty">${tr('没有找到匹配的资料')}</div>`;
  box.scrollTop = 0;
}
$('#query').addEventListener('input', () => {
  clearTimeout(searchDelay);
  searchRequest++;
  searchHits = [];
  searchDelay = setTimeout(searchGlobal, 110);
});
async function useResult(index) {
  const item = searchHits[index];
  if (!item) return;
  const query = $('#query').value.trim();
  finder.close();
  if (item.path) return openWiki(item.path);
  await go(item.d.id, 'text', { part: item.part });
  if (item.part && current?.card.id === item.d.id) {
    const p = surface.getElementById('p-' + item.part);
    openFind(query, p?.closest('.block'));
  }
}
$('#query').addEventListener('keydown', async (e) => {
  if (e.isComposing) return;
  if (e.key === 'Enter') {
    e.preventDefault();
    if (!searchHits.length) {
      clearTimeout(searchDelay);
      await searchGlobal();
    }
    if (finder.open) useResult(searchIndex);
  }
  if (['ArrowDown', 'ArrowUp'].includes(e.key) && searchHits.length) {
    e.preventDefault();
    searchIndex = (searchIndex + (e.key === 'ArrowUp' ? -1 : 1) + searchHits.length) % searchHits.length;
    const hits = $$('.search-result');
    hits.forEach((h, i) => h.classList.toggle('chosen', i === searchIndex));
    hits[searchIndex]?.scrollIntoView({ block: 'nearest' });
  }
});
function clearHighlights() {
  window.CSS?.highlights?.delete('matches');
  window.CSS?.highlights?.delete('current');
  $$('.find-hit').forEach((e) => e.classList.remove('find-hit'));
}
function closeFind() {
  if ($('#find').hidden) return;
  $('#find').hidden = true;
  $('#find').textContent = '';
  found = [];
  clearHighlights();
}
function openFind(q = '', preferred = null) {
  if (!current) return;
  if (tab !== 'text') {
    tab = 'text';
    renderReader();
    record(selected, tab, 0);
  }
  const panel = $('#find');
  if (panel.hidden) {
    panel.hidden = false;
    panel.innerHTML = `${icon('search', 16)}<input id="needle" placeholder="${tr('在原文中查找')}" aria-label="${tr('查找原文')}" maxlength="120" autocomplete="off" spellcheck="false"><small id="found">0 / 0</small>${control('prev', 'prev-match', tr('上一处')) + control('next', 'next-match', tr('下一处')) + control('close', 'close-find', tr('关闭查找'))}`;
    $('#needle').oninput = () => findLocal();
    $('#needle').onkeydown = (e) => {
      if (!e.isComposing && e.key === 'Enter') {
        e.preventDefault();
        selectMatch(foundAt + (e.shiftKey ? -1 : 1));
      }
    };
  }
  const input = $('#needle');
  if (q) input.value = q;
  input.focus();
  input.select();
  findLocal(preferred);
}
function findLocal(preferred) {
  const term = folded($('#needle').value.trim());
  clearHighlights();
  found = [];
  foundAt = 0;
  if (term) {
    for (const block of $$('.prose .block')) {
      const text = folded(block.textContent);
      let pos = text.indexOf(term);
      if (pos < 0) continue;
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      const nodes = [];
      let begin = 0;
      while (walker.nextNode()) {
        const node = walker.currentNode,
          end = begin + node.length;
        nodes.push({ node, begin, end });
        begin = end;
      }
      while (pos >= 0 && found.length < 4000) {
        const end = pos + term.length,
          startNode = nodes.find((x) => x.end > pos),
          endNode = nodes.find((x) => x.end >= end);
        if (!startNode || !endNode) break;
        const range = document.createRange();
        range.setStart(startNode.node, pos - startNode.begin);
        range.setEnd(endNode.node, end - endNode.begin);
        found.push({ block, range });
        pos = text.indexOf(term, end);
      }
      if (found.length >= 4000) break;
    }
    if (window.CSS?.highlights && window.Highlight)
      CSS.highlights.set('matches', new Highlight(...found.map((x) => x.range)));
  }
  selectMatch(
    Math.max(
      0,
      found.findIndex((h) => h.block === preferred),
    ),
  );
}
function selectMatch(idx) {
  foundAt = found.length ? (idx + found.length) % found.length : 0;
  $('#found').textContent =
    (found.length ? foundAt + 1 : 0) + ' / ' + found.length + (found.length >= 4000 ? '+' : '');
  if (!found.length) return;
  const m = found[foundAt];
  if (window.CSS?.highlights && window.Highlight) CSS.highlights.set('current', new Highlight(m.range));
  else {
    $('.find-hit')?.classList.remove('find-hit');
    m.block.classList.add('find-hit');
  }
  m.range.startContainer.parentElement?.closest('library-diagram')?.source();
  jumpTo(m.range);
}

function showAsset(index) {
  const d = current.card,
    n = d.assets.length;
  if (!n) return;
  viewIndex = (index + n) % n;
  reader.querySelectorAll('video').forEach((v) => v.pause());
  viewer.innerHTML = lightbox(d, d.assets[viewIndex], viewIndex);
  if (!viewer.open) viewer.showModal();
}
viewer.addEventListener('close', () => {
  viewer.textContent = '';
});
function outline(btn) {
  const chapters = current.blocks
    .map((b, i) => ({ b, i }))
    .filter(({ b }) => ['header-one', 'header-two'].includes(b.kind));
  const list = chapters.length
    ? chapters
    : current.blocks.map((b, i) => ({ b, i })).filter(({ b, i }) => b.text && i % 10 === 0);
  popOpen(
    btn,
    'outline',
    `<h4>${tr('文章目录')}</h4><button class="menu-line" data-action="top">${tr('回到开头')}</button>` +
      list
        .map(
          ({ b, i }) =>
            `<button class="chapter" data-action="chapter" data-value="${i}">${esc(b.text.replace(/^#+ /, '').slice(0, 90))}</button>`,
        )
        .join(''),
  );
}
function typeMenu(btn) {
  popOpen(
    btn,
    'type',
    `<h4>${tr('阅读设置')}</h4>
  <div class="type-row">${tr('字号')}<span>${control('minus', 'smaller', tr('减小字号'))}<b>${fontSize}</b>${control('plus', 'larger', tr('增大字号'))}</span></div>
  <div class="choice"><button class="serif" data-action="font" data-value="serif" aria-pressed="${font === 'serif'}">${tr('衬线')}</button><button data-action="font" data-value="sans" aria-pressed="${font === 'sans'}">${tr('无衬线')}</button></div>
  <button class="subbtn" data-action="reset-type">${tr('恢复默认')}</button>`,
  );
}
function statusDetails(btn) {
  const d = current.card;
  const msg =
    d.status === 'pending'
      ? tr('原文已入库，可直接检索。整理稿须由你确认才能进入已审区。收藏不代表认同。')
      : d.status === 'source'
        ? tr('原文可直接检索，整理稿未采纳。')
        : tr('原文和已审摘录可以检索。收录不代表认同。');
  popOpen(
    btn,
    'review',
    `<h4>${statuses[d.reviewState ?? d.status]}</h4><p>${msg}</p>
    ${ownerReview ? ownerReview.reviewButtons(d) : d.status === 'pending' ? `<p>${tr('在项目目录的终端审阅，工作台仅供阅读。')}</p><button class="subbtn" data-action="copy-review">` + icon('copy', 15) + `${tr('复制这篇的审阅命令')}</button>` : ''}`,
  );
}
function clearReader(message) {
  loadId++;
  if (current) remembered.set(current.card.id + '/' + tab, reader.scrollTop);
  selected = '';
  current = null;
  closeFind();
  popClose();
  reader.removeAttribute('aria-busy');
  reader.innerHTML = message;
  resetPanels();
  $('#reader-bar').textContent = '';
  document.title = tr('Agentic Personal Library · 阅读工作台');
  if (focus) readerMode(false);
  if (!panel) history.replaceState(null, '', location.pathname);
  scrollProgress();
}
async function applyFilter() {
  const list = sorted();
  renderShelf();
  if (!list.length) {
    clearReader(
      `<div class="empty">${tr('该筛选下没有资料')}<button class="subbtn" data-action="clear-all">${tr('查看全部')}</button></div>`,
    );
  } else if (!list.some((d) => d.id === selected)) await go(list[0].id);
  shelf.scrollTop = 0;
}

surface.addEventListener('click', async (e) => {
  if (e.target.closest('.brand a')) {
    e.preventDefault();
    if (panel) return panel.dispatchEvent(new Event('return'));
    filter = 'all';
    topic = '';
    renderShelf();
    openDrawer(innerWidth <= 800 ? 'left' : '');
    return;
  }
  const link = e.target.closest('#wiki a[data-wiki-topic], #wiki a[data-source]');
  if (link) {
    e.preventDefault();
    const url = new URL(link.getAttribute('href'), location.href);
    const path = (panel ? new URLSearchParams(url.hash.split('?')[1]) : url.searchParams).get('wiki');
    if (link.hasAttribute('data-source')) {
      const { id, part } = route(url);
      if (id === selected) await go(id, 'text', { part });
      else await go(id, 'text', { part, wiki: path });
    } else openWiki(path);
    return;
  }
  const btn = e.target.closest('[data-action]'),
    action = btn?.dataset.action;
  if (!btn) {
    if (!pop.contains(e.target)) popClose();
    if (e.target === finder) finder.close();
    if (e.target.matches('.light-stage')) viewer.close();
    const cited = e.target.closest('mark[data-cite]');
    if (cited && !e.target.closest('a')) {
      const index = Number(cited.dataset.cite);
      openStudy();
      updateQuote(index);
      if (focus) {
        readerMode(false);
        jumpTo(cited);
      }
      if (drawerNotes()) openDrawer('right');
      $('.quote-line.selected')?.scrollIntoView({ block: 'nearest' });
    }
    return;
  }
  if (
    !['filter', 'sort', 'outline', 'type', 'review', 'font', 'larger', 'smaller', 'reset-type'].includes(
      action,
    )
  )
    popClose();
  const val = btn.dataset.value,
    t = btn.dataset.topic;
  switch (action) {
    case 'wiki':
      openWiki(t);
      break;
    case 'study':
      openStudy();
      break;
    case 'practice':
      await go(selected, 'text', { part: current.card.practice.part });
      break;
    case 'left':
    case 'right':
      if (action === 'right' && !current) alertUser(tr('请先选择资料'));
      else openDrawer(action);
      break;
    case 'dismiss':
      openDrawer();
      break;
    case 'refresh':
      await refresh(true);
      break;
    case 'filter':
      popOpen(
        btn,
        'filter',
        menu(
          [
            ['all', tr('全部资料')],
            ['pending', tr('待审阅')],
            ['kept', tr('已收录')],
            ...(docs.some((d) => d.status === 'personal') ? [['personal', tr('特殊标记')]] : []),
          ],
          filter,
          'set-filter',
        ),
        'left',
      );
      break;
    case 'set-filter':
      filter = val;
      topic = '';
      applyFilter();
      break;
    case 'sort':
      popOpen(
        btn,
        'sort',
        menu(
          [
            ['latest', tr('发表时间从新到旧')],
            ['oldest', tr('发表时间从旧到新')],
            ['created', tr('最近导入')],
            ['title', tr('按标题排序')],
          ],
          sort,
          'set-sort',
        ),
      );
      break;
    case 'set-sort':
      sort = val;
      renderShelf();
      break;
    case 'topic': {
      topic = topic === t ? '' : t;
      if (topic) opened.add(topic.split('/')[0]);
      await applyFilter();
      if (topic === t && current) openWiki(t);
      break;
    }
    case 'clear-topic':
      topic = '';
      applyFilter();
      break;
    case 'clear-all':
      topic = '';
      filter = 'all';
      applyFilter();
      break;
    case 'branch':
      if (opened.has(t)) opened.delete(t);
      else opened.add(t);
      renderShelf();
      break;
    case 'toggle-topics':
      showAllTopics = !showAllTopics;
      renderShelf();
      break;
    case 'doc':
      await go(btn.dataset.id, 'text', { wiki: wikiPanel.hidden ? null : topic });
      break;
    case 'tab':
      await go(selected, btn.dataset.tab);
      break;
    case 'global':
      openSearch();
      break;
    case 'tag':
      openSearch(btn.dataset.term);
      break;
    case 'close-global':
      finder.close();
      break;
    case 'result':
      await useResult(Number(btn.dataset.index));
      break;
    case 'view':
      showAsset(current.card.assets.findIndex((a) => a.n === Number(btn.dataset.num)));
      break;
    case 'next-asset':
      showAsset(viewIndex + 1);
      break;
    case 'prev-asset':
      showAsset(viewIndex - 1);
      break;
    case 'close-view':
      viewer.close();
      break;
    case 'zoom':
      $('.light-stage')?.classList.toggle('actual');
      break;
    case 'outline':
      outline(btn);
      break;
    case 'chapter':
      closeFind();
      updateQuote(-1);
      hit('block-' + val);
      break;
    case 'top':
      reader.scrollTop = 0;
      updateQuote(-1);
      record(selected, tab, 0, true);
      break;
    case 'find':
      if ($('#find').hidden) openFind();
      else closeFind();
      break;
    case 'close-find':
      closeFind();
      break;
    case 'next-match':
      selectMatch(foundAt + 1);
      break;
    case 'prev-match':
      selectMatch(foundAt - 1);
      break;
    case 'focus':
      readerMode(!focus);
      break;
    case 'type':
      typeMenu(btn);
      break;
    case 'larger':
    case 'smaller':
    case 'reset-type':
    case 'font': {
      if (action === 'font') font = val;
      if (action === 'larger') fontSize = Math.min(25, fontSize + 1);
      if (action === 'smaller') fontSize = Math.max(16, fontSize - 1);
      if (action === 'reset-type') {
        font = 'sans';
        fontSize = 18;
      }
      setting('size', String(fontSize));
      setting('font', font);
      typography();
      popClose();
      typeMenu($('[data-action="type"]'));
      break;
    }
    case 'review':
      statusDetails(btn);
      break;
    case 'copy-review': {
      try {
        await navigator.clipboard.writeText('./library review ' + selected);
        alertUser(tr('已复制审阅命令'));
      } catch {
        alertUser('./library review ' + selected);
      }
      break;
    }
    case 'summary': {
      summaryOpen = !summaryOpen;
      $('#summary').hidden = !summaryOpen;
      btn.setAttribute('aria-expanded', String(summaryOpen));
      btn.innerHTML = (summaryOpen ? tr('收起摘要') : tr('展开摘要')) + icon('down', 14);
      break;
    }
    case 'cite': {
      const index = Number(btn.dataset.index);
      await go(selected, 'text', { part: current.card.citations[index].part, quote: index });
      break;
    }
  }
});
surface.addEventListener('keydown', (e) => {
  if (e.isComposing) return;
  if (panel) e.stopPropagation();
  if (viewer.open) {
    if (e.target.tagName !== 'VIDEO' && ['ArrowLeft', 'ArrowRight'].includes(e.key))
      showAsset(viewIndex + (e.key === 'ArrowRight' ? 1 : -1));
    return;
  }
  if (finder.open) return;
  if (e.key === 'Escape') {
    if (!pop.hidden) popClose();
    else if (drawer) openDrawer();
    else if (!$('#find').hidden) closeFind();
    else if (focus) readerMode(false);
    else if (panel) panel.dispatchEvent(new Event('return'));
    return;
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    openSearch();
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f' && current) {
    e.preventDefault();
    popClose();
    openFind();
  }
  if (e.key === '/' && !e.metaKey && !e.ctrlKey && !['INPUT', 'TEXTAREA'].includes(e.target.tagName)) {
    e.preventDefault();
    openSearch();
  }
});
if (!panel)
  window.addEventListener('popstate', () => {
    const r = route();
    if (r.id)
      go(r.id, r.view, {
        part: r.part,
        replace: true,
        restore: true,
        wiki: new URLSearchParams(location.search).get('wiki'),
      });
  });
window.addEventListener('resize', () => {
  popClose();
  openDrawer();
});
openDrawer();
const ownerReview = root.dataset.readerBase ? await import('./decisions.js') : null;
const ownerCollection = ownerReview ? await import('./collection.js') : null;
if (panel) {
  let compactNotes = drawerNotes();
  new ResizeObserver(() => {
    if (panel.hidden || compactNotes === drawerNotes()) return;
    compactNotes = drawerNotes();
    popClose();
    if (drawer !== 'left') openDrawer();
  }).observe(panel);
  const back = $('.brand a');
  back.setAttribute('href', '#library');
  back.innerHTML = icon('prev', 16) + `<span>${tr('返回')}</span>`;
  const theme = $('#reader-theme');
  const syncTheme = () => {
    const outer = document.getElementById('theme');
    root.dataset.theme = document.documentElement.dataset.theme;
    theme.innerHTML = outer.innerHTML;
    theme.title = outer.title;
    theme.setAttribute('aria-label', outer.title);
  };
  syncTheme();
  theme.onclick = () => document.getElementById('theme').click();
  new MutationObserver(syncTheme).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });
} else {
  const { installLinks } = await import('./links.js');
  installLinks(
    () => docs,
    (id, part) => go(id, 'text', { part }),
  );
  refresh();
}

export async function showReader(id, view, part, path, caption, catalogue, context) {
  const req = ++refreshId;
  const info = await get('/api/wiki').catch(() => null);
  if (req !== refreshId || panel.hidden) return;
  docs = catalogue;
  loadWiki(info, context);
  const back = $('.brand a');
  back.title = caption;
  $('.brand a span').textContent = caption;
  $('#mode').innerHTML = `<i></i>${tr('本机资料库')}`;
  if (!docs.some((d) => d.id === id)) return panel.dispatchEvent(new Event('return'));
  await go(id, view, { part, replace: true, reload: true, wiki: path });
  if (req !== refreshId || panel.hidden) return;
  reader.focus({ preventScroll: true });
  if (path !== null && drawerNotes()) openWiki(path);
}
export function leaveReader() {
  loadId++;
  refreshId++;
  searchRequest++;
  clearTimeout(searchDelay);
  popClose();
  closeFind();
  openDrawer();
  if (viewer.open) viewer.close();
  if (finder.open) finder.close();
  if (current) remembered.set(current.card.id + '/' + tab, reader.scrollTop);
  current = null;
  selected = '';
  reader.replaceChildren();
  resetPanels();
  readerMode(false);
}
