// Pure validation and extraction. No network, shell or file access in this module.
import { ensure, splitText, validText, type Part } from './parse.ts';
import { digest } from './knowledge.ts';

export type Clue = { handle: string; title: string; lead: string };
export type Candidate = { id: string; handle?: string };
export type Asset = { name: string; url: string; bytes: Buffer };
export const snowflake = /^\d{15,20}$/;
const handlePattern = /^[a-z0-9_]{1,15}$/i;
const compare = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
const provider = 'api.fxtwitter.com';
type Block = { text: string; type: string; entityRanges?: { key: number }[] };
type Entity = {
  key: string;
  value: { type: string; data?: { markdown?: string; url?: string; mediaItems?: { mediaId: string }[] } };
};
type Media = {
  media_id: string;
  media_info: {
    __typename: string;
    original_img_url?: string;
    variants?: { url: string; content_type: string; bit_rate: number }[];
  };
};
type Article = {
  id: string;
  title: string;
  created_at: string;
  modified_at?: string;
  preview_text?: string;
  content: { blocks: Block[]; entityMap?: Entity[] };
  cover_media?: Media;
  media_entities?: Media[];
  truncated?: boolean;
  is_truncated?: boolean;
};
export type Snapshot = {
  format: 'x-article-1';
  provider: string;
  status: string;
  handle: string;
  author: string;
  article: Article;
};
type Tweet = {
  id: string;
  author?: { screen_name: string; name: string };
  article?: Article;
  quote?: Tweet;
};
export function link(value: string): Candidate {
  const u = new URL(value);
  const m = u.pathname.match(/^\/([A-Za-z0-9_]{1,15}|i\/web)\/status\/(\d{15,20})\/?$/);
  ensure(
    u.protocol === 'https:' &&
      !u.username &&
      !u.password &&
      !u.port &&
      /^(?:(?:www|mobile)\.)?(?:x|twitter)\.com$/.test(u.hostname) &&
      m,
    '需要完整的 https://x.com/作者/status/编号 链接，文章内部编号与原帖编号不同',
  );
  return { id: m[2], ...(['i', 'i/web'].includes(m[1]) ? {} : { handle: m[1] }) };
}
export function clue(c: Clue): Clue {
  const handle = validText(c?.handle, 16, '截图账号').replace(/^@/, '');
  const title = validText(c.title, 220, '截图标题'),
    lead = validText(c.lead, 300, '截图首句');
  ensure(
    handlePattern.test(handle) && compare(title).length >= 3 && compare(lead).length >= 10,
    '截图缺少可核对的作者、标题或开头，请提供清晰截图或原帖链接',
  );
  return { handle, title, lead };
}
export function candidateUrl(id: string) {
  ensure(typeof id === 'string' && snowflake.test(id), '原帖编号无效');
  return 'https://' + provider + '/status/' + id;
}
export function fromResponse(raw: unknown, candidate: Candidate) {
  const r = raw as { code: number; tweet: Tweet };
  ensure(
    r?.code === 200 && r.tweet?.id === candidate.id && snowflake.test(r.tweet.id),
    '返回的帖号与链接不符',
  );
  const t = r.tweet;
  ensure(
    !candidate.handle || t.author?.screen_name.toLowerCase() === candidate.handle.toLowerCase(),
    '返回的账号与链接不符',
  );
  return t;
}
export function snapshot(t: Tweet): Snapshot {
  ensure(t.article && t.author, '这个帖子没有可下载的长文正文');
  return {
    format: 'x-article-1',
    provider,
    status: t.id,
    handle: t.author.screen_name,
    author: t.author.name,
    article: t.article,
  };
}
export function parseArticle(s: Snapshot, expected?: Clue) {
  ensure(
    s?.format === 'x-article-1' &&
      s.provider === provider &&
      typeof s.status === 'string' &&
      snowflake.test(s.status) &&
      typeof s.handle === 'string' &&
      handlePattern.test(s.handle),
    '文章来源标识无效',
  );
  const a = s.article;
  ensure(
    a && typeof a.id === 'string' && snowflake.test(a.id) && Number.isFinite(Date.parse(a.created_at)),
    '文章缺少编号或发布日期',
  );
  const author = validText(s.author, 160, '作者'),
    title = validText(a.title, 220, '文章标题');
  const blocks = a.content?.blocks;
  ensure(
    !a.truncated &&
      !a.is_truncated &&
      Array.isArray(blocks) &&
      blocks.length >= 2 &&
      blocks.length <= 50000,
    '只取得预览、受限页面或残缺正文，未入库',
  );
  const entities = new Map((a.content.entityMap ?? []).map((e) => [String(e.key), e.value]));
  const published = new Date(a.created_at).toISOString();
  const parts: Part[] = [],
    warnings: string[] = [];
  const texts: string[] = [];
  let unknown = 0;
  for (const [i, b] of blocks.entries()) {
    ensure(b && typeof b.text === 'string' && typeof b.type === 'string', '文章区块格式异常');
    const values = [b.text];
    if (b.type === 'atomic') {
      const embeds = (b.entityRanges ?? []).map((r) => entities.get(String(r.key)));
      if (!embeds.length) unknown++;
      for (const item of embeds) {
        if (item?.type === 'MARKDOWN' && typeof item.data?.markdown === 'string')
          values.push(item.data.markdown);
        else if (item?.type !== 'MEDIA') unknown++;
      }
    }
    for (const value of values) {
      if (!value.trim()) continue;
      ensure(!value.includes('\0'), '含无效正文字符');
      texts.push(value);
      const pieces = splitText(value);
      for (const [j, text] of pieces.entries()) {
        ensure(parts.length < 50000, '文章片段过多');
        parts.push({
          n: parts.length + 1,
          role: 'author',
          text,
          time: published,
          at: '@' + s.handle + ' · 区块 ' + (i + 1) + (pieces.length > 1 ? ' · ' + (j + 1) : ''),
        });
      }
    }
  }
  const body = compare(texts.join('\n'));
  const preview = compare(a.preview_text ?? '');
  ensure(
    texts.length >= 2 &&
      body.length >= 90 &&
      body.length > preview.length &&
      (!preview || body.startsWith(preview.slice(0, 90))),
    '仅取得摘要、预览与正文不符或正文过短，未入库',
  );
  if (expected) {
    const c = clue(expected);
    ensure(c.handle.toLowerCase() === s.handle.toLowerCase(), '截图与原帖作者不同');
    ensure(compare(c.title) === compare(title), '截图与原文标题不同');
    ensure(body.slice(0, 700).includes(compare(c.lead)), '首段与截图不一致');
  }
  if (unknown) warnings.push(unknown + ' 个嵌入区块无法转成文字，已保留原始结构');
  const url = 'https://x.com/' + s.handle + '/status/' + s.status;
  const info = {
    provider,
    author,
    handle: s.handle,
    statusId: s.status,
    articleId: a.id,
    published,
    modified: a.modified_at,
    blocks: blocks.length,
    textBlocks: texts.length,
    characters: texts.join('\n').length,
    embedded: (a.media_entities ?? []).length,
    cover: !!a.cover_media,
  };
  // Ignore delivery metadata such as engagement counts, changing CDN URLs and screenshot bytes.
  const fingerprint = digest(
    JSON.stringify([
      s.status,
      s.handle.toLowerCase(),
      a.id,
      title,
      published,
      a.modified_at,
      blocks.map((b) => [b.type, b.text, b.entityRanges]),
      [...entities].sort(([x], [y]) => x.localeCompare(y)),
      a.cover_media?.media_id,
      a.media_entities?.map((m) => m.media_id),
    ]),
  );
  return { parts, warnings, title, url, info, fingerprint, kind: 'web' as const };
}

