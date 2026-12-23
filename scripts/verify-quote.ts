// Public research runner only. A search result, a line count or an LLM's
// recollection cannot attest to a quote. Return only the matching span.
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { get } from 'node:https';
import { htmlTools } from '../src/parse.ts';
import { fold } from '../src/knowledge.ts';
import { traceLeads } from '../src/research.ts';
import type { Visit } from '../src/agent-model.ts';

// Pin a vetted IPv4 address even on split-DNS hosts. A small set of fixed
// HTTPS origins may use the benchmark block mapped by some local proxies.
// No cookies, redirects, custom ports or cross-site embeds.
const providers = new Set([
  'www.anthropic.com',
  'www.palantir.com',
  'github.com',
  'raw.githubusercontent.com',
  'help.openai.com',
  'openai.com',
  'developers.openai.com',
  'blog.google',
  'support.google.com',
  'docs.github.com',
  'arxiv.org',
  'learn.microsoft.com',
]);
const reserved = new BlockList();
for (const range of [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.88.99.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/3',
]) {
  const [address, bits] = range.split('/');
  reserved.addSubnet(address, Number(bits));
}
export function publication(url: string) {
  if (!URL.canParse(url)) return;
  const u = new URL(url);
  if (
    u.protocol !== 'https:' ||
    u.username ||
    u.password ||
    u.port ||
    isIP(u.hostname) ||
    !/^[a-z\d-]+(?:\.[a-z\d-]+)*\.[a-z]{2,}$/i.test(u.hostname) ||
    /\.(?:internal|local|lan|test|invalid|example|localhost|onion|home|arpa)$/i.test(u.hostname) ||
    /^(?:[\w-]+\.)*example\.(?:com|org|net)$/.test(u.hostname) ||
    [...u.searchParams.keys()].some((k) => /token|pass|signature|credential|secret|auth|key/i.test(k))
  )
    return;
  return u;
}
async function article(u: URL, signal: AbortSignal) {
  signal.throwIfAborted();
  const list = await lookup(u.hostname, { family: 4, all: true });
  const address =
    list.find((v) => !reserved.check(v.address))?.address ??
    (providers.has(u.hostname) ? list.find((v) => /^198\.(18|19)\./.test(v.address))?.address : undefined);
  if (!address) return '';
  signal.throwIfAborted();
  const limit = 3 * 1024 * 1024;
  return new Promise<string>((resolve) => {
    const req = get(
      u,
      {
        signal,
        agent: false,
        family: 4,
        lookup: (_host, _opts, done) => done(null, address, 4),
        headers: {
          accept: 'text/html, text/plain, text/markdown',
          'accept-encoding': 'identity',
          'user-agent': 'PersonalLibrary/0.1 (public citation check)',
        },
      },
      (res) => {
        const type = res.headers['content-type'] || '';
        if (
          res.statusCode !== 200 ||
          !/^text\/(?:html|plain|markdown)(?:;|$)/i.test(type) ||
          Number(res.headers['content-length']) > limit
        ) {
          res.destroy();
          resolve('');
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('error', () => resolve(''));
        res.on('data', (chunk: Buffer) => {
          if ((size += chunk.length) > limit) {
            res.destroy();
            resolve('');
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          if (!res.complete) return resolve('');
          try {
            const page = new TextDecoder('utf8', { fatal: true }).decode(Buffer.concat(chunks));
            resolve(type.startsWith('text/html') ? readingText(page) : page);
          } catch {
            resolve('');
          }
        });
      },
    );
    req.on('error', () => resolve(''));
  });
}
export function readingText(html: string) {
  const { parseDocument, DomUtils: dom } = htmlTools();
  const page = parseDocument(html);
  const body =
    dom.findOne(
      (n) => n.name === 'article' || n.name === 'main' || n.attribs.role === 'main',
      page.children,
    ) ?? dom.findOne((n) => n.name === 'body', page.children);
  if (!body) return '';
  for (const el of dom.findAll(
    (n) =>
      /^(?:script|style|noscript|iframe|svg|nav|footer|template|form|button|canvas)$/.test(n.name) ||
      n.attribs.hidden !== undefined ||
      n.attribs['aria-hidden'] === 'true',
    body.children,
  ))
    dom.removeElement(el);
  return dom.textContent(body);
}
export async function checkQuotes(raw: unknown, visits: Visit[], stop: AbortSignal, read = article) {
  if (stop.aborted) return;
  const selected = traceLeads(raw, visits)
    .filter((l) => l.opened && l.author && l.quote && !l.matched)
    .slice(0, 3);
  const signal = AbortSignal.any([stop, AbortSignal.timeout(9500)]);
  const checks = selected.map(async (lead) => {
    const url = publication(lead.url);
    if (!url || signal.aborted) return;
    const content = await read(url, signal);
    const normal = (s: string) => fold(s).replace(/\s+/gu, ' ').trim();
    if (signal.aborted || !content || !normal(content).includes(normal(lead.quote))) return;
    const v = visits.findLast((v) => v.opened && v.url === lead.url);
    if (v) {
      v.snippet = lead.quote;
      v.verified = 'page';
    }
  });
  if (checks.length)
    await Promise.race([
      Promise.allSettled(checks),
      new Promise<void>((ok) => signal.addEventListener('abort', () => ok(), { once: true })),
    ]);
}
