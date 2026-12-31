import { tr, locale, unit } from './i18n.js';
import { diagramText } from './diagrams.js';
import { $, $$, esc, icon, api, empty, spin, copy } from './ui.js';
import { author, clipDates, stamp, clipUrl, timeLink, clipNote, frameView, roleLabel } from './reader.js';
import { reviewButtons } from './decisions.js';
import { guideHTML, bindGuide, guideMarkdown } from './guide.js';
import { projectURL, groupStats, groupURL } from './graph.js';
const linkTo = (path) => '#study/' + encodeURIComponent(path);
const editionLink = (p) => linkTo(p.path) + '?rev=' + p.published.info.revision;
const deepLink = (p, to) => linkTo(p.path) + '?rev=' + p.info.revision + '&' + to;
const reader = (d, n) => '#read/' + d.id + (n ? '/text/' + n : '');
const partLabel = (d, r) =>
  d.video && r.time ? r.time : d.kind === 'code' || d.clipping ? r.location : tr('第 {0} 段', r.part);
const label = (d, r) => {
  const name = !d.handle && !d.video ? Array.from(d.label).slice(0, 32).join('') : author(d);
  return `${name} · ${partLabel(d, r)}`;
};
const stateName = ({ info }) =>
  ({
    approved: tr('已审核'),
    draft: tr('待审阅'),
    missing: tr('待整理'),
    stale: tr('来源有变化'),
    previous: tr('上版对照'),
    withdrawn: tr('已撤回'),
  })[info.status];
const quoteArg = (s) => "'" + s.replaceAll("'", "'\\''") + "'";
function studyAction(p) {
  if (p.info.status === 'previous') return '';
  if (p.draft || p.info.status === 'withdrawn') return reviewButtons(p, 'study');
  return `<button class="quiet study-command" data-command="${esc('./library synthesize ' + quoteArg(p.path))}" title="${tr('运行时会把所选主题的原文片段发送给 已接入的 Agent')}">${icon('copy', 14)}${tr('复制整理命令')}</button>`;
}
const placeName = (atlas, path) => atlas.locate(path)?.label || path.split('/').join(' / ');

