import { tr, locale, unit } from './i18n.js';
import { esc, $, $$, icon, button } from './ui.js';

// Project keys start with an empty path component, which cannot be a topic.
// Keep them out of review, search scopes, and the immutable study address.
export const projectKey = (id) => '/' + id;
export const projectURL = (id) => '#wiki?project=' + encodeURIComponent(id);
export const groupURL = (g) =>
  '#experiments/' + encodeURIComponent(g.project) + '?group=' + encodeURIComponent(g.id);
export function groupStats(groups) {
  const records = groups.reduce((n, g) => n + g.total, 0);
  const originals = new Set(groups.flatMap((g) => g.originals)).size;
  return tr('{0} 条记录 · {1} 份引用原件', records, originals);
}
const contains = (path, parent) => path === parent || path.startsWith(parent + '/');
const bySize = (a, b) => b.ids.length - a.ids.length || a.label.localeCompare(b.label, locale);
export function atlasDirectory(docs, data = {}) {
  const { projects = [], titles = {}, icons = {}, home, mentions = [], groups = [] } = data;
  const domains = new Map(),
    visible = new Set(),
    keywords = new Map();
  const branches = new Map(
    projects.flatMap((project) => project.branches.map((branch) => [branch.path, { project, branch }])),
  );
  const locate = (path) => {
    for (let part = path; part; part = part.slice(0, Math.max(0, part.lastIndexOf('/')))) {
      const place = branches.get(part);
      if (place)
        return {
          ...place,
          label:
            place.project.label +
            ' / ' +
            place.branch.label +
            path.slice(part.length).replaceAll('/', ' / '),
        };
    }
  };
  const add = (id, name) => {
    if (!keywords.has(id)) keywords.set(id, new Set());
    if (name) keywords.get(id).add(name);
  };
  for (const d of docs) {
    if (d.status === 'personal') continue;
    add(d.id, titles[d.id]);
    for (const path of d.topics) {
      const root = path.split('/')[0];
      const place = locate(path);
      if (!place) visible.add(root);
      else {
        add(d.id, place.branch.label);
        add(d.id, place.branch.hint);
      }
      if (!domains.has(root)) domains.set(root, new Set());
      domains.get(root).add(d.id);
    }
  }
  const roots = [...visible].map((path) => ({
    path,
    label: path,
    icon: icons[path] || 'folder',
    ids: [...domains.get(path)],
  }));
  for (const p of projects) {
    for (const id of p.ids) for (const name of [p.label, p.id, ...p.aliases]) add(id, name);
    roots.push({ path: projectKey(p.id), label: p.label, icon: p.icon || 'flask', ids: p.ids, project: p });
  }
  const listed = (p) =>
    !!(
      p.draft ||
      p.published ||
      p.info.status !== 'missing' ||
      locate(p.path) ||
      visible.has(p.path.split('/')[0])
    );
  return {
    roots: roots.sort(bySize),
    projects,
    home,
    titles,
    locate,
    mentions,
    groups,
    visible,
    listed,
    revision: data.revision,
    keywords: new Map([...keywords].map(([id, words]) => [id, [...words].join(' ')])),
  };
}

