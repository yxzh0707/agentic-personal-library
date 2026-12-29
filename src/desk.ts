import { tr, withLanguage, errorMessage } from './locale.ts';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFileSync, lstatSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { home, openVault, preview, project } from './storage.ts';
import {
  sourceDirectory,
  displayNames,
  type Card,
  documentData,
  compareEditions,
  findPassages,
  visible,
} from './reading.ts';
import { readingShelf, findReadings, readingDocument } from './personal.ts';
import { fileType } from './x.ts';
import { shelfStudies, wiki, wikiView } from './wiki.ts';
import { strategyShelf } from './strategies.ts';
import { experimentShelf } from './experiments.ts';
import { workbench } from './workbench.ts';
import { collections } from './collection.ts';
import { vaultStamp } from './read-model.ts';

const host = '127.0.0.1';
const files = new Map([
  ['/', 'index.html'],
  ['/app.js', 'app.js'],
  ['/icons.js', 'icons.js'],
  ['/theme.js', 'theme.js'],
  ['/i18n.js', 'i18n.js'],
  ['/en.js', 'en.js'],
  ['/palette.css', 'palette.css'],
  ['/prose.js', 'prose.js'],
  ['/diagrams.js', 'diagrams.js'],
  ['/diagram.css', 'diagram.css'],
  ['/links.js', 'links.js'],
  ['/links.css', 'links.css'],
  ['/reader.js', 'reader.js'],
  ['/personal.js', 'personal.js'],
  ['/personal.css', 'personal.css'],
  ['/decisions.css', 'decisions.css'],
  ['/style.css', 'style.css'],
  ['/mark.svg', 'mark.svg'],
  ['/wiki', 'index.html'],
  ['/main.js', 'main.js'],
  ['/common.js', 'common.js'],
  ['/wiki.js', 'wiki.js'],
  ['/wiki.css', 'wiki.css'],
]);
const types: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  svg: 'image/svg+xml',
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  mp4: 'video/mp4',
};
function send(
  res: ServerResponse,
  status: number,
  data: string | Buffer,
  type = 'text/plain; charset=utf-8',
) {
  res.setHeader('Content-Type', type);
  res.setHeader('Content-Length', Buffer.byteLength(data));
  res.statusCode = status;
  res.end(res.req.method === 'HEAD' ? undefined : data);
}
// The diagram engine has an opaque origin and no API or network access.
// Its only input is a message from the parent. No document is put in this HTML.
function diagramFrame(res: ServerResponse) {
  const nonce = randomBytes(18).toString('base64');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader(
    'Content-Security-Policy',
    `default-src 'none'; sandbox allow-scripts; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`,
  );
  let bundle = '';
  try {
    bundle = readFileSync(join(project, 'node_modules/@mermaid-js/tiny/dist/mermaid.tiny.js'), 'utf8');
  } catch {
    /* Missing optional reader dependency. The source remains readable. */
  }
  const script = readFileSync(join(project, 'web/diagram-frame.js'), 'utf8');
  return send(
    res,
    200,
    `<!doctype html><meta charset="utf-8"><body><script nonce="${nonce}">${bundle}</script><script nonce="${nonce}">${script}</script>`,
    types.html,
  );
}
function binary(res: ServerResponse, data: Buffer, mime: string) {
  const range = res.req.headers.range;
  res.setHeader('Accept-Ranges', 'bytes');
  if (!range) return send(res, 200, data, mime);
  const m = range.match(/^bytes=(\d*)-(\d*)$/);
  const first = m?.[1] ? Number(m[1]) : Math.max(0, data.length - Number(m?.[2]));
  const last = m?.[1] && m[2] ? Math.min(data.length - 1, Number(m[2])) : data.length - 1;
  if (!m || (!m[1] && !m[2]) || first > last || first >= data.length || !Number.isSafeInteger(first)) {
    res.setHeader('Content-Range', 'bytes */' + data.length);
    return send(res, 416, 'Range not satisfiable');
  }
  res.setHeader('Content-Range', 'bytes ' + first + '-' + last + '/' + data.length);
  return send(res, 206, data.subarray(first, last + 1), mime);
}
// Optional stills are bound to the immutable excerpt ID and its part number.
function framePath(dir: string, id: string, part: number) {
  const folder = join(dir, 'frames');
  const path = join(folder, id + '-' + part + '.jpg');
  try {
    if (!lstatSync(folder).isDirectory()) return;
    const file = lstatSync(path);
    if (file.isFile() && file.nlink === 1 && file.size > 0 && file.size <= 1024 * 1024) return path;
  } catch {
    /* The library works without review stills. */
  }
}
function includeFrames(dir: string, card: Card) {
  if (!card.video) return card;
  const frames = Array.from({ length: card.parts }, (_, i) => i + 1).filter((n) =>
    framePath(dir, card.id, n),
  );
  return { ...card, frames };
}

