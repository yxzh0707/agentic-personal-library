import { tr } from './locale.ts';
// Only a host can mount a directory. Tool input carries individual files or
// requests the pre-bound folder. No path from a prompt is ever opened.
import type { DatabaseSync } from 'node:sqlite';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
} from 'node:fs';
import { basename, extname, join, resolve, sep } from 'node:path';
import { textInput, uploadLimit } from './intake.ts';
import { digest, topicLabels } from './knowledge.ts';
import { vaultStamp } from './read-model.ts';
import { guardPassages, guardReading, hasReadings } from './personal.ts';
import { ensure, fields } from './parse.ts';
import { projectLink, projectState } from './projects.ts';
import { insertBatch, prepareInput, tx, writeEvent } from './storage.ts';

const textFiles = new Set(['.md', '.mdx', '.markdown', '.txt', '.mmd', '.mermaid']);
const documents = new Set([...textFiles, '.docx', '.pdf', '.html', '.htm']);
const maxBytes = 48 * 1024 * 1024;
const maxFiles = 500;
const skip =
  /^(?:\.|~|node_modules$|vendor$|vault$|memory$|memories$|private$|credentials?|auth(?:\.|$)|secrets?(?:\.|$)|tokens?(?:\.|$)|passwords?(?:\.|$)|id_rsa|cookies?|AGENTS?\.md$|CLAUDE\.md$|MEMORY\.md$|仅供本人|私人|私密)/iu;
type File = { path: string; bytes?: Buffer };
type Prepared = Awaited<ReturnType<typeof prepareInput>>;

export function bindFolder(root: string, vault: string) {
  ensure(root === resolve(root) && !lstatSync(root).isSymbolicLink(), '请绑定独立项目目录的绝对路径');
  const base = realpathSync.native(root);
  const library = realpathSync.native(vault);
  ensure(
    !base
      .split(sep)
      .filter(Boolean)
      .slice(base.startsWith('/private/') ? 1 : 0)
      .some((name) => skip.test(name)),
    '请选择专用的普通文档目录，不能挂载隐藏、私有、记忆或凭据目录',
  );
  ensure(
    base !== sep &&
      lstatSync(base).isDirectory() &&
      base !== library &&
      !base.startsWith(library + sep) &&
      !library.startsWith(base + sep) &&
      !['/Users', '/home', process.env.HOME].includes(base),
    '只允许绑定独立的资料目录，不能包含资料库、系统或用户主目录',
  );
  return base;
}

function scan(root: string) {
  let skipped = 0,
    total = 0,
    visited = 0;
  const files: File[] = [];
  function visit(dir: string, relative: string, depth: number) {
    ensure(depth <= 16 && realpathSync.native(dir) === dir, '目录层级太深或包含链接，请缩小同步范围');
    for (const name of readdirSync(dir).sort()) {
      ensure(++visited <= 10000, '目录太大，请绑定更小的文件夹');
      if (skip.test(name)) {
        skipped++;
        continue;
      }
      const path = relative ? relative + '/' + name : name;
      const full = join(dir, name);
      const before = lstatSync(full);
      if (before.isDirectory()) {
        visit(full, path, depth + 1);
        continue;
      }
      if (!before.isFile() || before.nlink !== 1 || !documents.has(extname(name).toLowerCase())) {
        skipped++;
        continue;
      }
      ensure(
        files.length < maxFiles && before.size <= uploadLimit && (total += before.size) <= maxBytes,
        '同步范围过大，请限制在 500 份、每份 12 MiB、合计 48 MiB 内',
      );
      const fd = openSync(full, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const info = fstatSync(fd);
        ensure(
          info.isFile() &&
            info.nlink === 1 &&
            info.dev === before.dev &&
            info.ino === before.ino &&
            info.size === before.size &&
            realpathSync.native(full) === full,
          '扫描期间文件已变化，请重新预览',
        );
        const bytes = readFileSync(fd);
        ensure(
          bytes.length === info.size && fstatSync(fd).mtimeMs === info.mtimeMs,
          '扫描期间文件已修改，请重试',
        );
        if (!bytes.length) {
          skipped++;
          continue;
        }
        files.push({ path, bytes });
      } finally {
        closeSync(fd);
      }
    }
  }
  visit(root, '', 0);
  return { files, skipped };
}

