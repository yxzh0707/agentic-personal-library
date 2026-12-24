import { tr, languageHeaders } from './i18n.js';
import { icon as draw, esc } from './icons.js';
const paths = {
  right: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
  out: '<path d="M6 18 18 6M7 6h11v11"/>',
  trend: '<path d="M3 19V4M3 19h18M6 14l5-5 3 2 6-6M16 5h4v4"/>',
  film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4m10 0h4M3 15h4m10 0h4"/>',
  chart: '<path d="M3 19h18M5 15v-5m5 5V5m5 10V8m5 7V3"/>',
  office: '<path d="M4 21V4a1 1 0 0 1 1-1h9v18m0-13h6v13M2 21h20M8 7h2M8 11h2M8 15h2"/>',
  person: '<circle cx="12" cy="7.5" r="4"/><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1"/>',
  wallet:
    '<rect x="2.5" y="6" width="19" height="14" rx="2"/><path d="M3 7 17 2v4m4 5h-5a2 2 0 0 0 0 4h5"/>',
  chip: '<rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9" y="9" width="6" height="6" rx="1"/><path d="M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3"/>',
  database:
    '<ellipse cx="12" cy="6" rx="8" ry="3.5"/><path d="M4 6v12c0 4.7 16 4.7 16 0V6M4 12c0 4.7 16 4.7 16 0"/>',
  bookmark: '<path d="M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16l-6-4-6 4Z"/>',
  trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 14a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1l1-14M10 10v7m4-7v7"/>',
  restore: '<path d="M3 10h11a6 6 0 0 1 0 12H9M9 4l-6 6 6 6"/>',
  rail: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  network:
    '<circle cx="6" cy="6" r="3"/><circle cx="18" cy="9" r="3"/><circle cx="10" cy="18" r="3"/><path d="m9 6 6 2m-8 1 2 6m3 1 4-5"/>',
  library:
    '<rect x="3" y="4" width="4.5" height="16" rx="1"/><path d="M11 4v16m3-15 4.1-1.1 3.2 15.3-4.1 1Z"/>',
  inbox:
    '<path d="m3 13 3-9h12l3 9v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="M3 13h5l2.2 3h3.6l2.2-3h5"/>',
  flask: '<path d="M9 3h6m-5 0v7l-6 9c-.6 1 .1 2 1.2 2h13.6c1.1 0 1.8-1 1.2-2l-6-9V3M8 14h8"/>',
  sortArrows: '<path d="M8 4v16m-4-4 4 4 4-4M16 20V4m-4 4 4-4 4 4"/>',
  more: '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3.2"/>',
  tray: '<path d="M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4M7 9l5-5 5 5m-5-5v11"/>',
  layers: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M4 10h16M11 10v10"/>',
  pen: '<path d="m15 5 4 4M4 20l1-5L17 3q1-1 2 0l2 2q1 1 0 2L9 19z"/>',
  chat: '<path d="M3 17V6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3h-8l-6 3a.7.7 0 0 1-1-.6zM8 9h8M8 13h5"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  checkCircle: '<circle cx="12" cy="12" r="9.5"/><path d="m8 12 2.8 2.8 5.2-5.4"/>',
};
export const icon = (name, size = 18) =>
  paths[name] ? draw('', size).replace('</svg>', paths[name] + '</svg>') : draw(name, size);
export { esc };
export const $ = (s, p = document) => p.querySelector(s);
export const $$ = (s, p = document) => Array.from(p.querySelectorAll(s));
export const button = (name, label, attrs = '') =>
  `<button type="button" class="square" aria-label="${esc(label)}" title="${esc(label)}" ${attrs}>${icon(name)}</button>`;
export const chips = (topics = []) =>
  topics.map((t) => `<span class="chip">${esc(t.split('/').join(' / '))}</span>`).join('');
export const empty = (symbol, title, body, actions = '') =>
  `<section class="empty"><div class="empty-symbol">${icon(symbol, 29)}</div><h3>${esc(title)}</h3><p>${esc(body)}</p>${actions}</section>`;
export const spin = () => `<span class="spinner" role="status" aria-label="${tr('处理中')}"></span>`;
let token = '',
  timer;
export const setToken = (t) => {
  token = t;
};
export async function api(path, data, reading = data === undefined || data?.type === 'personal') {
  const res = await fetch(
    '/api/' + path,
    data === undefined
      ? {
          cache: 'no-store',
          headers: { ...languageHeaders(), ...(reading ? { 'X-Library-View': 'personal' } : {}) },
        }
      : {
          method: 'POST',
          headers: {
            ...languageHeaders(),
            'Content-Type': 'application/json',
            'X-Library-Token': token,
            ...(reading ? { 'X-Library-View': 'personal' } : {}),
          },
          body: JSON.stringify(data),
        },
  );
  if (!res.ok) {
    const info = await res.json().catch(() => null);
    throw new Error(
      info?.error ||
        (res.status === 403
          ? tr('会话已变化，请刷新后重试。')
          : tr('无法读取资料，请确认本机服务正常运行。')),
    );
  }
  return res.json();
}
export const post = (op, data, reading) => api('workbench/' + op, data, reading);
export function toast(text) {
  const el = $('#toast');
  clearTimeout(timer);
  el.textContent = text;
  el.hidden = false;
  timer = setTimeout(() => (el.hidden = true), 3000);
}
export async function copy(value) {
  try {
    await navigator.clipboard.writeText(value);
    toast(tr('已复制到剪贴板'));
  } catch {
    const dialog = document.createElement('dialog');
    dialog.className = 'link-details';
    dialog.innerHTML =
      `<header><strong>${tr('复制内容')}</strong><button aria-label="${tr('关闭')}">` +
      icon('close', 16) +
      `</button></header><p>${tr('浏览器没有允许自动复制。请复制下方已选文字。')}</p><textarea readonly rows="5" aria-label="${tr('复制内容')}"></textarea>`;
    const field = $('textarea', dialog);
    field.value = value;
    $('button', dialog).onclick = () => dialog.close();
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
    field.focus();
    field.select();
  }
}
export function openModal(content, cls = '') {
  const win = $('#modal');
  win.className = cls;
  win.innerHTML = content;
  if (!win.open) win.showModal();
  win.scrollTop = 0;
  return win;
}
export const closeButton = () => button('close', tr('关闭'), 'data-do="close"');
export const sectionTitle = (name, label) => `<h3 class="sub">${icon(name, 16)}${esc(label)}</h3>`;
export const heading = (title, count = '') =>
  `<h1>${esc(title)}${count !== '' ? `<small>${esc(count)}</small>` : ''}</h1>`;