function changeCounts({ added, revised, removed }) {
  return [
    added && tr('新增 {0} 份', added),
    revised && tr('修订 {0} 份', revised),
    removed && tr('移出 {0} 份', removed),
  ]
    .filter(Boolean)
    .join(tr('、'));
}
export function studyChangesLink(item) {
  return `<button class="study-delta-row" data-open-study="${esc(item.path)}">
    <span>${esc(item.path)}<small>${changeCounts(item.fileChanges ?? item.changes ?? item)}${item.mode ? ' · ' + (item.mode === 'supplement' ? tr('可对照上版') : tr('需复核')) : ''}</small></span>${icon('next', 14)}
  </button>`;
}
export function changeBrief({ items, source, mentions, links, linksPartial, total, next }) {
  return `<section class="brief-view wiki-check" aria-label="${tr('专题变动')}">
    <div class="brief-head"><strong>${tr('专题变动')}</strong><small>${tr('{0} 个专题', total)}</small></div>
    ${total ? items.map(studyChangesLink).join('') : `<p>${tr('当前范围内没有受影响的已有专题。')}</p>`}
    ${next ? `<button class="quiet" data-more-studies="${next}">${tr('下一批')}</button>` : ''}
    ${
      links?.length
        ? `<p class="brief-note">${tr('以下专题的原件与本篇有直接链接。可核对关联，不会自动改写专题。')}</p>
    ${links
      .map(
        ({ path, direction, from }) => `<div class="study-delta-row">
      <button data-open-study="${esc(path)}"><span>${esc(path)}<small>${direction === 'incoming' ? tr('原件引用了本篇') : tr('本篇引用了原件')}</small></span></button>
      <button class="quiet" data-read-pin="${from.id}" data-rev="${from.revision}" data-pin="${from.part}">${tr('核对第 {0} 段', from.part)}</button>
    </div>`,
      )
      .join('')}`
        : ''
    }
    ${linksPartial ? `<p class="brief-note">${tr('只检查了部分关联链接。')}</p>` : ''}
    ${
      mentions?.length
        ? `<p class="brief-note">${tr('原文还提到以下专题。点击核对原段，归类和结论均未改变。')}</p>
      ${mentions.map(({ path, part }) => `<button class="study-delta-row" data-read-pin="${source.id}" data-rev="${source.revision}" data-pin="${part}"><span>${esc(path)}</span><small>${tr('第 {0} 段', part)}</small></button>`).join('')}`
        : ''
    }
  </section>`;
}
function changeNote(info) {
  const { mode, retained, affectedSections } = info.maintenance;
  if (mode === 'supplement') return tr('原有 {0} 份资料的引用仍可核对。新增内容尚未纳入上版。', retained);
  if (affectedSections.length)
    return tr('上版第 {0} 节的依据已变化。已隐藏旧稿，请先核对现有原件。', affectedSections.join(tr('、')));
  return tr('目录已更新，旧综合已隐藏。请回到原件核对变动。');
}
function reviewPanel(page, byId) {
  if (!page.info.reviewOnly) return '';
  const { update } = page.info;
  const counts = update?.passages;
  const pairs = page.comparisons || [];
  if (!update && !pairs.length) return '';
  const compare = (pair) =>
    `<div class="study-pair">${pair
      .map(({ id, part, text }) => {
        const doc = byId.get(id);
        return `<a href="${reader(doc, part)}">
      <small>${esc(doc.label)} · ${tr('第 {0} 段', part)} ${icon('jump', 12)}</small>${esc(text)}
    </a>`;
      })
      .join('')}</div>`;
  return `<div class="study-delta study-check">
    ${
      update
        ? `<div class="study-revision">
      <strong>${tr('本次更新')} · ${changeCounts(update)}</strong>
      ${counts ? `<small>${tr('换版变化 {0} 段，提供 {1} 段，引用 {2} 段', counts.added, counts.selected, counts.cited)}</small>` : ''}
      ${counts && !counts.cited ? `<small>${tr('草稿没有引用本版变化的段落，请先核对。')}</small>` : ''}
      ${
        counts && page.gaps?.length
          ? `<details class="study-gaps">
        <summary>${tr('还有 {0} 段变化未提供，逐篇定位首个遗漏段', counts.added - counts.selected)}</summary>
        ${page.gaps
          .map(({ id, part }) => {
            const doc = byId.get(id);
            return `<a class="study-delta-row" href="${reader(doc, part)}"><span>${esc(doc.label)}</span><small>${tr('第 {0} 段', part)}</small>${icon('next', 14)}</a>`;
          })
          .join('')}
      </details>`
          : ''
      }
      ${update.sections.map(({ section: part }) => `<a class="study-delta-row" href="${deepLink(page, 'part=' + part)}"><small>${part}</small><span>${esc(page.draft.sections[part - 1].heading)}</span>${icon('next', 14)}</a>`).join('')}
    </div>`
        : ''
    }
    ${
      pairs.length
        ? `<div class="study-values"><strong>${tr('核对数值')}</strong>
      <small>${tr('相同表述里出现了不同数值。请先核对时间、范围和适用条件。')}</small>
      ${pairs.map(compare).join('')}</div>`
        : ''
    }
    ${update ? `<small>${tr('章节链接只标出原件变化。批准会采纳整份专题。')}</small>` : ''}
    </div>`;
}
function updatePanel(page, byId, online) {
  const { updates, changes } = page.info;
  if (!updates) return '';
  const rows = [...updates.added, ...updates.revised].map((id, i) => {
    const doc = byId.get(id);
    if (!doc) return '';
    const edit = page.edits?.[id];
    const kind = edit ? tr('已换版') : i < updates.added.length ? tr('新增') : tr('修订');
    const detail =
      edit &&
      [
        tr('本版独有 {0} 段，上版独有 {1} 段', edit.added, edit.removed),
        edit.reordered && tr('段落顺序有变'),
        edit.first && tr('核对第 {0} 段', edit.first),
      ]
        .filter(Boolean)
        .join(' · ');
    return `<a class="study-delta-row" href="${reader(doc, edit?.first)}"><small>${kind}</small><span>${esc(doc.label)}${detail ? `<br><small>${detail}</small>` : ''}</span>${icon('next', 14)}</a>`;
  });
  const action = online
    ? `<button class="secondary" data-ask-topic="${esc(page.path)}" data-update-study>${icon('refresh', 15)}${tr('让助手更新专题')}</button>`
    : studyAction(page);
  const total = rows.length;
  return `<section class="study-delta" aria-label="${tr('专题变动')}">
    <header><div><strong>${changeCounts(page.info.fileChanges ?? changes)}</strong>
    <p>${changeNote(page.info)}</p></div>${action}</header>
    ${online ? `<small>${tr('点击后把本主题的原文选段交给接入的 Agent。先预览，由你决定是否保存草稿。')}</small>` : ''}
    ${rows.slice(0, 3).join('')}
    ${total > 3 ? `<details><summary>${tr('再看 {0} 份变动原件', total - 3)}</summary>${rows.slice(3).join('')}</details>` : ''}
    <a class="study-delta-all" href="#wiki/${encodeURIComponent(page.path)}">${tr('查看当前全部原件')} ${icon('next', 12)}</a>
    </section>`;
}
function directory(main, pages, atlas) {
  const review = location.hash === '#study?pending';
  const updates = location.hash === '#study?updates';
  const pending = pages.filter((p) => p.info.status === 'draft');
  const changed = pages.filter((p) => p.info.maintenance);
  const list = pages
    .filter((p) => (updates ? p.info.maintenance : !review || p.info.status === 'draft'))
    .sort((a, b) =>
      updates
        ? Number(b.info.maintenance.mode === 'recheck') - Number(a.info.maintenance.mode === 'recheck') ||
          a.info.sourceCount - b.info.sourceCount
        : Number(b.info.guided) - Number(a.info.guided) ||
          b.info.sourceCount - a.info.sourceCount ||
          a.path.localeCompare(b.path, locale),
    );
  main.innerHTML = `<div class="study index-study"><h1>${tr('专题研读')} <small>${list.length}</small></h1>
 <p>${updates ? tr('只列已有研读稿且来源发生变化的专题。先看变动的原件，需要时再更新。') : tr('把同一主题的多份原文串成一条学习路径。先弄清要解决的问题，再跟着案例看证据，最后尝试应用。待审稿供你核对，只有审核通过的版本能用于正式问答。')}</p>
 <div class="study-filters">
 <nav class="study-editions study-filter" aria-label="${tr('筛选专题')}">
   <a href="#study" ${review || updates ? '' : 'aria-current="page"'}>${tr('全部')} ${pages.length}</a>
   <a href="#study?updates" ${updates ? 'aria-current="page"' : ''}>${tr('有变动')} ${changed.length}</a>
   <a href="#study?pending" ${review ? 'aria-current="page"' : ''}>${tr('待审阅')} ${pending.length}</a>
 </nav>
 ${list.length ? `<label class="study-search">${icon('search', 16)}<input type="search" maxlength="100" placeholder="${tr('筛选专题或领域')}" aria-label="${tr('筛选专题或领域')}" data-filter-study></label>` : ''}
 </div>
 <p class="no-study" hidden>${tr('没有匹配的专题。')}</p>
 ${updates && !list.length ? `<p>${tr('已有研读稿没有需要核对的来源变动。')}</p>` : ''}
 ${review && !list.length ? `<p>${tr('当前没有待审专题。')}</p>` : ''}
 <div class="study-list">${list
   .map((p) => {
     const { info, draft } = p;
     const title = draft?.guide?.headline || placeName(atlas, p.path).split(' / ').at(-1);
     const desc = info.maintenance ? changeNote(info) : draft?.guide?.takeaway || draft?.intro || '';
     return `<article class="study-entry"><a href="${draft || p.published || info.maintenance ? linkTo(p.path) : '#wiki/' + encodeURIComponent(p.path)}">
   <div class="study-type" title="${esc(p.path)}">${icon(draft?.guide ? 'book' : 'stack', 15)}${esc(placeName(atlas, p.path))}</div>
   ${title === p.path && !draft && !info.maintenance ? '' : `<h2>${esc(title)} ${icon('next', 17)}</h2>`}${desc ? `<p>${esc(desc)}</p>` : ''}</a>
   <footer><span>${info.maintenance ? changeCounts(info.fileChanges ?? info.changes) : tr('{0} 份资料', info.sourceCount) + ' · ' + stateName(p)}${info.coverage === 'selected' ? ` · ${tr('选段')}` : ''}</span>
     ${p.published ? `<a class="edition-link" href="${editionLink(p)}">${tr('生效中 · 第 {0} 版', p.published.info.revision)}</a>` : ''}
     ${info.maintenance ? `<a class="edition-link" href="${linkTo(p.path)}">${tr('查看变动')} ${icon('next', 13)}</a>` : studyAction(p)}</footer></article>`;
   })
   .join('')}</div></div>`;
  const field = $('[data-filter-study]', main);
  if (field) {
    const rows = $$('.study-entry', main);
    field.oninput = () => {
      const q = field.value.trim().toLocaleLowerCase();
      let matches = 0;
      rows.forEach((row, i) => {
        const p = list[i];
        row.hidden = ![
          p.path,
          placeName(atlas, p.path),
          ...(atlas.locate(p.path)?.project.aliases || []),
          p.draft?.guide?.headline,
          p.draft?.guide?.takeaway,
          p.draft?.intro,
        ].some((t) => t?.toLocaleLowerCase().includes(q));
        if (!row.hidden) matches++;
      });
      $('.no-study', main).hidden = matches > 0;
    };
  }
}
function trail(p, available, atlas) {
  const parent = p.path.split('/').slice(0, -1).join('/');
  const family = available.filter(
    (o) => o.path === parent || o.path.split('/').slice(0, -1).join('/') === p.path,
  );
  const place = atlas.locate(p.path);
  const mentions = atlas.mentions.filter((m) => m.path === p.path);
  const context = place
    ? `<a href="${projectURL(place.project.id)}" title="${esc(p.path)}">${icon('network', 15)}${esc(place.label)}</a>`
    : '';
  const groups = atlas.groups.filter((g) => g.path === p.path);
  const log =
    mentions.length || groups.length
      ? `<details class="study-mentions"><summary>${icon('flask', 15)}${groups.length ? `${tr('相关实验')} · ` + groupStats(groups) : `${tr('直接提到本专题的实验反馈')} · ` + mentions.length} ${icon('down', 14)}</summary>
    ${groups.map((g) => `<a href="${groupURL(g)}">${esc(g.name)} <small>${tr('{0} 条记录', g.total)}</small>${icon('next', 14)}</a>`).join('')}
    ${groups.length && mentions.length ? `<p>${tr('以下 {0} 条反馈直接提到本专题', mentions.length)}</p>` : ''}
    ${mentions.map((m) => `<a href="#experiments/${encodeURIComponent(m.project)}/${encodeURIComponent(m.id)}">${esc(m.title)} <small>${esc(m.version)}</small>${icon('next', 14)}</a>`).join('')}</details>`
      : '';
  return `<nav class="study-trail" aria-label="${tr('相关专题')}"><a href="#study">${tr('全部专题')}</a>${context}${family.map((o) => `<a href="${linkTo(o.path)}">${o.path === parent ? '↑' : '↳'} ${esc(o.path.split('/').at(-1))}</a>`).join('')}<span>${p.info.revision ? `${tr('第 {0} 版', p.info.revision)} · ` : ''}${p.info.sourceCount} ${unit('份资料', p.info.sourceCount)}</span>${studyAction(p)}</nav>${log}`;
}

