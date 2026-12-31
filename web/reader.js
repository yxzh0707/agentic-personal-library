import { tr, locale, unit, languageHeaders } from './i18n.js';
import { diagramText } from './diagrams.js';
import { displayBlocks, tableView, localReferences } from './prose.js';
import { personalProse } from './personal.js';
import { icon, esc, control } from './icons.js';
export function topicPreview(doc, guides) {
  const g = guides
    .filter(({ path }) => doc.topics.some((t) => t === path || t.startsWith(path + '/')))
    .sort((a, b) => b.path.split('/').length - a.path.split('/').length)[0];
  if (!g) return '';
  return `<section class="topic-preview">
    <h3>${tr('专题总览')} · ${esc(g.path.split('/').at(-1))} <small>${g.approved ? tr('已审核') : tr('草稿')}</small></h3>
    <p>${esc(g.takeaway)}</p>
    <a class="study-link" href="#study/${encodeURIComponent(g.path)}">${tr('查看完整专题与依据')} ${icon('next', 14)}</a>
  </section>`;
}
export const assetURL = (d, n) => '/api/items/' + d.id + '/assets/' + n;
export const thumb = (d) =>
  d.assets.find((f) => f.kind === 'cover') || d.assets.find((f) => f.kind === 'image');
export const author = (d) =>
  (
    d.author ||
    d.handle ||
    (d.href && new URL(d.href).hostname.replace(/^www\./, '')) ||
    {
      conversation: tr('对话记录'),
      note: tr('个人笔记'),
      document: tr('本地文件'),
      memory: tr('记忆记录'),
      code: tr('公式与代码'),
      web: tr('网页资料'),
    }[d.kind]
  ).replace(/[\s\p{Extended_Pictographic}\uFE0F]+$/gu, '');
const shortDate = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' });
const fullDate = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric' });
export const day = (s, full = false) => {
  // A calendar date in source metadata is already a local day.
  const date = new Date(/^\d{4}-\d\d-\d\d$/.test(s) ? s + 'T00:00:00' : s);
  return Number.isFinite(+date) ? (full ? fullDate : shortDate).format(date) : '';
};
export const clipDates = (c) =>
  (c.published ? c.published + ` ${tr('发布')}` : tr('发布日期未注明')) +
  ' · ' +
  c.accessed +
  ` ${tr('查阅')}`;
const roles = {
  user: tr('用户'),
  assistant: tr('AI 助手'),
  author: tr('作者'),
  system: tr('系统'),
  memory: tr('记忆'),
  unknown: tr('未署名'),
  tool: tr('工具'),
};
// Rank navigation only. A title can take the reader to a source without
// turning that title into passage evidence. Preserve browsing order for ties.
export function readingQuery(raw, found) {
  const fold = (s) =>
    String(s ?? '')
      .normalize('NFKC')
      .toLowerCase();
  const key = fold(raw.trim());
  const code = /^[a-z]{1,24}[-_]\d+[a-z0-9]*(?:\.\d+)*(?:[-_][a-z0-9]+)*$/.test(key)
    ? new RegExp('(?<![a-z0-9_-])' + key.replaceAll('.', '\\.') + '(?![a-z0-9_-]|\\.\\d)')
    : null;
  const match = (s) => (code ? code.test(fold(s)) : fold(s).includes(key));
  function priority(d) {
    const titles = [fold(d.label), fold(d.title)];
    if (titles.includes(key)) return 0;
    if (titles.some(match)) return 1;
    if (match(d.author) || d.topics.some(match)) return 2;
    const h = found.get(d.id);
    return !h ? 5 : (h.via ? 4 : 3) + (h.rank || 0) / 1000;
  }
  const scores = new Map();
  function score(d) {
    if (!scores.has(d)) scores.set(d, priority(d));
    return scores.get(d);
  }
  return { match, compare: (a, b) => score(a) - score(b) };
}

