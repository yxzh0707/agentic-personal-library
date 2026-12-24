import { tr } from './i18n.js';
import { icon, esc } from './icons.js';

// Only local fragments, reader selections and explicit downloads are actionable.
// Keep publisher URLs as evidence. No iframe, third-party request or page switch.
function linkDetails(url, sources, read, caption) {
  const local = sources.find((d) => d.status !== 'personal' && d.href === url.href);
  const win = document.createElement('dialog');
  win.className = 'link-details';
  win.setAttribute('aria-label', tr('来源与链接'));
  win.innerHTML = `<header><strong>${tr('来源与链接')}</strong><button type="button" aria-label="${tr('关闭来源')}" data-dismiss>${icon('close', 18)}</button></header>
   <h3>${esc(local?.title || caption || url.hostname)}</h3>
   <p>${local ? (local.reading ? tr('库内有网页文字副本，可直接阅读。') : local.clipping ? tr('本机有逐段选摘，完整页面保留原网址。') : local.video ? tr('库内可核对视频摘录与关键帧。') : tr('可以在本页查看已保存的正文。')) : tr('外部内容未载入。复制链接后可自行在外部查看。')}</p>
   <label>${esc(url.hostname)}<input aria-label="${tr('来源网址')}" type="text" readonly></label>
   <footer><span role="status"></span>${local ? `<button type="button" data-local>${tr('库内阅读')}</button>` : ''}<button data-copy type="button">${icon('copy', 16)}${tr('复制链接')}</button></footer>`;
  const field = win.querySelector('input');
  field.value = url.href;
  field.onclick = () => field.select();
  win.onclick = async (e) => {
    if (e.target.closest('[data-dismiss]')) win.close();
    if (e.target.closest('[data-local]') && local) {
      win.close();
      read(local.id, 0);
    }
    if (e.target.closest('[data-copy]')) {
      const status = win.querySelector('[role=status]');
      try {
        await navigator.clipboard.writeText(url.href);
        status.textContent = tr('已复制');
      } catch {
        field.focus();
        field.select();
        status.textContent = tr('已选中网址');
      }
    }
  };
  win.onclose = () => win.remove();
  document.body.append(win);
  win.showModal();
}

export function installLinks(catalogue, read, move) {
  const anchor = (e) => e.composedPath().find((node) => node.matches?.('a[href]'));
  document.addEventListener('auxclick', (e) => {
    if (anchor(e)) e.preventDefault();
  });
  document.addEventListener('click', (e) => {
    const a = anchor(e);
    if (!a || e.defaultPrevented || a.hasAttribute('download')) return;
    e.preventDefault();
    const href = a.getAttribute('href');
    if (a.dataset.image) {
      // The writable desk has a frame viewer. This fallback is for read-only mode.
      const win = document.createElement('dialog');
      win.className = 'link-details frame-preview';
      const image = a.querySelector('img')?.cloneNode();
      if (!image) return;
      win.innerHTML =
        `<header><strong>${tr('片段')} ` +
        esc(a.dataset.stamp) +
        `</strong><button aria-label="${tr('关闭画面')}">` +
        icon('close', 18) +
        '</button></header>';
      win.append(image);
      win.onclick = () => win.close();
      win.onclose = () => win.remove();
      document.body.append(win);
      win.showModal();
      return;
    }
    const match = href.match(
      /^(?:\/reader#|\/?#read\/)([a-f0-9]{20})(?:\/(text|shot|assets)(?:\/(\d+))?)?(?:\?(.*))?$/,
    );
    if (match)
      return read(
        match[1],
        Number(match[3]) || 0,
        match[2] || 'text',
        new URLSearchParams(match[4]).get('wiki'),
      );
    if (/^\/?#/.test(href)) {
      const fragment = href.slice(href.indexOf('#') + 1);
      if (move) move(fragment);
      return;
    }
    if (!/^https?:\/\//i.test(href) || !URL.canParse(href)) return;
    const url = new URL(href);
    if (!url.username && !url.password)
      linkDetails(url, catalogue(), read, a.textContent.trim().slice(0, 150));
  });
}
