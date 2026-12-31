import { extname, posix } from 'node:path';
import { createRequire } from 'node:module';
import { splitIdentifier } from './identifiers.ts';

// Plain text, JSON, Markdown, the CLI and the reader work with Node alone.
const require = createRequire(import.meta.url);
function missingFormat(error: unknown): never {
  if (['MODULE_NOT_FOUND', 'ERR_MODULE_NOT_FOUND'].includes((error as NodeJS.ErrnoException)?.code ?? ''))
    throw new Error('读取 HTML、Word 和 PDF 需要可选文档解析器。请在项目目录运行 npm ci --omit=dev。');
  throw error;
}
export function htmlTools() {
  try {
    return require('htmlparser2') as typeof import('htmlparser2');
  } catch (error) {
    return missingFormat(error);
  }
}

export const maxBytes = 32 * 1024 * 1024;
export const roles = ['user', 'assistant', 'system', 'tool', 'author', 'unknown', 'memory'] as const;
export type Role = (typeof roles)[number];
export type Part = { n: number; at: string; role: Role; text: string; time?: string };
export type Parsed = { parts: Part[]; warnings: string[]; title?: string };
export type Kind = 'document' | 'conversation' | 'memory' | 'note' | 'web' | 'code';

export function ensure(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

export const evidenceBounds = { minimum: 420, maximum: 21_000 } as const;
export function checkBudget(value: unknown): asserts value is number {
  ensure(
    typeof value === 'number' &&
      Number.isSafeInteger(value) &&
      value >= evidenceBounds.minimum &&
      value <= evidenceBounds.maximum,
    '原文预算为 420 到 21000 字符',
  );
}

export function fields(input: unknown, keys: string[]) {
  ensure(
    input &&
      typeof input === 'object' &&
      !Array.isArray(input) &&
      Object.keys(input).every((key) => keys.includes(key)),
    '请核对提交的字段',
  );
  return input as Record<string, unknown>;
}

export function validText(value: unknown, max: number, field: string): string {
  ensure(
    typeof value === 'string' &&
      value.trim() &&
      value.length <= max &&
      !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value),
    field + ' 为空、过长或含控制字符',
  );
  return value.trim();
}

const passageWidth = evidenceBounds.minimum;

// Text is an addressable view. The original bytes are stored separately.
export function splitText(text: string, width = passageWidth) {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > width) {
    const bound = rest.slice(0, width);
    const found = [...bound.matchAll(/[。！？；\n.!?]\s*/gu)].at(-1);
    let cut = found && found.index! > width / 2 ? found.index! + found[0].length : width;
    if (/[\uD800-\uDBFF]/.test(rest.charAt(cut - 1))) cut--;
    const split = splitIdentifier(rest.slice(0, cut), rest.slice(cut, cut + width));
    if (split && split.before < cut) cut -= split.before;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) out.push(rest);
  return out;
}

// Only split a Markdown table between rows, unless a row alone exceeds the
// passage budget. Keep the header in its original position for verbatim quotes.
function tableParts(lines: string[]) {
  if (
    lines.length < 3 ||
    !/^\s*\|(?:[ \t]*:?-{2,}:?[ \t]*\|)+\s*$/.test(lines[1]) ||
    !lines.every((s) => /^\s*\|.*\|\s*$/.test(s))
  )
    return;
  const parts: string[] = [];
  let group = '';
  for (const line of lines) {
    if (group && group.length + 1 + line.length > passageWidth) {
      parts.push(group.trim());
      group = '';
    }
    if (line.length > passageWidth) parts.push(...splitText(line));
    else group += (group ? '\n' : '') + line;
  }
  if (group) parts.push(group.trim());
  return parts;
}

type Block = Pick<Part, 'n' | 'text' | 'at'>;

export function continuesBlock(a: Block | undefined, b: Block | undefined) {
  if (!a || !b || b.n !== a.n + 1) return false;
  const split = / · (\d+)$/.exec(a.at);
  return !!split && b.at === a.at.slice(0, split.index) + ' · ' + (Number(split[1]) + 1);
}

