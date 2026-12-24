import { tr } from './i18n.js';
import { $, $$, api, post, esc, icon, empty, toast, spin } from './ui.js';

const names = {
  source: tr('原始资料'),
  personal: tr('个人阅读'),
  experience: tr('经验'),
  experiment: tr('实验'),
  strategy: tr('策略'),
};
const symbols = {
  source: 'file',
  personal: 'book',
  experience: 'idea',
  experiment: 'flask',
  strategy: 'target',
};
const key = (r) => JSON.stringify([r.type, r.project || '', r.id]);
const kind = (r) => r.type || (r.refs ? 'experience' : r.status === 'personal' ? 'personal' : 'source');
let marked = new Set();
let currentList;
export function setBookmarks(rows = []) {
  currentList = undefined;
  marked = new Set(rows.map(key));
}
function favorite(r) {
  const id = key(r),
    active = marked.has(id);
  const label = active ? tr('取消收藏') : tr('收藏');
  return `<button type="button" class="keep-btn" aria-pressed="${active}" title="${label}" aria-label="${label}" data-save="${esc(id)}">${icon('bookmark', 16)}<span>${active ? tr('已收藏') : tr('收藏')}</span></button>`;
}
// The original review ticket remains the only way to withdraw and restore an
// indexed document or an experience. Never store a second, UI-only deletion.
function manage(row, restore = false) {
  const { type, id, project, revision, token } = row;
  const status = type === 'experiment' ? row.review || row.status : row.status;
  const action = restore
    ? 'restore'
    : ['source', 'experience'].includes(type)
      ? status === 'pending'
        ? 'discard'
        : 'withdraw'
      : 'trash';
  const label = restore ? tr('恢复') : tr('删除');
  return `<span class="manage-item" data-review-type="${esc(type)}" data-review-id="${esc(id)}" data-review-status="${esc(status)}" data-review-rev="${revision ?? ''}" ${project ? `data-review-project="${esc(project)}" data-review-token="${esc(token)}"` : ''}>
    <button type="button" class="${restore ? 'restore-btn' : 'remove-btn'}" data-decision="${action}" data-manage="${restore ? 'restore' : 'trash'}" title="${label}" aria-label="${label}">${icon(restore ? 'restore' : 'trash', 16)}<span>${label}</span></button></span>`;
}
export function itemActions(row, type = kind(row)) {
  const r = { ...row, type };
  return `<div class="item-actions">${favorite(r)}${manage(r)}</div>`;
}

export function installBookmarks(onChange) {
  const channel = 'BroadcastChannel' in window ? new BroadcastChannel('personal-library:bookmarks') : null;
  const waiting = new Set();
  const set = (r, saved) => {
    currentList = undefined;
    const id = key(r);
    if (saved) marked.add(id);
    else marked.delete(id);
    for (const root of [document, $('#read-panel')?.shadowRoot]) {
      if (!root) continue;
      for (const b of $$('[data-save]', root)) {
        if (b.dataset.save !== id) continue;
        const focused = root.activeElement === b;
        const tmp = document.createElement('template');
        tmp.innerHTML = favorite(r);
        const next = tmp.content.firstElementChild;
        b.replaceWith(next);
        if (focused) next.focus({ preventScroll: true });
      }
    }
    onChange();
  };
  if (channel)
    channel.onmessage = async () => {
      try {
        const { saved } = await api('workbench');
        const next = new Set(saved.map(key));
        for (const id of new Set([...marked, ...next])) {
          if (next.has(id) === marked.has(id)) continue;
          const [type, project, item] = JSON.parse(id);
          set({ type, project, id: item }, next.has(id));
        }
      } catch {}
    };
  document.addEventListener('click', async (event) => {
    const b = event.composedPath()[0]?.closest?.('[data-save]');
    if (!b || !event.isTrusted || waiting.has(b.dataset.save)) return;
    const ref = b.dataset.save;
    const [type, project, id] = JSON.parse(ref);
    waiting.add(ref);
    b.setAttribute('aria-busy', 'true');
    try {
      const r = await post('bookmark', { type, project, id, saved: !marked.has(ref) });
      set(r, r.saved);
      channel?.postMessage('refresh');
      toast(r.saved ? tr('已加入收藏') : tr('已取消收藏'));
    } catch (e) {
      toast(e.message);
    } finally {
      waiting.delete(ref);
      b.removeAttribute('aria-busy');
    }
  });
}

let lastSection = '',
  activeType = '';
