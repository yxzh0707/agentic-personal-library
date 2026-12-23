import { ensure, validText, type Part } from './parse.ts';

// A clipping preserves individual passages. Never concatenate disconnected
// quotations into a sentence, infer authorship, or fetch the URL on import.
export function parseClipping(bytes: Buffer) {
  let raw;
  try {
    raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new Error('网页选摘需要 UTF-8 的 .clip.json 文件');
  }
  const keys = ['title', 'label', 'url', 'author', 'published', 'accessed', 'excerpts'];
  ensure(
    raw &&
      typeof raw === 'object' &&
      !Array.isArray(raw) &&
      Object.keys(raw).every((key) => keys.includes(key)),
    '网页选摘只保留出处和原句',
  );
  function line(s: unknown, n: number, field: string) {
    const v = validText(s, n, field);
    ensure(!/[\t\r\n]/.test(v), field + ' 只能有一行');
    return v;
  }
  function date(s: unknown, field: string) {
    const v = line(s, 10, field);
    ensure(
      /^\d{4}-\d{2}-\d{2}$/.test(v) &&
        Number.isFinite(Date.parse(v)) &&
        new Date(v).toISOString().slice(0, 10) === v,
      field + ' 请填写有效日期 YYYY-MM-DD',
    );
    return v;
  }
  const href = line(raw.url, 2048, '原始网址');
  ensure(/^https?:\/\//i.test(href) && URL.canParse(href), '原始网址需要完整的 HTTP(S) 链接');
  const u = new URL(href);
  ensure(!u.username && !u.password, '原始网址不能带有登录凭据');
  const accessed = date(raw.accessed, '查阅日期');
  const published = raw.published === undefined ? undefined : date(raw.published, '发布日期');
  ensure(!published || published <= accessed, '发布日期晚于查阅日期');
  const { excerpts } = raw;
  ensure(
    Array.isArray(excerpts) && excerpts.length > 0 && excerpts.length <= 200,
    '请提供 1 至 200 段网页原文',
  );
  const parts: Part[] = excerpts.map((text: unknown, i: number) => ({
    n: i + 1,
    at: '网页选摘 ' + (i + 1),
    role: 'author',
    text: validText(text, 2000, '选摘 ' + (i + 1)),
  }));
  return {
    title: line(raw.title, 220, '原网页标题'),
    url: u.href,
    kind: 'web' as const,
    info: {
      author: line(raw.author, 160, '署名或发布机构'),
      label: raw.label === undefined ? undefined : line(raw.label, 100, '目录短标题'),
      published,
      accessed,
    },
    parts,
    warnings: ['仅收录网页选摘，完整上下文请查阅原始网页。'],
  };
}
