import { tr } from './i18n.js';
import { button, esc, icon, sectionTitle, chips, empty } from './ui.js';
import {
  thumbnail,
  thumb,
  topicPreview,
  timeLink,
  day,
  stamp,
  frameView,
  author,
  roleLabel,
  reviewCaution,
  clipNote,
  assetURL,
  readingText,
  editionPanel,
} from './reader.js';
import { personalProse } from './personal.js';
import { sourceActions } from './sources.js';
import { reviewButtons } from './decisions.js';
import { itemActions } from './collection.js';
import { diagramText } from './diagrams.js';
import { displayBlocks, headingText, tableView, localReferences } from './prose.js';

const labels = {
  document: tr('文档'),
  web: tr('网页'),
  memory: tr('外部记忆'),
  code: tr('公式与代码'),
  note: tr('个人笔记'),
  conversation: tr('对话'),
};
const badges = {
  raw: tr('原文已入库'),
  pending: tr('整理待审'),
  approved: tr('整理已审'),
  source: tr('仅原文'),
  personal: tr('特殊标记'),
};
function badge(d) {
  const label = reviewCaution(d);
  const state = d.reviewState ?? d.status;
  return `<span class="badge ${label ? 'pending' : state}">${esc(label || badges[state])}</span>`;
}
const date = (s) => day(s, true);
function mark(text, q) {
  if (!q) return esc(text);
  const k = text.toLowerCase().indexOf(q.toLowerCase());
  return k < 0
    ? esc(text)
    : esc(text.slice(0, k)) +
        '<mark>' +
        esc(text.slice(k, k + q.length)) +
        '</mark>' +
        esc(text.slice(k + q.length));
}
// Keep the full ordering for search, counts and keyboard navigation. Only
// materialize groups near the viewport. Preserve measured heights on eviction
// so variable-length titles and excerpts do not move the reader's place.
export function mountEntries(list, items, selection, found, query, shelf) {
  const size = 24;
  const render = (start, count) =>
    items
      .slice(start, start + count)
      .map((d, i) => card(d, selection(), found, query, start + i, shelf?.(d)))
      .join('');
  if (items.length <= size * 6 || !window.IntersectionObserver) {
    list.innerHTML = render(0, items.length);
    return { length: items.length, at: (i) => list.children[i], destroy() {} };
  }
  function show(group) {
    if (!group || group.firstElementChild) return;
    group.innerHTML = render(Number(group.dataset.start), size);
    group.style.height = '';
  }
  function at(i) {
    if (i < 0 || i >= items.length) return;
    const group = list.children[Math.floor(i / size)];
    show(group);
    return group.children[i % size];
  }
  const observer = new IntersectionObserver(
    (events) => {
      for (const { target, isIntersecting, boundingClientRect } of events) {
        if (isIntersecting) show(target);
        else if (
          target.childElementCount &&
          boundingClientRect.height &&
          !target.contains(document.activeElement) &&
          !target.querySelector('.chosen')
        ) {
          target.style.height = boundingClientRect.height + 'px';
          target.replaceChildren();
        }
      }
    },
    { root: list, rootMargin: '1280px 0px' },
  );
  for (let i = 0; i < items.length; i += size) {
    const group = document.createElement('div');
    group.dataset.start = i;
    group.style.height = Math.min(size, items.length - i) * 135 + 'px';
    list.append(group);
    observer.observe(group);
  }
  at(0);
  at(items.findIndex((d) => d.id === selection()));
  return { length: items.length, at, destroy: () => observer.disconnect() };
}
function card(d, selected, found, q, index, shelf) {
  const passage = found.get(d.id);
  let summary = d.status === 'personal' ? d.note : d.brief || d.action || passage?.text || d.filename;
  if (passage && q) {
    const start = Math.max(0, passage.text.toLowerCase().indexOf(q.toLowerCase()) - 18);
    summary = (start ? '…' : '') + passage.text.slice(start);
  }
  const image = !d.refs && !d.video && thumb(d) ? thumbnail(d) : '';
  const state = d.reviewState ?? d.status;
  const where = d.refs
    ? tr('实践经验')
    : d.status === 'personal'
      ? tr('特殊标记')
      : shelf || d.topics[0]?.split('/').at(-1) || author(d);
  const symbol = d.refs
    ? 'idea'
    : d.video
      ? 'video'
      : d.kind === 'conversation'
        ? 'chat'
        : d.clipping
          ? 'link'
          : 'file';
  const shownDate = d.published || d.created;
  return `<button class="entry ${d.id === selected ? 'chosen' : ''}" aria-pressed="${d.id === selected}" data-id="${d.id}" data-index="${index}" data-do="select">
    <span class="entry-copy">
      <span class="entry-line">${icon(symbol, 15)}<span>${passage?.via ? (passage.via === 'wiki' ? `${tr('主题匹配')} · ` : `${tr('摘要匹配')} · `) : ''}${esc(where)}</span><time title="${esc(date(shownDate))}">${esc(day(shownDate))}</time></span>
      <strong>${mark(d.label, q)}</strong>
      ${summary && summary !== d.label ? `<span class="excerpt">${mark(summary, q)}</span>` : ''}
      ${reviewCaution(d) || state === 'pending' || state === 'approved' ? badge(d) : ''}
    </span>${image}</button>`;
}
const fullUrl = (id, n) => `#read/${id}${n ? '/text/' + n : ''}`;
function intro(d, docs, guides) {
  const lead = docs.find((c) => c.id === d.id)?.revision === d.revision ? topicPreview(d, guides) : '';
  return `${lead}${d.brief ? `<div class="paper-note">${sectionTitle(d.summary ? 'spark' : 'quote', d.summary ? (d.video ? tr('本片简报') : tr('简报')) : tr('开头摘录'))}<p>${esc(d.brief)}</p></div>` : ''}
  ${!lead && d.video && d.topics.length ? `<a class="quiet study-link" href="#study/${encodeURIComponent(d.topics[0])}">${icon('book', 16)} ${tr('研读同一主题的资料')} ${icon('next', 14)}</a>` : ''}
  ${
    d.summary
      ? `<section>${sectionTitle('list', tr('摘要'))}${
          d.video
            ? d.summary
                .split('\n\n')
                .map((line) => {
                  const [time, ...rest] = line.split('　');
                  return /^\d+:\d\d$/.test(time)
                    ? `<p class="timed">${timeLink(d, time)}<span>${esc(rest.join('　'))}</span></p>`
                    : `<p class="lines">${esc(line)}</p>`;
                })
                .join('')
            : `<p class="lines">${esc(d.summary)}</p>`
        }</section>`
      : ''
  }
  ${d.note ? `<section>${sectionTitle('pen', tr('随附说明'))}<p class="lines">${esc(d.note)}</p></section>` : ''}
  ${d.topics.length ? `<section>${sectionTitle('folder', d.status === 'pending' ? tr('建议主题') : tr('所属主题'))}<div class="chips">${d.topics.map((t) => `<button class="chip" data-do="topic" data-path="${esc(t)}">${esc(t.split('/').join(' / '))}${icon('next', 12)}</button>`).join('')}</div></section>` : ''}
  ${d.tags.length ? `<section class="tag-cloud">${d.tags.map((t) => `<button data-do="tag" data-text="${esc(t)}"># ${esc(t)}</button>`).join('')}</section>` : ''}
  ${d.practice ? `<section>${sectionTitle('idea', tr('实践建议 · 待验证'))}<p>${esc(d.practice.lesson)}</p><p>${esc(d.practice.action)}</p><button class="quiet" data-do="jump" data-at="${d.practice.part}">${tr('原文')} · ${d.kind === 'code' ? esc(d.citations.find((c) => c.part === d.practice.part)?.location || `${tr('片段')} ` + d.practice.part) : `${tr('第 {0} 段', d.practice.part)}`} ${icon('jump', 14)}</button></section>` : ''}
  <details class="properties"><summary>${tr('来源信息')}</summary><dl>
  <dt>${tr('类型')}</dt><dd>${d.video ? tr('B 站视频摘录') : d.clipping ? tr('网页选摘') : esc(labels[d.kind])}</dd><dt>${tr('文件')}</dt><dd>${esc(d.filename)}</dd>
  ${d.clipping ? `<dt>${tr('原题')}</dt><dd>` + esc(d.title) + `</dd><dt>${tr('查阅日期')}</dt><dd>` + esc(d.clipping.accessed) + '</dd>' : ''}
  ${d.linked ? `<dt>${d.superseded ? tr('历史快照') : tr('项目快照')}</dt><dd>${esc(d.linked.project)} · ${esc(d.linked.path)}</dd>` : ''}
  <dt>${tr('添加时间')}</dt><dd>${date(d.created)}</dd><dt>${tr('整理版本')}</dt><dd>V${d.revision}</dd>
  ${d.href ? `<dt>${tr('原始链接')}</dt><dd><a href="${esc(d.href)}" rel="noopener noreferrer">${tr('来源链接')} ${icon('link', 13)}</a></dd>` : ''}</dl>
  ${d.warnings.map((m) => `<p class="tip">${esc(m)}</p>`).join('')}
  </details>`;
}
function lessonView(d, docs) {
  const caution =
    d.status === 'pending' && d.recheck === 'version'
      ? tr('这份草稿引用了旧版原件。请先核对新版，需要时再重新提炼。')
      : d.recheck === 'counterexample'
        ? tr('项目反馈中出现了反例。请对照实际结果和适用条件，再决定是否复用。')
        : d.recheck
          ? tr('引用的原件在审批后有过变更。这条经验只保留作历史参考。')
          : '';
  return `${caution ? `<div class="paper-note">${sectionTitle('info', reviewCaution(d))}<p>${caution}</p></div>` : ''}${sectionTitle('target', tr('适用条件'))}<p>${esc(d.when)}</p><div class="paper-note">${sectionTitle('idea', tr('下一次怎么做'))}<p>${esc(d.action)}</p></div>
 <section>${sectionTitle('list', tr('观察结果'))}<p>${esc(d.result)}</p></section><section>${sectionTitle('info', tr('例外与未知'))}<p>${esc(d.exception)}</p></section>
 <section>${sectionTitle('quote', tr('原文依据'))}${d.refs.map((r) => `<a class="citation" href="${fullUrl(r.id, r.part)}" rel="noopener"><span>${esc(docs.find((x) => x.id === r.id)?.label || r.title)} · ${esc(roleLabel(r.role))} · ${r.time ? esc(r.time) : `${tr('第 {0} 段', r.part)}`} ${icon('book', 14)}</span>${esc(r.quote)}</a>`).join('')}</section>
 <section class="chips">${chips(d.topics)}</section>`;
}
function textView(doc, q) {
  return displayBlocks(doc.card, doc.blocks)
    .map((b) => {
      const ids = b.positions.map((p) => p.n);
      if (!ids.length || !b.text.trim()) return '';
      if (doc.card.kind === 'code' && !b.diagrams)
        return `<div class="part code-row" data-at="${ids[0]}"><span>${esc(b.location)}</span><code>${mark(b.text, q)}</code></div>`;
      if (doc.card.video) {
        const note = clipNote(doc.card, b.time);
        return `<section class="part clip" data-at="${ids.join(' ')}"><div class="meta">${timeLink(doc.card, b.time)}${esc(b.location)}<span class="spacer"></span>${button('copy', tr('复制摘录'), `data-do="copy" data-at="${ids[0]}"`)}</div><p>${mark(b.text, q)}</p>${frameView(doc.card, ids[0], b.time)}${note ? `<p class="cue-note"><b>${tr('研读')}</b> ${esc(note)}</p>` : ''}</section>`;
      }
      const head = b.kind.startsWith('header-');
      const turn = (b.role && b.role !== 'author') || b.time;
      const render = (t) =>
        b.kind === 'code' ? mark(t, q) : localReferences(t, (chunk) => mark(chunk, q));
      const meta =
        turn || doc.card.clipping
          ? `<div class="passage-meta">${esc(turn ? roleLabel(b.role) : b.location)}${b.time ? ' · ' + esc(b.time) : ''}</div>`
          : '';
      const copy = button('copy', `${tr('复制第 {0} 段', ids[0])}`, `data-do="copy" data-at="${ids[0]}"`);
      const content = b.diagrams
        ? diagramText(b.text, (t, _, code) => (code ? mark(t, q) : render(t)), b.diagrams)
        : b.table
          ? tableView(b, render)
          : head
            ? headingText(b.text, render)
            : `<p>${render(b.text)}</p>`;
      return `<section class="part passage${head ? ' chapter' : ''}" data-at="${ids.join(' ')}">${meta}${content}${b.table || b.diagrams ? '' : copy}</section>`;
    })
    .join('');
}
function citations(d) {
  return (
    d.citations
      .map(
        (c) =>
          `<button class="citation" data-do="jump" data-at="${c.part}"><span>${esc(tr(c.kind))} · ${d.video ? esc(c.location) + ' · ' + esc(c.time) : d.kind === 'code' ? esc(c.location) : esc(roleLabel(c.role)) + ` · ${tr('第 {0} 段', c.part)}`} ${icon('jump', 15)}</span>${esc(c.quote)}</button>`,
      )
      .join('') || empty('quote', tr('还没有逐字摘录'), tr('待整理后，可从这里回到对应的原文段落。'))
  );
}
export function preview(current, { detail, docs, guides, query, part }) {
  const d = current.card,
    journal = !!d.refs;
  const cover = journal ? null : thumb(d);
  const link = fullUrl(d.id, part);
  const path = !journal && d.status !== 'personal' ? d.topics[0] : '';
  const place = path
    ? `<a class="context-path" href="#wiki/${encodeURIComponent(path)}">${icon('network', 17)}<span>${esc(path.replaceAll('/', ' / '))}</span></a>`
    : `<strong>${icon(journal ? 'idea' : 'file', 17)} ${journal ? tr('实践经验') : tr('资料')}</strong>`;
  return `<div class="panel-head">
  <button class="mini-back" data-do="back">${icon('prev', 19)}${tr('返回列表')}</button>

  <div class="spacer"></div>
  ${itemActions(d)}
  ${!journal && d.status !== 'personal' ? `<button class="quiet ask-current" data-ask-document="${d.id}" aria-label="${tr('问本文')}" title="${tr('问本文')}">${icon('chat', 15)}<span>${tr('问本文')}</span></button>` : ''}
  ${!journal ? `<a class="quiet full-read" href="${link}" rel="noopener">${d.video ? tr('查看时间轴') : d.reading ? tr('阅读全文') : d.clipping ? tr('阅读选摘') : tr('完整阅读')} ${icon('book', 16)}</a>` : ''}
  ${place}
 </div><div class="panel-body">
 ${!journal && cover && detail === 'summary' ? `<a class="big-cover" href="${link}" rel="noopener"><img src="${assetURL(d, cover.n)}" alt="${esc(d.label)} ${tr('文章封面')}"></a>` : ''}
 <div class="source-title"><h2>${esc(d.label)}</h2>
 <div class="meta">${journal ? tr('实践经验') : esc(author(d))}<i></i>${esc(d.clipping && !d.published ? tr('发布日期未注明') : date(d.published || d.created))}${!journal ? `<i></i>${d.video ? `${tr('原片')} ` + stamp(d.video.duration) : `${tr('约')} ` + current.minutes + ` ${tr('分钟')}`}` : ''}${badge(d)}</div>${!journal && d.status !== 'personal' ? sourceActions(d) : ''}</div>
 ${
   d.status === 'personal'
     ? personalProse(current)
     : journal
       ? `<div class="tabs-body journal">${lessonView(d, docs)}</div>`
       : `${editionPanel(d)}<div class="slim-tabs">${[
           [
             'text',
             d.video ? tr('时间轴') : d.reading ? tr('网页正文') : d.clipping ? tr('网页选摘') : tr('原文'),
           ],
           ['summary', d.summary ? tr('整理') : tr('概览')],
           ['citations', tr('摘录')],
         ]
           .map(
             ([k, n]) =>
               `<button data-do="detail" data-value="${k}" aria-pressed="${detail === k}">${n}${k === 'citations' ? `<small>${d.citations.length}</small>` : ''}</button>`,
           )
           .join('')}</div>
 <div class="tabs-body ${detail}">${detail === 'summary' ? intro(d, docs, guides) : detail === 'text' ? readingText(current) + textView(current, query) : citations(d)}</div>`
 }
 </div>
 ${
   d.status === 'personal'
     ? ''
     : `<div class="panel-actions">
  ${reviewCaution(d) ? `<span class="muted">${icon('clock', 15)} ${tr('请核对来源')}</span>` : d.status === 'pending' ? `<span class="muted">${icon('clock', 15)} ${journal ? tr('经验待审') : tr('原文可查')}</span>` : `<span class="muted">${icon('checkCircle', 15)} ${tr('已核对')}</span>`}
  <div class="spacer"></div>
  ${reviewButtons(d, journal ? 'experience' : 'source', true)}
  ${!journal ? `<button class="quiet" data-do="reflect">${icon('idea', 16)}${tr('提炼经验')}</button>` : ''}
 </div>`
 }`;
}
