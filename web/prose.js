import { tr } from './i18n.js';
import { diagramBlocks } from './diagrams.js';
import { esc, icon } from './icons.js';

// Only make canonical, same-desk reading addresses interactive. Never turn a
// filename, command, arbitrary fragment or third-party URL into a local action.
export function localReferences(text, render = esc) {
  if (!text.includes('/#read/')) return render(text);
  const urls =
    /https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?\/(#read\/[0-9a-f]{20}(?:\/text\/[1-9]\d{0,4})?)(?![\w/?#])/g;
  let output = '',
    from = 0;
  for (const match of text.matchAll(urls)) {
    if (!match[0].startsWith(location.origin + '/')) continue;
    output +=
      render(text.slice(from, match.index)) +
      `<a class="local-ref" href="${match[1]}">${render(match[0])}</a>`;
    from = match.index + match[0].length;
  }
  return output + render(text.slice(from));
}

function table(text) {
  const lines = text.trim().split(/\r?\n/);
  if (
    lines.length < 3 ||
    text.includes('\\|') ||
    !lines.every((line) => line.startsWith('|') && line.endsWith('|'))
  )
    return;
  const rows = lines.map((line) =>
    line
      .slice(1, -1)
      .split('|')
      .map((cell) => cell.trim()),
  );
  if (
    rows[0].length < 2 ||
    !rows.every((row) => row.length === rows[0].length) ||
    !rows[1].every((c) => /^:?-{3,}:?$/.test(c))
  )
    return;
  return [rows[0], ...rows.slice(2)];
}

// A retrieval part can stop at a row break, inside a decimal, or right
// before the next cell. Validate the entire group before drawing a table.
function parseTable(blocks, i, cited) {
  const first = blocks[i];
  if (first.diagrams || !first.text?.startsWith('|') || first.kind !== 'paragraph') return;
  const line = first.location?.match(/^((?:行|Line) \d+.*?) · 1$/);
  const parts = [];
  const rowNumbers = [];
  let text = '',
    row = 0;
  for (let j = i; j < blocks.length; j++) {
    const item = blocks[j];
    if (j > i && (!line || item.location !== line[1] + ' · ' + (j - i + 1))) break;
    if (
      item.kind !== 'paragraph' ||
      item.diagrams ||
      item.runs?.length ||
      item.positions.length !== 1 ||
      cited.has(item.positions[0].n)
    )
      return;
    if (text) {
      if (text.endsWith('|') && item.text.startsWith('|')) {
        text += '\n';
        row++;
      } else {
        const decimal = /\d\.$/.test(text) && /^\d/.test(item.text);
        const cellEnd = /[。！？；.!?]$/.test(text) && item.text.startsWith('|');
        // A tokenizer may keep a number or record ID together and cut
        // immediately after the preceding delimiter. Only join an unfinished
        // row. table() still checks all column counts after reconstruction.
        const nextCell =
          text.endsWith('|') &&
          text.slice(text.lastIndexOf('\n') + 1).split('|').length <
            text.split('\n', 1)[0].split('|').length;
        if (!decimal && !cellEnd && !nextCell) return;
      }
    }
    parts.push(item);
    rowNumbers.push(Math.max(0, row - 1)); // the separator line is not a data row
    text += item.text;
    row += item.text.split('\n').length - 1;
  }
  const rows = table(text);
  if (rows)
    return { ...first, table: rows, parts, rowNumbers, positions: parts.flatMap((p) => p.positions) };
}

export function displayBlocks(d, blocks) {
  blocks = diagramBlocks(d, blocks);
  if (d.status === 'personal' || !/\.md$/i.test(d.filename) || d.video || d.clipping || d.kind === 'code')
    return blocks;
  const cited = new Set(d.citations?.map((c) => c.part));
  const out = [];
  for (let i = 0; i < blocks.length; i++) {
    const group = parseTable(blocks, i, cited);
    out.push(group || blocks[i]);
    if (group) i += group.parts.length - 1;
  }
  return out;
}

// A mouse without a horizontal wheel must be able to reach the last column.
// Keep the native scroll region and only add controls when it actually overflows.
if (typeof customElements !== 'undefined') {
  customElements.define(
    'reading-grid',
    class extends HTMLElement {
      connectedCallback() {
        const view = this.querySelector('.reading-table');
        const table = view.querySelector('table');
        const controls = this.firstElementChild;
        const [left, right] = controls.querySelectorAll('button');
        const first = table.rows[0].cells[0];
        const limits = () => {
          left.disabled = view.scrollLeft < 1;
          right.disabled = view.scrollLeft + view.clientWidth >= view.scrollWidth - 1;
        };
        const fit = () => {
          controls.hidden = view.scrollWidth <= view.clientWidth + 1;
          view.classList.toggle('pin-first', !controls.hidden && first.offsetWidth < view.clientWidth / 3);
          limits();
        };
        const step = () =>
          view.clientWidth - (view.classList.contains('pin-first') ? first.offsetWidth : 0) - 28;
        left.onclick = () => (view.scrollLeft -= step());
        right.onclick = () => (view.scrollLeft += step());
        view.onscroll = limits;
        this.observer = new ResizeObserver(fit);
        this.observer.observe(view);
        this.observer.observe(table);
        fit();
      }
      disconnectedCallback() {
        this.observer?.disconnect();
      }
    },
  );
}

export function tableView(b, render = esc, blockIndex) {
  const starts = new Map();
  b.positions.forEach(({ n }, i) => {
    const row = b.rowNumbers[i];
    if (!starts.has(row)) starts.set(row, []);
    starts.get(row).push({ n, i });
  });
  const row = (values, number) => {
    const tag = number ? 'td' : 'th',
      here = starts.get(number) || [];
    const ids = here.map((p) => p.n).join(' ');
    const anchors =
      blockIndex === undefined
        ? ''
        : here
            .map(
              ({ n, i }) =>
                `<span class="part" id="p-${n}"></span>${i ? `<span id="block-${blockIndex + i}"></span>` : ''}`,
            )
            .join('');
    return `<tr${ids ? ` data-row-parts="${ids}"` : ''}>${values.map((v, i) => `<${tag}>${i ? '' : anchors}${render(v)}</${tag}>`).join('')}</tr>`;
  };
  return `<reading-grid><div class="table-pan" hidden>
    <span>${tr('共 {0} 列 · 可横向滚动', b.table[0].length)}</span>
    <button type="button" aria-label="${tr('查看左侧列')}">${icon('prev', 16)}</button>
    <button type="button" aria-label="${tr('查看右侧列')}">${icon('next', 16)}</button>
  </div><div class="reading-table" tabindex="0" role="region" aria-label="${tr('原文表格，可横向滚动')}"><table>
    <thead>${row(b.table[0], 0)}</thead><tbody>${b.table
      .slice(1)
      .map((values, i) => row(values, i + 1))
      .join('')}</tbody>
  </table></div></reading-grid>`;
}

// A heading may have body text on the next line. Keep that text as prose.
export function headingText(text, render = esc) {
  const [title, ...body] = text.split('\n');
  return `<h3>${render(title.replace(/^#{1,6} /, ''))}</h3>${body.length ? `<p>${render(body.join('\n'))}</p>` : ''}`;
}
