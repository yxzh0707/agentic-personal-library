import { tr, locale } from './i18n.js';
import { $, $$, empty, esc, icon, post, toast, openModal, closeButton } from './ui.js';

const below = (path, parent) => !parent || path === parent || path?.startsWith(parent + '/');
const issue = (f) => f?.flag;
const batchSize = 200;
const label = (code) =>
  ({
    copy: tr('相同内容'),
    version: tr('较早版本'),
    working: tr('过程资料'),
    manual: tr('手动收起'),
    unfiled: tr('缺少主题'),
    uncited: tr('整理缺引文'),
    stale: tr('依据已变化'),
    clear: tr('已抽查'),
    misfiled: tr('可能归错主题'),
    thin: tr('内容单薄'),
    unsupported: tr('整理与原文不符'),
    conflict: tr('可能有分歧'),
    overlap: tr('内容可能重复'),
  })[code] || '';
const crumb = (s) => esc(s.split('/').join(' / '));
const section = (title, body) =>
  openModal(
    `<div class="modal-h"><h2 id="modal-title">${title}</h2>${closeButton()}</div><div class="modal-body">${body}</div>`,
    'filing-dialog',
  );

// Filters live in this window. They never rewrite a source's topics or
// authorize the assistant to read something outside its current scope.
export function installFiling({ render, refresh, read, locate }) {
  let files = {},
    queue = [],
    online = false,
    active = '',
    progress = '';
  let path = '',
    view = 'read',
    pool = [],
    group = [],
    shown = [],
    currentView = '';
  let docs = new Map(),
    undo = [];
  function filter(items, { page, query, roll, scoped }) {
    if (!['library', 'pending'].includes(page)) return items;
    pool = items;
    const library = page === 'library';
    group = library && path ? items.filter((d) => below(files[d.id]?.path, path)) : items;
    currentView =
      query || roll !== 'all' || scoped ? 'all' : library ? view : view === 'issues' ? 'issues' : 'all';
    shown = group.filter((d) => {
      const f = files[d.id];
      return currentView === 'issues'
        ? !!issue(f)
        : currentView === 'working'
          ? !!f?.fold
          : currentView === 'read'
            ? !d.superseded && !f?.fold
            : true;
    });
    return shown;
  }
  function tools({ page, query, roll, scoped }) {
    if (roll === 'personal' || !['library', 'pending'].includes(page)) return '';
    const library = page === 'library';
    const total = group.length;
    const work = group.filter((d) => files[d.id]?.fold).length;
    const history = group.filter((d) => d.superseded).length;
    const issues = group.filter((d) => issue(files[d.id])).length;
    const modes = library
      ? [
          ['read', tr('日常'), total - work - history],
          ['working', tr('过程'), work],
          ['issues', tr('疑点'), issues],
          ['all', tr('全部'), total],
        ]
      : [
          ['all', tr('全部待审'), total],
          ['issues', tr('先看疑点'), issues],
        ];
    const folder = path || tr('按项目与任务浏览');
    const short = path.split('/').length > 2 ? '…/' + path.split('/').slice(-2).join('/') : folder;
    return `<section class="filing-bar">
      <div>${
        library
          ? `<button data-file="folders" class="file-folder" title="${crumb(folder)}">${icon('folder', 16)}<span>${crumb(short)}</span>${icon('down', 13)}</button>
        ${path ? `<button data-file="root" aria-label="${tr('退出分组')}">${icon('close', 15)}</button>` : ''}`
          : `<small>${tr('原文已可用，按需采纳整理。')}</small>`
      }
      <button class="file-audit" data-file="audit">${icon('spark', 15)}<span>${active ? tr('检查中') : tr('AI 质检')}</span></button></div>
      ${
        !query && roll === 'all' && !scoped && (library || issues || currentView === 'issues')
          ? `<nav aria-label="${tr('整理视图')}">${modes
              .map(
                ([key, text, n]) =>
                  `<button data-file="view" data-view="${key}" aria-pressed="${key === currentView}">${text} <small>${n}</small></button>`,
              )
              .join('')}</nav>`
          : ''
      }
      ${query && work ? `<small>${tr('搜索包含过程资料')}</small>` : ''}
      ${undo.length ? `<button class="audit-undo" data-file="undo">${icon('restore', 13)} ${tr('撤销上次整理 · {0} 份', undo.length)}</button>` : ''}
      ${active ? `<button class="audit-progress" data-file="audit" data-audit-progress>${esc(progress)}</button>` : ''}
      ${currentView === 'issues' && shown.length ? batchButtons() : ''}
    </section>`;
  }
  function emptyView({ page, query, roll }) {
    if (query || roll !== 'all' || !['library', 'pending'].includes(page)) return '';
    if (page === 'library' && path && !group.length)
      return empty(
        'folder',
        tr('这个分组下没有资料'),
        '',
        `<button class="secondary" data-file="root">${tr('退出分组')}</button>`,
      );
    if (!group.length || currentView === 'all') return '';
    const title =
      currentView === 'issues'
        ? tr('当前范围没有待核对的疑点')
        : currentView === 'working'
          ? tr('当前范围没有过程资料')
          : tr('其余资料已收起');
    return empty(
      'inbox',
      title,
      '',
      `<button class="secondary" data-file="view" data-view="all">${page === 'library' ? tr('全部') : tr('全部待审')} · ${group.length}</button>`,
    );
  }
  function batchButtons() {
    const counts = new Map();
    for (const d of shown) {
      const code = issue(files[d.id]);
      counts.set(code, (counts.get(code) || 0) + 1);
    }
    return `<div class="audit-groups">${[...counts]
      .flatMap(([k, n]) =>
        Array.from({ length: Math.ceil(n / batchSize) }, (_, i) => {
          const start = i * batchSize;
          const range = n <= batchSize ? n : `${start + 1}–${Math.min(n, start + batchSize)} / ${n}`;
          return `<button data-file="group" data-group="${k}" data-start="${start}">${label(k)} · ${range} ${icon('next', 12)}</button>`;
        }),
      )
      .join('')}</div>`;
  }
  function describe(id) {
    const f = files[id];
    if (!f) return '';
    const { finding: a, choice } = f;
    const flag = issue(f);
    const status = label(flag || f.fold || a?.code);
    const cite = (key, c) =>
      `<button data-file="read" data-id="${key}" data-part="${c.part}"><strong>${esc(docs.get(key)?.label || tr('原文'))} · ${tr('段 {0}', c.part)}</strong><span>${esc(c.quote)}</span></button>`;
    return `<div class="file-note">
      <div><span title="${crumb(f.path)}">${icon('folder', 15)} ${crumb(f.path) || tr('未分组')}</span>
      <button data-file="edit" data-id="${id}">${choice ? tr('已手动整理') : tr('整理位置')} ${icon('down', 13)}</button></div>
      ${grouping.has(id) && docs.has(id) ? `<div><span>${esc(clusterInfo(docs.get(id)))}</span>${changeButton(id)}</div>` : ''}
      ${
        a && a.code !== 'clear' && !choice
          ? `<details ${currentView === 'issues' ? 'open' : ''}><summary>${tr('AI 提示')} · ${status}</summary>
        <p>${esc(a.reason)}</p>${a.target ? `<p>${tr('建议分组')} · ${crumb(a.target)}</p>` : ''}
        ${cite(id, a)}${a.other ? cite(a.other.id, a.other) : ''}</details>`
          : status && (flag || f.fold)
            ? `<small>${status}${f.sameAs ? ` <button data-file="read" data-id="${f.sameAs}">${tr('对照原件')}</button>` : ''}</small>`
            : ''
      }
    </div>`;
  }

  function folders(at = path) {
    const entries = pool.filter((d) => files[d.id] && below(files[d.id].path, at));
    const children = new Map();
    for (const d of entries) {
      const key = files[d.id].path.slice(at ? at.length + 1 : 0).split('/')[0];
      if (!key) continue;
      if (!children.has(key)) children.set(key, { total: 0, work: 0 });
      const group = children.get(key);
      group.total++;
      if (files[d.id].fold) group.work++;
    }
    const trail = at ? at.split('/') : [];
    const list = [...children].sort(([a, g], [b, h]) =>
      at ? a.localeCompare(b, locale, { numeric: true }) : h.total - g.total || a.localeCompare(b, locale),
    );
    const win = section(
      tr('按项目与任务浏览'),
      `
      <div class="filing-trail">${[tr('全部分组'), ...trail]
        .map((name, i) => `<button data-at="${i}">${esc(name)}</button>`)
        .join(icon('next', 14))}</div>
      <div class="filing-tree">${list
        .map(
          ([k, n], i) =>
            `<button data-branch="${i}">${icon('folder', 18)}<span>${esc(k)}</span><small>${n.work ? tr('过程 {0}', n.work) + ' · ' : ''}${n.total}</small>${icon('next', 15)}</button>`,
        )
        .join('')}</div>
      <button class="primary" data-show>${tr('查看这组资料 · {0}', entries.length)}</button>`,
    );
    for (const b of $$('[data-at]', win))
      b.onclick = () => folders(trail.slice(0, Number(b.dataset.at)).join('/'));
    for (const b of $$('[data-branch]', win))
      b.onclick = () => {
        const next = [at, list[b.dataset.branch][0]].filter(Boolean).join('/');
        if (entries.some((d) => files[d.id].path.startsWith(next + '/'))) folders(next);
        else choose(next);
      };
    function choose(next) {
      path = next;
      view = 'all';
      win.close();
      render();
    }
    $('[data-show]', win).onclick = () => choose(at);
  }

  const jump = (d) =>
    `<button type="button" data-file-locate="${d.id}" aria-label="${tr('定位原文')} · ${esc(d.label || d.title)}">${tr('定位原文')}</button>`;
  function option(d, inspect, describe) {
    const { path, finding } = files[d.id];
    return `<div class="file-candidate"><label class="file-choice"><input type="checkbox" data-file-pick checked><span>
      <strong>${esc(d.label || d.title)}</strong>
      <small>${describe ? esc(describe(d)) : crumb(path) || tr('未分组')}${!describe && finding?.target ? ' → ' + crumb(finding.target) : ''}</small>
      ${!describe && finding && finding.code !== 'clear' ? `<small>${esc(finding.reason)}</small>` : ''}
      </span></label>${inspect === 'group' ? `<button data-proof="${d.id}" aria-label="${tr('查看依据')} · ${esc(d.label || d.title)}">${tr('查看依据')}</button>` : inspect ? jump(d) : ''}</div>`;
  }
  const choices = (
    rows,
    inspect = false,
    describe,
  ) => `<label class="file-choice"><input type="checkbox" data-file-pick-all checked>${tr('全选本批')}<small data-file-picked aria-live="polite"></small></label>
        <div class="filing-tree">${rows.map((d) => option(d, inspect, describe)).join('')}</div>`;
  // Inspecting a passage and returning must not silently reselect exceptions.
  // Keep neither list on disk and never share exclusions between the two actions.
  const skipFiling = new Set(),
    skipCheck = new Set();
  function selection(win, snapshot, actions, skipped, changed, initial) {
    const checks = $$('[data-file-pick]', win);
    if (!checks.length) return () => snapshot;
    const versions = snapshot.map(({ id }) => files[id].token);
    const selected = () => snapshot.filter((_, i) => checks[i].checked);
    const all = $('[data-file-pick-all]', win);
    const count = () => {
      checks.forEach((c, i) => (c.checked ? skipped.delete(versions[i]) : skipped.add(versions[i])));
      const rows = selected();
      const n = rows.length;
      all.indeterminate = n > 0 && n < checks.length;
      all.checked = n === checks.length;
      $('[data-file-picked]', win).textContent = tr('已选 {0}/{1}', n, checks.length);
      for (const el of actions) el.disabled = !n;
      changed?.(rows);
    };
    checks.forEach((c, i) => {
      c.checked = !skipped.has(versions[i]) && (!initial || initial(snapshot[i]));
      c.onchange = count;
    });
    all.onchange = () => {
      for (const c of checks) c.checked = all.checked;
      count();
    };
    count();
    return selected;
  }
  function edit(rows, code) {
    const first = files[rows[0]?.id];
    if (!first || rows.length > batchSize) return toast(tr('一次最多整理 200 份资料。'));
    const snapshot = rows.map(({ id }) => ({ id, token: files[id].token }));
    const target = first.finding?.target;
    const single = rows.length === 1;
    const win = section(
      single ? tr('整理位置') : label(code),
      `
      ${
        single
          ? `<div class="file-candidate"><strong>${esc(rows[0].label || rows[0].title)}</strong>${code ? jump(rows[0]) : ''}</div>`
          : `${choices(rows, true)}
        <small>${tr('整理后，所选资料会移出疑点。未选资料保持原状。')}</small>`
      }
      <p>${tr('只改变浏览分组和阅读顺序。原件、出处、审批和同步路径保持不变。')}</p>
      ${
        single
          ? `<label>${tr('浏览分组')}<input data-path-value maxlength="180" placeholder="${tr('项目 / 目标 / 任务')}" value="${esc(first.path)}"></label>
        ${target ? `<button class="quiet" data-target>${tr('填入建议')} · ${esc(target)}</button>` : ''}
        <small>${tr('原分组')} · ${crumb(first.base) || tr('未分组')}</small>`
          : ''
      }
      <p class="failure" role="alert"></p><div class="filing-actions">
      ${!single && code === 'misfiled' ? `<button class="primary" data-view="suggested">${tr('应用所选分组')}</button>` : ''}
      <button class="${!single && code === 'misfiled' ? 'secondary' : 'primary'}" data-view="read">${tr('放入日常')}</button>
      <button class="secondary" data-view="working">${tr('收为过程资料')}</button>
      ${first.choice ? `<button class="quiet" data-view="reset">${tr('恢复自动整理')}</button>` : ''}
      </div>`,
    );
    const input = $('[data-path-value]', win);
    if (single && target)
      $('[data-target]', win).onclick = () => {
        input.value = target;
        input.focus();
      };
    const actions = $$('[data-view]', win);
    const selected = selection(win, snapshot, actions, skipFiling);
    const jumps = $$('[data-file-locate]', win);
    for (const button of jumps)
      button.onclick = () => {
        win.close();
        locate(button.dataset.fileLocate);
      };
    const controls = [...actions, ...jumps, ...$$('input', win)];
    for (const b of actions)
      b.onclick = async () => {
        const items = selected();
        if (!items.length) return;
        const view = b.dataset.view;
        for (const el of controls) el.disabled = true;
        try {
          const path =
            view !== 'reset' && single && input.value.trim() !== first.path
              ? input.value.trim()
              : undefined;
          undo = (await post('filing', { items, view, path })).undo;
          if (win.contains(b)) win.close();
          await refresh();
          toast(tr('更新了 {0} 份资料的浏览设置。', items.length));
        } catch (e) {
          if (win.contains(b)) $('.failure', win).textContent = e.message;
          for (const el of controls) el.disabled = false;
        }
      };
  }
  let grouping = new Map(),
    names = {},
    groupingActive = false;
  const groupingSkip = new Set();
  // Filter the current Wiki branch without moving a source or expanding its scope.
  function wiki(list, state) {
    const by = (d) => grouping.get(d.id);
    const available = list.filter((d) => by(d)?.revision === d.revision);
    if (!available.length || available.length !== list.length) {
      const filtered =
        state.wikiAxis === 'subject' ||
        state.wikiArea ||
        state.wikiUse ||
        state.wikiTheme ||
        state.hideWork ||
        state.changesOnly;
      return { html: '', items: filtered ? [] : list };
    }
    const location = (d) => [by(d).project, by(d).area].filter(Boolean).join(' / ');
    const context = (d) => JSON.stringify([by(d).project, by(d).area]);
    // Recheck the visible topic before showing cross-use links. Hiding
    // working files or narrowing to one use must not expand a selection.
    const bySubject = (d) => by(d).subjectKey;
    const shared = new Set(
      [...Map.groupBy(available.filter(bySubject), bySubject)]
        .filter(([, docs]) => docs.some((d) => by(d).use !== by(docs[0]).use))
        .map(([key]) => key),
    );
    const subjectMode = state.wikiAxis === 'subject';
    const scoped = subjectMode ? available.filter((d) => shared.has(bySubject(d))) : available;
    const areas = [...Map.groupBy(scoped, context)];
    const area = areas.find(([name]) => state.wikiArea === name);
    const local = area?.[1] || scoped;
    const daily = local.filter((d) => !by(d).working);
    const visible = state.hideWork ? daily : local;
    const types = [...Map.groupBy(visible, (d) => by(d).use)].sort((a, b) => b[1].length - a[1].length);
    const use = types.find(([key]) => state.wikiUse === key);
    const used = use?.[1] || visible;
    // A project directory answers a different question from a purpose.
    // Keep the unlinked bucket visible and use the server's full path identity.
    const byFolder = (d) => by(d).folderKey || 'unlinked';
    const hasFolders = available.some((d) => by(d).folderKey);
    const folderMode = hasFolders && state.wikiAxis === 'folder';
    const across = folderMode || subjectMode;
    const axisKey = subjectMode ? bySubject : byFolder;
    const workScope =
      across && state.wikiTheme ? local.filter((d) => axisKey(d) === state.wikiTheme) : local;
    const workCount = workScope.filter((d) => by(d).working).length;
    const regularCount = workScope.length - workCount;
    const acrossUses = across
      ? [...Map.groupBy(used, axisKey)].sort(
          ([, a], [, b]) =>
            b.length - a.length ||
            (by(a[0]).folder || '').localeCompare(by(b[0]).folder || '') ||
            (by(a[0]).project || '').localeCompare(by(b[0]).project || ''),
        )
      : [];
    const themes = [...Map.groupBy(used, (d) => by(d).key)]
      .filter(([, docs]) => docs.length > 1 && (by(docs[0]).theme || by(docs[0]).byFolder))
      .sort((a, b) => b[1].length - a[1].length);
    // A shared folder is useful for navigation. Label that relationship
    // explicitly instead of claiming that everything in it shares a subject.
    const subjects = across ? acrossUses : [...themes];
    const named = new Set(themes.map(([k]) => k));
    const folders = new Set();
    if (!across && (use || types.length === 1)) {
      const rest = used.filter((d) => !named.has(by(d).key));
      const contexts = Map.groupBy(rest, context);
      if (contexts.size > 1) {
        for (const [areaKey, docs] of contexts) {
          const key = 'folder:' + areaKey;
          folders.add(key);
          subjects.push([key, docs]);
        }
      } else if (themes.length && rest.length) subjects.push(['rest', rest]);
    }
    const detail = subjects.length > 0 && (across || !!use || types.length === 1);
    const dirName = (d) =>
      by(d).folder?.split('/').at(-1) || (by(d).folderKey ? tr('项目根目录') : tr('无项目路径'));
    const parentName = (d) =>
      [by(d).project, by(d).folder?.split('/').slice(0, -1).join(' / ')].filter(Boolean).join(' / ');
    const fromFolder = (key, docs) =>
      folderMode || (!subjectMode && named.has(key) && by(docs[0]).byFolder);
    const subjectName = (key, docs) =>
      subjectMode
        ? by(docs[0]).subject
        : fromFolder(key, docs)
          ? dirName(docs[0])
          : key === 'rest'
            ? tr('其余原件')
            : folders.has(key)
              ? by(docs[0]).area?.split('/').slice(-2).join(' / ') || by(docs[0]).project || tr('未分组')
              : by(docs[0]).theme;
    const where = (key, docs) =>
      fromFolder(key, docs)
        ? [!folderMode && tr('目录'), parentName(docs[0])].filter(Boolean).join(' · ')
        : folders.has(key)
          ? [tr('目录'), location(docs[0])].filter(Boolean).join(' · ')
          : key !== 'rest' && !area && areas.length > 1
            ? location(docs[0])
            : '';
    const theme = subjects.find(([key]) => state.wikiTheme === key);
    // A refresh or change of folder can remove a selection. Never fall
    // back to sending a wider set of originals to the agent.
    const empty =
      (state.wikiArea && !area) ||
      (state.wikiUse && !use) ||
      (state.wikiTheme && !theme) ||
      !visible.length;
    // Intersect at the end: a two-source group stays addressable even
    // when only one member has an earlier edition.
    const scope = empty ? [] : theme?.[1] || used;
    const changed = scope.filter((d) => d.hasPrevious);
    const items = state.changesOnly ? changed : scope;
    const nodes = (detail ? subjects : types)
      .map(([key, docs]) => ({
        key,
        label: detail ? subjectName(key, docs) : names[key],
        hint: detail ? where(key, docs) : '',
        context: folderMode && area ? by(docs[0]).folder?.split('/').at(-2) : undefined,
        ids: docs.filter((d) => !state.changesOnly || d.hasPrevious).map((d) => d.id),
      }))
      .filter((n) => n.ids.length);
    // A small node can truncate the only difference between two folders.
    // Keep a distinguishing parent visible and the whole path on focus.
    if (detail)
      for (const matches of Map.groupBy(nodes, (n) => n.label).values()) {
        if (matches.length < 2) continue;
        const paths = matches.map((n) => n.hint.split(' / '));
        const counts = Map.groupBy(
          paths.flatMap((p) => [...new Set(p)]),
          (x) => x,
        );
        for (const [i, node] of matches.entries())
          node.context = paths[i].findLast((p) => counts.get(p).length === 1) || node.hint;
      }
    const subjectOf = detail
      ? across && !use
        ? subjectMode
          ? tr('同一对象')
          : tr('原始目录')
        : names[by(used[0]).use]
      : '';
    const choices = across && theme ? visible.filter((d) => axisKey(d) === theme[0]) : visible;
    const chips = choices === visible ? types : [...Map.groupBy(choices, (d) => by(d).use)];
    const canMap = nodes.length > 1 || (!!nodes.length && !!subjectOf);
    const waiting = items.some((d) => by(d).waiting);
    const priority = items.filter((d) => by(d).suggested).length;
    const agents = items.filter((d) => by(d).agent).length;
    const chip = (key, text, count) =>
      `<button data-usage="${key}" aria-pressed="${(use?.[0] || '') === key}">${esc(text)} <small>${count}</small></button>`;
    const select = (
      label,
      field,
      rows,
      name,
      value,
    ) => `<select aria-label="${label}" data-narrow="${field}">
    <option value="">${label}</option>${rows.map(([k, docs]) => `<option value="${esc(k)}" ${value === k ? 'selected' : ''}>${esc(name(k, docs))} · ${docs.length}</option>`).join('')}</select>`;
    const status = active
      ? esc(progress)
      : online && waiting
        ? priority
          ? tr('建议整理 · {0}', priority)
          : tr('整理增量')
        : tr('分组说明');
    return {
      items,
      nodes,
      subjectOf,
      canMap,
      html: `<section class="wiki-uses">
     <div>${
       hasFolders || subjectMode
         ? `<div class="usage-axis" role="group" aria-label="${tr('分组方式')}">
       <button data-axis="use" aria-pressed="${!across}">${tr('按用途')}</button>
       ${shared.size || subjectMode ? `<button data-axis="subject" aria-pressed="${subjectMode}">${tr('按对象')}</button>` : ''}
       <button data-axis="folder" aria-pressed="${folderMode}">${tr('按原目录')}</button>
     </div>`
         : `<strong>${tr('按用途浏览')}</strong>`
     }${state.mode === 'graph' && canMap ? `<button data-flip-usage>${icon('network', 14)}${state.byUse ? tr('回主题图') : folderMode ? tr('看目录图') : subjectMode ? tr('看对象图') : tr('看用途图')}</button>` : ''}<button data-manage-wiki ${active ? 'data-audit-progress' : ''}>${online && waiting && !active ? icon('spark', 14) : ''}${status}</button></div>
     ${areas.length > 1 ? select(tr('全部项目与目录'), 'wikiArea', areas, (_, docs) => location(docs[0]) || tr('未分组'), area?.[0]) : ''}
     ${workCount && (regularCount || state.hideWork) ? `<div class="usage-foot"><small>${tr('日常 {0} 份 · 过程 {1} 份', regularCount, workCount)}</small><button data-toggle-work aria-pressed="${!!state.hideWork}">${state.hideWork ? tr('展开过程资料') : tr('收起过程资料')}</button></div>` : ''}
     <div class="usage-chips">${chip('', tr('全部'), choices.length)}${chips.map(([k, docs]) => chip(k, names[k], docs.length)).join('')}</div>
     ${subjects.length ? select(tr(folderMode ? '选择目录 · {0} 组' : subjectMode ? '同一对象 · {0} 组' : '进一步筛选 · {0} 组', subjects.length), 'wikiTheme', subjects, (key, docs) => [subjectName(key, docs), !detail ? names[by(docs[0]).use] : '', where(key, docs)].filter(Boolean).join(' · '), theme?.[0]) : ''}
     ${theme && !empty && fromFolder(theme[0], items) ? `<div class="folder-path">${icon('folder', 14)}<span>${esc([parentName(items[0]), dirName(items[0])].filter(Boolean).join(' / '))}</span><button data-reset-directory aria-label="${tr('全部目录')}">${icon('close', 14)}</button></div>` : ''}
     ${changed.length || state.changesOnly ? `<div class="usage-foot edition-filter"><small>${tr('可对照上版 · {0} 份', changed.length)}</small><button data-toggle-editions aria-pressed="${!!state.changesOnly}">${state.changesOnly ? tr('取消换版筛选') : tr('只看换版')}</button></div>` : ''}
     ${empty || (state.changesOnly && !changed.length) ? `<div class="usage-foot"><small>${tr('筛选后没有匹配的原件。')}</small><button data-clear-wiki>${tr('清除筛选')}</button></div>` : ''}
     ${agents ? `<div class="usage-foot"><small>${tr('Agent 已细分 {0} 份', agents)}</small><button data-manage-wiki="reset">${tr('查看分组变化')}</button></div>` : ''}
     </section>`,
    };
  }
  function clusterInfo(doc) {
    const g = grouping.get(doc.id);
    return g && g.sourceVersion === doc.sourceVersion
      ? [
          names[g.use],
          g.theme,
          g.working && g.use !== 'record' ? tr('过程资料') : '',
          g.agent ? 'Agent' : g.basis === 'owner' ? tr('手动指定') : '',
        ]
          .filter(Boolean)
          .join(' · ')
      : '';
  }
  const changeButton = (id) =>
    `<button class="quiet" data-file="use" data-id="${id}">${tr('更正用途')}</button>`;
  function changeUse(id) {
    const g = grouping.get(id),
      doc = docs.get(id);
    if (!g || g.sourceVersion !== doc?.sourceVersion) return toast(tr('资料已移出当前视图，请刷新资料库'));
    const fixed = g.basis === 'owner';
    const automatic = fixed ? g.fallbackUse : g.use;
    const win = section(
      tr('更正用途'),
      `
      <strong>${esc(doc.label || doc.title)}</strong>
      <p>${tr('仅更改当前版本的 Wiki 用途。原文、审批和同步路径保持不变。')}</p>
      <label>${tr('资料用途')}<select data-choose-use>
       <option value="">${tr('自动分组 · {0}', esc(names[automatic]))}</option>
       ${Object.entries(names)
         .filter(([key]) => key !== automatic || (fixed && key === g.use))
         .map(
           ([key, name]) =>
             `<option value="${esc(key)}" ${fixed && key === g.use ? 'selected' : ''}>${esc(name)}</option>`,
         )
         .join('')}
      </select></label>
      <p class="failure" role="alert"></p>
      <div class="filing-actions"><button class="primary" data-save-use disabled>${tr('保存用途')}</button></div>`,
    );
    const field = $('[data-choose-use]', win),
      save = $('[data-save-use]', win);
    const initial = field.value;
    field.onchange = () => {
      save.disabled = initial === field.value;
    };
    save.onclick = async () => {
      save.disabled = field.disabled = true;
      try {
        await post('filing', { view: 'wiki-use', id, token: g.token, use: field.value || null });
        if (win.contains(save)) win.close();
        await refresh();
        toast(tr('Wiki 用途已更新。'));
      } catch (e) {
        if (win.contains(save)) $('.failure', win).textContent = e.message;
        save.disabled = field.disabled = false;
      }
    };
  }
  function groupOrigin(doc) {
    const g = grouping.get(doc.id);
    if (!g || g.sourceVersion !== doc.sourceVersion) return '';
    const origin = purposeClue(doc, g);
    return `<div class="wiki-purpose">${origin || `<span>${esc(names[g.use])}</span>`}${changeButton(doc.id)}</div>`;
  }
  function purposeClue(doc, g) {
    if (!g.agent) {
      const clue = {
        filename: [tr('按文件名'), doc.filename],
        title: [tr('按文档标题'), doc.fromHeading ? doc.label : doc.title],
        folder: [tr('按文件夹'), [g.project, g.folder].filter(Boolean).join(' / ')],
        owner: [tr('手动指定'), tr('自动分组 · {0}', names[g.fallbackUse])],
        fields: [tr('按待填字段'), tr('开头有多处空白栏或字段占位符。')],
        topic: [tr('按原始主题'), doc.topics[0]],
        working: [tr('按过程资料规则'), tr('归档规则或所在目录将这份原件标为过程资料。')],
        external: [tr('按外部来源'), doc.href],
      }[g.basis];
      if (!clue) return '';
      return `<details class="local-purpose" data-basis="${esc(g.basis)}">
        <summary>${icon('folder', 14)}<b>${esc(names[g.use])}</b><span>${clue[0]}</span>${icon('down', 13)}</summary>
        <div>${esc(clue[1])}</div>
        ${doc.templateHint ? `<small>${tr('这份资料可能是模板。核实工作结果时请查看实际记录。')}</small>` : ''}
      </details>`;
    }
    if (!g.part) return '';
    return `<button class="quiet continue-study" data-atlas-source="${doc.id}" data-part="${g.part}" data-group-origin>
      ${icon('quote', 14)}${esc([names[g.use], g.theme, tr('分组依据 · 第 {0} 段', g.part)].filter(Boolean).join(' · '))}
    </button>`;
  }
  function organizeWiki(list, reset = false, { page = 0, inspect = read, differences = false } = {}) {
    if (active) return auditDialog();
    const index = grouping;
    const eligible = list.filter((d) => {
      const row = index.get(d.id);
      return row && row.sourceVersion === d.sourceVersion && (reset ? row.agent : row.waiting);
    });
    const suggested = (d) => index.get(d.id).suggested;
    const unclear = (d) => index.get(d.id).use === 'other';
    const work = (d) => index.get(d.id).working;
    const rank = (d) => (suggested(d) ? (unclear(d) ? 0 : 1) : work(d) ? 3 : 2);
    const conflict = (d) => {
      const { fallbackUse, use } = index.get(d.id);
      return fallbackUse !== 'other' && fallbackUse !== use;
    };
    if (reset) eligible.sort((a, b) => Number(conflict(b)) - Number(conflict(a)));
    else eligible.sort((a, b) => rank(a) - rank(b));
    const disagreements = reset ? eligible.filter(conflict) : [];
    const choicesInView = differences ? disagreements : eligible;
    const limit = 192;
    const pages = Math.ceil(choicesInView.length / limit);
    page = Math.max(0, Math.min(page, pages - 1));
    const picks = choicesInView.slice(page * limit, (page + 1) * limit);
    const recommended = picks.filter(suggested).length;
    const unresolved = picks.filter(unclear).length;
    const working = picks.filter(work).length;
    const allow = !!picks.length && (online || reset);
    const reason = (d) =>
      !suggested(d)
        ? ''
        : d.hasPrevious
          ? tr('已换版')
          : index.get(d.id).basis === 'topic'
            ? tr('仅有主题线索')
            : d.descriptor && index.get(d.id).basis === 'title'
              ? tr('需核对标题与用途')
              : tr('用途不明');
    const contextOf = (d) => {
      const { area, project } = index.get(d.id);
      return area.split('/').includes(project) ? area : [project, area].filter(Boolean).join(' / ');
    };
    const shared =
      reset && picks.length && picks.every((d) => contextOf(d) === contextOf(picks[0]))
        ? contextOf(picks[0])
        : '';
    const describe = (d) => {
      const context = shared ? '' : contextOf(d);
      if (reset) {
        const g = index.get(d.id);
        return [tr('本地 {0} → Agent {1}', names[g.fallbackUse], names[g.use]), g.theme, context]
          .filter(Boolean)
          .join(' · ');
      }
      return [reason(d), unclear(d) && suggested(d) ? '' : clusterInfo(d), context]
        .filter(Boolean)
        .join(' · ');
    };
    const win = section(
      reset ? tr('查看分组变化') : tr('整理 Wiki 增量'),
      `
      <div class="group-heading">
      <span data-group-scope>${reset ? tr('Agent 已细分 {0} 份', eligible.length) : tr('当前范围 · {0} 份原件', list.length)}</span>
      ${disagreements.length && disagreements.length < eligible.length ? `<button class="quiet" data-only-differences aria-pressed="${differences}">${differences ? tr('查看全部') : tr('只看分歧 · {0}', disagreements.length)}</button>` : ''}
      ${!reset && allow ? `<strong data-group-priority>${recommended ? tr('建议先整理 {0} 份', recommended) : tr('本批无需优先整理，可按需勾选。')}</strong>` : ''}</div>
      ${!reset && allow ? `<details class="group-policy"><summary>${tr('如何选择和发送？')}</summary><p>${tr('优先勾选用途不明、仅依赖主题、标题可能与用途说明不符或有上版可对照的原件。过程资料默认不选。')}</p><p>${tr('确认后每份只发送标题、用途线索和最多三段节选。每批最多 8 份，按项目和目录分开。若依据未通过核对，仅重发相应节选和线索一次。分组可恢复。')}</p></details>` : ''}
      ${
        reset
          ? `${shared ? `<small class="group-place">${crumb(shared)}</small>` : ''}<p>${tr('仅勾选需要恢复本地分组的资料。')}</p>`
          : allow
            ? ''
            : `<p>${tr('本地按标题、文件名、目录、待填字段和来源判断用途。同一范围内两份不同原件提到同一对象时，才单列小组。分组只用于浏览。')}</p>
        <p>${!online ? tr('尚未连接 Agent。本地分组、折叠与检索仍可用。') : tr('当前范围内没有需要细分的新版本。')}</p>`
      }
      ${
        allow
          ? `
        ${
          pages > 1
            ? `<div class="filing-actions group-pages">
          <button class="quiet" data-group-page="-1" ${page ? '' : 'disabled'}>${tr('上一批')}</button>
          <small>${tr('仅处理本页 · {0}/{1}', page + 1, pages)}</small>
          <button class="quiet" data-group-page="1" ${page + 1 < pages ? '' : 'disabled'}>${tr('下一批')}</button>
        </div>`
            : ''
        }
        ${
          !reset && ((unresolved && unresolved < picks.length) || (working && working < picks.length))
            ? `<div class="filing-actions group-limits">
        ${unresolved && unresolved < picks.length ? `<button class="quiet" data-limit="unknown">${tr('只选待细分 · {0}', unresolved)}</button>` : ''}
        ${working && working < picks.length ? `<button class="quiet" data-limit="work">${tr('排除过程资料')}</button>` : ''}
        </div>`
            : ''
        }
        ${choices(picks, reset ? 'group' : false, describe)}
        <div class="filing-actions group-send"><small aria-live="polite" data-group-count></small><button class="primary" data-start-group></button></div>`
          : ''
      }
      <p role="alert" class="failure"></p>`,
    );
    if (!allow) return;
    const narrow = $('[data-only-differences]', win);
    if (narrow) narrow.onclick = () => organizeWiki(list, reset, { inspect, differences: !differences });
    for (const b of $$('[data-group-page]', win))
      b.onclick = () =>
        organizeWiki(list, reset, { page: page + Number(b.dataset.groupPage), inspect, differences });
    for (const b of $$('[data-proof]', win))
      b.onclick = () => {
        const id = b.dataset.proof;
        win.close();
        inspect(id, index.get(id).part);
      };
    const start = $('[data-start-group]', win);
    const selected = selection(
      win,
      picks,
      [start],
      reset ? new Set() : groupingSkip,
      (rows) => {
        start.textContent = reset
          ? tr('恢复所选 · {0} 份', rows.length)
          : tr('交给 Agent · {0} 份', rows.length);
        if (reset) return;
        const batches = Map.groupBy(rows, (d) => {
          const { project, area } = index.get(d.id);
          return JSON.stringify([project, area]);
        });
        const calls = [...batches.values()].reduce((n, group) => n + Math.ceil(group.length / 8), 0);
        $('[data-group-count]', win).textContent = tr(
          '预计 {0} 批 · 含过程资料 {1} 份',
          calls,
          rows.filter(work).length,
        );
      },
      reset ? () => false : suggested,
    );
    const checks = $$('[data-file-pick]', win);
    for (const filter of $$('[data-limit]', win))
      filter.onclick = () => {
        // A quick filter narrows an explicit selection. It never reselects a
        // source the owner removed from this batch.
        const keep = filter.dataset.limit === 'unknown' ? unclear : (d) => !work(d);
        checks.forEach((c, i) => {
          if (!keep(picks[i])) c.checked = false;
        });
        checks[0].dispatchEvent(new Event('change'));
      };
    start.onclick = async () => {
      const items = selected().map((d) => ({ id: d.id, token: index.get(d.id).token }));
      if (!items.length) return;
      const controls = $$(
        'input,[data-proof],[data-only-differences],[data-start-group],[data-limit],[data-group-page]:enabled',
        win,
      );
      for (const el of controls) el.disabled = true;
      try {
        if (reset) {
          await post('filing', { view: 'reset-groups', items });
          if (win.contains(start)) win.close();
          await refresh();
          toast(tr('已恢复本地分组'));
        } else {
          const job = await post('agent', {
            op: 'start',
            mode: 'grouping',
            question: tr('整理 Wiki 增量'),
            items,
          });
          if (win.contains(start)) win.close();
          watch(job.id, true);
        }
      } catch (e) {
        if (win.contains(start)) $('.failure', win).textContent = e.message;
        for (const el of controls) el.disabled = false;
      }
    };
  }
  function auditDialog() {
    if (active) {
      const win = section(
        groupingActive ? tr('整理 Wiki 增量') : tr('AI 质检'),
        `<p data-audit-progress>${esc(progress)}</p>
        <p>${tr('关闭窗口后仍会继续。停止会保留已核对的批次。')}</p>
        <button class="secondary" data-stop>${tr('停止检查')}</button>`,
      );
      const id = active;
      $('[data-stop]', win).onclick = async () => {
        try {
          await post('agent', { op: 'stop', id });
          win.close();
        } catch (e) {
          toast(e.message);
        }
      };
      return;
    }
    const scope = new Set(shown.map((d) => d.id));
    const remaining = queue.filter(({ id }) => scope.has(id));
    // A refresh while the dialog is open must never silently replace the
    // material the owner previewed, including the optional comparisons.
    const preview = files;
    const picks = remaining.slice(0, 48);
    const list = docs;
    const win = section(
      tr('AI 质检'),
      `
      <strong>${remaining.length ? tr('当前列表有 {0} 份可检查', remaining.length) : tr('当前列表没有需要检查的新版本')}</strong>
      <p>${tr('跳过过程资料、历史版本、本人专读和已处理项。优先检查缺引文和未分类的原件。')}</p>
      <p>${tr('按项目、主主题和可识别的频道与期数分批，模板单独检查。会向 Agent 提供标题、主题、草稿片段和原文选段。不会删除或批准内容。')}</p>
      ${
        !online
          ? `<p>${tr('尚未连接 Agent。本地分组、折叠与检索仍可用。')}</p>`
          : !picks.length
            ? ''
            : `${choices(picks.map((p) => list.get(p.id)))}
        <div data-compare hidden>
          <label class="file-compare"><input type="checkbox" data-peer> ${tr('附同一范围和主题的旧原件作对照，每批最多一份')}</label>
          <details><summary></summary><div class="filing-tree"></div></details>
        </div>
        <div class="filing-actions"><button class="primary" data-count="8"></button>
        <button class="secondary" data-count="48" hidden></button></div>`
      }
      <p role="alert" class="failure"></p>`,
    );
    if (!online || !picks.length) return;
    const buttons = $$('[data-count]', win);
    const controls = [...buttons, ...$$('input', win)];
    const selected = selection(win, picks, buttons, skipCheck, (rows) => {
      const n = rows.length;
      buttons[0].textContent = n > 8 ? tr('检查前 {0} 份', 8) : tr('检查所选 · {0} 份', n);
      buttons[1].hidden = n <= 8;
      buttons[1].textContent = tr('连续检查 {0} 份', n);
      const peers = [...new Set(rows.map((p) => p.compare).filter(Boolean))];
      const box = $('[data-compare]', win);
      box.hidden = !peers.length;
      if (!peers.length) $('[data-peer]', win).checked = false;
      $('summary', box).textContent = tr('可对照的原件 · {0}', peers.length);
      $('.filing-tree', box).innerHTML = peers
        .map((id) => `<p>${esc(list.get(id)?.label || '')}</p>`)
        .join('');
    });
    for (const b of buttons)
      b.onclick = async () => {
        const chosen = selected().slice(0, Number(b.dataset.count));
        if (!chosen.length) return;
        for (const el of controls) el.disabled = true;
        try {
          const include = $('[data-peer]', win)?.checked;
          const items = chosen.map(({ id, compare }) => ({
            id,
            token: preview[id].token,
            ...(include && compare ? { compare: { id: compare, token: preview[compare].token } } : {}),
          }));
          const job = await post('agent', {
            op: 'start',
            mode: 'audit',
            question: tr('检查资料整理质量'),
            items,
          });
          if (win.contains(b)) win.close();
          watch(job.id);
        } catch (e) {
          if (win.contains(b)) $('.failure', win).textContent = e.message;
          for (const el of controls) el.disabled = false;
        }
      };
  }
  async function watch(id, isGrouping = false) {
    active = id;
    groupingActive = isGrouping;
    progress = isGrouping ? tr('正在整理…') : tr('正在检查…');
    for (const el of $$('[data-manage-wiki=""]')) el.setAttribute('data-audit-progress', '');
    for (const el of $$('.file-audit span')) el.textContent = tr('检查中');
    try {
      while (active === id) {
        const job = await post('agent', { op: 'poll', id });
        if (active !== id) return;
        progress = job.error || job.result?.paragraphs[0]?.text || job.trace.at(-1) || progress;
        for (const el of $$('[data-audit-progress]')) el.textContent = progress;
        if (job.status !== 'running') break;
        await new Promise((done) => setTimeout(done, 1200));
      }
    } catch (e) {
      progress = e.message;
    }
    if (active !== id) return;
    active = '';
    const stop = $('#modal [data-stop]');
    if (stop) {
      stop.disabled = true;
      stop.textContent = tr('已结束');
    }
    await refresh();
    toast(progress);
  }
  document.addEventListener('click', async (e) => {
    const button = e.target.closest('[data-file]');
    if (!button) return;
    const { file, id, part, group: code } = button.dataset;
    if (file === 'undo' && undo.length) {
      button.disabled = true;
      try {
        await post('filing', { items: undo, view: 'undo' });
        undo = [];
        await refresh();
        toast(tr('已撤销上次整理。'));
      } catch (e) {
        button.disabled = false;
        toast(e.message);
      }
      return;
    }
    if (file === 'use') return changeUse(id);
    if (file === 'edit') return edit([docs.get(id)]);
    if (file === 'read') return read(id, Number(part) || 0);
    if (file === 'folders') return folders();
    if (file === 'root') {
      path = '';
      view = 'read';
      return render();
    }
    if (file === 'view') {
      view = button.dataset.view;
      return render();
    }
    if (file === 'audit') return auditDialog();
    if (file === 'group') {
      const start = Number(button.dataset.start);
      return edit(shown.filter((d) => issue(files[d.id]) === code).slice(start, start + batchSize), code);
    }
  });
  return {
    wiki,
    clusterInfo,
    organizeWiki,
    groupOrigin,
    organizeScope(scope, candidates = [...docs.values()]) {
      const list = candidates.filter(
        (d) =>
          !d.superseded &&
          (!scope.selection || scope.selection.includes(d.sourceVersion)) &&
          (!scope.project || d.linked?.project === scope.project) &&
          (!scope.document || d.id === scope.document) &&
          (!scope.topic || d.topics.some((t) => below(t, scope.topic))),
      );
      organizeWiki(list);
    },
    configure(info, sources) {
      grouping = new Map((info.wikiGroups || []).map((g) => [g.id, g]));
      names = info.uses || {};
      files = info.filing || {};
      queue = info.auditQueue || [];
      if (undo.some(({ id, token }) => files[id]?.token !== token)) undo = [];
      online = info.agent.online;
      docs = new Map(sources.map((d) => [d.id, d]));
      if (info.agent.activeAudit && info.agent.activeAudit !== active) watch(info.agent.activeAudit);
      if (info.agent.activeGrouping && info.agent.activeGrouping !== active)
        watch(info.agent.activeGrouping, true);
    },
    reset(saved) {
      path = saved?.path || '';
      view = saved?.view || 'read';
    },
    snapshot: () => ({ path, view }),
    index: () => files,
    rowLabel(d) {
      const f = files[d.id];
      if (!f) return '';
      const name = currentView === 'issues' ? label(f.flag) : f.path.split('/').slice(-2).join(' / ');
      return f.fold && currentView !== 'issues' ? [label(f.fold), name].filter(Boolean).join(' · ') : name;
    },
    filter,
    emptyView,
    tools,
    describe,
  };
}