export function reviewCaution(d) {
  if (d.trialReview === 'evidence-changed') return tr('试用依据已变化 · 反例仍待本人复核');
  if (d.trialReview === 'pending') return tr('试用收到反例 · 暂停复用');
  if (d.challengeChanged) return tr('反例依据已变化，暂停复用');
  if (d.recheck === 'counterexample') return tr('收到反例 · 等待复核');
  if (d.recheck === 'version') return tr('依据已换版 · 等待复核');
  return d.superseded ? tr('历史版本') : '';
}
export const roleLabel = (r) => roles[r] || r;
export const assetName = (a) =>
  (({ cover: tr('文章封面'), shot: tr('原始截图'), image: tr('正文图片'), video: tr('内嵌视频') })[
    a.kind
  ] || tr('附件')) + (['cover', 'shot'].includes(a.kind) ? '' : ' ' + (a.name.match(/\d+/)?.[0] || ''));
export const sizeLabel = (n) =>
  n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(Math.round(n / 1024), 1) + ' KB';
const stamp = (seconds) =>
  [Math.floor(seconds / 60), seconds % 60].map((n) => String(n).padStart(2, '0')).join(':');
function clipUrl(d, time) {
  if (!/^BV[A-Za-z0-9]{10}$/.test(d.video?.bvid) || !/^\d+:[0-5]\d$/.test(time)) return '';
  const [m, s] = time.split(':').map(Number);
  const at = m * 60 + s;
  return at < d.video.duration ? `https://www.bilibili.com/zh-Hans/video/${d.video.bvid}/?t=${at}` : '';
}
function timeLink(d, time) {
  const target = clipUrl(d, time);
  return target
    ? `<a class="time-link" rel="noopener noreferrer" href="${esc(target)}" aria-label="${tr('查看 B 站时间链接')}  ${esc(time)}" title="${tr('查看 B 站时间链接')}  ${esc(time)}">${icon('play', 12)}${esc(time)}</a>`
    : esc(time || '');
}
const clipNote = (d, time) =>
  d.summary
    ?.split('\n\n')
    .find((p) => p.startsWith(time + '　'))
    ?.slice(time.length + 1);