export function mediaList(s: Snapshot) {
  const out: { url: string; name: string }[] = [];
  const all = [s.article.cover_media, ...(s.article.media_entities ?? [])];
  for (const [i, m] of all.entries()) {
    if (!m?.media_info) continue;
    const f = m.media_info;
    const url =
      f.__typename === 'ApiImage'
        ? f.original_img_url
        : f.variants
            ?.filter((v) => v.content_type === 'video/mp4' && v.bit_rate > 0)
            .sort((a, b) => b.bit_rate - a.bit_rate)
            .find((v) => v.bit_rate <= 1200000)?.url;
    if (!url || !safeMedia(url)) continue;
    const ext = new URL(url).pathname.split('.').at(-1)!.toLowerCase();
    out.push({ url, name: (i ? 'media-' + i : 'cover') + '.' + ext });
  }
  return out;
}
export function safeMedia(url: string) {
  return (
    /^https:\/\/pbs\.twimg\.com\/media\/[\w-]+\.(?:jpg|jpeg|png|webp)$/i.test(url) ||
    /^https:\/\/video\.twimg\.com\/(?:amplify_video|ext_tw_video|tweet_video)\/[\w\/-]+\.mp4(?:\?tag=\d+)?$/i.test(
      url,
    )
  );
}
export function fileType(bytes: Buffer) {
  if (bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'jpg';
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'png';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (bytes.toString('ascii', 4, 8) === 'ftyp') return 'mp4';
  throw new Error('附件类型无法核对');
}