export async function collection(main, page, docs, lessons, parked, query, openLesson) {
  const trash = page === 'trash';
  if (page !== lastSection) {
    activeType = '';
    lastSection = page;
  }
  // Filter locally while typing. A navigation, refresh, review or bookmark
  // operation invalidates the snapshot, including all review tokens.
  if (!currentList || !main.querySelector('.collection-page') || currentList.page !== page) {
    const waiting = document.createElement('div');
    waiting.className = 'empty';
    waiting.innerHTML = spin();
    main.replaceChildren(waiting);
    const data = await api('collections');
    if (!waiting.isConnected) return;
    setBookmarks(data.saved);
    currentList = { page, ...data };
  }
  const { saved, rows } = currentList;
  const known = new Map();
  const add = (r) => known.set(key(r), r);
  for (const d of [...docs, ...lessons]) add({ ...d, type: kind(d), title: d.label || d.title });
  for (const row of rows) if (row.status !== 'trashed') add(row);
  const items = trash
    ? [...rows.filter((r) => r.status === 'trashed'), ...parked]
    : saved.map((r) => known.get(key(r))).filter(Boolean);
  const title = trash ? tr('回收站') : tr('我的收藏');
  const types = Object.keys(names).filter((t) => items.some((r) => r.type === t));
  if (!types.includes(activeType)) activeType = '';
  const terms = query.trim().toLowerCase().split(/\s+/);
  const list = items.filter((r) =>
    terms.every((t) =>
      [r.title, r.version, r.projectLabel, r.project, r.topics?.join(' '), names[r.type]]
        .join(' ')
        .toLowerCase()
        .includes(t),
    ),
  );
  const link = (r) =>
    r.type === 'strategy' || r.type === 'experiment'
      ? (r.type === 'strategy' ? '#strategies/' : '#experiments/') +
        encodeURIComponent(r.project) +
        '/' +
        encodeURIComponent(r.id)
      : '#read/' + r.id;
  function row(r) {
    const status = trash
      ? ''
      : r.status === 'approved' && r.effective === false
        ? tr('已暂停')
        : {
            raw: tr('原文已入库'),
            personal: tr('仅本人'),
            pending: tr('待审核'),
            approved: tr('已审核'),
            source: tr('仅原文'),
            candidate: tr('候选'),
            suspended: tr('已暂停'),
            withdrawn: tr('已撤回'),
            replaced: tr('已替换'),
            weakened: tr('已削弱'),
            invalid: tr('已失效'),
          }[r.reviewState || r.status];
    const label = `<strong>${esc(r.title)}</strong><small>${esc([names[r.type], r.topics?.[0] || r.projectLabel || r.project, r.version, status].filter(Boolean).join(' · '))}</small>`;
    return `<article class="collection-entry">
      ${icon(symbols[r.type], 19)}
      ${trash ? `<div>${label}</div>` : r.type === 'experience' ? `<button data-lesson="${esc(r.id)}">${label}</button>` : `<a href="${esc(link(r))}">${label}</a>`}
      ${trash ? manage(r, true) : itemActions(r, r.type)}
    </article>`;
  }
  function render() {
    const result = list.filter((r) => !activeType || r.type === activeType);
    main.innerHTML = `<section class="collection-page"><header><h1>${title} <small>${items.length}</small></h1>
     <a class="quiet" href="#${trash ? 'favorites' : 'trash'}">${icon(trash ? 'bookmark' : 'trash', 16)}${trash ? tr('我的收藏') : tr('回收站')}</a></header>
     <p>${trash ? tr('保留原件和版本记录。恢复后需重新核对，旧审批和授权不会恢复。') : tr('收藏仅方便你回看，不改变审核状态，也不会让助手把内容当作你的观点。')}</p>
     ${types.length > 1 ? `<nav aria-label="${tr('按类型筛选')}">${['', ...types].map((t) => `<button type="button" data-collect-type="${t}" aria-pressed="${activeType === t}">${names[t] || tr('全部')} <small>${list.filter((r) => !t || r.type === t).length}</small></button>`).join('')}</nav>` : ''}
     ${result.length ? result.map(row).join('') : empty(trash ? 'trash' : 'bookmark', query ? tr('没有找到匹配的内容') : trash ? tr('回收站是空的') : tr('还没有收藏'), query ? tr('试试其他标题或关键词。') : trash ? tr('移出的原件、经验、实验和策略会出现在这里。') : tr('在资料、经验、实验或策略的详情里点击收藏，即可在这里集中查看。'), `<a class="secondary" href="#library">${tr('浏览资料库')}</a>`)}
    </section>`;
    for (const b of $$('[data-collect-type]', main))
      b.onclick = () => {
        activeType = b.dataset.collectType;
        render();
        $('[data-collect-type="' + activeType + '"]', main)?.focus({ preventScroll: true });
      };
    for (const b of $$('[data-lesson]', main)) b.onclick = () => openLesson(b.dataset.lesson);
  }
  render();
}
