// Run before either stylesheet. The two views previously saved independent
// settings, including an automatic light default on every workbench visit.
(() => {
  const key = 'personal-library.theme';
  const root = document.documentElement;
  let selected;
  try {
    selected = localStorage.getItem('personal-library.interface');
  } catch {}
  const en = selected === 'en' || (selected !== 'zh' && !/^zh\b/i.test(navigator.language));
  root.lang = en ? 'en' : 'zh-CN';
  const meta = document.querySelector('meta[name="color-scheme"]');
  function apply(mode) {
    const dark = mode !== 'light';
    root.dataset.theme = dark ? 'dark' : 'light';
    meta.content = root.dataset.theme;
    const button = document.getElementById('theme');
    if (!button) return;
    button.title = en
      ? dark
        ? 'Switch to light mode'
        : 'Switch to dark mode'
      : dark
        ? '切换到浅色模式'
        : '切换到深色模式';
    button.setAttribute('aria-label', button.title);
    button.querySelector('[data-icon="sun"]').hidden = !dark;
    button.querySelector('[data-icon="moon"]').hidden = dark;
  }
  function restore() {
    try {
      apply(localStorage.getItem(key));
    } catch {
      apply(root.dataset.theme);
    }
  }
  restore();
  document.addEventListener('DOMContentLoaded', () => {
    restore();
    document.getElementById('theme').addEventListener('click', () => {
      apply(root.dataset.theme === 'dark' ? 'light' : 'dark');
      try {
        localStorage.setItem(key, root.dataset.theme);
      } catch {
        // The switch still works for this page when storage is restricted.
      }
    });
  });
  window.addEventListener('storage', (e) => {
    if (e.key === key || e.key === null) restore();
  });
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) restore();
  });
})();