function frameView(d, part, time) {
  if (!d.frames?.includes(part)) return '';
  const title = author(d) + ' · ' + time + ` · ${tr('放大关键帧')}`;
  return `<a class="study-frame" data-image="${d.id}" data-frame="${part}" data-stamp="${esc(time)}" href="/api/items/${d.id}/frames/${part}" rel="noopener" aria-label="${esc(title)}" title="${esc(title)}"><img src="/api/items/${d.id}/frames/${part}" alt="${esc(title)}" loading="lazy"><span>${icon('expand', 14)} ${tr('放大画面')}</span></a>`;
}
export { stamp, clipUrl, timeLink, clipNote, frameView };
export function thumbnail(d) {
  if (d.video)
    return `<span class="thumb blank video-thumb">${icon('video', 25)}<small>${stamp(d.video.duration)}</small></span>`;
  const a = thumb(d);
  return a
    ? `<span class="thumb" data-focus="${esc(d.coverFocus)}"><img src="${assetURL(d, a.n)}" alt="" loading="lazy"></span>`
    : `<span class="thumb blank">${icon('file', 24)}</span>`;
}
export function bar(d, tab, focus) {
  const tabs = [
    [
      'text',
      d.video ? 'video' : 'book',
      d.video ? tr('时间轴') : d.clipping && !d.reading ? tr('选摘') : tr('原文'),
    ],
  ];
  if (d.assets.some((a) => a.kind === 'shot')) tabs.push(['shot', 'screenshot', tr('截图')]);
  if (d.assets.length) tabs.push(['assets', 'paperclip', tr('附件')]);
  return `<div class="tabs" aria-label="${tr('阅读视图')}">${tabs
    .map(
      ([val, i, label]) =>
        `<button data-action="tab" data-tab="${val}" aria-pressed="${tab === val}">${icon(i, 17)}${label}${val === 'assets' ? '<small>' + d.assets.length + '</small>' : ''}</button>`,
    )
    .join('')}</div>
    <div class="read-tools">${
      tab === 'text'
        ? control('list', 'outline', tr('文章目录')) +
          control('search', 'find', tr('在原文中查找')) +
          `<button title="${tr('阅读设置')}" aria-label="${tr('阅读设置')}" class="icon-button type" data-action="type">Aa</button><span class="divider"></span>`
        : ''
    }
    ${control(focus ? 'shrink' : 'expand', 'focus', focus ? tr('退出专注阅读') : tr('专注阅读'))}</div>`;
}
function annotated(block, citations, localLinks, from = 0, to = block.text.length) {
  const { text, positions } = block;
  const runs = [...block.runs];
  const anchors = new Map();
  const boundaries = new Set([from, to]);
  for (const p of positions) {
    if (p.end <= from || p.start >= to) continue;
    anchors.set(p.start, p.n);
    boundaries.add(p.start);
    citations.forEach((c, index) => {
      if (c.part !== p.n) return;
      const start = text.indexOf(c.quote, p.start);
      if (start < 0 || start + c.quote.length > p.end) return;
      runs.push({ start, end: start + c.quote.length, kind: 'cite', index });
    });
  }
  for (const r of runs) {
    boundaries.add(r.start);
    boundaries.add(r.end);
  }
  const at = [...boundaries].filter((n) => n >= from && n <= to).sort((a, b) => a - b);
  let html = '';
  for (let i = 0; i < at.length - 1; i++) {
    const start = at[i],
      end = at[i + 1];
    if (anchors.has(start)) html += '<' + 'span class="part" id="p-' + anchors.get(start) + '"></span>';
    const active = runs.filter((r) => r.start <= start && r.end >= end);
    const raw = text.slice(start, end);
    let bit = localLinks && !active.some((r) => r.kind === 'link') ? localReferences(raw) : esc(raw);
    if (active.some((r) => r.kind === 'bold')) bit = '<strong>' + bit + '</strong>';
    if (active.some((r) => r.kind === 'italic')) bit = '<em>' + bit + '</em>';
    const cite = active.find((r) => r.kind === 'cite');
    if (cite) bit = `<mark data-cite="${cite.index}" title="${tr('摘录')} ${cite.index + 1}">${bit}</mark>`;
    const link = active.find((r) => r.kind === 'link');
    if (link) bit = `<a href="${esc(link.href)}" rel="noreferrer noopener">${bit}</a>`;
    html += bit;
  }
  return html;
}

function media(d, n, cover = false, dimensions) {
  const f = d.assets.find((x) => x.n === n);
  if (!f) return `<div class="media-missing">${tr('此处有未下载的媒体')}</div>`;
  const path = assetURL(d, n);
  if (f.kind === 'video')
    return `<figure class="movie"><video controls preload="metadata" playsinline src="${path}" aria-label="${assetName(f)}"></video></figure>`;
  const size =
    dimensions?.width && dimensions?.height
      ? `width="${dimensions.width}" height="${dimensions.height}"`
      : ``;
  return `<button class="picture ${cover ? 'cover' : ''}" data-action="view" data-num="${n}" aria-label="${tr('放大{0}', assetName(f))}">
    <img src="${path}" ${size} alt="${assetName(f)}" ${cover ? 'fetchpriority="high"' : 'loading="lazy"'}><span>${icon('magnify')}</span></button>`;
}

