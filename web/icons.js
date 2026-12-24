const lines = {
  globe: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4.2" ry="9"/><path d="M3 12h18"/>',
  search: '<circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 5 5"/>',
  up: '<path d="M12 20V4m-7 7 7-7 7 7"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  next: '<path d="m9 6 6 6-6 6"/>',
  prev: '<path d="m15 6-6 6 6 6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  panel: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M15 4v16"/>',
  refresh: '<path d="M20 10a8.3 8.3 0 0 0-14.6-3L3 10m0-6v6h6m-5 4a8.3 8.3 0 0 0 14.6 3l2.4-3m0 6v-6h-6"/>',
  moon: '<path d="M20.9 13.15A9 9 0 0 1 10.85 3.1 9 9 0 1 0 20.9 13.15Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4m0-14.2-1.4 1.4M6.3 17.7l-1.4 1.4"/>',
  sort: '<path d="M7 4v16m-4-4 4 4 4-4M12 5h9m-9 5h6m-6 5h3"/>',
  filter: '<path d="M3 6h18M6 12h12M10 18h4"/>',
  book: '<path d="M12 6.2C9.2 4.4 6 4.1 2.5 4.8v14c3.5-.7 6.7-.4 9.5 1.4 2.8-1.8 6-2.1 9.5-1.4v-14c-3.5-.7-6.7-.4-9.5 1.4Zm0 0v14"/>',
  screenshot:
    '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.75" cy="8.75" r="1.7"/><path d="m4 17 4-4 4 4 5-6 4 4"/>',
  paperclip:
    '<path d="M20.7 11.1 12 19.8a6 6 0 1 1-8.5-8.5L12 2.8a4 4 0 1 1 5.7 5.7l-8.5 8.4a2 2 0 0 1-2.8-2.8l8-8"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.2M3 12h.2M3 18h.2"/>',
  expand: '<path d="M8.5 4H4v4.5M15.5 4H20v4.5M20 15.5V20h-4.5M4 15.5V20h4.5"/>',
  shrink: '<path d="M3.5 8.5h5v-5M20.5 8.5h-5v-5m5 12h-5v5m-12-5h5v5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  external: '<path d="M13 4h7v7m-9 2 9-9M9 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
  outbound: '<path d="M6 18 18 6M6 6h12v12"/>',
  jump: '<path d="M20 6v7H4m5-5-5 5 5 5"/>',
  spark:
    '<path d="m10.5 3.5 1.7 5.4a3.4 3.4 0 0 0 2.2 2.2l5.1 1.4-5.1 1.5a3.4 3.4 0 0 0-2.2 2.2l-1.7 5.3-1.7-5.3A3.4 3.4 0 0 0 6.6 14l-5.1-1.5L6.6 11a3.4 3.4 0 0 0 2.2-2.2zM19 2v5m-2.5-2.5h5M20 17v4m-2-2h4"/>',
  folder:
    '<path d="M3 7V5.6A1.6 1.6 0 0 1 4.6 4h5l2.2 2.6h7.6A1.6 1.6 0 0 1 21 8.2v10.2a1.6 1.6 0 0 1-1.6 1.6H4.6A1.6 1.6 0 0 1 3 18.4Zm0 2.5h18" fill="currentColor" fill-opacity=".09"/>',
  stack: '<path d="M12 2.5 2 8l10 5.5L22 8zM2 12l10 5.5L22 12M2 16l10 5.5L22 16"/>',
  file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M8 13h8m-8 4h6"/>',
  video: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m10 9 5 3-5 3z"/>',
  quote: '<path d="M4 6h6v7c0 3-2 5-5 5m-1-5V6m0 7h6M14 6h6v7c0 3-2 5-5 5m-1-5V6m0 7h6"/>',
  link: '<path d="M10 13a4.7 4.7 0 0 0 6.6.1l3.3-3.3a4.6 4.6 0 1 0-6.5-6.5l-2 2M14 11a4.7 4.7 0 0 0-6.6-.1l-3.3 3.3a4.6 4.6 0 1 0 6.5 6.5l2-2"/>',
  idea: '<path d="M9 17a7 7 0 1 1 6 0v.5H9ZM10 21h4"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  minus: '<path d="M5 12h14"/>',
  plus: '<path d="M5 12h14M12 5v14"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
  copy: '<rect x="8" y="8" width="13" height="13" rx="2.5"/><path d="M15 5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2"/>',
  play: '<path d="m7 4 13 8-13 8Z" fill="currentColor" stroke-width="1"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.1"/>',
  magnify: '<circle cx="10" cy="10" r="7"/><path d="m15.4 15.4 5.5 5.5M7 10h6m-3-3v6"/>',
};
export const icon = (name, size = 18) =>
  '<svg xmlns="http://www.w3.org/2000/svg" width="' +
  size +
  '" height="' +
  size +
  '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  (lines[name] || '') +
  '</svg>';
export const esc = (s) =>
  String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
export const control = (name, action, label, extra = '', size = 18) =>
  '<button type="button" class="icon-button" aria-label="' +
  esc(label) +
  '" title="' +
  esc(label) +
  '" data-action="' +
  action +
  '" ' +
  extra +
  '>' +
  icon(name, size) +
  '</button>';
