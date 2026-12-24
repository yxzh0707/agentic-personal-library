import { errorMessage, tr } from './locale.ts';
// The network side never opens SQLite. Only the normal local CLI owns vault operations.
import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import type { preview } from './storage.ts';
import { ensure, type Part } from './parse.ts';
import { clean } from './review.ts';
import { digest, topicLabels } from './knowledge.ts';
import { identify, discover, organize, synthesize, type Reading } from './agent-tasks.ts';
import type { StudyPacket } from './studies.ts';
import { clue, link, fileType, type Candidate, type Clue } from './x.ts';
import { readTwitter, twitterAuthConfigured, withoutTwitter } from './twitter-runner.ts';
import { publicX, media, locate, type WireFile } from './download.ts';

const launcher = fileURLToPath(new URL('../library', import.meta.url));
type Item = ReturnType<typeof preview> & { duplicate?: boolean };
const json = process.argv.includes('--json');
function local<T>(args: string[], input?: unknown): T {
  const run = () =>
    spawnSync(launcher, [...args, '--json'], {
      env: withoutTwitter(),
      input: input === undefined ? '' : JSON.stringify(input),
      encoding: 'utf8',
      timeout: 60000,
      maxBuffer: 16 * 1024 * 1024,
    });
  let r = run();
  if (args[0] === 'capture' && (r.error as NodeJS.ErrnoException)?.code === 'EPIPE') r = run();
  if (r.error && !r.stderr) throw r.error;
  if (r.status !== 0) {
    let error: string;
    try {
      error = JSON.parse(r.stderr).error;
    } catch {
      error = '本地资料库未完成操作';
    }
    throw new Error(error);
  }
  return JSON.parse(r.stdout) as T;
}
function progress(message: string) {
  if (!json) process.stderr.write(clean(message) + '\n');
}
function shot(path: string) {
  const f = lstatSync(path);
  ensure(f.isFile() && f.size <= 12 * 1024 * 1024, '需要 12 MiB 内的普通截图文件');
  const bytes = readFileSync(path);
  const kind = fileType(bytes);
  ensure(kind !== 'mp4', '请传入 JPG、PNG 或 WebP 截图');
  return { bytes, name: 'screenshot.' + kind };
}
function read(i: Item): Reading {
  const parts: Part[] = [];
  let from: number | null = 1,
    chars = 0;
  while (from) {
    const result: { parts: Part[]; next: number | null } = local([
      'read',
      i.id,
      '--part',
      String(from),
      '--limit',
      '50',
    ]);
    parts.push(...result.parts);
    for (const p of result.parts) chars += p.text.length;
    ensure(chars <= 180000, '正文过长，未发送或截断。请用 read 分批阅读。');
    from = result.next;
  }
  ensure(parts.length === i.parts, '正文片段不完整');
  return {
    id: i.id,
    title: i.title,
    kind: i.kind,
    note: i.note,
    handle: i.source?.handle,
    video: i.video,
    clipping: i.clipping && {
      author: i.clipping.author,
      published: i.clipping.published,
      accessed: i.clipping.accessed,
    },
    warnings: i.warnings,
    parts,
  };
}
async function prepare(items: Item[], includeTopics: boolean, fixedTopics: string[] = []) {
  const docs = items.map(read);
  const topics = includeTopics ? local<{ path: string }[]>(['topics']).map((t) => t.path) : [];
  progress(tr('向已接入的 Agent 提交 ') + items.length + tr(' 份指定资料的文字，生成待审提案…'));
  const drafts = await organize(docs, topics);
  // Local filing choices survive model-assisted summarization without being sent as evidence.
  if (fixedTopics.length)
    for (const d of drafts)
      d.topics = topicLabels([...new Set([...fixedTopics, ...d.topics])].slice(0, 20));
  return local<Item[]>(['propose', '--batch'], {
    generator: 'Agent',
    updates: items.map((i, n) => ({ id: i.id, token: i.token, changes: drafts[n] })),
  });
}
function summary(i: Item) {
  return {
    id: i.id,
    status: i.status,
    title: i.title,
    url: i.url,
    provider: i.source?.provider,
    parts: i.parts,
    revision: i.revision,
    ready: !!i.content.summary,
    ...(i.content.summary ? { brief: i.content.brief, topics: i.content.topics } : {}),
    assets: i.assets?.length,
    warnings: i.warnings,
    duplicate: i.duplicate,
  };
}
async function run() {
  const {
    positionals: [command, ...inputs],
    values: v,
  } = parseArgs({
    allowPositionals: true,
    options: {
      json: { type: 'boolean' },
      url: { type: 'string', multiple: true },
      note: { type: 'string' },
      via: { type: 'string' },
      for: { type: 'string' },
      topic: { type: 'string', multiple: true },
      'no-organize': { type: 'boolean' },
      media: { type: 'boolean' },
      organize: { type: 'boolean' },
      'with-topics': { type: 'boolean' },
      replace: { type: 'boolean' },
      full: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (command !== 'x')
    ensure(!v.via && !v.for && !v.topic && !v['no-organize'], 'X 采集选项只适用于 ./library x');
  if (v.help) {
    if (command === 'x') {
      console.log(
        tr(
          '用法  ./library x 原帖链接… [--via auto|twitter|public] [--for 采集编号] [--topic 主题] [--note 说明] [--no-organize] [--json]\n只读目标作者的 X 长文或普通帖。默认复用原件，有 CLI 登录环境时使用 twitter-cli，否则读公开来源。未接入 Agent 时只保存原文。已接入时，默认生成待审简报。',
        ),
      );
      return;
    }
    if (command === 'synthesize') {
      console.log(
        tr(
          '用法  ./library synthesize 主题路径 [--full] [--replace] [--json]\n把该主题及下级主题的原文片段交给已接入的 Agent，最多 3 万字。--full 要求全部已解析片段且不超过 15 万字。已有有效版本时须指定 --replace，结果仍需本人审核。',
        ),
      );
      return;
    }
    console.log(
      command === 'fetch'
        ? tr(
            '用法  ./library fetch 原帖链接… | 截图… [--url 原帖链接] [--media] [--note 说明] [--organize] [--with-topics] [--json]\n截图由已接入的 Agent 识别。未给链接时按公开作者和标题搜索。只收能核验正文的 X 长文。',
          )
        : tr(
            '用法  ./library organize 待审ID… [--with-topics] [--replace] [--json]\n将选定的待审原文和随附说明交给已接入的 Agent。--with-topics 同时提供现有主题名，--replace 允许生成新版提案。',
          ),
    );
    return;
  }
  const entireLink = command === 'x' && v.for && !inputs.length;
  if (entireLink && v.for) {
    const [task] = local<{ url?: string }[]>(['inspect', 'requests', v.for]);
    ensure(task?.url, '采集要求没有具体 X 原帖链接，请先按要求查找来源再提交');
    inputs.push(task.url);
  }
  ensure(inputs.length >= 1 && inputs.length <= 8, '每批需要指定 1 至 8 份资料');
  local(['status']);
  if (command === 'synthesize') {
    ensure(
      inputs.length === 1 && !v.url && !v.note && !v.media && !v.organize && !v['with-topics'],
      '一次仅整理一个指定主题，支持 --full、--replace、--json',
    );
    const path = inputs[0],
      flags = v.full ? ['--full'] : [];
    const packet = local<StudyPacket>(['inspect', 'study', path, '--prepare', ...flags]);
    const skip = ['draft', 'approved'].includes(packet.info.status) && !v.replace;
    if (!skip)
      progress(
        tr('向已接入的 Agent 提交所选主题的 ') +
          packet.documents.length +
          tr(' 份资料，共 ') +
          packet.chars +
          tr(' 个原文字符。') +
          (packet.coverage === 'selected' ? tr('只提供选段。') : ''),
      );
    const result = skip
      ? { ...packet.info, unchanged: true }
      : local<Record<string, unknown>>(
          ['propose', 'study', path, '--token', packet.token, ...flags],
          await synthesize(packet),
        );
    console.log(
      json
        ? JSON.stringify(result)
        : clean(
            path +
              '  ' +
              (skip
                ? tr('沿用当前综合，未调用 Agent。需要重写可用 --replace。')
                : result.unchanged
                  ? tr('与当前版本一致。')
                  : tr('新综合已存为草稿。请在工作台核对来源并由本人审阅。')),
          ),
    );
    return;
  }
  ensure(!v.full, '--full 仅供专题整理使用');
  const items: Item[] = [];
  let fixedTopics: string[] = [];
  const issues: { input: number; error: string }[] = [];
  const notices: string[] = [];
  if (command === 'x') {
    const via = v.via || 'auto';
    ensure(
      ['auto', 'twitter', 'public'].includes(via) && !v.url && !v.replace && !v.media && !v.organize,
      '请提供原帖链接和有效的采集选项。图文附件请用 ./library fetch --media',
    );
    ensure(!v['no-organize'] || !v['with-topics'], '只收原文时不发送已有主题列表');
    const task = v.for ? local<{ topics: string[] }[]>(['inspect', 'requests', v.for])[0] : undefined;
    fixedTopics = topicLabels(v.topic ?? task?.topics ?? []);
    for (const [n, url] of inputs.entries()) {
      try {
        const target = link(url);
        const existing = local<Item | null>(
          ['match-x', url, ...(v.for ? ['--for', v.for] : [])],
          v.note || '',
        );
        if (existing) {
          if (v.for) local(['intake', '-'], { requestId: v.for, sourceId: existing.id });
          items.push(existing);
          progress(tr('原帖已在库中，沿用版本 ') + existing.id);
          continue;
        }
        // No silent provider switch after an authenticated request or a failed identity check.
        const byCli = via === 'twitter' || (via === 'auto' && twitterAuthConfigured());
        const source = byCli ? readTwitter(target) : await publicX(target);
        const extra = { note: v.note, topics: v.topic, requestId: v.for };
        const saved =
          source.format === 'x-article-1'
            ? local<Item>(['capture'], { source, files: [], ...extra })
            : local<Item>(['capture-x-text'], { source, ...extra });
        items.push(saved);
        progress(tr('已保存 ') + saved.id + '  ' + saved.title);
      } catch (e) {
        issues.push({ input: n + 1, error: errorMessage((e as Error).message) });
      }
    }
  } else if (command === 'organize') {
    ensure(
      !v.url && !v.note && !v.media && !v.organize,
      '整理只接受指定的待审 ID、--with-topics 和 --replace',
    );
    for (const id of new Set(inputs)) {
      ensure(/^[0-9a-f]{20}$/.test(id), '需要指定待审 ID');
      const item = local<Item>(['show', id]);
      ensure(item.status === 'pending', '只能整理待审资料');
      ensure(item.revision === 1 || v.replace, '已有提案。请查看后按需用 --replace 提交新版。');
      items.push(item);
    }
  } else {
    ensure(command === 'fetch' && !v.replace, '下载不覆盖提案');
    ensure(!v['with-topics'] || v.organize, '需要同时指定 --organize');
    const urls = inputs.map((x) => /^https?:\/\//i.test(x));
    ensure(urls.every(Boolean) || urls.every((x) => !x), '请将截图和链接分开提交。给截图指定线索用 --url');
    const images = urls[0] ? [] : inputs.map(shot);
    const hints = v.url ?? [];
    ensure(!hints.length || hints.length === images.length, '--url 数量须与截图一致');
    const expected = new Map<number, Clue>();
    const cached = new Map<number, Item>();
    const candidates = new Map<number, Candidate[]>();
    if (images.length) {
      const known = hints.map(link);
      // A repeat of the exact same screenshot needs no model or search request.
      if (!known.length && !v.note)
        for (const [i, image] of images.entries()) {
          const item = local<Item | null>(['match-shot', digest(image.bytes)]);
          if (!item?.source) continue;
          const complete =
            item.assets?.filter((f) => f.url).length === item.source.embedded + Number(item.source.cover);
          if (!v.media || complete || item.status !== 'pending') cached.set(i, item);
        }
      const fresh = [...images.keys()].filter((i) => !cached.has(i));
      if (fresh.length)
        progress(tr('用已接入的 Agent 识别 ') + fresh.length + tr(' 张截图的账号、标题和开头…'));
      const clues = fresh.length ? await identify(fresh.map((i) => images[i])) : [];
      for (const [pos, c] of clues.entries()) {
        const i = fresh[pos];
        try {
          expected.set(i, clue(c));
        } catch (e) {
          issues.push({ input: i + 1, error: errorMessage((e as Error).message) });
        }
      }
      if (known.length) known.forEach((c, i) => candidates.set(i, [c]));
      else if (expected.size) {
        progress(tr('按公开账号和标题定位原帖…'));
        const results = await discover([...expected.values()]);
        [...expected.keys()].forEach((i, n) =>
          candidates.set(
            i,
            results[n].map((id) => ({ id })),
          ),
        );
      }
    } else inputs.forEach((s, i) => candidates.set(i, [link(s)]));
    for (const i of inputs.keys()) {
      const match = cached.get(i);
      if (match) {
        items.push(match);
        progress(tr('命中已有截图，跳过识图与下载  ') + match.id);
        continue;
      }
      const options = candidates.get(i) ?? [];
      if (images.length && !expected.has(i)) continue;
      try {
        progress(tr('核验第 ') + (i + 1) + tr(' 份资料…'));
        const source = await locate(options, expected.get(i));
        const files: WireFile[] = [];
        const image = images[i];
        if (image) files.push({ name: image.name, url: '', base64: image.bytes.toString('base64') });
        if (v.media) {
          progress(tr('下载附件  ') + source.article.title);
          const result = await media(source, image?.bytes.length ?? 0);
          files.push(...result.files);
          notices.push(...result.missing.map((msg) => '第 ' + (i + 1) + tr(' 篇 · ') + msg));
        }
        const staged = local<Item>(['capture'], { source, expected: expected.get(i), files, note: v.note });
        items.push(staged);
        progress((staged.duplicate ? tr('已存在  ') : tr('已暂存  ')) + staged.id + '  ' + staged.title);
      } catch (e) {
        issues.push({ input: i + 1, error: errorMessage((e as Error).message) });
      }
    }
  }
  if (
    v.organize ||
    command === 'organize' ||
    (command === 'x' && !!process.env.LIBRARY_AGENT && !v['no-organize'])
  ) {
    const selected = [
      ...new Map(
        items
          .filter(
            (i) =>
              i.status === 'pending' &&
              (command === 'organize' ||
                !i.duplicate ||
                (i.revision === 1 && (command !== 'x' || i.note === (v.note ?? '').trim()))),
          )
          .map((i) => [i.id, i]),
      ).values(),
    ];
    if (selected.length) {
      try {
        const changes = await prepare(selected, !!v['with-topics'], fixedTopics);
        for (const i of items) {
          const result = changes.find((x) => x.id === i.id);
          if (result) Object.assign(i, result);
        }
      } catch (e) {
        issues.push({
          input: 0,
          error: tr('整理未完成，原件保留在库内。') + errorMessage((e as Error).message),
        });
      }
    }
  }
  const requestId = command === 'x' ? v.for : undefined;
  if (entireLink && requestId && !issues.length && items.length)
    local(['intake', '-'], { requestId, action: 'deliver' });
  const output = { items: items.map(summary), issues, notices, requestId };
  if (json) console.log(JSON.stringify(output));
  else {
    for (const i of output.items)
      console.log(clean([i.id + '  ' + i.title, i.url, i.brief, ...i.warnings].filter(Boolean).join('\n')));
    for (const msg of notices) progress(msg);
    for (const { input, error } of issues) progress((input ? '第 ' + input + tr(' 份  ') : '') + error);
    if (items.length) progress(tr('可用 ./library inbox 查看待审简报。'));
  }
  if (issues.length) process.exitCode = 1;
}
run().catch((e) => {
  process.stderr.write(
    (json
      ? JSON.stringify({ error: errorMessage(e.message) })
      : clean(tr('未完成  ') + errorMessage(e.message))) + '\n',
  );
  process.exitCode = 1;
});