export function renderBlocks(d, blocks, prefix = '') {
  let list = '',
    html = '',
    turn = 0;
  let originalIndex = 0;
  const display = displayBlocks(d, blocks);
  display.forEach((b) => {
    const i = originalIndex;
    originalIndex += b.parts?.length || 1;
    const k = b.kind;
    const group = k === 'ordered-list-item' ? 'ol' : k === 'unordered-list-item' ? 'ul' : '';
    if (group !== list) {
      if (list) html += '</' + list + '>';
      if (group) html += '<' + group + '>';
      list = group;
    }
    const attr = `id="block-${i}" class="block" data-part="${b.positions?.[0]?.n || b.parts?.[0]?.positions?.[0]?.n || 1}"`;
    if (b.diagrams) {
      const ids = b.parts
        .slice(1)
        .map((_, j) => `<span id="block-${i + j + 1}"></span>`)
        .join('');
      const body = diagramText(
        b.text,
        (s, start, code) => annotated(b, d.citations, !code, start, start + s.length),
        b.diagrams,
      );
      const role =
        k === 'turn'
          ? `<div>${esc(roleLabel(b.role))} <small>${esc(b.location)} ${esc(b.time || '')}</small></div>`
          : '';
      html += `<section ${attr}>${ids}${role}${body}</section>`;
      return;
    }
    if (b.table) {
      html += `<section ${attr}>${tableView(b, esc, i)}</section>`;
      return;
    }
    const text = annotated(b, d.citations, d.status !== 'personal' && d.kind !== 'code' && k !== 'code');
    if (d.video) {
      const note = clipNote(d, b.time);
      html += `<section class="timeline-cue"><div>${timeLink(d, b.time)} ${esc(b.location)}</div><p ${attr}>${text}</p>${frameView(d, b.positions[0].n, b.time)}${note ? `<aside><strong>${tr('研读')}</strong> ${esc(note)}</aside>` : ''}</section>`;
    } else if (d.kind === 'code')
      html += `<div class="code-row"><span>${esc(b.location)}</span><code ${attr}>${text}</code></div>`;
    else if (d.clipping)
      html += `<section class="clip-passage"><small>${esc(b.location)}</small><p ${attr}>${text}</p></section>`;
    else if (k === 'media') html += media(d, b.media, false, b);
    else if (group) html += `<li ${attr}>${text}</li>`;
    else if (k === 'code') html += `<pre ${attr}><code>${text}</code></pre>`;
    else if (k === 'blockquote') html += `<blockquote ${attr}>${text}</blockquote>`;
    else if (k === 'header-one' || k === 'header-two')
      html += `<h2 ${attr}>${text.replace(/^(<span class="part" id="p-\d+"><\/span>)?#{1,6} /, '$1')}</h2>`;
    else if (k === 'turn')
      html += `<section class="turn" data-person="${esc(b.role)}"><div>${esc(roleLabel(b.role))} <small>${esc(b.location || `${tr('第')} ` + ++turn + ` ${tr('轮')}`)} ${esc(b.time || '')}</small></div><p ${attr}>${text}</p></section>`;
    else html += `<p ${attr}>${text}</p>`;
  });
  if (list) html += '</' + list + '>';
  return prefix ? html.replace(/\bid="(p-|block-)/g, 'id="' + prefix + '-$1') : html;
}
export function readingText(doc) {
  if (!doc.reading?.length) return '';
  if (doc.reading[0].code) {
    const match =
      doc.card.clipping?.url?.match(/#L(\d+)(?:-L(\d+))?$/) || doc.card.href?.match(/#L(\d+)(?:-L(\d+))?$/);
    const first = Number(match?.[1]) || 1,
      last = Number(match?.[2]) || first;
    const lines = doc.reading.map(({ text }, i) => String(i + 1).padStart(4) + '  ' + text);
    const clip = lines.slice(Math.max(first - 3, 0), Math.min(lines.length, last + 2));
    return `<section class="reading-copy code-copy" aria-label="${tr('源码上下文')}"><div class="copy-info timeline-info">${tr('固定版本 · 第 {0}–{1} 行附近 · 仅作阅读对照', first, last)}</div>
      <pre dir="ltr">${esc(clip.join('\n'))}</pre><details><summary>${tr('查看整个源文件 · {0} 行', lines.length)}</summary><pre dir="ltr">${esc(lines.join('\n'))}</pre></details><h3 class="copy-end">${tr('引用的选摘')}</h3></section>`;
  }
  const clip = doc.card.reading;
  return `<section class="reading-copy" aria-label="${tr('网页正文')}"><div class="copy-info timeline-info">${tr('网页文字副本 · {0} 保存 · {1} 查阅', esc(clip.at.slice(0, 10)), esc(doc.card.clipping.accessed))}<br>${tr('已匹配 {0} 段选摘。可在这里核对上下文，正式检索限于选摘。', clip.matched)}</div>
   <div class="copy-text" dir="auto">${doc.reading.map(({ heading, text }) => (heading ? `<h3>${esc(text)}</h3>` : `<p>${esc(text)}</p>`)).join('')}</div>
   <h3 class="copy-end">${tr('已存选摘')}</h3></section>`;
}

// All readers use the same disclosure. A collapsed comparison contains no
// earlier passages. Reopening and paging both check the active versions.
export const editionPanel = (card) =>
  card.hasPrevious && !card.superseded
    ? `<library-editions data-source-id="${card.id}" data-version="${card.sourceVersion}"></library-editions>`
    : '';

const editionDate = new Intl.DateTimeFormat(locale, {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
// Highlight a narrow wording change only at matching positions. Long
// insertions, reorders and unrelated passages stay as independent lists.
const segments = new Intl.Segmenter(locale, { granularity: 'word' });
function editionText(part, other) {
  if (!other || part.part !== other.part || part.role !== other.role) return esc(part.text);
  const units = (s) => Array.from(segments.segment(s), (x) => x.segment);
  const a = units(part.text),
    b = units(other.text);
  const length = Math.min(a.length, b.length);
  let start = 0,
    end = 0;
  while (start < length && a[start] === b[start]) start++;
  while (start + end < length && a.at(-1 - end) === b.at(-1 - end)) end++;
  const before = a.slice(0, start).join('');
  const after = a.slice(a.length - end).join('');
  const edit = a.slice(start, a.length - end).join('');
  if (!edit.trim() || before.length + after.length < Math.max(5, part.text.length / 4))
    return esc(part.text);
  return esc(before) + '<mark>' + esc(edit) + '</mark>' + esc(after);
}
function editionSide(doc, other) {
  const name = doc.historical ? tr('仅见于上版') : tr('仅见于本版');
  const url = '#read/' + doc.id + '/text/';
  const parts = doc.passages
    .map(
      (p, i) => `<a class="edition-part" href="${url + p.part}">
    <small>${tr('第 {0} 段', p.part)}${p.role === 'author' ? '' : ' · ' + esc(roleLabel(p.role))}${icon('next', 13)}</small><span dir="auto">${editionText(p, other?.passages[i])}</span>
  </a>`,
    )
    .join('');
  return `<div class="edition-side">
    <div class="edition-label"><b>${name} · ${doc.total}</b><a href="${url}1" title="${esc(day(doc.captured, true))}" aria-label="${doc.historical ? tr('阅读上版原文') : tr('阅读本版原文')}">${esc(editionDate.format(new Date(doc.captured)))} ${icon('book', 14)}</a></div>
    <div class="edition-list">${parts || `<span class="edition-blank">${tr('无独有段落')}</span>`}</div></div>`;
}
if (typeof customElements !== 'undefined')
  customElements.define(
    'library-editions',
    class extends HTMLElement {
      connectedCallback() {
        this.innerHTML = `<details><summary>${icon('stack', 15)} ${tr('对照上一版')}${icon('down', 15)}</summary><div role="status"></div><div class="edition-content"></div></details>`;
        const box = this.querySelector('details'),
          content = this.querySelector('.edition-content'),
          status = this.querySelector('[role=status]');
        let pending;
        box.ontoggle = () => {
          pending?.abort();
          content.replaceChildren();
          if (box.open) load();
        };
        const load = async (next, priorVersion) => {
          const request = (pending = new AbortController());
          const q = new URLSearchParams({ changes: '1', sourceVersion: this.dataset.version });
          if (next) {
            q.set('part', next);
            q.set('priorVersion', priorVersion);
          }
          const old = content.querySelector('button');
          if (old) old.disabled = true;
          status.textContent = tr('正在对照原段…');
          try {
            const response = await fetch('/api/items/' + this.dataset.sourceId + '?' + q, {
              cache: 'no-store',
              headers: languageHeaders(),
              signal: request.signal,
            });
            if (!response.ok) throw new Error();
            const result = await response.json();
            if (request.signal.aborted || !this.isConnected || !box.open) return;
            const { current, previous, shared, reordered } = result;
            const side = (d) =>
              editionSide(
                d,
                !reordered && previous.total === current.total
                  ? d === previous
                    ? current
                    : previous
                  : undefined,
              );
            status.textContent = '';
            if (!next) {
              const counts =
                tr('两版相同 {0} 段', shared) + (reordered ? ' · ' + tr('共同段落顺序有变化') : '');
              const note =
                previous.total || current.total
                  ? tr('按发言者和原文逐段对照，点段落可查看上下文。')
                  : tr('没有独有段落。');
              content.innerHTML = `<div class="edition-note"><b>${counts}</b><span>${note}</span></div><div class="edition-sides">${side(previous)}${side(current)}</div>`;
            } else {
              const lists = content.querySelectorAll('.edition-list');
              [previous, current].forEach((doc, i) => {
                if (!doc.passages.length) return;
                const temp = document.createElement('div');
                temp.innerHTML = side(doc);
                lists[i].append(...temp.querySelectorAll('.edition-part'));
              });
            }
            const button = old ?? document.createElement('button');
            if (result.next) {
              button.type = 'button';
              button.disabled = false;
              button.textContent = tr(
                '继续对照 · 还剩 {0} 段',
                Math.max(0, current.total - result.next + 1) +
                  Math.max(0, previous.total - result.next + 1),
              );
              button.onclick = () => load(result.next, previous.sourceVersion);
              if (!old) content.append(button);
            } else old?.remove();
            if (next) {
              const first = content.querySelector(`.edition-list .edition-part:nth-child(${next})`);
              first?.focus({ preventScroll: true });
              first?.scrollIntoView({ block: 'nearest' });
            }
          } catch {
            if (request.signal.aborted || !this.isConnected) return;
            content.replaceChildren();
            status.textContent = tr('无法对照这两个版本，请刷新后重试。');
          }
        };
        this.stop = () => pending?.abort();
      }
      disconnectedCallback() {
        this.stop?.();
      }
    },
  );

export function original({ card: d, blocks, minutes, reading }) {
  const cover = d.assets.find((f) => f.kind === 'cover');
  const name = d.status === 'personal' ? tr('特殊标记') : author(d);
  const ext = d.href
    ? `<a class="source" href="${esc(d.href)}" rel="noopener noreferrer" title="${esc(d.href)}">${d.video ? tr('B 站原片') : d.handle ? tr('原帖链接') : tr('原始网页')}${icon('link', 14)}</a>`
    : '';
  return `<article class="reading">
    <h1 dir="auto">${esc(d.title)}</h1>
    <div class="byline">
      <span class="who"><span class="avatar">${esc(name.slice(0, 1).toUpperCase())}</span><strong title="${d.handle ? '@' + esc(d.handle) : esc(name)}">${esc(name)}</strong></span>
      <span class="date">${day(d.published, true) || tr('发布日期未注明')}</span>
      <span class="read-time">${icon('clock', 14)}${d.video ? `${tr('原片')} ` + stamp(d.video.duration) : `${tr('约')} ` + minutes + ` ${tr('分钟')}`}</span>${ext}
    </div>
    ${reviewCaution(d) ? `<div class="timeline-info">${reviewCaution(d)}</div>` : ''}
    ${d.video ? `<div class="timeline-info">${tr('视频文字摘录 · 点击时间可复制原片对应时间点的链接')}</div>` : ''}
    ${d.clipping && !reading ? `<div class="timeline-info">${tr('网页选摘 · 共')} ` + blocks.length + ` ${unit('段', blocks.length)} · ` + esc(d.clipping.accessed) + ` ${tr('查阅。可复制来源链接核对全文。')}</div>` : ''}
    ${editionPanel(d)}
    ${readingText({ card: d, reading })}
    ${cover ? media(d, cover.n, true) : ''}
    <div class="prose" dir="auto">${d.status === 'personal' ? personalProse({ card: d, blocks }) : renderBlocks(d, blocks)}</div>
    <footer class="end"><span>${d.video || d.clipping ? tr('摘录结束') : tr('原文结束')}</span>${ext}<button data-action="top">${tr('回到顶部')} ${icon('up', 14)}</button></footer>
  </article>`;
}
export function screenshots(d) {
  return `<section class="gallery shots"><div class="gallery-heading"><h2>${tr('原始截图')}</h2><button class="subbtn" data-action="tab" data-tab="text">${tr('返回原文')} ${icon('next', 15)}</button></div>
    ${d.assets
      .filter((a) => a.kind === 'shot')
      .map((a) => media(d, a.n))
      .join('')}</section>`;
}
export function gallery(d) {
  return `<section class="gallery"><div class="gallery-heading"><h2>${tr('全部附件')} <small>${d.assets.length}</small></h2><span>${sizeLabel(d.assets.reduce((sum, f) => sum + f.size, 0))}</span></div>
    <div class="tiles">${d.assets
      .map((a) => {
        const url = assetURL(d, a.n),
          video = a.kind === 'video';
        return `<div class="tile">
        <button class="preview ${a.kind}" data-action="view" data-num="${a.n}" aria-label="${tr('查看{0}', assetName(a))}">
          ${video ? `<video src="${url}#t=0.1" muted playsinline preload="metadata"></video><span>${icon('play', 20)}</span>` : `<img src="${url}" alt="" loading="lazy">`}
        </button>
        <div class="metadata"><div><b>${assetName(a)}</b><small>${esc(a.name.split('.').pop().toUpperCase())} · ${sizeLabel(a.size)}</small></div>
        <a class="icon-button" href="${url}?download=1" title="${tr('下载')}" aria-label="${tr('下载{0}', assetName(a))}" download>${icon('download', 17)}</a></div>
      </div>`;
      })
      .join('')}</div></section>`;
}
export function lightbox(d, a, index) {
  const mediaUrl = assetURL(d, a.n);
  return `<div class="view-toolbar"><strong>${assetName(a)}</strong><span>${index + 1} / ${d.assets.length}</span>
    <div>${a.kind !== 'video' ? control('magnify', 'zoom', tr('切换原始大小')) : ''}
    <a class="icon-button" href="${mediaUrl}?download=1" aria-label="${tr('下载附件')}" download title="${tr('下载')}">${icon('download')}</a>
    ${control('close', 'close-view', tr('关闭预览'), '', 22)}</div></div>
    <div class="light-stage">${a.kind === 'video' ? `<video controls playsinline src="${mediaUrl}"></video>` : `<img src="${mediaUrl}" alt="${assetName(a)}" data-action="zoom">`}</div>
    ${d.assets.length > 1 ? control('prev', 'prev-asset', tr('上一个附件'), '', 24) + control('next', 'next-asset', tr('下一个附件'), '', 24) : ''}`;
}