function selected(project: string, input: unknown) {
  ensure(
    Array.isArray(input) && input.length > 0 && input.length <= maxFiles,
    '请提供 1 至 500 份会话中选定的文件',
  );
  let total = 0;
  return input.map((file): File => {
    const { path: raw, text, base64, missing } = fields(file, ['path', 'text', 'base64', 'missing']);
    const { path } = projectLink(project, raw);
    ensure(path === raw, '路径不能含首尾空格');
    if (missing === true) {
      ensure(text === undefined && base64 === undefined, '标记缺失时不要提交正文');
      return { path };
    }
    ensure(
      missing === undefined &&
        (typeof text === 'string') !== (typeof base64 === 'string') &&
        (text === undefined || typeof text === 'string') &&
        (base64 === undefined || typeof base64 === 'string'),
      '每个位置提供 text 或 base64 其一',
    );
    const bytes = typeof text === 'string' ? Buffer.from(text) : Buffer.from(String(base64), 'base64');
    ensure(
      bytes.length &&
        bytes.length <= uploadLimit &&
        (total += bytes.length) <= maxBytes &&
        (base64 === undefined || bytes.toString('base64') === base64),
      '文件为空、过大或编码错误',
    );
    ensure(
      typeof text !== 'string' || !['.pdf', '.docx'].includes(extname(path).toLowerCase()),
      '二进制文档须使用 base64',
    );
    return { path, bytes };
  });
}

type Change = 'added' | 'changed' | 'restored' | 'missing' | 'unchanged' | 'blocked';
type Row = {
  path: string;
  change: Change;
  previous?: string;
  id?: string;
  sha?: string;
  possibleMoveFrom?: string;
  warnings?: string[];
};
const available = (status: string) => ['pending', 'approved', 'source'].includes(status);

