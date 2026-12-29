import { tr } from './i18n.js';
import { diagramText } from './diagrams.js';
import { displayBlocks, tableView, headingText, localReferences } from './prose.js';
import { icon, esc } from './ui.js';
import {
  day,
  editionPanel,
  readingText,
  frameView,
  timeLink,
  roleLabel,
  assetURL,
  author,
} from './reader.js';
const extent = (d) =>
  d.reading
    ? tr('网页正文')
    : d.clipping
      ? tr('网页选摘')
      : d.video
        ? tr('视频摘录')
        : d.handle
          ? tr('原帖正文')
          : d.kind === 'conversation'
            ? tr('对话原文')
            : d.kind === 'code'
              ? tr('代码原文')
              : tr('原文');
function sourceActions(d) {
  const origin = d.href
    ? `<a class="source-web" href="${esc(d.href)}" rel="noopener noreferrer">${d.video ? tr('原片链接') : d.handle ? tr('原帖链接') : tr('来源链接')} ${icon('link', 14)}</a>`
    : '';
  const download = `<a href="/api/items/${d.id}/original" download title="${esc(d.filename)}">${icon('download', 15)} ${d.clipping || d.video ? tr('下载选摘文件') : tr('下载原文件')}</a>`;
  return `<div class="source-actions">${origin}${download}</div>`;
}
function sourceRow(d, mode = 'atlas', hint = '') {
  const archived = d.clipping && !d.reading;
  const meta = [
    author(d),
    extent(d),
    d.reviewState === 'raw'
      ? tr('原文已入库')
      : d.status === 'pending'
        ? tr('整理待审')
        : d.status === 'source'
          ? tr('仅原文')
          : tr('已审'),
  ]
    .filter(Boolean)
    .join(' · ');
  return `<button class="source-row" data-${mode}-source="${d.id}" title="${esc(d.title)}">
     <span class="source-mark">${icon(d.video ? 'video' : d.handle ? 'chat' : archived ? 'quote' : 'file', 16)}</span>
     <span>${hint ? `<small class="source-before">${esc(hint)}</small>` : ''}<strong>${esc(hint && d.clipping ? d.title : d.label)}</strong><small>${esc(meta)}</small></span>${icon('next', 15)}</button>`;
}
function sourceText(doc) {
  const { card: d, blocks } = doc;
  const body = displayBlocks(d, blocks)
    .map((b) => {
      const ids = b.positions.map((p) => p.n);
      if (!ids.length || !b.text.trim()) {
        if (b.media && d.assets.some((a) => a.n === b.media && a.kind === 'image'))
          return `<img src="${assetURL(d, b.media)}" alt="${tr('原文插图')}" loading="lazy">`;
        return '';
      }
      const anchor = `class="original-passage" data-anchor="${ids.join(' ')}"`;
      if (b.diagrams)
        return `<section ${anchor}>${b.kind === 'turn' ? `<small>${esc(roleLabel(b.role))} · ${esc(b.location)}</small>` : ''}${diagramText(b.text, (text, _, code) => (code ? esc(text) : localReferences(text)), b.diagrams)}</section>`;
      if (d.kind === 'code')
        return `<div ${anchor}><small>${esc(b.location)}</small><code>${esc(b.text)}</code></div>`;
      if (d.video)
        return `<section ${anchor}>${timeLink(d, b.time)}<p>${esc(b.text)}</p>${frameView(d, ids[0], b.time)}</section>`;
      if (b.table) return `<section ${anchor}>${tableView(b)}</section>`;
      if (/^header-/.test(b.kind)) return `<section ${anchor}>${headingText(b.text)}</section>`;
      return `<p ${anchor}>${b.role && b.role !== 'author' ? `<small>${esc(roleLabel(b.role))} · ${esc(b.location)}</small>` : ''}${b.kind === 'code' ? esc(b.text) : localReferences(b.text)}</p>`;
    })
    .join('');
  return `<article class="source-body"><h2>${esc(d.clipping ? d.title : d.label)}</h2>${!d.clipping && d.title !== d.label ? `<p class="original-heading">${esc(d.title)}</p>` : ''}
   <p class="original-meta">${esc(author(d))} · ${extent(d)}${d.published ? ' · ' + esc(day(d.published, true)) : ''}</p>
   ${sourceActions(d)}
   ${editionPanel(d)}
   ${d.clipping && !d.reading ? `<p class="copy-info">${tr('本地保存的是选摘。可以复制来源链接核对全文。')}</p>` : ''}
   ${d.video ? `<p class="copy-info">${tr('本地保存音视频摘录与选定关键帧，点击时间可复制原片链接。')}</p>` : ''}
   ${readingText(doc)}<div class="original-parts${d.kind === 'code' ? ' codes' : ''}" dir="auto">${body}</div>
   ${d.reviewState !== 'raw' && (d.summary || d.brief) ? `<details class="source-brief"><summary>${d.status === 'pending' ? tr('查看本篇整理草稿') : tr('查看本篇整理')}</summary><p>${esc(d.brief)}</p><p>${esc(d.summary)}</p></details>` : ''}</article>`;
}

export { sourceActions, extent, sourceText, sourceRow };
