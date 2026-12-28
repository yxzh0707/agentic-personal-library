import { english } from './en.js';

// Only application-owned text goes through tr. Never pass document content,
// conversation turns, titles, quotes or topic names as message keys.
export const locale = globalThis.document?.documentElement.lang === 'en' ? 'en' : 'zh-CN';
export function tr(key, ...values) {
  const format = locale === 'en' && Object.hasOwn(english, key) ? english[key] : key;
  return values.length ? format.replace(/\{(\d+)\}/g, (_, i) => String(values[i])) : format;
}

const singular = {
  份原文: 'original',
  份资料: 'source',
  条: 'record',
  段: 'passage',
  份: 'item',
  条引用: 'citation',
  个主题: 'topic',
  个分组: 'group',
  个领域: 'area',
};
export function unit(key, count) {
  return locale === 'en' && count === 1 && Object.hasOwn(singular, key) ? singular[key] : tr(key);
}

function preference(name) {
  try {
    const value = localStorage.getItem('personal-library.' + name);
    if (value === 'zh' || value === 'en') return value;
  } catch {}
  return 'auto';
}
export function languageHeaders() {
  return {
    'X-Library-Language': locale === 'en' ? 'en' : 'zh',
    'X-Library-Reply': preference('reply'),
  };
}

// Run once, before the application inserts any data. The reader is also
// embedded in a shadow root on the workbench.
function translateShell(root) {
  for (const el of root.querySelectorAll('*')) {
    if (el.shadowRoot) translateShell(el.shadowRoot);
    if (el.matches('style,script')) continue;
    for (const name of ['title', 'aria-label', 'placeholder', 'alt']) {
      if (el.hasAttribute(name)) el.setAttribute(name, tr(el.getAttribute(name)));
    }
    for (const node of el.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE) continue;
      const key = node.data.trim();
      if (key && Object.hasOwn(english, key)) node.data = node.data.replace(key, () => tr(key));
    }
  }
}

function languageDialog() {
  const dialog = document.createElement('dialog');
  dialog.id = 'language-settings';
  dialog.setAttribute('aria-labelledby', 'language-title');
  const picker = (name, label, automatic) => `<label for="language-${name}">${label}</label>
    <select id="language-${name}" name="${name}">
      <option value="auto">${automatic}</option>
      <option value="zh" lang="zh-CN">简体中文</option>
      <option value="en" lang="en">English</option>
    </select>`;
  dialog.innerHTML = `<form>
    <h2 id="language-title">${locale === 'en' ? 'Language · 语言' : '语言 · Language'}</h2>
    ${picker('interface', tr('界面语言'), tr('跟随浏览器'))}
    ${picker('reply', tr('助手回复语言'), tr('跟随提问'))}
    <p role="status"></p>
    <footer><button type="button">${tr('取消')}</button><button type="submit">${tr('应用')}</button></footer>
  </form>`;
  const form = dialog.querySelector('form');
  const display = form.elements.namedItem('interface');
  const reply = form.elements.namedItem('reply');
  const note = form.querySelector('p');
  const changesPage = () => display.value !== preference('interface');
  function describe() {
    note.textContent = changesPage()
      ? tr('原文和引文始终保留原语言。更换界面语言会刷新当前页面，请先保存草稿。')
      : tr('原文和引文始终保留原语言。');
  }
  document.body.append(dialog);
  form.querySelector('button').onclick = () => dialog.close();
  display.onchange = describe;
  form.onsubmit = (event) => {
    event.preventDefault();
    const reload = changesPage();
    try {
      localStorage.setItem('personal-library.reply', reply.value);
      localStorage.setItem('personal-library.interface', display.value);
    } catch {
      note.textContent = tr('无法保存设置。请允许本机存储后重试。');
      return;
    }
    dialog.close();
    if (reload) {
      // Only restore the active panel. Never put drafts or source text in a URL.
      const panel = document.querySelector('#assistant:not([hidden]) [data-agent-tab][aria-pressed=true]');
      if (panel) {
        const url = new URL(location.href);
        url.searchParams.set('assistant', panel.dataset.agentTab);
        history.replaceState(history.state, '', url);
      }
      location.reload();
    }
  };
  dialog.addEventListener('keydown', (event) => event.stopPropagation());
  document.addEventListener(
    'click',
    (event) => {
      if (!event.composedPath().some((el) => el.matches?.('[data-language]'))) return;
      event.preventDefault();
      event.stopPropagation();
      display.value = preference('interface');
      reply.value = preference('reply');
      describe();
      dialog.showModal();
    },
    true,
  );
}
if (globalThis.document?.body) {
  if (locale === 'en') translateShell(document);
  languageDialog();
}