export function buildGraph(pages, docs, directory) {
  const byPath = new Map(
    pages.map((page) => [
      page.path,
      {
        page,
        path: page.path,
        label: page.path.split('/').at(-1),
        children: [],
        depth: page.path.split('/').length - 1,
      },
    ]),
  );
  const members = new Map(),
    vertices = [...byPath.values()];
  for (const v of vertices) {
    if (v.depth) v.parent = byPath.get(v.path.slice(0, v.path.lastIndexOf('/')));
    if (v.parent) v.parent.children.push(v);
  }
  for (const d of docs) {
    const paths = [...new Set(d.topics)]
      .filter((t) => byPath.has(t) && !d.topics.some((p) => p.startsWith(t + '/')))
      .map((t) => byPath.get(t));
    if (paths.length) members.set(d.id, paths);
  }
  const roots = directory.roots.map((row) => {
    const { project, path, label, icon, ids } = row;
    if (!project) return Object.assign(byPath.get(path), { icon });
    const children = project.branches.flatMap((b) => {
      const v = byPath.get(b.path);
      if (!v) return [];
      // A bookmarked parent can span several projects. Keep its exact set
      // of originals and identify the owning project on each moved child.
      if (v.parent) {
        v.label = label + ' / ' + b.label;
        v.icon = b.icon || icon;
      }
      return [{ ...v, label: b.label, hint: b.hint, icon: b.icon }];
    });
    const v = {
      path,
      label,
      project,
      children,
      icon,
      depth: 0,
      page: { ids, links: [], info: { status: 'missing' } },
    };
    byPath.set(path, v);
    return v;
  });
  const domainFor = (path, prefer = '') => {
    const candidate = (v) =>
      v.path === path ||
      (v.project ? v.children.some((c) => contains(path, c.path)) : contains(path, v.path));
    const current = byPath.get(prefer);
    return (
      (current?.project && candidate(current) && current) ||
      roots.find((v) => v.project && candidate(v)) ||
      roots.find(candidate) ||
      byPath.get(path.split('/')[0])
    );
  };
  const visual = (path, cluster) => {
    const domain = domainFor(path, cluster);
    return domain?.children.find((c) => c.path === path) || byPath.get(path);
  };
  const centerOf = (path) => {
    const v = byPath.get(path),
      domain = domainFor(path);
    if (!v || v === domain || domain?.children.some((c) => c.path === path)) return domain?.path || '';
    return v.parent?.path || domain?.path || '';
  };
  const breadcrumbs = (v) => {
    if (v.project) return [v];
    const place = directory.locate(v.path);
    const trail = [];
    for (let item = v; item; item = item.parent) {
      trail.unshift(visual(item.path));
      if (item.path === place?.branch.path) {
        trail.unshift(domainFor(v.path));
        break;
      }
    }
    return trail;
  };
  const home = byPath.get(projectKey(directory.home || ''));
  const all = {
    path: '',
    label: tr('全部领域'),
    children: roots,
    page: { ids: [...new Set(roots.flatMap((v) => v.page.ids))] },
  };
  return {
    byPath,
    vertices,
    roots,
    members,
    domainFor,
    visual,
    home,
    all,
    centerOf,
    breadcrumbs,
    mentions: directory.mentions,
    directory,
  };
}

// This engraving is a navigation symbol. Only the labelled branches encode data.

