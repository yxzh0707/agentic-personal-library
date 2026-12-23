// Local reading aid for a web clipping. No remote request, executable HTML,
// replacement of verbatim pins, or admission to the evidence/search index.
import type { DatabaseSync } from 'node:sqlite';
import { digest } from './knowledge.ts';
import { ensure, htmlTools } from './parse.ts';
import { preview, tx, viewParts, writeEvent } from './storage.ts';

function pageKey(href: string) {
  const u = new URL(href);
  ensure(!u.username && !u.password && u.protocol === 'https:', '阅读副本只接受公开 HTTPS 网址');
  return (
    u.host.toLowerCase().replace(/^www\./, '') + u.pathname.replace(/\/(?:index\.html)?$/, '') + u.search
  );
}
const normal = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
export function article(html: string, href: string, direct = false) {
  const { parseDocument, DomUtils: dom } = htmlTools();
  const page = parseDocument(html);
  const canonical =
    dom.getElementsByTagName('link', page).find((n) => n.attribs.rel === 'canonical')?.attribs.href ??
    dom
      .getElementsByTagName('meta', page)
      .find(
        (n) =>
          n.attribs.property === 'og:url' && n.parent && 'name' in n.parent && n.parent.name === 'head',
      )?.attribs.content;
  ensure(
    (direct && !canonical) ||
      (canonical &&
        URL.canParse(canonical, href) &&
        pageKey(new URL(canonical, href).href) === pageKey(href)),
    '网页声明的网址与资料来源不一致',
  );
  // GitHub displays a subset of long files in the DOM. Read only the inert
  // text field of a public, commit-pinned blob and cross-check its identity.
  const u = new URL(href);
  const blob =
    u.hostname === 'github.com' && u.pathname.match(/^\/([^/]+)\/([^/]+)\/blob\/([a-f0-9]{40})\/(.+)$/);
  if (blob) {
    const state = dom
      .getElementsByTagName('script', page)
      .find(
        (n) =>
          n.attribs.type === 'application/json' && n.attribs['data-target'] === 'react-app.embeddedData',
      );
    ensure(state, '未找到版本固定的源文件');
    const { payload } = JSON.parse(dom.textContent(state));
    const file = payload?.codeViewBlobLayoutRoute,
      repo = payload?.codeViewLayoutRoute?.repo;
    ensure(
      repo?.ownerLogin === blob[1] &&
        repo.name === blob[2] &&
        file?.refInfo?.currentOid === blob[3] &&
        file.path === decodeURIComponent(blob[4]),
      '源文件版本或路径不符',
    );
    const raw: unknown = payload['codeViewBlobLayoutRoute.StyledBlob']?.rawLines;
    ensure(
      Array.isArray(raw) && raw.length > 0 && raw.length <= 5000 && raw.every((s) => typeof s === 'string'),
      '没有可读的源码文字',
    );
    return raw.map((text: string) => ({ heading: false, code: true, text }));
  }
  const candidates = dom.findAll(
    (e) =>
      e.name === 'article' ||
      e.name === 'main' ||
      e.attribs.role === 'main' ||
      /(?:^|\s)(?:post-content|entry-content|text-rich-text--article|ts-single-post|dr-article-content)(?:\s|$)|__markdownDoc__/.test(
        e.attribs.class ?? '',
      ),
    page.children,
  );
  const primary =
    candidates.find((el) => el.name === 'div' && el.attribs.role !== 'main') ??
    candidates.find((el) => el.name === 'article') ??
    candidates[0];
  ensure(primary, '没有可识别的文章主体。请保留网页选摘和原始链接');
  for (const el of dom.findAll(
    (e) =>
      /^(script|style|nav|footer|button|form|template|svg|iframe|noscript|audio|video)$/.test(e.name) ||
      e.attribs.hidden !== undefined ||
      e.attribs['aria-hidden'] === 'true',
    primary.children,
  ))
    dom.removeElement(el);
  const lines: { heading: boolean; text: string }[] = [];
  function walk(root: (typeof candidates)[number], depth: number) {
    ensure(depth < 160, '网页层级过深');
    for (const child of root.children) {
      if (!('attribs' in child)) continue;
      if (/^(p|h[1-6]|li|pre|figcaption|tr|dt|dd)$/.test(child.name)) {
        const s = (
          child.name === 'tr'
            ? dom
                .getChildren(child)
                .map((n) => dom.textContent(n))
                .join('   ')
            : dom.textContent(child)
        )
          .replace(/\s+/gu, ' ')
          .trim();
        if (s) lines.push({ heading: child.name[0] === 'h', text: s });
      } else walk(child, depth + 1);
    }
  }
  walk(primary, 0);
  ensure(lines.length >= 3 && lines.length <= 5000, '没有提取到可读的文章主体');
  return lines;
}
export function attachReading(db: DatabaseSync, id: string, bytes: Buffer) {
  const item = preview(db, id);
  ensure(item.clipping && item.status === 'pending', '仅可为待审的网页选摘补充阅读副本');
  const lines = article(new TextDecoder('utf-8', { fatal: true }).decode(bytes), item.url);
  const content = normal(lines.map((l) => l.text).join(' '));
  const pins = viewParts(db, id).map((p) => normal(p.text));
  ensure(
    pins.length && pins.every((p) => p.length > 0 && content.includes(p)),
    '正文没有覆盖全部原始选摘，请手动核对网页版本',
  );
  const body = JSON.stringify(lines);
  ensure(body.length <= 1_000_000, '正文超过阅读副本限制');
  const sha = digest(body);
  return tx(db, () => {
    const latest = preview(db, id);
    ensure(latest.status === 'pending' && latest.token === item.token, '资料已变化');
    const previous = readingMeta(db, id);
    if (previous) {
      ensure(previous.sha === sha, '已有另一份阅读副本，请保留现有原件并另行提交新版');
      return { ...previous, duplicate: true };
    }
    const at = new Date().toISOString();
    const info = { sha, at, paragraphs: lines.length, matched: pins.length };
    db.prepare('INSERT OR IGNORE INTO blobs(sha,bytes) VALUES(?,?)').run(sha, Buffer.from(body));
    writeEvent(db, id, 'reading-copy', { ...info, htmlHash: digest(bytes) }, at);
    return { ...info, duplicate: false };
  });
}
export function readingMeta(db: DatabaseSync, id: string) {
  const row = db.prepare("SELECT data FROM events WHERE item=? AND action='reading-copy' LIMIT 1").get(id);
  if (!row) return;
  return JSON.parse(String(row.data)) as { sha: string; at: string; paragraphs: number; matched: number };
}
export function readingCopy(db: DatabaseSync, id: string) {
  const info = readingMeta(db, id);
  if (!info) return;
  const row = db.prepare('SELECT bytes FROM blobs WHERE sha=?').get(info.sha);
  if (!row) return;
  const raw = Buffer.from(row.bytes as Uint8Array);
  ensure(digest(raw) === info.sha, '阅读副本已变动');
  return JSON.parse(raw.toString('utf8')) as { heading: boolean; text: string; code?: boolean }[];
}
