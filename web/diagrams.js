import { tr } from './i18n.js';
import { esc, icon } from './icons.js';

const definition =
  /^(?:flowchart|graph)\s+(?:TB|TD|LR|RL|BT)\b|^(?:sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|gantt|journey|pie|gitGraph|quadrantChart|timeline|mindmap|architecture-beta|block-beta|xychart-beta|sankey-beta|kanban|requirementDiagram)(?:[ \t]*\r?\n|[ \t]+(?:showData|title)\b)/i;
// A fenced example in a different language can itself contain Mermaid examples.
export function diagramRanges(text = '', bare = false) {
  const ranges = [];
  let fence;
  for (const m of text.matchAll(/^[ \t]{0,3}(`{3,}|~{3,})([^\r\n]*)/gm)) {
    const marker = m[1],
      info = m[2].trim();
    if (!fence) {
      fence = { marker, start: m.index, graph: /^mermaid$/i.test(info) };
    } else if (!info && marker.startsWith(fence.marker)) {
      if (fence.graph) ranges.push({ start: fence.start, end: m.index + m[0].length, fenced: true });
      fence = undefined;
    }
  }
  if (bare && !fence && !ranges.length && definition.test(text.trimStart()))
    ranges.push({ start: 0, end: text.length, fenced: false });
  return ranges;
}

export function diagramText(text, render = esc, ranges = diagramRanges(text ?? '')) {
  if (!text) return '';
  let offset = 0,
    out = '';
  for (const { start, end, fenced } of ranges) {
    if (start > offset) out += render(text.slice(offset, start), offset, false);
    out += `<library-diagram${fenced ? ' fenced' : ''}><code dir="ltr">${render(text.slice(start, end), start, true)}</code></library-diagram>`;
    offset = end;
  }
  return out + (offset < text.length ? render(text.slice(offset), offset, false) : '');
}

// Join only the parts touched by one diagram. Preserve each source anchor,
// including fragments cut mid-token by retrieval. Never join different turns.
export function diagramBlocks(card, blocks) {
  if (
    !blocks.length ||
    card.video ||
    card.clipping ||
    blocks.some((b) => b.runs?.length || b.media) ||
    !(
      /\.(?:md|mdx|markdown|mmd|mermaid|txt)$/i.test(card.filename || '') ||
      card.kind === 'conversation' ||
      card.kind === 'memory'
    )
  )
    return blocks;
  const turn = (b) => (b.location || b.at || '').match(/^(?:轮次|消息|Turn|Message) \d+/)?.[0];
  const output = [];
  for (let start = 0; start < blocks.length;) {
    const key = turn(blocks[start]);
    let end = start + 1;
    while (end < blocks.length && turn(blocks[end]) === key && blocks[end].role === blocks[start].role)
      end++;
    const group = blocks.slice(start, end);
    start = end;
    if (!definition.test(group[0].text.trimStart()) && !group.some((b) => /```|~~~/.test(b.text))) {
      for (const b of group) output.push(b);
      continue;
    }
    let text = '';
    const offsets = group.map((b, i) => {
      if (i) text += b.before ?? '\n';
      const at = text.length;
      text += b.text;
      return at;
    });
    const ranges = diagramRanges(text, true);
    let r = 0;
    for (let i = 0; i < group.length; i++) {
      const first = group[i],
        pos = offsets[i];
      if (!ranges[r] || ranges[r].start >= pos + first.text.length) {
        output.push(first);
        continue;
      }
      const parts = [],
        positions = [],
        diagrams = [];
      let last = pos;
      do {
        const part = group[i],
          delta = offsets[i] - pos;
        parts.push(part);
        for (const a of part.positions || [])
          positions.push({ n: a.n, start: a.start + delta, end: a.end + delta });
        last = offsets[i] + part.text.length;
        while (ranges[r]?.start < last) {
          const range = ranges[r++];
          diagrams.push({ ...range, start: range.start - pos, end: range.end - pos });
        }
        if (diagrams.at(-1).end <= last - pos) break;
        i++;
      } while (i < group.length);
      output.push({ ...first, parts, positions, diagrams, text: text.slice(pos, last) });
    }
  }
  return output;
}

// Only load the local renderer when a diagram approaches the viewport.
// One request at a time, no global message listener and no persistent cache.
let frame,
  ready,
  queue = Promise.resolve();
function pixels(data) {
  if (!frame?.isConnected) {
    frame = document.createElement('iframe');
    frame.className = 'diagram-engine';
    frame.sandbox = 'allow-scripts';
    frame.title = tr('本机图表渲染');
    frame.tabIndex = -1;
    frame.setAttribute('aria-hidden', 'true');
    ready = new Promise((resolve) => {
      frame.onload = () => resolve();
    });
    frame.src = '/diagram-frame';
    document.body.append(frame);
  }
  return new Promise((resolve) => {
    const target = frame;
    const { port1, port2 } = new MessageChannel();
    const timer = setTimeout(() => {
      port1.close();
      target.remove();
      resolve({ error: tr('图表渲染超时，已保留源码。') });
    }, 8000);
    port1.onmessage = (event) => {
      clearTimeout(timer);
      port1.close();
      resolve(event.data);
    };
    ready.then(() => target.contentWindow?.postMessage(data, '*', [port2]));
  });
}