export function createDesk(dir: string, writable = false) {
  const db = openVault(dir, false, true);
  db.exec('PRAGMA query_only=ON');
  const desk = writable ? workbench(dir, db) : null;
  const routes = new Map(files);
  if (desk) {
    routes.set('/', 'workbench.html');
    routes.set('/reader', 'workbench.html');
    routes.set('/wiki', 'workbench.html');
    for (const f of [
      'workbench.js',
      'feed.js',
      'feed.css',
      'filing.js',
      'filing.css',
      'collection.js',
      'collection.css',
      'strategies.js',
      'strategies.css',
      'experiments.js',
      'experiments.css',
      'atlas.js',
      'atlas.css',
      'assistant.js',
      'research.js',
      'project.js',
      'assistant.css',
      'graph.js',
      'shelf.js',
      'navigation.js',
      'study.css',
      'decisions.js',
      'sources.js',
      'workbench.css',
      'intake.js',
      'study.js',
      'guide.js',
      'ui.js',
    ])
      routes.set('/' + f, f);
  }
  const app = createServer((req, res) =>
    withLanguage(req.headers['x-library-language'], req.headers['x-library-reply'], () => handle(req, res)),
  );
  async function handle(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' data:; media-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    );
    try {
      const authority = host + ':' + req.socket.localPort;
      if (
        req.headers.host !== authority ||
        (req.headers.origin && req.headers.origin !== 'http://' + authority)
      )
        return send(res, 403, 'Forbidden');
      const postPath =
        desk &&
        req.method === 'POST' &&
        req.url?.match(
          /^\/api\/workbench\/(preview|stage|search|experience|experiment-preview|experiment-append|request|collect-x|review-preview|review-confirm|bookmark|reading|agent|tool|action|connection|filing)$/,
        )?.[1];
      if (!postPath && !['GET', 'HEAD'].includes(req.method ?? '')) {
        res.setHeader('Allow', 'GET, HEAD');
        return send(res, 405, 'Read only');
      }
      if (!req.url?.startsWith('/') || req.url.startsWith('//')) return send(res, 400, 'Bad request');
      const url = new URL(req.url, 'http://' + authority);
      if (url.pathname === '/diagram-frame') return diagramFrame(res);
      const file = routes.get(url.pathname);
      if (desk && file === 'workbench.html') {
        // A single document for all routes, including links saved before the workbench existed.
        // Reuse the standalone reader markup, with isolated styling and no extra browsing context.
        const template = readFileSync(join(project, 'web', 'index.html'), 'utf8');
        const body = template.slice(template.indexOf('<body>') + 6, template.indexOf('</body>'));
        const html = readFileSync(join(project, 'web', file), 'utf8').replace(
          '<!-- inline-reader -->',
          () => body.replace('id="theme"', 'id="reader-theme"'),
        );
        return send(res, 200, html, types.html);
      }
      if (file)
        return send(res, 200, readFileSync(join(project, 'web', file)), types[file.split('.').at(-1)!]);
      if (req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(req.headers['sec-fetch-site']))
        return send(res, 403, 'Forbidden');
      const json = (data: unknown) =>
        send(res, 200, JSON.stringify(data), 'application/json; charset=utf-8');
      if (desk && postPath) {
        if (
          req.headers.origin !== 'http://' + authority ||
          req.headers['x-library-token'] !== desk.token ||
          req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json'
        )
          return send(res, 403, 'Forbidden');
        try {
          return json(await desk.post(postPath, req));
        } catch (e) {
          const msg = e instanceof Error ? e.message : '';
          const reason =
            /[\u4e00-\u9fa5]/u.test(msg) && msg.length <= 180
              ? msg
              : '无法处理这份内容，请检查格式后重试。';
          return send(
            res,
            400,
            JSON.stringify({ error: errorMessage(reason) }),
            'application/json; charset=utf-8',
          );
        }
      }
      // Only the human-facing, same-origin reader requests this extra shelf.
      // Keep ordinary API clients, guides and Wiki on the regular catalogue.
      const personal =
        req.headers['x-library-view'] === 'personal' && req.headers['sec-fetch-site'] === 'same-origin';
      if (desk && url.pathname === '/api/workbench') {
        const owner = req.headers['sec-fetch-site'] === 'same-origin';
        if (url.searchParams.has('revision'))
          return owner ? json({ revision: vaultStamp(db) }) : send(res, 403, 'Forbidden');
        return json(desk.overview(personal, owner));
      }
      if (desk && url.pathname === '/api/collections') {
        if (req.headers['sec-fetch-site'] !== 'same-origin') return send(res, 403, 'Forbidden');
        return json(collections(db, personal));
      }
      if (url.pathname === '/api/library') {
        const items = sourceDirectory(db, dir).map((d) => includeFrames(dir, d));
        const shelf = personal
          ? [...items, ...readingShelf(db)].sort((a, b) => b.published.localeCompare(a.published))
          : items;
        return json(
          desk && url.searchParams.has('guides')
            ? { items: shelf, ...shelfStudies(db, dir, items) }
            : shelf,
        );
      }
      if (desk && url.pathname === '/api/strategies') {
        if (req.headers['sec-fetch-site'] !== 'same-origin') return send(res, 403, 'Forbidden');
        try {
          return json(strategyShelf(db, url.searchParams.get('project') ?? undefined));
        } catch {
          return send(
            res,
            400,
            JSON.stringify({ error: tr('无法查看此项目的策略') }),
            'application/json; charset=utf-8',
          );
        }
      }
      if (url.pathname === '/api/experiments') {
        try {
          return json(experimentShelf(db, url.searchParams));
        } catch {
          return send(
            res,
            400,
            JSON.stringify({ error: tr('实验查询范围或条件无效') }),
            'application/json; charset=utf-8',
          );
        }
      }
      if (url.pathname === '/api/wiki') {
        const q = url.searchParams;
        if (q.has('study') || q.has('atlas'))
          return json(
            wikiView(
              db,
              dir,
              q.get('study'),
              q.has('compare') && !q.has('atlas') && req.headers['sec-fetch-site'] === 'same-origin',
            ),
          );
        return json(wiki(db, dir));
      }
      if (url.pathname === '/api/find') {
        const params = url.searchParams;
        const q = params.get('q') ?? '';
        const project = params.get('project') || undefined;
        const topic = params.get('topic') || undefined;
        const filter = params.get('filter');
        const hits = findPassages(db, q, {
          project,
          topic,
          originals: filter !== 'approved',
          pending: filter === 'pending',
        });
        const reading = personal && !project && !topic && !['approved', 'pending'].includes(filter ?? '');
        return json(reading ? [...hits, ...findReadings(db, q)] : hits);
      }
      const match = url.pathname.match(
        /^\/api\/items\/([0-9a-f]{20})(?:\/(original|(?:assets|frames)\/[1-9]\d{0,3}))?$/,
      );
      if (match && personal && !match[2] && !url.searchParams.has('changes')) {
        const reading = readingDocument(db, match[1]);
        if (reading) return json(reading);
      }
      if (!match || !visible(db, match[1])) return send(res, 404, 'Not found');
      const [, id, action] = match;
      if (!action && url.searchParams.has('changes')) {
        if (req.headers['sec-fetch-site'] !== 'same-origin') return send(res, 403, 'Forbidden');
        const q = url.searchParams;
        try {
          return json(
            compareEditions(db, id, {
              sourceVersion: q.get('sourceVersion'),
              priorVersion: q.get('priorVersion') ?? undefined,
              part: q.has('part') ? Number(q.get('part')) : 1,
            }),
          );
        } catch {
          return send(
            res,
            409,
            JSON.stringify({ error: tr('无法对照这两个版本，请刷新后重试。') }),
            'application/json; charset=utf-8',
          );
        }
      }
      if (!action) {
        const data = documentData(db, id, displayNames(dir));
        return json({ ...data, card: includeFrames(dir, data.card) });
      }
      const item = preview(db, id);
      if (action.startsWith('frames/')) {
        const part = Number(action.slice(7));
        const file = item.video && part <= item.parts ? framePath(dir, id, part) : undefined;
        if (!file) return send(res, 404, 'Not found');
        const bytes = readFileSync(file);
        if (!bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return send(res, 404, 'Not found');
        return binary(res, bytes, types.jpg);
      }
      const isFile = action === 'original';
      const asset = item.assets?.find((x) => x.number === Number(action.split('/')[1]));
      if (!isFile && !asset) return send(res, 404, 'Not found');
      const sha = isFile ? item.sha : asset!.sha;
      const row = db.prepare('SELECT bytes FROM blobs WHERE sha=?').get(sha);
      if (!row) return send(res, 404, 'Not found');
      const data = Buffer.from(row.bytes as Uint8Array);
      const name = (isFile ? item.filename : asset!.name).replace(/[\x00-\x1f"\\\/]/g, '_');
      if (isFile || url.searchParams.has('download'))
        res.setHeader(
          'Content-Disposition',
          "attachment; filename*=UTF-8''" +
            encodeURIComponent(name).replace(/['()*]/g, (m) => '%' + m.charCodeAt(0).toString(16)),
        );
      return binary(res, data, isFile ? 'application/octet-stream' : types[fileType(data)]);
    } catch {
      if (!res.headersSent) send(res, 500, tr('暂时无法读取资料，请刷新重试'));
      else res.destroy();
    }
  }
  app.on('close', () => db.close());
  return app;
}
export function startDesk(writable = false) {
  const { values } = parseArgs({
    options: { port: { type: 'string' }, help: { type: 'boolean', short: 'h' } },
  });
  if (values.help) {
    console.log(
      writable
        ? tr(
            '使用 ./library workbench [--port 4178] [--offline] 启动本机工作台，按 Ctrl+C 停止。\n可选 LIBRARY_AGENT 指向受信任的任务程序绝对路径，协议见 README。未接入时仅本机查阅。',
          )
        : tr('使用 ./library desk [--port 4178] 启动只读工作台，按 Ctrl+C 停止。'),
    );
    process.exit(0);
  }
  const port = Number(values.port ?? 4178);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(tr('端口号无效'));
  const server = createDesk(home(), writable);
  server.on('error', (err: NodeJS.ErrnoException) => {
    console.error(
      err.code === 'EADDRINUSE'
        ? tr('该端口正被占用。请先确认已有工作台，再选择复用或停止旧服务。')
        : err.message,
    );
    process.exitCode = 1;
    if (process.connected) process.disconnect();
  });
  server.listen(port, host, () => {
    // The listener is already open. On runtimes with drop(), decline new
    // outbound connections before accepting the first HTTP request.
    const permissions = process.permission as { drop?: (scope: string) => void } | undefined;
    if (process.allowedNodeEnvironmentFlags.has('--allow-net')) permissions?.drop?.('net');
    const addr = server.address();
    if (addr && typeof addr === 'object')
      console.log(
        (writable ? tr('本机文字工作台  http://') : tr('本机只读工作台  http://')) +
          host +
          ':' +
          addr.port +
          '/',
      );
  });
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.once(signal, () => {
      server.close(() => {
        if (process.connected) process.disconnect();
      });
      server.closeAllConnections();
    });
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) startDesk();
