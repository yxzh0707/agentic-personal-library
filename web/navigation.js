// A pixel offset alone loses the reader's place when lines reflow. Keep
// the visible paragraph/row in view across a local split-pane layout change.
export function keepReadingPlace(change) {
  const reader = document.getElementById('read-panel');
  const panes = reader.hidden
    ? document.querySelectorAll(
        '.feed-scroll, #entries, .panel-body, .atlas-scroll, .branch-body, .atlas-index, #main.tools, .exp-detail, .exp-tree, .strategy-index',
      )
    : reader.shadowRoot.querySelectorAll('.scroll-area');
  const restore = [];
  for (const pane of panes) {
    if (!pane.scrollTop || !pane.clientHeight) continue;
    const box = pane.getBoundingClientRect();
    const x = box.left + box.width * 0.4;
    const y = box.top + Math.min(64, box.height / 4);
    for (const dy of [0, 20, 42, 64, 90, 120, -18]) {
      const el = pane.getRootNode().elementFromPoint(x, y + dy);
      const anchor = el?.closest(
        'p, li, tr, h1, h2, h3, .part, .glance-doc, .entry, .branch-doc, .tree-row, .study-entry, .quote-line, .doc, .exp-row, .feed-post',
      );
      if (!anchor || !pane.contains(anchor)) continue;
      const top = anchor.getBoundingClientRect().top;
      restore.push(() => {
        if (anchor.getClientRects().length) pane.scrollTop += anchor.getBoundingClientRect().top - top;
      });
      break;
    }
  }
  change();
  for (const apply of restore) apply();
}

// Browser history gets only an opaque key. Queries, scroll positions and UI
// selections never go into a URL, localStorage, or a cross-tab cache.
export function visits(main, capture) {
  const views = new Map();
  let key,
    listKey,
    previous = 0;
  const nextKey = () => `${performance.timeOrigin}/${++previous}`;
  // Attach the visit in the same write. WebKit rate-limits History changes.
  // Keep the outgoing key live until its scroll/selection has been captured.
  function push(url, state) {
    history.pushState({ ...state, visit: nextKey() }, '', url);
  }
  const find = (s) => main.querySelector(s);
  function remember() {
    if (!key || !main.dataset.ready) return;
    views.set(key, {
      ...capture(),
      scroll: main.scrollTop,
      research: find('.exp-detail')?.scrollTop,
      tree: find('.exp-tree,.strategy-index')?.scrollTop,
      list: find('#entries')?.scrollTop,
      preview: find('.panel-body')?.scrollTop,
      study: find('[data-filter-study]')?.value,
      mobileDetail: main.classList.contains('detail-open'),
    });
    if (views.size > 32) views.delete(views.keys().next().value);
  }
  function arrive() {
    listKey = history.state?.list;
    const existing = history.state?.visit;
    key = existing || nextKey();
    if (!existing) history.replaceState({ ...history.state, visit: key }, '');
    return views.get(key);
  }
  // A narrow shelf hides the list. Give that transition its own Back step,
  // keeping the document and search terms out of the address bar.
  function enterPreview() {
    if (!key || listKey) return;
    remember();
    push(location.href, { list: key });
    arrive();
  }
  function previewTransition() {
    if (listKey && listKey === history.state?.visit) return 'list';
    if (key && key === history.state?.list) return 'detail';
  }
  function restore(saved) {
    if (!saved || views.get(key) !== saved) return;
    const field = find('[data-filter-study]');
    if (field && saved.study) {
      field.value = saved.study;
      field.dispatchEvent(new Event('input'));
    }
    if (saved.list !== undefined && find('#entries')) find('#entries').scrollTop = saved.list;
    if (saved.preview !== undefined && find('.panel-body')) find('.panel-body').scrollTop = saved.preview;
    if (saved.research !== undefined && find('.exp-detail')) find('.exp-detail').scrollTop = saved.research;
    if (saved.tree !== undefined && find('.exp-tree,.strategy-index'))
      find('.exp-tree,.strategy-index').scrollTop = saved.tree;
    main.scrollTop = saved.scroll;
  }
  return { remember, push, arrive, restore, enterPreview, previewTransition };
}

export function wikiAddress(area, state) {
  const base = '#wiki/' + encodeURIComponent(area);
  if (state.mode === 'list') return base + '?view=list';
  if (state.mode === 'branch') return base;
  if (state.useGraph)
    return (
      base +
      (state.wikiAxis === 'folder'
        ? '?view=folders'
        : state.wikiAxis === 'subject'
          ? '?view=subjects'
          : '?view=uses')
    );
  if (state.cluster) return base + '?view=graph';
  return base + '?view=all';
}

export function parseWiki(hash) {
  if (hash.startsWith('wiki?project=')) {
    const project = new URLSearchParams(hash.slice(5)).get('project');
    if (/^[\p{L}\p{N}][\p{L}\p{N}._-]{0,63}$/u.test(project || ''))
      return { name: '/' + project, project, view: 'project', source: '', part: 0, suffix: '' };
    return { name: '' };
  }
  const [raw, params] = hash.slice(5).split('?');
  let name;
  try {
    name = decodeURIComponent(raw);
  } catch {
    name = '';
  }
  const query = new URLSearchParams(params);
  const id = query.get('source');
  const source = id && /^[a-f0-9]{20}$/.test(id) ? id : '';
  const part = /^[1-9]\d{0,4}$/.test(query.get('part')) ? Number(query.get('part')) : 0;
  const view = query.get('view');
  const suffix = source
    ? '?source=' + source + (part ? '&part=' + part : '')
    : ['list', 'all', 'graph', 'uses', 'folders', 'subjects'].includes(view)
      ? '?view=' + view
      : '';
  return { name, source, part, view, suffix };
}