function engraving() {
  const f = (n) => n.toFixed(1);
  const pt = (x, y) => f(x) + ',' + f(y);
  const project = (x, y, z = 0) => pt(142 + (x - y) * 61, 100 + (x + y) * 31 - z);
  const face = (offset, layer) => {
    let t = '';
    const tile = 'M14 104Q6 100 14 96L134 35Q142 31 150 35L270 96Q278 100 270 104L150 165Q142 169 134 165Z';
    t +=
      '<g transform="translate(0,' +
      offset +
      ')"><path d="' +
      tile +
      '" fill="var(--plane)" stroke="currentColor" stroke-opacity=".35" transform="translate(0,3)"/><path d="' +
      tile +
      '" fill="var(--plane)" stroke="currentColor" stroke-opacity="' +
      (1 - layer * 0.21) +
      '"/>';
    if (layer)
      for (let k = 0; k < 32; k++) {
        const v = -1 + (k * 2) / 31;
        t +=
          '<path d="M' +
          project(-1, v) +
          ' L' +
          project(1, v) +
          '" fill="none" stroke="currentColor" stroke-width=".58" opacity=".35"/>';
      }
    return t + '</g>';
  };
  let mesh = '';
  const p = (x, y) => {
    const z = (a, b, s) => Math.exp(-((x - a) ** 2 + (y - b) ** 2) * s);
    return project(
      x,
      y,
      (z(-0.22, -0.21, 4.1) * 53 + z(0.6, 0.04, 10) * 24 + z(-0.4, 0.57, 10) * 21) *
        Math.min(1, (1 - x * x) * (1 - y * y) * 2),
    );
  };
  const line = (y) => Array.from({ length: 59 }, (_, i) => p(-1 + i / 29, y));
  for (let j = 0; j < 43; j++) {
    const y = j / 21 - 1,
      front = line(y),
      back = line(y - 1 / 21);
    if (j)
      mesh += '<path fill="var(--plane)" d="M' + front.join(' ') + ' ' + back.reverse().join(' ') + 'Z"/>';
    mesh +=
      '<path d="M' +
      front.join(' ') +
      '" fill="none" stroke="currentColor" opacity="' +
      (0.48 + Math.sin(((y + 1) * Math.PI) / 2) * 0.5) +
      '" stroke-width=".95"/>';
  }
  for (let i = 0; i < 27; i++)
    mesh +=
      '<path d="M' +
      Array.from({ length: 53 }, (_, j) => p(i / 13 - 1, j / 26 - 1)).join(' ') +
      '" fill="none" stroke="currentColor" stroke-width=".55" opacity=".38"/>';
  return (
    '<svg class="engraving" aria-hidden="true" viewBox="0 0 284 232" fill="none" stroke-linejoin="round">' +
    face(55, 2) +
    face(28, 1) +
    face(0, 0) +
    mesh +
    '</svg>'
  );
}
function fingerprint() {
  const paths = Array.from({ length: 26 }, (_, j) => {
    const points = Array.from({ length: 99 }, (_, k) => {
      const a = (2 * Math.PI * k) / 98,
        r = (12 + j * 2.8) * (1 + 0.14 * Math.cos(4 * a + j * 0.033) + 0.09 * Math.sin(6 * a));
      return (
        (84 + Math.cos(a) * r + j * 0.12).toFixed(1) + ',' + (72 + Math.sin(a) * r - j * 0.45).toFixed(1)
      );
    });
    return '<path d="M' + points.join(' ') + 'Z"/>';
  }).join('');
  return (
    '<svg viewBox="0 0 160 140" class="contour" aria-hidden="true" stroke="currentColor" stroke-width=".7" fill="none">' +
    paths +
    '</svg>'
  );
}
let mark, lines;
export const contour = () => (lines ??= fingerprint());
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const num = (n) => String(n).padStart(2, '0');
function centerNode(v, count, search) {
  const tag = v.path ? 'button' : 'div';
  const kind = v.byTheme
    ? unit('个分组', count)
    : v.byUse
      ? tr('种用途')
      : search || v.path
        ? unit('个主题', count)
        : unit('个领域', count);
  return `<${tag} class="map-core" ${v.path ? `data-center aria-label="${tr('查看')}` + esc(v.label) + `${tr('全部资料')}"` : ''}>
    <span class="map-art">${(mark ??= engraving())}</span><strong>${esc(v.label)}</strong>
    <span class="core-info">${tr('{0} 份资料', v.page.ids.length)}${count ? '　·　' + count + ` ${kind}` : ''}</span>
  </${tag}>`;
}
function node(v, i, center, search) {
  const title = v === center ? tr('全部原文') : v.label;
  const hint =
    v.hint ||
    (search && v.parent
      ? v.parent.label
      : v.children.length
        ? v.children.length + ` ${tr('个子主题')}`
        : '');
  const glyph = v === center ? 'stack' : v.icon || (v.page.draft?.guide ? 'book' : 'folder');
  return `<button class="map-joint" data-node="${i}" data-topic="${esc(v.key || v.path)}" aria-label="${esc([title, hint, v.page.ids.length + ` ${unit('份资料', v.page.ids.length)}`].filter(Boolean).join('，'))}" title="${esc(v.filter ? [v.label, hint].filter(Boolean).join(' · ') : v.project ? v.label : v.path)}">
    <span class="joint-icon">${icon(glyph, 22)}</span>
    <span class="joint-text"${v.context ? ' data-context' : ''}><b>${esc(title)}</b>${hint ? '<small>' + esc(v.context || hint) + '</small>' : ''}</span>
    <span class="joint-count">${num(v.page.ids.length)}</span>
  </button>`;
}
function wire(stage) {
  const rect = stage.getBoundingClientRect(),
    art = $('.map-art', stage)?.getBoundingClientRect();
  if (!art || !rect.width) return;
  const s = rect.width / stage.offsetWidth;
  const x = (art.right - rect.x - art.width * 0.023) / s,
    y = (art.y + art.height * 0.52 - rect.y) / s;
  const routes = $$('[data-node]', stage)
    .map((b) => {
      const r = b.getBoundingClientRect();
      return {
        x: (r.left - rect.x) / s,
        y: (r.top + r.height / 2 - rect.y) / s,
        selected: b.getAttribute('aria-pressed') === 'true',
      };
    })
    .sort((a, b) => Number(a.selected) - Number(b.selected));
  $('.map-lines', stage).innerHTML =
    routes
      .map((p) => {
        const d = p.x - x;
        return `<g class="${p.selected ? 'highlight' : ''}"><path d="M ${x} ${y} C ${x + d * 0.54} ${y} ${p.x - d * 0.57} ${p.y} ${p.x} ${p.y}" fill="none" stroke="currentColor"/>
       <circle cx="${p.x - 1}" cy="${p.y}" r="3" fill="currentColor"/></g>`;
      })
      .join('') + `<circle cx="${x}" cy="${y}" r="3" fill="var(--ink)"/>`;
}

