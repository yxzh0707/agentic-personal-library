import { cliText } from './twitter.ts';
import { ensure } from './parse.ts';
import {
  candidateUrl,
  fileType,
  fromResponse,
  mediaList,
  parseArticle,
  safeMedia,
  snapshot,
  type Candidate,
  type Clue,
  type Snapshot,
} from './x.ts';

const MiB = 1024 * 1024;
// Only derived status URLs and allowlisted CDN paths can reach fetch. No cookies,
// link expansion, redirects or URLs taken from article prose.
async function download(url: string, bytes: number, media = false) {
  ensure(
    media ? safeMedia(url) : /^https:\/\/api\.fxtwitter\.com\/status\/\d{15,20}$/.test(url),
    '拒绝下载非允许的地址',
  );
  const res = await fetch(url, {
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.timeout(25000),
  });
  ensure(res.ok && res.body, '下载失败 HTTP ' + res.status);
  const type = res.headers.get('content-type') ?? '';
  ensure(
    media ? /^(?:image\/(?:jpeg|png|webp)|video\/mp4)\b/i.test(type) : /^application\/json\b/i.test(type),
    '没有返回预期格式，可能是登录或错误页面',
  );
  ensure(Number(res.headers.get('content-length') ?? 0) <= bytes, '响应超过下载上限');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.byteLength;
    ensure(size <= bytes, '响应超过下载上限');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}
export async function publicX(candidate: Candidate) {
  const raw = JSON.parse((await download(candidateUrl(candidate.id), 4 * MiB)).toString('utf8'));
  return publicXResponse(candidate, raw);
}

export function publicXResponse(candidate: Candidate, raw: unknown) {
  const tweet = fromResponse(raw, candidate);
  const t = tweet as typeof tweet & Record<string, unknown> & { author?: { protected?: boolean } };
  ensure(
    !t.is_subscriber_only &&
      !t.author?.protected &&
      !t.is_retweet &&
      !t.reposted_by &&
      !t.truncated &&
      !t.is_truncated,
    '原帖受限或正文不可用',
  );
  if (tweet.article) {
    const source = snapshot(tweet);
    parseArticle(source);
    return source;
  }
  ensure(!t.is_article && !t.article_id, '原帖受限或正文不可用');
  // A long Note Tweet can contain full text, unlike a link to an X Article.
  // Only accept the unabridged representation with concordant provider fields.
  if (t.is_note_tweet) {
    const body = t.raw_text as { text?: unknown; display_text_range?: unknown } | undefined;
    const range = body?.display_text_range;
    ensure(
      typeof t.text === 'string' &&
        body?.text === t.text &&
        Array.isArray(range) &&
        range.length === 2 &&
        range[0] === 0 &&
        (range[1] === t.text.length || range[1] === Array.from(t.text).length) &&
        !/(?:…|\.{3})(?:\s*https?:\/\/t\.co\/\S+)?\s*$/iu.test(t.text),
      '长帖只有预览或无法核对全文范围',
    );
  }
  const text = cliText({ id: t.id, author: t.author, text: t.text, createdAt: t.created_at }, candidate);
  return { ...text, provider: 'api.fxtwitter.com' };
}

export async function locate(
  candidates: Candidate[],
  expected?: Clue,
  load = async (id: string): Promise<unknown> =>
    JSON.parse((await download(candidateUrl(id), 4 * MiB)).toString('utf8')),
) {
  ensure(candidates.length >= 1 && candidates.length <= 4, '未找到可信帖子，请传入原帖链接');
  const hits = new Map<string, Snapshot>();
  const errors = new Set<string>();
  const tryPost = async (c: Candidate, follow = false) => {
    const t = fromResponse(await load(c.id), c);
    const sources = [];
    if (t.article) sources.push(t);
    if (expected && !follow && t.quote?.article) sources.push(t.quote);
    ensure(sources.length, '该链接没有可核对的长文正文');
    for (const item of sources) {
      try {
        const s = snapshot(item);
        parseArticle(s, expected);
        if (item === t) hits.set(s.status, s);
        else await tryPost({ id: s.status, handle: s.handle }, true); // Re-fetch the original, not the quoting post.
      } catch (e) {
        errors.add((e as Error).message);
      }
    }
  };
  for (const c of candidates) {
    try {
      await tryPost(c);
    } catch (e) {
      errors.add((e as Error).message);
    }
  }
  ensure(hits.size > 0, [...errors].join('，') || '没有匹配的原文');
  ensure(hits.size === 1, '存在多篇吻合的原文，请用 --url 指定其中一篇');
  return [...hits.values()][0];
}
export type WireFile = { name: string; url: string; base64: string };
export async function media(s: Snapshot, used: number) {
  const files: WireFile[] = [],
    missing: string[] = [];
  const wanted = mediaList(s);
  for (const entry of wanted.slice(0, 31)) {
    try {
      const limit = Math.min(12 * MiB, 32 * MiB - used);
      ensure(limit > 0, '附件已达 32 MiB');
      const data = await download(entry.url, limit, true);
      ensure(entry.name.replace(/\.jpeg$/, '.jpg').endsWith('.' + fileType(data)), '媒体类型不符');
      files.push({ ...entry, base64: data.toString('base64') });
      used += data.length;
    } catch (e) {
      missing.push(entry.name + ' ' + (e as Error).message);
    }
  }
  if (wanted.length > 31) missing.push('已达附件数量上限');
  return { files, missing };
}
