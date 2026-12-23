import { diagramText, diagramBlocks } from './diagrams.js';
import { esc } from './icons.js';

// A small Markdown subset for offline reading. Never load embeds or render raw HTML.
function inline(text) {
  const tokens = /\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|\[([^\]\n]{1,500})\]\((https?:\/\/[^\s)]+)\)/g;
  let html = '',
    at = 0;
  for (const m of text.matchAll(tokens)) {
    html += esc(text.slice(at, m.index));
    html += m[1]
      ? `<strong>${esc(m[1])}</strong>`
      : m[2]
        ? `<em>${esc(m[2])}</em>`
        : `<a href="${esc(m[4])}" rel="noopener noreferrer">${esc(m[3])}</a>`;
    at = m.index + m[0].length;
  }
  return html + esc(text.slice(at));
}
function paragraph(text) {
  const lines = text.split(/\r?\n/);
  if (/^#{1,6} /.test(text)) return `<h2>${inline(text.replace(/^#+ /, ''))}</h2>`;
  if (text.trim() === '---') return '<hr>';
  if (lines.every((line) => /^- /.test(line) || /^\d+\. /.test(line))) {
    const tag = text.startsWith('- ') ? 'ul' : 'ol';
    return `<${tag}>${lines.map((line) => '<li>' + inline(line.replace(/^(?:-|\d+\.) /, '')) + '</li>').join('')}</${tag}>`;
  }
  if (
    lines.length > 2 &&
    lines.every((line) => line.startsWith('|') && line.endsWith('|')) &&
    /^\|[- |:]+\|$/.test(lines[1])
  ) {
    const row = (line, tag) =>
      '<tr>' +
      line
        .slice(1, -1)
        .split('|')
        .map((cell) => `<${tag}>${inline(cell.trim())}</${tag}>`)
        .join('') +
      '</tr>';
    return `<div class="reading-table"><table><thead>${row(lines[0], 'th')}</thead><tbody>${lines
      .slice(2)
      .map((line) => row(line, 'td'))
      .join('')}</tbody></table></div>`;
  }
  return `<p>${inline(text)}</p>`;
}
export function personalProse({ card, blocks }) {
  const markdown = /\.md$/i.test(card.filename);
  return (
    `<div class="personal-notice">${esc(card.note)}</div><div class="personal-text">` +
    diagramBlocks(card, blocks)
      .map(({ text, positions, diagrams }) => {
        const n = positions[0].n,
          i = n - 1;
        if (diagrams) {
          const anchors = positions
            .map((p) => `<span id="p-${p.n}"></span><span id="block-${p.n - 1}"></span>`)
            .join('');
          return `<div class="block part" data-at="${positions.map((p) => p.n).join(' ')}">${anchors}${diagramText(text, esc, diagrams)}</div>`;
        }
        return `<div id="block-${i}" class="block part" data-at="${n}"><span id="p-${n}"></span>${markdown ? paragraph(text) : '<p>' + esc(text) + '</p>'}</div>`;
      })
      .join('') +
    '</div>'
  );
}