// Resolve navigation hints only, never open a path. Previously saved passages
// can divide an inline link at a period. Join only continuations of one block
// for discovery and keep the original passage number for the reader.
export function* markdownLinks(path: string, parts: Iterable<Block>) {
  let previous: Block | undefined,
    fence = '';
  for (const part of parts) {
    const { n, text } = part;
    let carry =
      previous && continuesBlock(previous, part)
        ? previous.text.slice(previous.text.lastIndexOf('\n') + 1)
        : '';
    for (const line of text.split('\n')) {
      const marker = /^ {0,3}(\x60{3,}|~{3,})/.exec(line)?.[1];
      if (marker && !fence) fence = marker;
      else if (marker?.startsWith(fence) && line.trim() === marker) fence = '';
      else if (!fence) {
        const visible = (carry + line).replace(/\x60[^\x60]*\x60/g, (s) => ' '.repeat(s.length));
        for (const link of visible.matchAll(
          /(?<![!\\])\[[^\]\n]*\]\(([^()\s#:?\\]+\.(?:md|mdx|markdown))(?:#[^\s)]*)?\)/giu,
        )) {
          if (link.index + link[0].length <= carry.length || posix.isAbsolute(link[1])) continue;
          const target = posix.join(posix.dirname(path), link[1]);
          if (!target.startsWith('../'))
            yield { path: target, part: link.index < carry.length ? n - 1 : n };
        }
      }
      carry = '';
    }
    previous = fence ? undefined : part;
  }
}

function html(html: string) {
  let hidden = 0,
    title = '',
    inTitle = false,
    body = '';
  const ignore = new Set(['script', 'style', 'noscript', 'svg', 'template', 'iframe', 'canvas']);
  const blocks = /^(p|div|article|li|section|td|tr|blockquote|br|pre|h[1-6])$/;
  const { Parser } = htmlTools();
  const parser = new Parser({
    onopentag(name) {
      if (ignore.has(name)) hidden++;
      if (hidden) return;
      if (name === 'title') inTitle = true;
      if (blocks.test(name)) body += '\n';
      if (/^h[1-6]$/.test(name)) body += '#'.repeat(Number(name[1])) + ' ';
    },
    ontext(text) {
      if (!hidden) {
        if (inTitle) title += text;
        else body += text.replace(/\s+/g, ' ');
      }
    },
    onclosetag(name) {
      if (ignore.has(name)) hidden--;
      if (name === 'title') inTitle = false;
      if (!hidden && blocks.test(name)) body += '\n';
    },
  });
  parser.end(html);
  return { title: title.trim(), body };
}

function messageText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(messageText).filter(Boolean).join('\n');
  if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    return messageText(object.parts ?? object.text ?? object.content);
  }
  return '';
}

function jsonLines(text: string, lines: boolean): unknown {
  try {
    return lines
      ? text
          .split(/\r?\n/)
          .filter((s) => s.trim())
          .map((s) => JSON.parse(s))
      : JSON.parse(text);
  } catch {
    throw new Error('JSON 或 JSONL 解析失败，请核对格式。');
  }
}

