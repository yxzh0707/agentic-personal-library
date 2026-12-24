import { tr, language, sourceLocation, sourceWarning } from './locale.ts';
import type { preview } from './storage.ts';
import type { topicTree } from './knowledge.ts';
import { clean } from './review.ts';

function esc(s: string) {
  return clean(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
const css = String.raw`
*{box-sizing:border-box}html{background:#f4f5f1;color:#1b2924;font:16px/1.7 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif}body{margin:0 auto;padding:38px 24px 64px;max-width:920px}
header{padding:0 3px}h1,h2,p{margin:0}h1{font-size:clamp(28px,5vw,38px);letter-spacing:-.03em}h2{font-size:clamp(19px,3vw,23px);line-height:1.55;margin:12px 0 6px}a{color:#175f52;text-underline-offset:3px;text-decoration-thickness:1px}
small,.meta,footer{font-size:14px;color:#51645b}nav{display:flex;gap:8px;flex-wrap:wrap;margin:20px 0}nav span{max-width:100%;overflow-wrap:anywhere}nav a{border-radius:6px;display:inline-block;padding:4px 10px;background:#e0ece6;text-decoration:none;font-size:14px}
article{margin-top:22px;padding:26px 30px;border:1px solid #dce1da;border-radius:12px;background:#fff;overflow-wrap:anywhere;scroll-margin-top:24px}article:target{border-color:#528675}
.meta{display:flex;gap:12px;flex-wrap:wrap;align-items:center}b{color:#185e4c}aside{display:flex;flex-wrap:wrap;gap:1px 18px;margin:14px 0 8px;color:#27564a;font-weight:500;font-size:14px}.practice{border-left:3px solid #539178;padding:6px 14px;margin:16px 0;background:#f6f9f5}
details{margin:16px 0 0;border-top:1px solid #e4e9e5;padding:12px 0 0}summary{cursor:pointer;font-size:15px;color:#155548;font-weight:600}ul{padding:0;list-style:none;margin:0}li{padding:10px 0;line-height:1.5}li small,article small{display:block}code{font-size:13px}footer{margin-top:26px}p{white-space:pre-wrap}main p{overflow-wrap:anywhere}footer p{margin:5px 0}
@media(max-width:620px){body{padding:22px 14px 42px}article{padding:20px 16px}.meta{gap:6px 12px}}@media print{article{break-inside:avoid}body{padding:0}html{background:white}}
`;

export function inboxHtml(items: ReturnType<typeof preview>[], topics: ReturnType<typeof topicTree>) {
  const index = (id: string) => String(items.findIndex((x) => x.id === id) + 1).padStart(2, '0');
  const cross = topics.filter(
    (t) =>
      t.count > 1 &&
      !topics.some(
        (other) => other.path.startsWith(t.path + '/') && other.ids.join(',') === t.ids.join(','),
      ),
  );
  const nav = cross
    .map(
      (t) =>
        '<span>' +
        esc(t.path) +
        ' ' +
        t.ids.map((id) => '<a href="#d' + id + '">' + index(id) + '</a>').join(' ') +
        '</span>',
    )
    .join('');
  const cards = items
    .map((i) => {
      const d = i.content;
      const origin = i.url
        ? tr('<details><summary>查看来源网址</summary><p>') + esc(i.url) + '</p></details>'
        : '';
      const refs = i.citations
        .map(
          (c) =>
            '<li><small>' +
            esc(tr(c.kind)) +
            ' · ' +
            esc(c.role === 'author' ? tr('作者') : c.role) +
            ' · ' +
            esc(sourceLocation(c.location)) +
            (i.video && c.time ? ' · ' + esc(c.time) : '') +
            ' · #' +
            c.part +
            '</small>' +
            esc(c.quote) +
            '</li>',
        )
        .join('');
      const author = i.clipping
        ? esc(i.clipping.author) +
          tr(' · 网页选摘 · ') +
          (i.clipping.published ? esc(i.clipping.published) + tr(' 发布') : tr('发布日期未注明')) +
          ' · ' +
          esc(i.clipping.accessed) +
          tr(' 查阅')
        : i.video
          ? esc(i.video.creator) + ' · ' + esc(i.video.published) + tr(' · 视频摘录')
          : i.source
            ? '@' + esc(i.source.handle) + '  ·  ' + esc(i.source.published.slice(0, 10))
            : esc(i.kind);
      return (
        '<article id="d' +
        i.id +
        '"><div class="meta"><b>' +
        index(i.id) +
        '</b> ' +
        author +
        ' · ' +
        i.parts +
        (i.reviewState === 'raw' ? tr(' 段 · 原文已入库 · 第 ') : tr(' 段 · 整理待审 · 第 ')) +
        i.revision +
        tr(' 版</div>') +
        '<h2>' +
        esc(d.brief) +
        '</h2><small>' +
        esc(i.title) +
        '</small>' +
        origin +
        '<aside>' +
        d.topics.map((t) => '<span>' + esc(t) + '</span>').join('') +
        '</aside>' +
        '<p>' +
        esc(d.summary || tr('当前仅为自动摘录，尚未生成摘要。')) +
        '</p>' +
        (d.practice
          ? tr('<div class="practice"><b>我们能学到什么 · 第 ') +
            d.practice.part +
            tr(' 段</b><p>') +
            esc(d.practice.lesson) +
            tr('</p><b>我们可以做什么 · AI 建议</b><p>') +
            esc(d.practice.action) +
            '</p></div>'
          : '') +
        tr('<details><summary>核对 ') +
        i.citations.length +
        tr(' 条引文与来源</summary><ul>') +
        refs +
        '</ul>' +
        tr('<small>标签　') +
        esc(d.tags.join(tr('、'))) +
        '</small>' +
        (i.source
          ? tr('<small>下载来源　') +
            esc(i.source.provider) +
            tr(' · 原始文本区块 ') +
            i.source.textBlocks +
            tr(' 个</small>')
          : '') +
        (i.note ? tr('<small>随附说明　') + esc(i.note) + '</small>' : '') +
        i.warnings.map((s) => '<small>' + esc(sourceWarning(s)) + '</small>').join('') +
        tr('<small>本机审阅　<code>./library review ') +
        i.id +
        '</code></small></details></article>'
      );
    })
    .join('\n');
  return (
    '<!doctype html><html lang="' +
    language() +
    '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\">" +
    tr('<title>原文与整理稿 · Agentic Personal Library</title><style>') +
    css +
    '</style></head><body><header><small>Agentic Personal Library　/　' +
    esc(new Date().toLocaleString(language(), { hour12: false })) +
    tr(' 生成的快照</small><h1>原文已入库 · ') +
    items.length +
    tr(' 份</h1>') +
    tr('<p>其中 ') +
    items.filter((i) => i.reviewState === 'pending').length +
    tr(' 份整理稿待审。本人可直接研读原件。认同与个人原则需另行确认。</p>') +
    (nav ? tr('<nav aria-label="拟议交叉主题">') + nav + '</nav>' : '') +
    '</header><main>' +
    cards +
    '</main>' +
    tr('<footer><p>在项目目录运行 <code>./library review</code> 查看单篇整理稿。原件无需逐篇审批。</p>') +
    tr('<p>此页仅供阅读，最新记录以 <code>./library inbox</code> 为准。</p></footer></body></html>')
  );
}
