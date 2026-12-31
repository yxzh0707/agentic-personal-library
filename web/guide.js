import { tr } from './i18n.js';
import { diagramText } from './diagrams.js';
import { $, $$, esc, icon } from './ui.js';
import { sourceRow } from './sources.js';
import { author, frameView, timeLink } from './reader.js';
function examples(draft) {
  return draft.guide.examples.map((e) => ({
    ...e,
    refs: e.picks.map((i) => draft.sections[e.section - 1].refs[i - 1]),
  }));
}
function compare(g, evidence) {
  const c = g.comparison;
  if (!c) return '';
  return `<section id="guide-comparison"><h2>${esc(c.title)}</h2>
    <table><thead><tr>${c.columns.map((name) => `<th scope="col">${esc(name)}</th>`).join('')}</tr></thead>
    <tbody>${c.rows
      .map(
        (
          row,
        ) => `<tr><th scope="row"><span>${esc(row.cells[0])}</span><div class="guide-check">${evidence(row.sections)}</div></th>
      ${row.cells
        .slice(1)
        .map((value, i) => `<td data-label="${esc(c.columns[i + 1])}">${esc(value)}</td>`)
        .join('')}
    </tr>`,
      )
      .join('')}</tbody></table></section>`;
}
function guideHTML(p, byId, sourceTitle, summary, review = '') {
  const { guide: g, intro } = p.draft;
  const exercise = g.applications.findIndex((a) => ['先做一道题', 'Try an exercise'].includes(a.label));
  const evidence = (nums) =>
    nums
      .map(
        (n) =>
          `<button data-section="${n}" title="${esc(p.draft.sections[n - 1].heading)}" aria-label="${tr('核对')} ${esc(p.draft.sections[n - 1].heading)}">${String(n).padStart(2, '0')}</button>`,
      )
      .join('');
  const cases = examples(p.draft)
    .map((e) => {
      const frames = e.refs.map((r) => frameView(byId.get(r.id), r.part, r.time)).join('');
      const cite = e.refs
        .map((r) => {
          const d = byId.get(r.id);
          return d.video && r.time
            ? `<span>${esc(author(d))} ${timeLink(d, r.time)}</span>`
            : `<a class="study-ref" href="#read/${d.id}/text/${r.part}">${esc(d.kind === 'code' ? d.label.split(' · ')[0] + ' · ' + r.location : author(d) + ` · ${tr('第 {0} 段', r.part)}`)}</a>`;
        })
        .join('');
      return `<section><h3>${esc(e.title)}</h3>${frames ? `<div class="guide-frames">${frames}</div>` : ''}<p>${diagramText(e.body)}</p><div class="guide-cites">${cite}</div></section>`;
    })
    .join('');
  const lessons = (g.course || [])
    .map(({ label, section, pick }, i) => {
      const c = p.draft.sections[section - 1];
      const d = byId.get(c.refs[pick - 1].id);
      return `<section class="course-piece" id="chapter-${i}"><small>${String(i + 1).padStart(2, '0')}　${esc(label)}</small><h2>${esc(c.heading.replace(/^\d+[\s、.]+/u, ''))}</h2>
       <p>${diagramText(c.body)}</p>${sourceRow(d, 'study', !i ? tr('首读原文') : tr('本节原文'))}<div class="guide-check" data-pick="${pick}">${tr('核对依据')} ${evidence([section])}</div></section>`;
    })
    .join('');

  return `<article class="guide">
  <nav aria-label="${tr('研读目录')}" class="guide-nav">
  <h2>${tr('本篇目录')}</h2>
  <button data-jump="guide-overview">${tr('总览')}</button>
  ${(g.course || []).map((step, i) => `<button data-jump="chapter-${i}"><small>${String(i + 1).padStart(2, '0')}</small>${esc(step.label)}</button>`).join('')}
  ${g.comparison ? `<button data-jump="guide-comparison">${tr('对照表')}</button>` : ''}<button data-jump="guide-steps">${tr('判断顺序')}</button>${cases ? `<button data-jump="guide-cases">${tr('案例对照')}</button>` : ''}${g.applications.length ? `<button data-jump="guide-uses">${tr('如何应用')}</button>` : ''}<button data-jump="source-notes">${sourceTitle} ${icon('next', 13)}</button></nav>
  <header id="guide-overview" class="guide-hero${p.art ? ' with-chart' : ''}">
    <div><div class="study-type">${esc(p.path.split('/').at(-1))}<i></i>${p.info.status === 'previous' ? tr('上版对照') : p.info.reviewOnly ? tr('专题草稿 · 待审阅') : tr('专题 · 已审核')}${p.info.coverage === 'selected' ? ` · ${tr('依据选段')}` : ''}</div>
    <h1>${esc(g.headline)}</h1>${summary}<p>${diagramText(intro)}</p><p class="guide-answer">${esc(g.takeaway)}</p>
    ${exercise >= 0 ? `<button class="exercise-jump" data-jump="guide-uses" data-exercise="${exercise}">${tr('先做一道题')} ${icon('next', 15)}</button>` : ''}</div>
    ${
      p.art
        ? `<figure class="guide-chart"><img src="data:image/png;base64,${esc(p.art.png)}" alt="${esc(p.art.caption)}">
      <figcaption>${esc(p.art.caption)}${p.art.url ? `<br><a class="study-ref" href="${esc(p.art.url)}" rel="noopener noreferrer">${esc(p.art.label)}</a>` : ''}</figcaption></figure>`
        : ''
    }
  </header>
  ${review}
  ${lessons ? `<section class="course-flow">${lessons}</section>` : ''}
  ${compare(g, evidence)}
  <section id="guide-steps">
   <h2>${tr('如何判断')}</h2>
   ${g.steps
     .map(
       (s, i) => `<section class="guide-step">
     <div><small>${String(i + 1).padStart(2, '0')}　${esc(s.kind)}</small><h3>${esc(s.title)}</h3></div>
     <div><p>${diagramText(s.body)}</p><p class="guide-decision">${esc(s.decision)}</p>
      <div class="guide-check">${tr('核对依据')} ${evidence(s.sections)}</div>
     </div></section>`,
     )
     .join('')}
   <p class="guide-scope">${esc(g.scope)}</p>
  </section>
  ${cases ? `<section id="guide-cases"><h2>${tr('案例对照')}</h2><div class="guide-pair">${cases}</div></section>` : ''}
  ${
    g.applications.length
      ? `<section id="guide-uses">
   <div class="guide-switch"><h2>${tr('如何应用')}</h2><div class="seg" role="group" aria-label="${tr('应用场景')}">${g.applications.map((a, i) => `<button data-use="${i}" aria-controls="use-${i}" aria-pressed="${!i}">${esc(a.label)}</button>`).join('')}</div></div>
   ${g.applications
     .map(
       (a, i) => `<section class="guide-use" id="use-${i}"${i ? ' hidden' : ''}>
     <div class="use-label"><small>${tr('应用推演 · 尚待验证')}</small><button type="button" class="quiet part-link" title="${tr('复制应用链接')}" aria-label="${tr('复制{0}链接', esc(a.label))}" data-location="use=${encodeURIComponent(a.label)}">${icon('link', 16)}</button></div><h3>${esc(a.title)}</h3><p>${esc(a.summary)}</p>
     ${
       i === exercise
         ? `<label class="exercise-answer">${tr('我的判断')} <small>${tr('仅这次阅读可见，不保存、不发送')}</small>
       <textarea rows="3" aria-label="${tr('我的判断')}" maxlength="1500" autocomplete="off" spellcheck="false"></textarea></label>
       <details class="exercise-solution"><summary>${tr('展开推演，核对我的判断')}</summary>`
         : ''
     }
     <ol>${a.steps.map((s) => `<li><strong>${esc(s.title)}</strong><p>${diagramText(s.body)}</p></li>`).join('')}</ol>
     <p class="guide-answer">${esc(a.result)}</p>
     ${i === exercise ? '</details>' : ''}
     ${a.sections?.length ? `<div class="guide-check">${tr('推演依据')} ${evidence(a.sections)}</div>` : `<div class="guide-check">${tr('推演未关联章节，仅供练习。')}</div>`}
     </section>`,
     )
     .join('')}
  </section>`
      : ''
  }
  ${g.reading?.length ? `<section class="guide-reading">${tr('方法与定义')}　${g.reading.map((r) => `<a href="${esc(r.url)}" rel="noopener noreferrer" class="study-ref">${esc(r.label)} ${icon('link', 13)}</a>`).join('')}</section>` : ''}
  </article>`;
}
function bindGuide(main, select) {
  const notes = $('#source-notes', main);
  if (!notes) return;
  const jump = (el) => {
    el.tabIndex = -1;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'start' });
  };
  $$('[data-jump]', main).forEach(
    (btn) =>
      (btn.onclick = () => {
        const el = $('#' + btn.dataset.jump, main);
        if (btn.dataset.exercise !== undefined) {
          $('[data-use="' + btn.dataset.exercise + '"]', main).click();
          $('.exercise-solution', main).open = false;
        }
        if (el === notes) notes.open = true;
        jump(el);
      }),
  );
  $$('[data-section]', main).forEach(
    (btn) =>
      (btn.onclick = () => {
        const wasOpen = notes.open;
        const position = main.scrollTop;
        $('.guide-back', notes)?.remove();
        notes.open = true;
        const block = $$('.study-section', notes)[Number(btn.dataset.section) - 1];
        const back = document.createElement('button');
        back.className = 'quiet guide-back';
        back.textContent =
          tr('↑ 返回「') +
          (btn.closest('tr')?.querySelector('th span')?.textContent ||
            btn.closest('.guide-step, .guide-use, .course-piece')?.querySelector('h3,h2')?.textContent ||
            tr('导读')) +
          '」';
        back.onclick = () => {
          back.remove();
          notes.open = wasOpen;
          btn.focus({ preventScroll: true });
          main.scrollTop = position;
        };
        block.prepend(back);
        const pick = Number(btn.closest('[data-pick]')?.dataset.pick || 1);
        select($$('.proof', block)[pick - 1]);
        jump(block);
      }),
  );
  const buttons = $$('[data-use]', main);
  buttons.forEach(
    (btn) =>
      (btn.onclick = () =>
        buttons.forEach((b) => {
          b.setAttribute('aria-pressed', String(btn === b));
          $('#use-' + b.dataset.use, main).hidden = btn !== b;
        })),
  );
}
function guideMarkdown({ draft, art }, cite, sourceTitle) {
  const g = draft.guide;
  const out = [`## ${g.headline}`, '', draft.intro, '', `**${g.takeaway}**`];
  if (g.course) {
    out.push('', tr('## 从哪里读起'));
    for (const { label, section, pick } of g.course) {
      const s = draft.sections[section - 1];
      out.push(
        '',
        '### ' + label + ' · ' + s.heading,
        '',
        s.body,
        '',
        `${tr('本节原文')}　` + cite(s.refs[pick - 1]),
      );
    }
  }
  if (g.comparison) {
    const { columns, rows, title } = g.comparison;
    const row = (values) =>
      '| ' + values.map((t) => String(t).replaceAll('|', '\\|').replace(/\n/g, ' ')).join(' | ') + ' |';
    out.push(
      '',
      '## ' + title,
      '',
      row([...columns, tr('核对章节')]),
      row([...columns, ''].map(() => '---')),
    );
    for (const r of rows) out.push(row([...r.cells, r.sections.join(tr('、'))]));
  }
  out.push('', tr('## 如何判断'));

  g.steps.forEach((s, i) =>
    out.push(
      '',
      `### ${i + 1}. ${s.title} · ${s.kind}`,
      '',
      s.body,
      '',
      s.decision,
      '',
      tr('核对依据　见下文第 {0} 节。', s.sections.join(tr('、'))),
    ),
  );
  out.push('', g.scope);
  if (g.examples.length) out.push('', tr('## 案例对照'));
  for (const e of examples(draft))
    out.push('', `### ${e.title}`, '', e.body, '', e.refs.map(cite).join('　'));
  if (g.applications.length) out.push('', tr('## 如何应用'), '', tr('以下为应用推演，尚待验证。'));
  for (const a of g.applications) {
    out.push('', `### ${a.label} · ${a.title}`, '', a.summary);
    for (const s of a.steps) out.push('', `**${s.title}**`, '', s.body);
    out.push('', a.result);
    if (a.sections?.length) out.push('', tr('推演依据　见下文第 {0} 节。', a.sections.join(tr('、'))));
    else out.push('', tr('推演未关联章节，仅供练习。'));
  }
  const links = [...(g.reading ?? [])];
  if (art?.url && !links.some((r) => r.url === art.url))
    links.push({ label: `${tr('配图参考')} · ` + art.label, url: art.url });
  if (links.length)
    out.push(
      '',
      tr('## 方法与定义'),
      '',
      ...links.map((r) => `- [${r.label.replace(/[\\\[\]<>\r\n]/g, '')}](${r.url})`),
    );
  return [...out, '', '## ' + sourceTitle];
}
export { guideHTML, bindGuide, guideMarkdown };
