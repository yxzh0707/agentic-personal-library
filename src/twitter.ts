// The reader accepts only the requested author's text. Replies, quoted posts,
// engagement counters, viewer state and request headers never become evidence.
import { ensure, validText, splitText, type Part } from './parse.ts';
import { link, snowflake, type Candidate } from './x.ts';
import { digest } from './knowledge.ts';
type RecordLike = Record<string, unknown>;
const record = (v: unknown): RecordLike =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as RecordLike) : {};
const normalized = (s: string) => s.normalize('NFKC').replace(/\s+/gu, ' ').trim();

export function cliText(input: unknown, target: Candidate) {
  const reply = record(input);
  ensure(reply.ok !== false && !reply.error, 'twitter-cli 未返回可读取的原帖');
  const payload = reply.data ?? input;
  const post = Array.isArray(payload)
    ? record(payload.find((p) => record(p).id === target.id))
    : record(payload);
  ensure(post.id === target.id && snowflake.test(target.id), 'twitter-cli 返回的帖号与链接不符');
  const author = record(post.author);
  const handle = validText(author.screenName ?? author.screen_name, 15, '原帖账号');
  ensure(
    /^[A-Za-z0-9_]+$/.test(handle) &&
      (!target.handle || target.handle.toLowerCase() === handle.toLowerCase()),
    '原帖账号与链接不符',
  );
  ensure(
    !post.isRetweet &&
      !post.isSubscriberOnly &&
      !post.isPromoted &&
      !post.truncated &&
      !post.isTruncated &&
      !post.is_truncated &&
      !post.isProtected &&
      !author.protected,
    '原帖受限、截断或为转发，请提供公开原始链接',
  );
  const article = post.articleTitle !== undefined || post.articleText !== undefined || !!post.article;
  ensure(!post.article || (article && typeof post.articleText === 'string'), '文章缺少正文');
  const raw = article ? post.articleText : post.text;
  ensure(
    typeof raw === 'string' && raw.trim() && raw.length <= 1_000_000,
    '只取得标题、预览或附件，未保存',
  );
  const text = raw.replaceAll('\r\n', '\n').trim();
  ensure(
    !/^(?:https?:\/\/\S+\s*)+$/iu.test(text) &&
      !/(?:^|\s)https?:\/\/(?:(?:www|mobile)\.)?(?:x|twitter)\.com\/[a-z0-9_]{1,15}\/article\//i.test(
        text.slice(0, 80),
      ),
    '只取得文章链接，未取得正文',
  );
  const title = article
    ? validText(post.articleTitle, 220, '长文标题')
    : '@' + handle + ' · ' + Array.from(normalized(text)).slice(0, 58).join('');
  if (article)
    ensure(
      normalized(text).length >= 90 &&
        normalized(text) !== normalized(title) &&
        (!post.previewText || normalized(text) !== normalized(String(post.previewText))),
      '只有长文预览或正文过短，未保存',
    );
  const date = validText(post.createdAtISO || post.createdAt, 100, '发布日期');
  ensure(Number.isFinite(Date.parse(date)), '无法核对发布日期');
  return {
    format: 'x-text-1' as const,
    provider: 'twitter-cli' as string,
    id: target.id,
    author: validText(author.name, 160, '署名'),
    handle,
    published: new Date(date).toISOString(),
    textType: article ? 'article' : 'post',
    title,
    text,
  };
}

export function parseXText(bytes: Buffer) {
  const v = JSON.parse(bytes.toString('utf8')) as ReturnType<typeof cliText>;
  ensure(
    v?.format === 'x-text-1' &&
      ['twitter-cli', 'api.fxtwitter.com'].includes(v.provider) &&
      ['post', 'article'].includes(v.textType),
    'X 文字来源不明',
  );
  const url = 'https://x.com/' + v.handle + '/status/' + v.id;
  const candidate = link(url);
  ensure(candidate.id === v.id, 'X 编号不符');
  const verified = cliText(
    {
      id: v.id,
      author: { name: v.author, screenName: v.handle },
      createdAt: v.published,
      ...(v.textType === 'article' ? { articleTitle: v.title, articleText: v.text } : { text: v.text }),
    },
    candidate,
  );
  ensure(
    verified.title === v.title && verified.text === v.text && verified.published === v.published,
    'X 文字或标题与来源不符',
  );
  const lines = v.text.split(/\n+/).filter((s) => s.trim());
  const parts: Part[] = [];
  for (const [i, line] of lines.entries()) {
    for (const text of splitText(line)) {
      ensure(parts.length < 50000 && !text.includes('\0'), '原帖正文无效或片段过多');
      parts.push({
        n: parts.length + 1,
        at: '@' + v.handle + ' · 段落 ' + (i + 1),
        time: v.published,
        role: 'author',
        text,
      });
    }
  }
  const info = {
    provider: v.provider,
    author: v.author,
    handle: v.handle,
    statusId: v.id,
    published: v.published,
    textType: v.textType,
    articleId: undefined,
    blocks: lines.length,
    textBlocks: lines.length,
    characters: v.text.length,
    cover: false,
    embedded: 0,
  };
  const fingerprint = digest(
    JSON.stringify([v.id, v.handle.toLowerCase(), v.textType, v.title, v.text, v.published]),
  );
  return {
    title: v.title,
    url,
    parts,
    kind: 'web' as const,
    info,
    fingerprint,
    warnings: ['X 文字快照。未包含评论、引用帖或图片中的信息。'],
  };
}
