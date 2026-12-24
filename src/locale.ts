import { AsyncLocalStorage } from 'node:async_hooks';
import { english } from './en.ts';

export type Language = 'zh' | 'en';
type Preferences = { display: Language; reply?: Language };
const context = new AsyncLocalStorage<Preferences>();

function parse(value: unknown): Language | undefined {
  return value === 'en' || value === 'zh' ? value : undefined;
}
const defaults = () => ({
  display: parse(process.env.LIBRARY_LANG) ?? 'zh',
  reply: parse(process.env.LIBRARY_REPLY_LANG),
});
const current = (): Preferences => context.getStore() ?? defaults();
export const language = () => current().display;
export const replyLanguage = () => current().reply ?? language();

// Preferences belong to one request and any work started by it. No vault,
// process-wide switch, model name or client-specific agent option is involved.
export function withLanguage<T>(display: unknown, reply: unknown, run: () => T): T {
  const fallback = defaults();
  return context.run(
    {
      display: parse(display) ?? fallback.display,
      reply: reply === 'auto' ? undefined : (parse(reply) ?? fallback.reply),
    },
    run,
  );
}

export function questionLanguage(question: string): Language {
  // The reader prefixes a selected passage. Detect the actual question,
  // ignoring quoted titles, code and URLs when the remaining text is usable.
  const text = question
    .trim()
    .replace(/^(?:\[Passage \d+\] “[^]*?”|〔原文第 \d+ 段〕「[^]*?」)\r?\n/u, '')
    .replace(/https?:\/\/\S+|`[^`]*`|《[^》]*》|「[^」]*」|“[^”]*”|"[^"]*"/gu, ' ')
    .trim();
  const chinese = text.match(/\p{Script=Han}/gu)?.length ?? 0;
  const words = text.match(/[a-z]+/gi) ?? [];
  if (!chinese) return words.length ? 'en' : language();
  if (
    /^(what|how|why|where|when|which|who|can|could|please|does|is|explain|summarize|compare|tell|show|find)\b/i.test(
      text,
    ) &&
    words.length > 1
  )
    return 'en';
  return chinese < 3 && words.length >= 5 ? 'en' : 'zh';
}
export function withQuestion<T>(question: string, run: () => T): T {
  return context.run({ display: language(), reply: current().reply ?? questionLanguage(question) }, run);
}

// Translate only library-authored labels. Substitutions are never reinterpreted.
function render(lang: Language, key: string, values: unknown[]) {
  const format = lang === 'en' && Object.hasOwn(english, key) ? english[key] : key;
  return values.length ? format.replace(/\{(\d+)\}/g, (_, i) => String(values[Number(i)])) : format;
}
export const tr = (key: string, ...values: unknown[]) => render(language(), key, values);
export const instruction = (key: string, ...values: unknown[]) => render(replyLanguage(), key, values);

// Keep validators and internal retry checks independent of the caller's locale.
// Call after the transport's existing privacy and length checks.
export function errorMessage(message: string, lang = language()): string {
  if (lang === 'zh' || !/\p{Script=Han}/u.test(message)) return message;
  const translate = (s: string) => render(lang, s, []);
  if (Object.hasOwn(english, message)) return translate(message);
  const field = message.match(
    /^(.+?)( 为空、过长或含控制字符| 只能有一行| 请填写有效日期 YYYY-MM-DD|不能重复)$/u,
  );
  if (field) {
    const label = translate(field[1]);
    return (/\p{Script=Han}/u.test(label) ? 'Field' : label) + translate(field[2]);
  }
  const passage = message.match(/^原文片段 (\d+) 中找不到该逐字引文$/u);
  if (passage) return 'Source passage ' + passage[1] + ' does not contain this exact quote.';
  const missing = message.match(/^缺少字段 ([a-zA-Z0-9_-]+(?:、[a-zA-Z0-9_-]+)+)$/u);
  if (missing) return 'Missing fields: ' + missing[1].replaceAll('、', ', ');
  const option = message.match(/^(当前命令不支持 --|缺少字段 |参数类型或选项有误 · )([a-zA-Z0-9_-]+)$/u);
  if (option) return translate(option[1]) + option[2];
  if (message.startsWith('未知摘录类型')) return 'Unknown claim type. See ./library help.';
  return 'Check the request, source version, and permissions, then try again.';
}

// Parser-generated locations are stable in storage. Only translate their
// positional markers, preserving Markdown headings and author names verbatim.
const positions: Record<string, string> = {
  行: 'Line',
  抽取行: 'Extracted line',
  网页抽取行: 'HTML line',
  消息: 'Message',
  轮次: 'Turn',
  网页选摘: 'Web excerpt',
  选摘: 'Excerpt',
  片段: 'Passage',
};
export function sourceLocation(value: string): string {
  if (language() !== 'en') return value;
  return value
    .replace(
      /^(行|抽取行|网页抽取行|消息|轮次|网页选摘|选摘|片段) (?=\d)/u,
      (_, prefix) => positions[prefix] + ' ',
    )
    .replace(/^第 (\d+) (行|页)(?= · |$)/u, (_, n, unit) => (unit === '行' ? 'Line ' : 'Page ') + n)
    .replace(
      /^(@\w+ · )(段落|区块) (\d+)/u,
      (_, user, unit, n) => user + (unit === '段落' ? 'Paragraph ' : 'Block ') + n,
    )
    .replace(/^(.+ · )(口播|画面文字)$/u, (_, name, channel) => name + tr(channel));
}
export function sourceWarning(message: string): string {
  if (language() !== 'en') return message;
  return tr(message)
    .replace(/^第 (\d+) 页无可读文字，未进行 OCR$/u, 'Page $1 has no readable text. OCR was not run.')
    .replace(/^第 (\d+) 条消息无可读文字$/u, 'Message $1 has no readable text.')
    .replace(
      /^(\d+) 个嵌入区块无法转成文字，已保留原始结构$/u,
      'Unreadable embedded blocks ($1). Original structure retained.',
    );
}