if (typeof customElements !== 'undefined') {
  const near = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        if (isIntersecting) {
          near.unobserve(target);
          target.draw();
        }
      }
    },
    { rootMargin: '240px' },
  );
  customElements.define(
    'library-diagram',
    class extends HTMLElement {
      connectedCallback() {
        if (!this.shadowRoot) {
          const view = this.attachShadow({ mode: 'open' });
          view.innerHTML = `<link rel="stylesheet" href="/diagram.css">
          <div class="chart">
            <div class="bar">
              <span class="kind">Mermaid</span>
              <button type="button" data-code aria-expanded="false">${tr('源码')}</button>
              <button type="button" data-copy aria-label="${tr('复制图表代码')}" title="${tr('复制图表代码')}">${icon('copy', 15)}</button>
              <button type="button" data-png disabled aria-label="${tr('下载 PNG')}" title="${tr('下载 PNG')}">${icon('download', 15)} PNG</button>
              <button type="button" data-open disabled aria-label="${tr('放大图表')}" title="${tr('放大图表')}">${icon('expand', 16)}</button>
            </div>
            <span role="status">${tr('正在本机绘制…')}</span>
            <button class="picture" type="button" data-open hidden aria-label="${tr('查看大图')}"><img alt="${tr('Mermaid 图表')}"></button>
            <div class="code" hidden><slot></slot></div>
          </div>`;
          view.addEventListener('click', (e) => {
            const b = e.target.closest('button');
            if (!b) return;
            e.stopPropagation();
            if (b.hasAttribute('data-open')) this.expand();
            if (b.hasAttribute('data-code')) this.source(view.querySelector('.code').hidden);
            if (b.hasAttribute('data-png')) {
              const a = document.createElement('a');
              a.href = view.querySelector('img').src;
              a.download = 'mermaid.png';
              a.click();
            }
            if (b.hasAttribute('data-copy')) this.copy();
          });
          this.change = new MutationObserver(() => this.draw());
        }
        near.observe(this);
      }
      disconnectedCallback() {
        near.unobserve(this);
        this.change.disconnect();
        this.pending = undefined;
        this.shadowRoot.querySelector('dialog')?.close();
      }
      source(show = true) {
        this.shadowRoot.querySelector('.code').hidden = !show;
        this.shadowRoot.querySelector('[data-code]').setAttribute('aria-expanded', String(show));
      }
      get code() {
        const raw = this.textContent.trim();
        return this.hasAttribute('fenced')
          ? raw.slice(raw.indexOf('\n') + 1, raw.lastIndexOf('\n')).trim()
          : raw;
      }
      async copy() {
        const message = this.shadowRoot.querySelector('[role=status]');
        const old = message.textContent;
        try {
          await navigator.clipboard.writeText(this.code);
          message.textContent = tr('已复制代码');
          setTimeout(() => {
            if (message.textContent === tr('已复制代码')) message.textContent = old;
          }, 1500);
        } catch {
          this.source();
          const range = document.createRange();
          range.selectNodeContents(this.firstElementChild);
          getSelection().removeAllRanges();
          getSelection().addRange(range);
        }
      }
      draw() {
        if (!this.isConnected) return;
        const root = this.getRootNode().querySelector('.reader-root') || document.documentElement;
        this.change.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
        const dark = root.dataset.theme === 'dark';
        if (this.pending?.dark === dark) return;
        const request = (this.pending = { dark });
        queue = queue
          .then(async () => {
            if (this.pending !== request) return;
            const { png, width, error } = await pixels({ code: this.code, dark });
            if (this.pending !== request) return;
            const view = this.shadowRoot,
              msg = view.querySelector('[role=status]');
            const ok = typeof png === 'string' && png.startsWith('data:image/png;base64,');
            msg.textContent = ok ? '' : error ? tr(error) : tr('无法绘制，已保留源码。');
            for (const b of view.querySelectorAll('[data-open], [data-png]')) b.disabled = !ok;
            view.querySelector('.picture').hidden = !ok;
            if (!ok) return this.source();
            const image = view.querySelector('img');
            image.dataset.originalWidth = String(width);
            image.width = Math.max(220, Math.min(1800, width));
            image.src = png;
          })
          .catch(() => {
            if (this.pending !== request) return;
            this.shadowRoot.querySelector('[role=status]').textContent = tr('绘制失败，已保留源码。');
            this.source();
          });
      }
      expand() {
        const view = this.shadowRoot,
          img = view.querySelector('img');
        const dialog = document.createElement('dialog');
        dialog.setAttribute('aria-label', tr('放大图表'));
        dialog.innerHTML = `<div class="bar"><span class="kind">Mermaid</span>
        <button type="button" data-fit aria-pressed="false">${tr('原始尺寸')}</button>
        <button type="button" data-png>${icon('download', 15)} PNG</button>
        <button type="button" data-close aria-label="${tr('关闭大图')}">${icon('close', 18)}</button></div>
        <div class="stage" tabindex="0"></div>`;
        const stage = dialog.querySelector('.stage'),
          zoom = dialog.querySelector('[data-fit]');
        const fullImage = img.cloneNode();
        fullImage.width = Number(img.dataset.originalWidth) || img.width;
        stage.append(fullImage);
        dialog.querySelector('[data-close]').onclick = () => dialog.close();
        zoom.onclick = stage.onclick = () => {
          const full = stage.classList.toggle('full');
          zoom.setAttribute('aria-pressed', String(full));
          zoom.textContent = full ? tr('适应窗口') : tr('原始尺寸');
        };
        dialog.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') e.stopPropagation();
        });
        dialog.onclose = () => dialog.remove();
        view.append(dialog);
        dialog.showModal();
        if (img.width > stage.clientWidth && stage.clientWidth < 620) zoom.click();
      }
    },
  );
}