export async function syncProject(db: DatabaseSync, project: string, input: unknown, folder?: string) {
  const v = fields(input, ['files', 'fromFolder', 'topics', 'token']);
  const mounted = v.fromFolder === true;
  ensure(
    mounted ? !!folder && v.files === undefined : v.fromFolder === undefined && v.files !== undefined,
    '请提交文件，或在接入时绑定项目目录后使用 fromFolder',
  );
  const topics = topicLabels(v.topics ?? []);
  const origin = mounted ? digest('folder\n' + folder) : undefined;
  const read = () => (mounted ? scan(folder!) : { files: selected(project, v.files), skipped: 0 });
  const { files, skipped } = read();
  const stamp = vaultStamp(db);
  const state = projectState(db, project);
  const personal = hasReadings(db);
  const seen = new Set<string>();
  for (const { path, bytes } of files) {
    ensure(projectLink(project, path).path === path && !seen.has(path), '位置重复或格式无效');
    seen.add(path);
    if (personal && bytes) guardReading(db, bytes);
  }
  // Partial batches never imply removal. A directory can only mark locations it last supplied.
  if (origin)
    for (const [path, head] of state.heads)
      if (head.origin === origin && head.id && !seen.has(path)) files.push({ path });
  const rows: Row[] = [];
  const prepared = new Map<string, Prepared>();
  const byPath = Map.groupBy(state.rows, (r) => r.path);
  const signature = (s: typeof state) =>
    digest(JSON.stringify([project, origin, topics, [...s.heads], s.rows]));
  const initial = signature(state);
  for (const { path, bytes } of files) {
    const head = state.heads.get(path);
    const previous = head?.id ?? undefined;
    if (!bytes) {
      ensure(head, '尚未保存过该位置，无法标记缺失');
      rows.push({ path, previous, change: previous ? 'missing' : 'unchanged' });
      continue;
    }
    const sha = digest(bytes);
    const old = byPath.get(path)?.find((r) => r.sha === sha);
    if (old) {
      rows.push({
        path,
        previous,
        sha,
        id: old.id,
        change: !available(old.status) ? 'blocked' : previous === old.id ? 'unchanged' : 'restored',
      });
      continue;
    }
    const doc = textInput({ name: basename(path), base64: bytes.toString('base64'), topics });
    const data = await prepareInput({ ...doc, linked: projectLink(project, path) });
    if (personal) guardPassages(db, data.parsed.parts);
    ensure(
      !(data.parsed.parts.length === 1 && /^https?:\/\/\S+$/iu.test(data.parsed.parts[0].text.trim())),
      '仅有网址，请先交付原文',
    );
    prepared.set(path, data);
    rows.push({
      path,
      previous,
      id: data.id,
      sha,
      change: head ? 'changed' : 'added',
      warnings: data.parsed.warnings,
    });
  }
  const visible = new Set(state.rows.filter((s) => available(s.status)).map((s) => s.id));
  const missing = new Set(
    rows
      .filter((r) => r.change === 'missing' && r.previous && visible.has(r.previous))
      .map((r) => r.previous),
  );
  for (const row of rows)
    if (row.change === 'added') {
      const prior = state.rows.filter((r) => r.sha === row.sha && missing.has(r.id));
      if (prior.length === 1) row.possibleMoveFrom = prior[0].path;
    }
  // If the file on disk rolls back to a withdrawn edition, invalidate the
  // previous head. Keep the blocked item blocked and never return its body.
  const changed = rows.filter(
    (r) => r.change !== 'unchanged' && (r.change !== 'blocked' || r.previous !== r.id),
  );
  const token = digest(JSON.stringify([initial, rows, skipped]));
  // A blocked edition is still authoritative internally. Do not disclose
  // its identity, fingerprint or prior location in either response.
  function publicChange({ previous, ...row }: Row) {
    const prior = previous && visible.has(previous) ? { previous } : {};
    if (row.change === 'blocked') return { path: mounted ? '' : row.path, change: row.change, ...prior };
    if (row.change === 'missing' && mounted && !prior.previous) return { path: '', change: row.change };
    return { ...row, ...prior };
  }
  const report = {
    project,
    scanned: seen.size,
    skipped,
    unchanged: rows.filter((r) => r.change === 'unchanged').length,
    blocked: rows.filter((r) => r.change === 'blocked').length,
    changed: changed.length,
    changes: rows.filter((r) => r.change !== 'unchanged').map(publicChange),
    recheck: changed.flatMap((r) => (r.previous && visible.has(r.previous) ? [r.previous] : [])),
  };
  if (v.token === undefined)
    return {
      ...report,
      applied: false,
      token,
      next: tr('核对变化后，原样提交参数并附 token。缺失不删除历史，已撤回或放弃的内容不会恢复。'),
    };
  const stale = '文件或项目版本已变化，请重新预览同步';
  ensure(v.token === token, stale);
  if (mounted) {
    const fresh = read();
    ensure(
      fresh.skipped === skipped &&
        fresh.files.length === seen.size &&
        fresh.files.every(({ path, bytes }, i) => path === rows[i].path && digest(bytes!) === rows[i].sha),
      stale,
    );
  }
  return tx(db, () => {
    // The writer lock now prevents changes. Re-read mutable state only if
    // parsing overlapped a writer or the private-reading boundary changed.
    if (vaultStamp(db) !== stamp) {
      ensure(signature(projectState(db, project)) === initial, stale);
      for (const file of files) if (file.bytes) guardReading(db, file.bytes);
    }
    insertBatch(db, project, prepared.values());
    for (const row of changed) {
      // New items already have a project-link. A mounted folder also records its
      // ownership of the path, without storing its absolute address.
      if (prepared.has(row.path) && !origin) continue;
      writeEvent(db, row.id ?? null, 'project-current', { project, path: row.path, origin });
    }
    return { ...report, applied: true };
  });
}