export async function parse(
  name: string,
  bytes: Buffer,
  requested?: Kind,
): Promise<Parsed & { kind: Kind }> {
  ensure(
    bytes.length > 0 && bytes.length <= maxBytes,
    '文件为空或超过 32 MiB。请拆分文件，原文不会被截断。',
  );
  const ext = extname(name).toLowerCase();
  const result: Parsed = { parts: [], warnings: [] };
  let kind: Kind = requested ?? 'document';
  ensure(['note', 'memory', 'web', 'document', 'conversation', 'code'].includes(kind), '资料类型无效');
  if (kind === 'code')
    ensure(
      ['.txt', '.mermaid', '.mmd'].includes(ext),
      '代码与公式只接收 UTF-8 的 TXT 或 Mermaid 文件，不运行程序',
    );
  const baseRole: Role = kind === 'note' ? 'user' : kind === 'memory' ? 'memory' : 'author';
  function add(value: string | string[], at: string, role: Role = baseRole, time?: string) {
    const pieces = Array.isArray(value) ? value : splitText(value.replaceAll('\r\n', '\n'));
    for (const [index, text] of pieces.entries()) {
      ensure(result.parts.length < 50000, '片段超过 5 万，请拆分后重试');
      if (text)
        result.parts.push({
          n: result.parts.length + 1,
          at: at + (pieces.length > 1 ? ' · ' + (index + 1) : ''),
          role,
          text,
          ...(time ? { time } : {}),
        });
    }
  }
  function paragraphs(body: string, prefix: string, markdown: boolean) {
    let buf: string[] = [];
    let start = 1;
    const titles: string[] = [];
    function flush() {
      if (buf.length)
        add(
          (['.md', '.mdx', '.markdown'].includes(ext) ? tableParts(buf) : undefined) ?? buf.join('\n'),
          [prefix + ' ' + start, titles.filter(Boolean).join(' / ')].filter(Boolean).join(' · '),
        );
      buf = [];
    }
    const lines = body.split(/\r\n?|\n/);
    for (const [i, line] of lines.entries()) {
      const heading = markdown && line.match(/^(#{1,6})\s+(.+)/);
      if (heading || !line.trim()) flush();
      if (heading) {
        const title = heading[2].trim().slice(0, 100);
        titles.length = heading[1].length - 1;
        titles.push(title);
        result.title ||= title;
      }
      if (line.trim()) {
        if (!buf.length) start = i + 1;
        buf.push(line);
      }
    }
    flush();
  }

  if (ext === '.pdf') {
    const { PDFParse } = await import('pdf-parse').catch(missingFormat);
    const parser = new PDFParse({ data: new Uint8Array(bytes) });
    try {
      const pdf = await parser.getText();
      for (const page of pdf.pages) {
        if (page.text.trim()) add(page.text, '第 ' + page.num + ' 页');
        else result.warnings.push('第 ' + page.num + ' 页无可读文字，未进行 OCR');
      }
    } finally {
      await parser.destroy();
    }
  } else if (ext === '.docx') {
    const { default: mammoth } = await import('mammoth').catch(missingFormat);
    const doc = await mammoth.convertToHtml(
      { buffer: bytes },
      { externalFileAccess: false, convertImage: mammoth.images.imgElement(async () => ({ src: '' })) },
    );
    result.warnings.push(...doc.messages.map((m) => m.message));
    paragraphs(html(doc.value).body, '抽取行', true);
  } else {
    let body: string;
    try {
      body = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw new Error('文件不是 UTF-8 文本，或文件类型不受支持。');
    }
    ensure(!body.includes('\0') && !/^(undefined|null|nan)?$/i.test(body.trim()), '无有效正文，已拒绝写入');
    if (kind === 'code') {
      // Preserve the original line number, indentation, comments and decimal literals.
      for (const [i, line] of body.split(/\r\n?|\n/).entries()) {
        if (!line.trim()) continue;
        ensure(
          line.length <= 4096 && result.parts.length < 50000,
          '代码单行不能超过 4096 字符，最多 5 万个非空行',
        );
        result.parts.push({
          n: result.parts.length + 1,
          at: '第 ' + (i + 1) + ' 行',
          role: 'author',
          text: line,
        });
      }
    } else if (['.htm', '.html'].includes(ext)) {
      const page = html(body);
      if (!requested) kind = 'web';
      result.title = page.title.slice(0, 120);
      paragraphs(page.body, '网页抽取行', true);
    } else if (['.json', '.jsonl', '.ndjson'].includes(ext)) {
      const obj = jsonLines(body, ext !== '.json');
      const rows = Array.isArray(obj) ? obj : (obj as { messages?: unknown[] })?.messages;
      const dialogue = Array.isArray(rows) && rows.some((m) => m?.role || m?.author?.role || m?.speaker);
      if (dialogue || kind === 'conversation') {
        ensure(Array.isArray(rows) && rows.length > 0, '对话需要 messages 数组、消息数组或 JSONL 记录');
        ensure(
          !requested || kind === 'conversation' || kind === 'memory',
          '对话需保留原始说话者，不能标为本人笔记。',
        );
        if (kind !== 'memory') kind = 'conversation';
        for (const [i, row] of rows.entries()) {
          const speaker = String(row?.role ?? row?.author?.role ?? row?.speaker ?? '').toLowerCase();
          const role =
            kind === 'memory'
              ? 'memory'
              : speaker === 'human'
                ? 'user'
                : speaker === 'ai'
                  ? 'assistant'
                  : ['user', 'assistant', 'tool', 'system', 'author'].includes(speaker)
                    ? (speaker as Role)
                    : 'unknown';
          const content = messageText(row?.content ?? row?.text);
          const timestamp = row?.timestamp ?? row?.time ?? row?.create_time;
          if (!content.trim()) result.warnings.push('第 ' + (i + 1) + ' 条消息无可读文字');
          else
            add(
              content,
              '消息 ' + (i + 1),
              role,
              timestamp != null ? String(timestamp).slice(0, 60) : undefined,
            );
        }
      } else {
        if (Array.isArray(obj))
          obj.forEach((value, i) => add(JSON.stringify(value, null, 2), '$[' + i + ']'));
        else add(JSON.stringify(obj, null, 2), '$');
      }
    } else if (['.txt', '.md', '.mdx', '.markdown', '.mmd', '.mermaid', '.log'].includes(ext)) {
      if (kind === 'conversation') {
        // Unknown speaker remains unknown even if a turn contains first-person text.
        const pattern =
          /^(?:#{1,4}\s+)?(user|human|assistant|ai|system|tool|用户|我|助手|系统|工具)[:：]\s*(.*)$/i;
        let speaker: Role = 'unknown',
          turn = 0;
        let buffer: string[] = [];
        for (const line of body.split(/\r?\n/)) {
          const match = line.match(pattern);
          if (match) {
            add(buffer.join('\n'), '轮次 ' + turn, speaker);
            turn++;
            buffer = [match[2]];
            const who = match[1].toLowerCase();
            speaker = ['用户', '我', 'user', 'human'].includes(who)
              ? 'user'
              : ['ai', 'assistant', '助手'].includes(who)
                ? 'assistant'
                : ['tool', '工具'].includes(who)
                  ? 'tool'
                  : 'system';
          } else buffer.push(line);
        }
        add(buffer.join('\n'), '轮次 ' + turn, speaker);
        if (!turn) result.warnings.push('未识别说话者，原文标为未知');
      } else paragraphs(body, '行', ext !== '.txt' && ext !== '.log');
    } else throw new Error('不支持该文件格式。请使用 PDF、DOCX、HTML、Markdown、TXT、JSON 或 JSONL。');
  }
  if (kind === 'conversation' && ['.pdf', '.docx', '.html', '.htm'].includes(ext)) {
    for (const p of result.parts) p.role = 'unknown';
    result.warnings.push('无法可靠识别此格式的发言人');
  }
  ensure(
    result.parts.length && result.parts.some((p) => !['undefined', 'null'].includes(p.text.toLowerCase())),
    '未提取到可用文字。扫描件请先 OCR。',
  );
  return { ...result, kind };
}
