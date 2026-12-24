import { tr, sourceLocation, sourceWarning } from './locale.ts';
import { guardReading } from './personal.ts';
import { legacyNote, projectLink, projectState } from './projects.ts';
import type { DatabaseSync } from 'node:sqlite';
import { extname, basename } from 'node:path';
import { ensure, validText, type Kind } from './parse.ts';
import { digest } from './knowledge.ts';
import { intakeDraft, prepareInput, insertPrepared, tx, type Input } from './storage.ts';

export const uploadLimit = 12 * 1024 * 1024;
const allowed = new Set([
  '.md',
  '.mdx',
  '.markdown',
  '.mmd',
  '.mermaid',
  '.txt',
  '.pdf',
  '.docx',
  '.html',
  '.htm',
  '.json',
  '.jsonl',
  '.ndjson',
]);
const jsonFiles = new Set(['.json', '.jsonl', '.ndjson']);
const plain = new Set(['.txt', '.md', '.mdx', '.markdown', '.mmd', '.mermaid']);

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

function optional(v: unknown, max: number, field: string) {
  return v === undefined || v === '' ? undefined : validText(v, max, field);
}

// JSON is a transport for prose and speaker-labelled turns. Do not feed a
// spreadsheet-shaped record set, arbitrary export or session log to the reader.
function jsonText(bytes: Buffer, ext: string): 'conversation' | 'document' {
  const body = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  let parsed;
  try {
    parsed =
      ext === '.json'
        ? JSON.parse(body)
        : body
            .split(/\r?\n/)
            .filter((r) => r.trim())
            .map((r) => JSON.parse(r));
  } catch {
    throw new Error('JSON 格式有误，请核对文档或对话导出。');
  }
  const rows = Array.isArray(parsed) ? parsed : parsed?.messages;
  if (
    Array.isArray(rows) &&
    rows.length &&
    rows.every((m) => m && typeof m === 'object' && (m.role || m.author?.role || m.speaker))
  )
    return 'conversation';
  ensure(
    parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      ['text', 'body', 'content'].some((k) => typeof parsed[k] === 'string' && parsed[k].trim()) &&
      Object.values(parsed).every((v) => v === null || ['boolean', 'string', 'number'].includes(typeof v)),
    '只接收含正文的单篇 JSON 或标明说话者的对话，请选择报告正文，跳过数据表。',
  );
  return 'document';
}