const key = (r) => r.id + '/' + r.part;
const statusName = (d) =>
  ({ raw: tr('原文已入库'), pending: tr('整理待审'), source: tr('仅原文'), approved: tr('整理已审') })[
    d.reviewState ?? d.status
  ];
const md = (s) =>
  String(s)
    .replace(/([\\`*_[\]<>#|!])/g, '\\$1')
    .replace(/\n/g, ' ');
function prose(text, pages) {
  return diagramText(String(text), (part, _, code) => (code ? esc(part) : proseLinks(part, pages)));
}
function proseLinks(text, pages) {
  return text
    .split(/(\[\[[^[\]\n]+\]\])/g)
    .map((s, i) => {
      if (!(i % 2)) return esc(s);
      const path = s.slice(2, -2),
        label = esc(path.split('/').at(-1)),
        p = pages.find((x) => x.path === path);
      if (!p) return label;
      const dest = p.draft || p.published ? linkTo(path) : '#wiki/' + encodeURIComponent(path);
      return `<a class="study-ref" href="${esc(dest)}">${label}</a>`;
    })
    .join('');
}

function markdown(p, byId, refs, sourceTitle, stats) {
  const cite = (r) => {
    const d = byId.get(r.id),
      url = clipUrl(d, r.time);
    return `[${md(label(d, r))}](${url || location.origin + '/' + reader(d, r.part)})`;
  };
  const out = [
    `# ${md(p.path)}`,
    '',
    `> ${p.info.reviewOnly ? tr('研读草稿') : tr('已审核专题')}${p.info.coverage === 'selected' ? ` · ${tr('依据原文选段')}` : ''} · ${new Date().toLocaleDateString(locale)} ${tr('导出。以下为 Agent 综合，保留作者与导出时的审核状态。最新版本请在本机工作台核对。')}`,
    `> ${tr('取材范围')} · ${stats.join(' · ')}`,
    '',
    ...(p.draft.guide ? guideMarkdown(p, cite, sourceTitle) : [p.draft.intro]),
  ];
  for (const s of p.draft.sections) {
    out.push(
      '',
      `${p.draft.guide ? '###' : '##'} ${md(s.heading)}`,
      '',
      s.body,
      '',
      s.refs.map(cite).join('　'),
    );
  }
  out.push('', tr('## 来源与摘录'), '');
  for (const id of p.ids) {
    const d = byId.get(id);
    out.push(
      `### ${md(d.title)}`,
      '',
      `${md(author(d))}${d.clipping ? ` · ${tr('网页选摘')} · ` + md(clipDates(d.clipping)) : ''} · ${statusName(d)} · ${tr('版本 {0} · [本机资料]({1})', d.revision, location.origin + '/' + reader(d))}${d.href && !d.video ? ` · ${tr('[原始网页](')}<${d.href}>)` : ''}`,
      '',
    );
    for (const r of refs.filter((x) => x.id === id).sort((a, b) => a.part - b.part)) {
      const url = clipUrl(d, r.time);
      const frame = d.frames?.includes(r.part)
        ? `　${tr('[本机关键帧]({0}/api/items/{1}/frames/{2})', location.origin, d.id, r.part)}`
        : '';
      out.push(
        `- [${md(partLabel(d, r))}](${url || location.origin + '/' + reader(d, r.part)}) ${d.kind === 'code' || d.clipping ? '' : md(r.location || roleLabel(r.role)) + '　'}${md(r.text)}${frame}`,
      );
      const note = d.video && clipNote(d, r.time);
      if (note) out.push(`  ${tr('- 研读说明')}　` + md(note));
    }
    out.push('');
  }
  return out.join('\n');
}
function download(text, name) {
  const a = document.createElement('a');
  const objectURL = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
  a.href = objectURL;
  a.download = name.replace(/[\\/:*?"<>|]+/g, '-') + tr('-研读稿.md');
  a.click();
  setTimeout(() => URL.revokeObjectURL(objectURL), 1000);
}
function inspect(d, r, comparison) {
  const note = d.video && clipNote(d, r.time);
  return `<div class="evidence-head"><span>${icon(d.video ? 'video' : 'quote', 17)}${d.video ? tr('原片摘录') : d.clipping ? esc(r.location) : tr('原文摘录')}</span><span class="badge ${d.status}">${statusName(d)}</span></div>
  <h3>${esc(d.label)}</h3>
  <div class="by-source">${esc(d.video || d.kind === 'code' ? r.location : author(d) + ' · ' + (d.clipping ? clipDates(d.clipping) : roleLabel(r.role)))}</div>
  <blockquote${d.kind === 'code' ? ' class="quote-code"' : ''}>${esc(r.text)}</blockquote>
  ${frameView(d, r.part, r.time)}
  ${note ? `<div class="reading-comment"><b>${tr('研读说明')}</b><p>${esc(note)}</p></div>` : ''}
  <div class="jump-row">${d.video ? timeLink(d, r.time) : ''}<a class="quiet" rel="noopener" href="${reader(d, r.part)}">${d.video ? tr('查看时间轴') : d.kind === 'code' ? tr('定位原代码') : tr('定位原段落')} ${icon('book', 15)}</a></div>
  ${d.video ? `<small>${tr('点击时间可复制原片对应时间点的链接')}</small>` : d.href ? `<a class="study-ref source-link" rel="noopener noreferrer" href="${esc(d.href)}">${tr('来源链接')} ${icon('link', 13)}</a>` : ''}
  ${comparison ? '' : reviewButtons(d)}`;
}
async function study(main, path, docs, atlas, online) {
  main.innerHTML = `<div class="empty" id="loading-study">${spin()}${tr('正在读取专题')}</div>`;
  const pending = $('#loading-study', main);
  try {
    const { pages, docs: wikiDocs } = await api(
      'wiki?study=' + encodeURIComponent(path || '') + (path ? '&compare' : ''),
    );
    if (!pending.isConnected) return;
    const byId = new Map(docs.map((d) => [d.id, d]));
    if (
      wikiDocs.some(
        (item) =>
          byId.get(item.id)?.revision !== item.revision || byId.get(item.id)?.status !== item.status,
      )
    ) {
      main.innerHTML = empty(
        'refresh',
        tr('资料有变化'),
        tr('请刷新，按最新版本核对引文。'),
        `<button class="secondary" data-do="sync">${tr('刷新资料')}</button>`,
      );
      return;
    }
    const available = pages.filter((p) => p.draft || p.published);
    const bindCommands = () =>
      $$('.study-command', main).forEach((btn) => {
        btn.onclick = () => copy(btn.dataset.command);
      });
    if (!path && pages.length) {
      directory(main, pages.filter(atlas.listed), atlas);
      bindCommands();
      return;
    }
    const selected = pages.find((p) => p.path === path);
    if (
      selected?.info.maintenance &&
      !selected.published &&
      !selected.previous &&
      !location.hash.includes('?')
    ) {
      main.innerHTML = `<div class="study index-study">
        <nav class="study-trail"><a href="#study?updates">← ${tr('有变动')}</a></nav>
        <h1>${esc(placeName(atlas, path))}</h1>
        ${updatePanel(selected, byId, online)}
        </div>`;
      bindCommands();
      return;
    }
    if (selected?.previous) available.push(selected);
    if (!selected || !available.includes(selected)) {
      main.innerHTML = empty(
        'book',
        path ? tr('这个专题暂无可用综述') : tr('还没有专题研读稿'),
        path
          ? tr('来源可能已变动。可以先查看当前主题，再据此重新整理。')
          : tr('有可追溯的综述后，就能在这里逐条核对原文。'),
        `<a class="secondary" href="${path ? '#wiki/' + encodeURIComponent(path) : '#wiki'}">${tr('查看主题 Wiki')}</a>${available.length ? `<a class="quiet" href="#study">${tr('其他专题')}</a>` : ''}`,
      );
      return;
    }
    const query = new URLSearchParams(location.hash.split('?')[1]);
    // A saved link can only open its exact, still valid edition. A newer
    // draft must never be substituted for the cited approved text.
    const usePublished =
      selected.published &&
      (!selected.draft || query.get('rev') === String(selected.published.info.revision));
    const p = usePublished
      ? { path: selected.path, ...selected.published }
      : selected.previous
        ? { path: selected.path, ...selected.previous }
        : selected;
    const part = Number(query.get('part'));
    const useIndex = p.draft.guide?.applications.findIndex((a) => a.label === query.get('use')) ?? -1;
    if (
      query.size &&
      (query.get('rev') !== String(p.info.revision) ||
        query.size !== new Set(query.keys()).size ||
        [...query.keys()].some((k) => !['rev', 'part', 'use'].includes(k)) ||
        (query.has('part') && query.has('use')) ||
        (query.has('part') && (!Number.isInteger(part) || part < 1 || part > p.draft.sections.length)) ||
        (query.has('use') && useIndex < 0))
    ) {
      main.innerHTML = empty(
        'book',
        tr('请核对专题版本'),
        tr('此链接的版本或位置与当前研读稿不符。请从总览核对最新内容。'),
        `<a class="secondary" href="${linkTo(p.path)}">${tr('查看当前专题')}</a>`,
      );
      return;
    }
    const items = p.ids.map((id) => byId.get(id));
    const refs = [...new Map(p.draft.sections.flatMap((s) => s.refs).map((r) => [key(r), r])).values()];
    const isVideo = items.every((d) => d.video);
    const videos = items.filter((d) => d.video).length;
    const clips = items.filter((d) => d.clipping).length;
    const copies = items.filter((d) => d.clipping && d.reading).length;
    const codes = items.filter((d) => d.kind === 'code').length;
    const creators = new Set(items.map((d) => author(d))).size;
    const total = items.reduce((n, d) => n + (d.video?.duration || 0), 0);
    const stills = items.reduce((n, d) => n + (d.frames?.length || 0), 0);
    const sourceTitle = isVideo ? tr('原片与分歧') : tr('原文与分歧');
    const pendingCount = items.filter((d) => (d.reviewState ?? d.status) === 'pending').length;
    const stats = isVideo
      ? [
          items.length + ` ${tr('份视频选摘')}`,
          creators + ` ${tr('位 UP 主')}`,
          `${tr('约')} ` + Math.max(1, Math.round(total / 60)) + ` ${tr('分钟')}`,
        ]
      : [
          videos && videos + ` ${tr('份视频选摘')}`,
          codes && codes + ` ${tr('份代码')}`,
          clips && clips + ` ${tr('份网页选摘')}`,
          items.length - codes - videos - clips &&
            items.length - codes - videos - clips + ` ${tr('份文档')}`,
        ].filter(Boolean);
    stats.push(refs.length + ` ${tr('处引用')}`);
    if (copies) stats.push(copies + ` ${tr('份附阅读副本')}`);
    if (stills) stats.push(stills + ` ${tr('张关键帧')}`);
    const summary = `<div class="study-stats" aria-label="${tr('取材范围')}">${stats.map((x) => `<span>${esc(x)}</span>`).join('')}</div>`;
    main.innerHTML = `<div class="study">
    <div class="study-top">
     <label>${icon('book', 19)}${tr('专题研读')}<select id="study-select" aria-label="${tr('选择研读专题')}">${available.map((o) => `<option value="${esc(o.path)}" ${o === selected ? 'selected' : ''}>${esc(placeName(atlas, o.path))}</option>`).join('')}</select></label>
     ${selected.previous ? `<small>${tr('上版对照')}</small>` : `<button id="study-save" class="secondary">${icon('download', 16)}${tr('导出研读稿')}</button>`}
    </div>
    ${trail(p, available, atlas)}
    ${updatePanel(selected, byId, online)}
    ${
      selected.published
        ? `<nav class="study-editions" aria-label="${tr('专题版本')}">
      <a href="${editionLink(selected)}" ${usePublished ? 'aria-current="page"' : ''}>${tr('生效中 · 第 {0} 版', selected.published.info.revision)}</a>
      ${selected.draft ? `<a href="${linkTo(selected.path)}" ${!usePublished ? 'aria-current="page"' : ''}>${tr('待审 · 第 {0} 版', selected.info.revision)}</a>` : ''}
      <small>${selected.draft ? tr('正式问答仅引用生效版。') : tr('最新稿') + stateName(selected) + tr('，当前展示仍可引用的版本。')}</small></nav>`
        : ''
    }
    ${p.draft.guide ? `${guideHTML(p, byId, sourceTitle, summary, reviewPanel(p, byId))}<details id="source-notes"><summary><strong>${sourceTitle}</strong><span>${tr('{0} 份资料 · {1} 处引用', items.length, refs.length)}</span></summary>` : ''}
    <div class="study-columns">
    <article class="study-article">
     ${
       p.draft.guide
         ? ''
         : `<header>
      <div class="study-type">${isVideo ? tr('B 站视频研读') : tr('多篇资料研读')}<i></i>${stateName(p)}${p.info.coverage === 'selected' ? ` · ${tr('依据选段')}` : ''}${pendingCount ? ' · ' + pendingCount + ` ${tr('篇整理待审')}` : ''}</div>
      <h1>${esc(p.path.split('/').at(-1))}</h1>
      ${summary}
      <p class="study-lead">${prose(p.draft.intro, pages)}</p>
     </header>${reviewPanel(p, byId)}`
     }
     ${p.draft.sections
       .map(
         (s, i) => `<section class="study-section">
       <h2><span>${String(i + 1).padStart(2, '0')}</span>${esc(s.heading.replace(/^\d+[　\s]+/, ''))}<button type="button" class="quiet part-link" title="${tr('复制本节链接')}" aria-label="${tr('复制第 {0} 节链接', i + 1)}" data-location="part=${i + 1}">${icon('link', 16)}</button></h2>
       <p>${prose(s.body, pages)}</p>
       <div class="proofs">${s.refs
         .map((r, j) => {
           const d = byId.get(r.id);
           const changed =
             p.info.reviewOnly &&
             p.info.update?.sections.find((c) => c.section === i + 1)?.picks.includes(j + 1);
           return `<button class="proof" ${changed ? 'data-changed' : ''} data-proof="${refs.findIndex((x) => key(x) === key(r))}" aria-expanded="false" title="${esc(d.label + ' · ' + r.location)}">${icon(d.video ? 'video' : 'quote', 15)}${changed ? tr('有变动') + ' · ' : ''}${esc(label(d, r))}</button>`;
         })
         .join('')}</div></section>`,
       )
       .join('')}
     <footer class="study-footer"><a class="quiet" href="#wiki/${encodeURIComponent(p.path)}">${tr('浏览主题 Wiki')} ${icon('next', 14)}</a><button class="quiet" id="study-top">${tr('返回顶部')} ${icon('up', 14)}</button></footer>
    </article>
    <aside class="study-side">
     <section id="proof-view" aria-live="polite"></section>
     <div class="study-sources"><h3>${tr('全部来源')} <small>${items.length}</small></h3>
      ${items.map((d) => `<a rel="noopener" data-source-id="${d.id}" href="${reader(d)}" title="${esc(d.title)}">${icon(d.video ? 'video' : 'file', 17)}<span>${esc(d.label)}<small>${esc(author(d))} · ${d.video ? stamp(d.video.duration) : d.parts + (d.kind === 'code' ? ` ${tr('行有效代码及注释')}` : ` ${unit('段', d.parts)}`)}</small></span>${icon('book', 14)}</a>`).join('')}
     </div>
    </aside>
   </div>
   ${p.draft.guide ? '</details>' : ''}
  </div>`;
    bindCommands();
    $$('[data-location]', main).forEach((btn) => {
      btn.onclick = () => copy(location.origin + '/' + deepLink(p, btn.dataset.location));
    });
    $('#study-select', main).onchange = (e) => (location.hash = linkTo(e.target.value));
    if (!selected.previous)
      $('#study-save', main).onclick = () => download(markdown(p, byId, refs, sourceTitle, stats), p.path);
    $('#study-top', main).onclick = () => (main.scrollTop = 0);
    const buttons = $$('.proof', main),
      viewer = $('#proof-view', main),
      side = $('.study-side', main);
    const frame = $('#desk');
    let narrow = frame.clientWidth <= 1050;
    let active;
    function show(btn, manual) {
      if (active) active.setAttribute('aria-expanded', 'false');
      const hide = manual && narrow && btn === active;
      active = hide ? null : btn;
      viewer.hidden = !active;
      if (!active) return;
      const r = refs[Number(active.dataset.proof)],
        d = byId.get(r.id);
      active.setAttribute('aria-expanded', 'true');
      viewer.innerHTML = inspect(d, r, selected.previous);
      $$('[data-source-id]', main).forEach((a) =>
        a.classList.toggle('referenced', a.dataset.sourceId === r.id),
      );
      if (narrow) {
        active.closest('.proofs').after(viewer);
        if (manual) viewer.scrollIntoView({ block: 'nearest' });
      } else {
        side.prepend(viewer);
        side.scrollTop = 0;
      }
    }
    bindGuide(main, (btn) => show(btn, false));
    buttons.forEach((btn) => (btn.onclick = () => show(btn, true)));
    const resize = () => {
      if (side.isConnected) show(active ?? $('.proof[data-changed]', main) ?? buttons[0], false);
    };
    const columns = new ResizeObserver(() => {
      const next = frame.clientWidth <= 1050;
      if (next === narrow) return;
      narrow = next;
      resize();
    });
    columns.observe(frame);
    const observer = new MutationObserver(() => {
      if (!side.isConnected) {
        columns.disconnect();
        observer.disconnect();
      }
    });
    observer.observe(main, { childList: true });
    resize();
    if (part || useIndex >= 0) {
      const notes = $('#source-notes', main);
      const target = part ? $$('.study-section', main)[part - 1] : $('#guide-uses', main);
      if (part) {
        if (notes) notes.open = true;
        show($('.proof[data-changed]', target) ?? $('.proof', target), false);
      } else $$('[data-use]', main)[useIndex].click();
      target.tabIndex = -1;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'start' });
    }
  } catch (e) {
    if (pending.isConnected) main.innerHTML = empty('info', tr('无法读取专题'), e.message);
    else throw e;
  }
}
export { study };