export function mountGraph(el, graph, state, { pick, flip, uses }) {
  const field = $('[data-canvas]', el),
    stage = $('[data-transform]', field),
    pager = $('[data-map-pages]', el);
  const camera = state.camera;
  let nodes = [],
    center,
    painted = '',
    drag,
    moved = false,
    pinch,
    frame;
  function transform() {
    const { scale } = camera;
    const dx = Math.max(0, (field.clientWidth * (scale - 1)) / 2),
      dy = Math.max(0, (field.clientHeight * (scale - 1)) / 2);
    camera.x = clamp(camera.x, -dx, dx);
    camera.y = clamp(camera.y, -dy, dy);
    stage.style.transform = `translate(${camera.x}px,${camera.y}px) scale(${scale})`;
    field.classList.toggle('movable', scale > 1);
    $('[data-scale]', el).textContent = Math.round(scale * 100) + '%';
    $('[data-map=in]', el).disabled = scale >= 3;
    $('[data-map=out]', el).disabled = scale <= 0.7;
  }
  function zoom(by, point = { x: 0, y: 0 }, to = point) {
    const scale = clamp(camera.scale * by, 0.7, 3),
      k = scale / camera.scale;
    Object.assign(camera, {
      scale,
      x: to.x - (point.x - camera.x) * k,
      y: to.y - (point.y - camera.y) * k,
    });
    transform();
  }
  function reset() {
    Object.assign(camera, { x: 0, y: 0, scale: 1 });
    transform();
  }
  function update(paging = false) {
    if (el.hidden || !field.clientHeight || !field.clientWidth) return;
    const search = !!state.matches && !state.cluster;
    center = graph.byPath.get(state.cluster) || graph.all;
    if (search) {
      const hits = [...state.matches].map((t) => graph.visual(t, '')).filter(Boolean);
      center = {
        path: '',
        label: tr('搜索结果'),
        children: hits,
        page: { ids: [...new Set(hits.flatMap((v) => v.page.ids))] },
      };
    }
    // Purpose nodes are view filters. Never add them to byPath or give them
    // the permissions, links or study state of a stored topic.
    const roles = uses?.();
    if (roles) center = roles;
    const selected = roles?.byTheme ? state.wikiTheme : roles ? state.wikiUse : state.path;
    const children = center.children.length ? center.children : [center];
    // Keep the usable height stable across pages, including the last one.
    field.classList.toggle('paginated', children.length > 3);
    const limit = Math.max(
      1,
      Math.min(9, Math.floor((field.clientHeight + 10) / (field.clientWidth < 500 ? 56 : 69))),
    );
    const total = Math.ceil(children.length / limit);
    const size = Math.ceil(children.length / total);
    const chosen = children.findIndex((v) => (v.key || v.path) === selected);
    state.slice = !paging && chosen >= 0 ? Math.floor(chosen / size) : clamp(state.slice, 0, total - 1);
    nodes = children.slice(state.slice * size, (state.slice + 1) * size);
    const stamp = JSON.stringify([
      center.path,
      search,
      state.slice,
      size,
      roles && [roles.label, children.map((c) => [c.key, c.label, c.hint, c.page.ids.length])],
    ]);
    if (stamp !== painted) {
      const focused = document.activeElement?.dataset.topic;
      painted = stamp;
      stage.innerHTML = `<svg class="map-lines" aria-hidden="true"></svg>
        ${centerNode(center, center.children.length, search)}
        <div class="map-joints${children.length > 3 ? ' many' : ''}">${nodes.map((v, i) => node(v, i, center, search)).join('')}</div>`;
      pager.hidden = total <= 1;
      pager.innerHTML =
        button('prev', tr('上一组'), 'data-map="prev"') +
        `<span aria-live="polite">${state.slice + 1} / ${total}</span>` +
        button('next', tr('下一组'), 'data-map="next"');
      $('[data-map=prev]', pager).disabled = !state.slice;
      $('[data-map=next]', pager).disabled = state.slice >= total - 1;
      if (focused)
        $$('[data-node]', stage)
          .find((b) => b.dataset.topic === focused)
          ?.focus({ preventScroll: true });
    }
    for (const b of $$('[data-node]', stage))
      b.setAttribute('aria-pressed', String(b.dataset.topic === selected));
    $('[data-center]', stage)?.setAttribute(
      'aria-pressed',
      String(roles ? !selected : state.path === center.path),
    );
    transform();
    wire(stage);
  }
  field.onpointerdown = (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    moved = false;
    if (camera.scale > 1) drag = { x: e.clientX, y: e.clientY, a: camera.x, b: camera.y };
  };
  field.onpointermove = (e) => {
    if (!drag || !e.isPrimary || !e.buttons) return;
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y;
    if (!moved && Math.hypot(dx, dy) < 5) return;
    moved = true;
    field.setPointerCapture(e.pointerId);
    field.classList.add('panning');
    camera.x = drag.a + dx;
    camera.y = drag.b + dy;
    transform();
  };
  field.onpointerup =
    field.onpointercancel =
    field.onlostpointercapture =
      () => {
        drag = null;
        field.classList.remove('panning');
      };
  const point = (x, y) => {
    const r = field.getBoundingClientRect();
    return { x: x - r.x - r.width / 2, y: y - r.y - r.height / 2 };
  };
  function gesture(e) {
    if (e.touches.length !== 2) {
      pinch = null;
      return;
    }
    if (e.cancelable) e.preventDefault();
    drag = null;
    moved = true;
    const [a, b] = e.touches,
      pair = {
        ...point((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2),
        distance: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
      };
    if (pinch) zoom(pair.distance / pinch.distance, pinch, pair);
    pinch = pair;
  }
  const touch = ['touchstart', 'touchmove', 'touchend', 'touchcancel'];
  for (const event of touch) field.addEventListener(event, gesture, { passive: false });
  field.onkeydown = (e) => {
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) {
      e.preventDefault();
      const delta = ['ArrowLeft', 'ArrowUp'].includes(e.key) ? -1 : 1;
      const next =
        e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? nodes.length - 1
            : ((Number(e.target.dataset.node) || 0) + delta + nodes.length) % nodes.length;
      if (camera.scale > 1) reset();
      $$('[data-node]', stage)[next]?.focus({ preventScroll: true });
    } else if (!e.ctrlKey && !e.metaKey) {
      if (['+', '='].includes(e.key)) zoom(1.25);
      if (e.key === '-') zoom(0.8);
      if (e.key === '0') reset();
    }
  };
  field.onwheel = (e) => {
    if (!e.ctrlKey && !state.wide && matchMedia('(max-width:780px)').matches) return;
    e.preventDefault();
    zoom(Math.exp(clamp(-e.deltaY * 0.003, -0.4, 0.4)), point(e.clientX, e.clientY));
  };
  el.onclick = (e) => {
    if (moved && e.detail && field.contains(e.target)) {
      moved = false;
      return;
    }
    const b = e.target.closest('button');
    if (!b) return;
    if (b.hasAttribute('data-center')) return flip(center);
    if (b.hasAttribute('data-node')) return pick(nodes[Number(b.dataset.node)]);
    const k = b.dataset.map;
    if (k === 'reset') reset();
    if (k === 'in') zoom(1.25);
    if (k === 'out') zoom(0.8);
    if (k === 'prev' || k === 'next') {
      state.slice += k === 'prev' ? -1 : 1;
      reset();
      update(true);
      flip(nodes[0]);
      $('[data-node]', stage)?.focus({ preventScroll: true });
    }
  };
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => update());
  });
  observer.observe(field);
  update();
  return {
    update,
    reset,
    destroy() {
      observer.disconnect();
      cancelAnimationFrame(frame);
      for (const event of touch) field.removeEventListener(event, gesture);
      field.onwheel = null;
      el.onclick = null;
    },
  };
}
