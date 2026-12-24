import { icon } from './icons.js';
import { languageHeaders } from './i18n.js';
const panel = document.getElementById('read-panel');
const surface = panel?.shadowRoot || document;
const $ = (s) => surface.querySelector(s),
  $$ = (s) => [...surface.querySelectorAll(s)];
const root = $('.reader-root') || document.documentElement,
  reader = $('#reader'),
  shelf = $('#shelf'),
  notes = $('#analysis');

const readSetting = (key, fallback) => {
  try {
    return localStorage.getItem('reading.' + key) || fallback;
  } catch {
    return fallback;
  }
};
function setting(key, value) {
  try {
    localStorage.setItem('reading.' + key, value);
  } catch {}
}
const count = (n) => '<span class="count">' + n + '</span>';

let drawer = '',
  noticeId;
for (const el of $$('[data-icon]')) el.innerHTML = icon(el.dataset.icon, el.matches('.narrow') ? 21 : 18);

function alertUser(text) {
  const el = $('#notice');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(noticeId);
  noticeId = setTimeout(() => (el.hidden = true), 2700);
}
async function get(path) {
  const result = await fetch(path, {
    cache: 'no-store',
    headers: { ...languageHeaders(), 'X-Library-View': 'personal' },
  });
  if (!result.ok) throw new Error(String(result.status));
  return result.json();
}
const drawerNotes = () => matchMedia('(max-width:1139px)').matches || (!!panel && panel.clientWidth < 910);
function openDrawer(which = '') {
  const focus = root.classList.contains('focused');
  drawer = which;
  root.dataset.drawer = which;
  const narrow = matchMedia('(max-width: 800px)').matches;
  $('#notes').inert = (drawerNotes() || focus) && drawer !== 'right';
  $('#library').inert = (panel || narrow || focus) && drawer !== 'left';
  if (drawer)
    surface
      .querySelector(drawer === 'left' ? '#library button' : '#notes button')
      ?.focus({ preventScroll: true });
}

export {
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
};
