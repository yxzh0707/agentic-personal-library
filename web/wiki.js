import { tr } from './i18n.js';
import { diagramText } from './diagrams.js';
import { icon, esc } from './icons.js';
import { author, roleLabel, day, thumbnail, topicPreview, reviewCaution } from './reader.js';
import { $, count, root } from './common.js';

const panel = $('#wiki');
const leaf = (s) => s.split('/').at(-1);
const href = (path) => {
  const query = '?wiki=' + encodeURIComponent(path);
  return root.dataset.readerBase ? location.hash.split('?')[0] + query : '/' + query;
};
const original = (path, d, n) => {
  const anchor = d.id + (n ? '/text/' + n : '');
  return root.dataset.readerBase
    ? '#read/' + anchor + '?wiki=' + encodeURIComponent(path)
    : href(path) + '#' + anchor;
};
const link = (path) =>
  `<a data-wiki-topic="${esc(path)}" href="${href(path)}" title="${esc(path)}">${esc(leaf(path))}</a>`;
const pages = new Map(),
  docs = new Map();
let renderedId = '';
let preferred = '';

export function loadWiki(data, context = '') {
  preferred = context;
  hideTip();
  renderedId = '';
  panel.replaceChildren();
  pages.clear();
  docs.clear();
  if (!data) return;
  for (const d of data.docs) docs.set(d.id, d);
  for (const page of data.pages) pages.set(page.path, page);
}
export function wikiSource(path) {
  return pages.get(path)?.ids[0];
}
export function topicLead(doc) {
  if (!root.dataset.readerBase || docs.get(doc.id)?.revision !== doc.revision) return '';
  const guides = [...pages.values()]
    .filter((p) => p.draft?.guide && p.ids.includes(doc.id))
    .map((p) => ({ path: p.path, takeaway: p.draft.guide.takeaway, approved: !p.info.reviewOnly }));
  const lead = guides.find((g) => g.path === preferred);
  return topicPreview(doc, lead ? [lead] : guides);
}
export function showWiki(path, card) {
  if (renderedId === card.id && !path) return panel.querySelector('.wiki-sheet')?.dataset.topic || '';
  const topics = card.topics.filter((t) => pages.has(t));
  const parents = [...pages.values()].filter(
    (p) =>
      p.draft?.guide &&
      p.ids.includes(card.id) &&
      !topics.includes(p.path) &&
      card.topics.some((t) => t.startsWith(p.path + '/')),
  );
  topics.push(...parents.map((p) => p.path).sort((a, b) => b.split('/').length - a.split('/').length));
  if (topics.includes(preferred)) topics.unshift(...topics.splice(topics.indexOf(preferred), 1));
  // A catalogue or search link may target a broader topic than the article's own.
  if (pages.has(path) && !topics.includes(path)) topics.unshift(path);
  const sections = [...panel.querySelectorAll('.wiki-sheet')];
  if (
    renderedId !== card.id ||
    sections.length !== topics.length ||
    sections.some((section, i) => section.dataset.topic !== topics[i])
  ) {
    renderTopics(topics);
    renderedId = card.id;
    panel.scrollTop = 0;
  }
  const index = topics.indexOf(path);
  if (index >= 0) {
    const section = panel.querySelectorAll('.wiki-sheet')[index];
    panel.scrollTop += section.getBoundingClientRect().top - panel.getBoundingClientRect().top;
  }
  return topics[index] || topics[0] || '';
}
export function searchWiki(match) {
  const matches = [];
  for (const p of pages.values()) {
    const lines = [
      p.path,
      p.draft?.intro,
      p.draft?.guide?.headline,
      p.draft?.guide?.takeaway,
      ...(p.draft?.guide?.steps.flatMap((s) => [s.title, s.body, s.decision]) || []),
      ...(p.draft?.sections.flatMap((s) => [s.heading, s.body]) || []),
    ];
    const text = lines.find(match);
    if (text) matches.push({ path: p.path, text: text === p.path ? p.draft?.intro || text : text });
  }
  return matches;
}
function prose(s) {
  return diagramText(String(s), (part, _, code) => (code ? esc(part) : proseLinks(part)));
}
function proseLinks(s) {
  let html = '',
    last = 0;
  for (const m of s.matchAll(/\[\[([^[\]\n]+)\]\]/g)) {
    html += esc(s.slice(last, m.index));
    html += pages.has(m[1]) ? link(m[1]) : esc(leaf(m[1]));
    last = m.index + m[0].length;
  }
  return html + esc(s.slice(last));
}
function renderReferences(items, refs) {
  const sourceRows = items
    .map((d) => {
      const refsForDoc = refs.filter((q) => q.id === d.id);
      const status = d.status === 'pending' ? tr('原文可查') : tr('已核对');
      return `<div class="wiki-source">
      <a class="relative" data-source href="${original(d.path, d)}" title="${esc(d.title)}">${thumbnail(d)}<span>
      <strong>${esc(d.label)}</strong><small>${esc(author(d))} · ${day(d.published) || tr('日期未注明')} · ${status}</small></span>${icon('jump', 15)}</a>
      ${
        refsForDoc.length
          ? `<details><summary>${icon('next', 14)}${tr('查看 {0} 处原文', refsForDoc.length)}</summary>
        ${refsForDoc.map((ref) => `<a class="ref-fragment" data-source href="${original(ref.path, d, ref.part)}"><small>${ref.number} · ${esc(roleLabel(ref.role))} · ${d.video && ref.time ? esc(ref.time) : d.kind === 'code' ? esc(ref.location) : `${tr('第 {0} 段', ref.part)}`} ${icon('jump', 12)}</small>${esc(ref.text)}</a>`).join('')}
      </details>`
          : ''
      }</div>`;
    })
    .join('');
  return `<section class="wiki-sources"><h3>${tr('原始资料')} ${count(items.length)}</h3>${sourceRows}</section>`;
}
function article(page, refs) {
  const { path, draft } = page;
  const items = page.ids.map((id) => docs.get(id));
  const badges = (s) =>
    s.refs
      .map((r) => {
        const doc = docs.get(r.id);
        let ref = refs.find((q) => q.id === r.id && q.part === r.part);
        if (!ref) {
          ref = { ...r, path, number: refs.length + 1 };
          refs.push(ref);
        }
        const info =
          doc.label +
          ' · ' +
          (doc.video && r.time ? r.time : doc.kind === 'code' ? r.location : `${tr('第 {0} 段', r.part)}`);
        return `<a class="footnote" data-source href="${original(path, doc, r.part)}" aria-label="${esc(`${tr('查看原文')} ` + ref.number + ' ' + info)}" data-number="${ref.number}">${ref.number}</a>`;
      })
      .join('');
  const g = draft?.guide;
  const guide = g
    ? `<section class="wiki-guide">
    <h3>${esc(g.headline)}</h3><p>${esc(g.takeaway)}</p>
    ${root.dataset.readerBase ? `<a class="study-link" href="#study/${encodeURIComponent(path)}">${tr('阅读专题与应用')} ${icon('next', 14)}</a>` : ''}
    <ol>${
      g.course
        ? g.course
            .map((c) => {
              const section = draft.sections[c.section - 1],
                ref = section.refs[c.pick - 1],
                d = docs.get(ref.id);
              return `<li><strong>${esc(c.label)}</strong><p>${esc(section.heading)}</p><a data-source href="${original(path, d)}">${esc(d.title)}</a></li>`;
            })
            .join('')
        : g.steps.map((s) => `<li><strong>${esc(s.title)}</strong><p>${esc(s.decision)}</p></li>`).join('')
    }</ol>
    <p>${esc(g.scope)}</p>
  </section>`
    : '';
  const body = draft
    ? `<p class="wiki-intro">${prose(draft.intro)}</p>
    ${guide}
    ${draft.sections.map((s) => `<section class="wiki-block"><h3>${esc(s.heading)}</h3><p>${prose(s.body)}<span class="footnotes">${badges(s)}</span></p></section>`).join('')}`
    : items
        .map(
          (d) =>
            `<section class="wiki-block"><h3><a data-source href="${original(path, d)}">${esc(d.label)} ${icon('jump', 18)}</a></h3><p>${esc(reviewCaution(d) || (d.reviewState === 'pending' ? tr('等待审核') : d.brief))}</p>${d.citations.map((c) => `<a class="fallback-quote" data-source href="${original(path, d, c.part)}">${esc(roleLabel(c.role))} · ${esc(c.quote)} ${icon('jump', 16)}</a>`).join('')}</section>`,
        )
        .join('');
  return `<article class="wiki-sheet" data-topic="${esc(path)}">
    <h2 title="${esc(path)}">${esc(leaf(path))}</h2>
    <div class="wiki-meta">${draft ? (page.info.reviewOnly ? tr('综合草稿') : tr('已审核综合')) + (page.info.coverage === 'selected' ? ` · ${tr('依据选段')}` : '') : page.info.status === 'stale' ? tr('来源已变化 · 待更新') : tr('按主题汇集')} · ${items.length} ${tr('篇资料')}</div>
    ${body}
  </article>`;
}
function renderTopics(topics) {
  if (!topics.length) {
    panel.innerHTML = `<div class="empty mini">${tr('这篇资料还没有关联主题')}</div>`;
    return;
  }
  const refs = [],
    sources = new Map();
  const articles = topics.map((path) => {
    const page = pages.get(path);
    for (const id of page.ids) {
      if (!sources.has(id)) sources.set(id, { ...docs.get(id), path });
    }
    return article(page, refs);
  });
  panel.innerHTML = articles.join('') + renderReferences([...sources.values()], refs);
  for (const anchor of panel.querySelectorAll('.footnote')) {
    const ref = refs[Number(anchor.dataset.number) - 1];
    const reveal = () => showTip(anchor, ref);
    anchor.addEventListener('mouseenter', reveal);
    anchor.addEventListener('focus', reveal);
    anchor.addEventListener('mouseleave', hideTip);
    anchor.addEventListener('blur', hideTip);
  }
}
function showTip(anchor, ref) {
  const tip = $('#popover'),
    pos = anchor.getBoundingClientRect(),
    doc = docs.get(ref.id);
  tip.className = 'ref-tip';
  tip.innerHTML = `<strong>${esc(doc.label)}</strong><small>${esc(author(doc))} · ${esc(roleLabel(ref.role))} · ${doc.kind === 'code' || doc.clipping ? esc(ref.location) : `${tr('第 {0} 段', ref.part)}`}</small><p>${esc(ref.text)}</p>`;
  tip.hidden = false;
  tip.style.left =
    Math.max(10, Math.min(pos.x - tip.offsetWidth / 2, innerWidth - tip.offsetWidth - 10)) + 'px';
  tip.style.top = (pos.y > tip.offsetHeight + 20 ? pos.y - tip.offsetHeight - 10 : pos.bottom + 10) + 'px';
}
function hideTip() {
  const tip = $('#popover');
  if (tip.classList.contains('ref-tip')) tip.hidden = true;
}
panel.addEventListener('scroll', hideTip, { passive: true });