const inputKeys = ['title', 'topics', 'note', 'url', 'kind', 'text', 'name', 'base64'];
export function textInput(value: unknown): Input {
  const v = fields(value, inputKeys);
  const title = optional(v.title, 220, '标题'),
    note = optional(v.note, 3000, '随附说明'),
    url = optional(v.url, 2048, '来源链接');
  const kind = (v.kind ?? 'document') as Kind;
  ensure(
    ['web', 'note', 'document', 'memory', 'conversation', 'code'].includes(kind),
    '请选择文字资料的来源',
  );
  ensure(!url || kind === 'web' || kind === 'document', '本人笔记、对话和外部记忆不能使用网页身份');
  ensure(
    v.topics === undefined ||
      (Array.isArray(v.topics) && v.topics.length <= 12 && v.topics.every((x) => typeof x === 'string')),
    '主题格式有误',
  );
  const topics = v.topics as string[] | undefined;
  let docKind: Kind = url ? 'web' : kind;
  let name: string, bytes: Buffer, autoTitle: string | undefined;
  if (v.name !== undefined || v.base64 !== undefined) {
    name = validText(v.name, 240, '文件名');
    ensure(
      v.text === undefined &&
        !name.includes('/') &&
        !name.includes('\\') &&
        !name.endsWith('.xarticle.json'),
      '请单独选择一份正文文件',
    );
    const ext = extname(name).toLowerCase();
    if (docKind === 'code')
      ensure(
        ['.txt', '.mermaid', '.mmd'].includes(ext),
        '代码与公式请上传 UTF-8 的 TXT 或 Mermaid 文件，或直接粘贴',
      );
    ensure(allowed.has(ext), '此入口只收文字资料，工程、媒体、字幕、表格请留在原项目。');
    ensure(
      typeof v.base64 === 'string' &&
        v.base64.length <= Math.ceil(uploadLimit / 3) * 4 &&
        v.base64.length > 0,
      '请选非空文件，单份不超过 12 MiB',
    );
    bytes = Buffer.from(v.base64, 'base64');
    ensure(
      bytes.length <= uploadLimit && bytes.toString('base64') === v.base64,
      '上传内容不完整，请重新选择文件',
    );
    if (name.endsWith('.clip.json')) {
      ensure(docKind === 'document' || docKind === 'web', '网页选摘必须保留原作者身份');
      docKind = 'web';
    } else if (name.endsWith('.bili.json')) {
      ensure(docKind === 'document' || docKind === 'web', '视频摘录必须保留发布者身份');
      docKind = 'web';
    } else if (jsonFiles.has(ext)) {
      const jsonKind = jsonText(bytes, ext);
      ensure(
        docKind !== 'note' &&
          docKind !== 'web' &&
          (docKind !== 'conversation' || jsonKind === 'conversation'),
        '请保留 JSON 文件的来源身份',
      );
      if (docKind !== 'memory') docKind = jsonKind;
    }
    if (!plain.has(ext) && !jsonFiles.has(ext)) {
      ensure(docKind === 'document' || docKind === 'web', '请用文档或网页类型上传该文件');
      if (ext === '.htm' || ext === '.html') docKind = 'web';
    }
    if (plain.has(ext)) autoTitle = basename(name, extname(name)).slice(0, 220);
  } else {
    ensure(
      typeof v.text === 'string' && v.text.trim() && Buffer.byteLength(v.text) <= uploadLimit,
      '请填写正文，单份不超过 12 MiB',
    );
    ensure(!/^https?:\/\/\S+$/i.test(v.text.trim()), '请粘贴文章正文，把网址放在来源链接一栏。');
    name =
      docKind === 'conversation'
        ? tr('对话.txt')
        : docKind === 'code'
          ? tr('公式与代码.txt')
          : tr('文字资料.md');
    bytes = Buffer.from(v.text);
    autoTitle =
      Array.from(
        v.text
          .trim()
          .split(/\r?\n/)[0]
          .replace(/^#+\s*/, '')
          .replace(/\t/g, ' ')
          .trim(),
      )
        .slice(0, 48)
        .join('') || tr('文字资料');
  }
  return { name, bytes, title: title || autoTitle, kind: docKind, url, note, topics };
}

async function parseInput(db: DatabaseSync, value: unknown) {
  const { linked, ...raw } = fields(value, [...inputKeys, 'linked']);
  const input = textInput(raw);
  ensure(!input.note?.startsWith(legacyNote), '请用项目入口指定位置');
  if (linked !== undefined) {
    const link = fields(linked, ['project', 'path']);
    const fallback = raw.name ?? 'notes/' + digest(input.bytes).slice(0, 16) + extname(input.name);
    input.linked = projectLink(link.project, link.path ?? fallback);
  }
  guardReading(db, input.bytes);
  return prepareInput(input);
}

export async function inspectInput(db: DatabaseSync, value: unknown) {
  const prepared = await parseInput(db, value);
  return { prepared, card: describeInput(db, prepared) };
}

function describeInput(db: DatabaseSync, prepared: Awaited<ReturnType<typeof prepareInput>>) {
  const { id, title, parsed, sha, input } = prepared;
  const initial = intakeDraft(db, prepared);
  const duplicate = db.prepare('SELECT status,title FROM items WHERE id=?').get(id) ?? null;
  // A second session can update this path while the preview is open. Never
  // silently switch the current version back using an obsolete confirmation.
  const link = prepared.linked;
  const head = link && projectState(db, link.project).heads.get(link.path);
  const change = !head ? 'added' : head.id === id ? 'current' : duplicate ? 'restored' : 'updated';
  const roles: Record<string, number> = {};
  for (const p of parsed.parts) roles[p.role] = (roles[p.role] ?? 0) + 1;
  return {
    id,
    title,
    kind: parsed.kind,
    ...(prepared.clip ? { clipping: prepared.clip.info, url: prepared.url } : {}),
    duplicate,
    ...(link ? { linked: { ...link, change } } : {}),
    roles,
    count: parsed.parts.length,
    characters: parsed.parts.reduce((n, p) => n + p.text.length, 0),
    topics: initial.topics,
    tags: initial.tags,
    warnings: parsed.warnings.slice(0, 6).map(sourceWarning),
    parts: parsed.parts.slice(0, 10).map((p) => ({ ...p, at: sourceLocation(p.at) })),
    brief: initial.brief,
    fingerprint: digest(
      JSON.stringify([
        id,
        sha,
        title,
        input.name,
        initial,
        ...(head && head.id !== id ? [head.seq, duplicate?.status] : []),
      ]),
    ),
  };
}

export async function submitInput(db: DatabaseSync, value: unknown, fingerprint: unknown) {
  const prepared = await parseInput(db, value);
  return tx(db, () => {
    const card = describeInput(db, prepared);
    ensure(card.fingerprint === fingerprint, '内容、主题或当前版本已变动，请重新预览后再保存。');
    if (card.duplicate && card.linked?.change !== 'restored')
      return { id: card.id, status: card.duplicate.status, duplicate: true };
    ensure(
      !card.duplicate || !['withdrawn', 'rejected'].includes(String(card.duplicate.status)),
      '此版本已停用，请先在回收站核对。',
    );
    const saved = insertPrepared(db, prepared);
    return { id: saved.id, status: saved.status, duplicate: saved.duplicate };
  });
}
