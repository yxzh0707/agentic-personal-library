import { tr, errorMessage, sourceLocation } from './locale.ts';
import type { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import { closeSync, openSync, readSync, lstatSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, join } from 'node:path';
import { codeFilter, recordCodes, searchable, kinds, claimKind } from './knowledge.ts';
import { hasNavigation, navigation, route } from './navigation.ts';
import { webVersions, historyRequested } from './projects.ts';
import { guardReading } from './personal.ts';
import { manifest, vectorKey } from './semantic.ts';
import { ensure, validText, roles } from './parse.ts';
import { draft, origin, provenance, project, tx } from './storage.ts';

export type Encoder = { key: string; encode: (texts: string[], query: boolean) => Float32Array[] };
const root = join(project, '.local/bge-m3');
const python = join(project, '.local/bge/bin/python');

function verifyFiles() {
  ensure(existsSync(root) && existsSync(python), '尚未安装本地 BGE-M3 或运行环境。');
  ensure(!lstatSync(root).isSymbolicLink(), '模型目录不能是链接。');
  for (const [name, size, expected] of manifest.files) {
    const file = join(root, basename(name));
    ensure(existsSync(file), '缺少 BGE-M3 文件 ' + basename(name));
    const info = lstatSync(file);
    ensure(info.isFile() && info.size === size, '模型文件大小有误或是链接');
    const fd = openSync(file, 'r');
    try {
      const hash = createHash('sha256');
      const buffer = Buffer.allocUnsafe(1024 * 1024);
      for (;;) {
        const n = readSync(fd, buffer, 0, buffer.length, null);
        if (!n) break;
        hash.update(buffer.subarray(0, n));
      }
      ensure(hash.digest('hex') === expected, 'BGE-M3 文件指纹不匹配，请检查本地模型。');
    } finally {
      closeSync(fd);
    }
  }
}
export function encoder(): Encoder {
  let verified = false;
  ensure(existsSync(root) && existsSync(python), '尚未安装本地 BGE-M3 或运行环境。');
  return {
    key: vectorKey,
    encode(texts) {
      if (!verified) {
        verifyFiles();
        verified = true;
      }
      const p = spawnSync(python, ['-I', '-B', join(project, 'scripts/bge.py'), root], {
        env: {
          HF_HUB_OFFLINE: '1',
          TOKENIZERS_PARALLELISM: 'false',
          PATH: '/usr/bin:/bin:/opt/homebrew/bin',
          LANG: 'en_US.UTF-8',
        },
        input: JSON.stringify({ texts }),
        encoding: 'utf8',
        timeout: 120000,
        maxBuffer: 16 * 1024 * 1024,
      });
      ensure(
        p.status === 0,
        '本地 BGE-M3 运行失败 ' + (p.stderr?.trim().split('\n').at(-1) ?? p.error?.message ?? ''),
      );
      const vectors = JSON.parse(p.stdout);
      ensure(Array.isArray(vectors) && vectors.length === texts.length, '向量数量不一致');
      return vectors.map((row) => {
        ensure(
          Array.isArray(row) && row.length === 1024 && row.every(Number.isFinite),
          '向量维度或数值错误',
        );
        return Float32Array.from(row);
      });
    },
  };
}

export function embed(db: DatabaseSync, engine = encoder(), id?: string) {
  const pending = db.prepare(
    "SELECT p.item,p.n,p.text FROM parts p JOIN items i ON i.id=p.item LEFT JOIN vectors v ON v.item=p.item AND v.n=p.n AND v.model=? WHERE i.status IN ('source','approved') AND v.item IS NULL AND (? IS NULL OR p.item=?) AND (p.item,p.n)>(?,?) ORDER BY p.item,p.n LIMIT 128",
  );
  const insert = db.prepare(
    "INSERT OR IGNORE INTO vectors SELECT ?,?,?,? WHERE EXISTS (SELECT 1 FROM items WHERE id=? AND status IN ('source','approved'))",
  );
  let indexed = 0,
    examined = 0;
  let afterItem = '',
    afterN = 0;
  // Commit one bounded batch at a time. A later failure can be resumed with embed.
  for (;;) {
    const batch = pending.all(engine.key, id ?? null, id ?? null, afterItem, afterN);
    if (!batch.length) break;
    examined += batch.length;
    const last = batch[batch.length - 1];
    afterItem = String(last.item);
    afterN = Number(last.n);
    const vs = engine.encode(
      batch.map((p) => String(p.text)),
      false,
    );
    ensure(vs.length === batch.length, '向量数量不一致，未写入本批数据');
    tx(db, () =>
      batch.forEach(({ item, n }, i) => {
        indexed += Number(
          insert.run(
            item,
            n,
            engine.key,
            Buffer.from(vs[i].buffer, vs[i].byteOffset, vs[i].byteLength),
            item,
          ).changes,
        );
      }),
    );
  }
  return { model: engine.key, indexed, examined };
}

function dot(bytes: Uint8Array, query: Float32Array) {
  if (bytes.byteLength !== query.byteLength) return -1;
  const vec = new Float32Array(Uint8Array.from(bytes).buffer);
  let score = 0;
  for (let i = 0; i < vec.length; i++) score += vec[i] * query[i];
  return score;
}
export type Filters = {
  // The CLI and workbench include ordinary originals. Internal formal-only
  // readers must opt in so a saved approval filter never silently widens.
  originals?: boolean;
  directory?: string;
  role?: string;
  claim?: string;
  topic?: string;
  tag?: string;
  literal?: boolean;
  semantic?: boolean;
  limit?: number;
  budget?: number;
  id?: string;
  // The dual-layer reader may abstain. Keep legacy exploratory search unchanged.
  requireSignal?: boolean;
};
export function hasSignal(coverage: number, similarity = 0) {
  return coverage >= 0.25 || similarity >= 0.6;
}
export function search(db: DatabaseSync, raw: string, opts: Filters = {}, getEncoder = encoder) {
  const query = validText(raw, opts.literal ? 420 : 350, '检索词');
  const limit = opts.limit ?? 5;
  const budget = opts.budget ?? limit * 420;
  ensure(Number.isSafeInteger(budget) && budget >= 420 && budget <= 21000, '原文预算为 420 到 21000 字符');
  ensure(Number.isSafeInteger(limit) && limit >= 1 && limit <= 50, 'limit 需为 1 到 50');
  ensure(!(opts.literal && opts.semantic), '精确字面检索不可与语义检索同时使用');
  const filters = [
    opts.originals ? "i.status IN ('pending','source','approved')" : "i.status IN ('source','approved')",
  ];
  const values: string[] = [];
  // During an ordinary search an old automatically captured page must
  // not outrank its current version. Citation lookups keep their exact ID.
  if (!opts.id && !historyRequested(query)) {
    const older = [...webVersions(db).versions].filter(([, v]) => v.superseded).map(([id]) => id);
    if (older.length) {
      filters.push('p.item NOT IN (SELECT value FROM json_each(?))');
      values.push(JSON.stringify(older));
    }
  }
  if (opts.id) {
    filters.push('p.item=?');
    values.push(opts.id);
  }
  if (opts.role) {
    ensure(
      roles.some((r) => r === opts.role),
      '未知的发言人类型',
    );
    filters.push('p.role=?');
    values.push(opts.role);
  }
  const claim = claimKind(opts.claim);
  if (opts.claim) {
    ensure(claim, '未知摘录类型，可用 ' + kinds.join('、'));
    filters.push(
      "i.status='approved' AND EXISTS(SELECT 1 FROM json_each((SELECT data FROM drafts WHERE item=i.id ORDER BY revision DESC LIMIT 1),'$.claims') WHERE json_extract(value,'$.part')=p.n AND json_extract(value,'$.kind')=?)",
    );
    values.push(claim);
  }
  if (opts.topic) {
    const filed =
      "EXISTS (SELECT 1 FROM topics t WHERE t.item=p.item AND (t.path=? OR instr(t.path,?||'/')=1))";
    // Use the same directory as the shelf. Never return unapproved draft text.
    const intake =
      "i.status='source' AND EXISTS (SELECT 1 FROM json_each((SELECT data FROM drafts WHERE item=i.id AND revision=1),'$.topics') WHERE value=? OR instr(value,?||'/')=1)";
    const proposed =
      "i.status='pending' AND EXISTS (SELECT 1 FROM json_each((SELECT data FROM drafts WHERE item=i.id ORDER BY revision DESC LIMIT 1),'$.topics') WHERE value=? OR instr(value,?||'/')=1)";
    filters.push('(' + [filed, intake, ...(opts.originals ? [proposed] : [])].join(' OR ') + ')');
    values.push(opts.topic, opts.topic);
    values.push(opts.topic, opts.topic);
    if (opts.originals) values.push(opts.topic, opts.topic);
  }
  if (opts.tag) {
    filters.push(
      "i.status='approved' AND EXISTS(SELECT 1 FROM json_each((SELECT data FROM drafts WHERE item=i.id ORDER BY revision DESC LIMIT 1),'$.tags') WHERE value=? COLLATE NOCASE)",
    );
    values.push(opts.tag);
  }
  const where = filters.join(' AND ');
  const keys = [...new Set(searchable(query))].slice(0, 80);
  const hits = new Map<
    string,
    {
      item: string;
      n: number;
      via: string[];
      coverage: number;
      bm25: number;
      similarity?: number;
    }
  >();
  function candidate(item: string, n: number, via: string) {
    const ref = item + '#' + n;
    const hit = hits.get(ref) ?? { item, n, via: [] as string[], coverage: 0, bm25: 0 };
    hit.via.push(via);
    hits.set(ref, hit);
    return hit;
  }
  const base = ' FROM parts p JOIN items i ON i.id=p.item ';
  const code = !opts.literal && codeFilter(query);
  // A long natural-language question may have very low FTS coverage despite
  // naming the exact record. Apply the same source filters before ranking it.
  if (code) {
    const byCode = db.prepare(
      'SELECT p.item,p.n,p.text' +
        base +
        'WHERE ' +
        where +
        ' AND instr(lower(p.text),?)>0 ORDER BY i.created DESC,p.item,p.n',
    );
    for (const ref of recordCodes(query).slice(0, 8)) {
      let count = 0;
      for (const row of byCode.iterate(...values, ref)) {
        if (!recordCodes(String(row.text)).includes(ref)) continue;
        candidate(String(row.item), Number(row.n), 'literal');
        if (++count >= 160) break;
      }
    }
  }
  const direct =
    'SELECT p.item,p.n ' +
    base +
    'WHERE ' +
    where +
    ' AND instr(lower(p.text),lower(?))>0 ORDER BY i.created DESC,p.item,p.n LIMIT 160';
  if (!code)
    for (const row of db.prepare(direct).all(...values, query)) {
      candidate(String(row.item), Number(row.n), 'literal');
    }
  if (!opts.literal && keys.length) {
    // FTS is a candidate generator. Repeated title words are not evidence about a passage.
    const match = 'text : (' + keys.map((w) => '"' + w.replaceAll('"', '""') + '"').join(' OR ') + ')';
    const sql =
      'SELECT p.item,p.n,idx.text AS terms, bm25(idx,0,0,0,1) AS score FROM idx JOIN parts p ON p.item=idx.item AND p.n=idx.n JOIN items i ON i.id=p.item WHERE idx MATCH ? AND ' +
      where +
      ' ORDER BY score,i.created DESC,p.item,p.n LIMIT 160';
    for (const row of db.prepare(sql).all(match, ...values)) {
      const hit = candidate(String(row.item), Number(row.n), 'fts');
      hit.bm25 = -Number(row.score);
      const terms = new Set(String(row.terms).split(' '));
      hit.coverage = keys.filter((k) => terms.has(k)).length / keys.length;
    }
    // Older vaults indexed text only on approval. Support them on a read-only
    // connection too, without requiring an approval or migration.
    if (opts.originals && !code) {
      const missing = db.prepare(
        'SELECT p.item,p.n,p.text' +
          base +
          'WHERE ' +
          where +
          " AND i.status='pending' AND p.item NOT IN (SELECT item FROM idx WHERE n=1)",
      );
      // Bound candidate memory just like the FTS query. Compare every
      // unindexed passage so a late exact match still wins.
      const best: { item: string; n: number; coverage: number }[] = [];
      for (const row of missing.iterate(...values)) {
        const terms = new Set(searchable(String(row.text)));
        const coverage = keys.filter((k) => terms.has(k)).length / keys.length;
        if (!coverage || (best.length === 160 && best[159].coverage >= coverage)) continue;
        best.push({ item: String(row.item), n: Number(row.n), coverage });
        if (best.length >= 160) {
          best.sort((a, b) => b.coverage - a.coverage);
          best.length = 160;
        }
      }
      for (const { item, n, coverage } of best) {
        const hit = candidate(item, n, 'lexical');
        hit.coverage = hit.bm25 = coverage;
      }
    }
  }
  let semantic: string | undefined;
  let mode: 'grep' | 'lexical' | 'hybrid' = opts.literal ? 'grep' : 'lexical';
  if (!opts.literal && opts.semantic !== false) {
    try {
      const e = getEncoder();
      const count = Number(db.prepare('SELECT count(*) c' + base + 'WHERE ' + where).get(...values)?.c);
      const statement = db.prepare(
        'SELECT p.item,p.n,v.v' +
          base +
          'JOIN vectors v ON v.item=p.item AND v.n=p.n WHERE v.model=? AND ' +
          where,
      );
      // No index means no model load. Never run inference while holding a SQLite read lock.
      const available = !!db
        .prepare(
          'SELECT 1' +
            base +
            'JOIN vectors v ON v.item=p.item AND v.n=p.n WHERE v.model=? AND ' +
            where +
            ' LIMIT 1',
        )
        .get(e.key, ...values);
      let covered = 0;
      const useNavigation = !!(
        count &&
        opts.directory &&
        !opts.role &&
        !opts.claim &&
        e.key === vectorKey &&
        hasNavigation(db)
      );
      if (available || useNavigation) guardReading(db, Buffer.from(query));
      const queryVector = available || useNavigation ? e.encode([query], true)[0] : undefined;
      if (available && queryVector) {
        const rows: { item: string; n: number; sim: number }[] = [];
        for (const row of statement.iterate(e.key, ...values)) {
          const bytes = row.v as Uint8Array;
          if (bytes.byteLength !== queryVector.byteLength) continue;
          const sim = dot(bytes, queryVector);
          if (!Number.isFinite(sim)) continue;
          covered++;
          if (sim > 0) rows.push({ item: String(row.item), n: Number(row.n), sim });
        }
        // Score lexical candidates even if outside the nearest 60.
        for (const [i, row] of rows.sort((a, b) => b.sim - a.sim).entries()) {
          if (i >= 60 && !hits.has(row.item + '#' + row.n)) continue;
          candidate(row.item, row.n, 'bge').similarity = row.sim;
        }
        if (covered > 0) mode = 'hybrid';
      }
      if (useNavigation && queryVector) {
        const nav = navigation(db, opts.directory!);
        const eligible = new Set(
          db
            .prepare('SELECT DISTINCT p.item' + base + 'WHERE ' + where)
            .all(...values)
            .map((r) => r.item),
        );
        const docs = nav.docs.filter((d) => eligible.has(d.id));
        for (const h of route(nav, docs, queryVector, true)) {
          const hit = candidate(h.id, h.part, h.via);
          hit.similarity = Math.max(hit.similarity ?? 0, h.similarity);
        }
        mode = 'hybrid';
      }
      semantic = useNavigation
        ? tr('使用当前范围的摘要与 Wiki 导航，命中后回查原段。')
        : count === 0
          ? tr('当前范围没有已收录的原文。')
          : covered +
            '/' +
            count +
            tr(' 段有当前向量') +
            (covered < count ? tr('，运行 ./library embed --passages 可补齐原段') : '');
    } catch (error) {
      semantic = tr('语义检索不可用，已使用全文检索。') + errorMessage((error as Error).message);
    }
  }
  // Exact quotations take priority. A single overlapping term should not swamp a strong bilingual match.
  const score = (hit: { similarity?: number; coverage: number; via: string[] }) =>
    (hit.via.includes('literal') ? 2 : 0) +
    (mode === 'hybrid' ? 0.8 * (hit.similarity ?? 0) + 0.2 * hit.coverage : 0);
  const ranked = [...hits.values()].sort((a, b) => score(b) - score(a) || b.bm25 - a.bm25);
  const get = db.prepare(
    'SELECT i.title,i.sha,i.kind,i.url,i.status,p.role,p.text,p.location,p.time' +
      base +
      'WHERE ' +
      where +
      ' AND i.id=? AND p.n=?',
  );
  const evidence = new Set<string>();
  const matches = [];
  let characters = 0,
    overBudget = false;
  for (const hit of ranked) {
    if (opts.requireSignal && !hit.via.includes('literal') && !hasSignal(hit.coverage, hit.similarity))
      continue;
    const row = get.get(...values, hit.item, hit.n) as
      | {
          title: string;
          status: string;
          sha: string;
          kind: string;
          url: string;
          role: string;
          text: string;
          location: string;
          time: string | null;
        }
      | undefined;
    if (!row) continue;
    if (code && !code(row.text) && (opts.requireSignal || !hit.via.includes('bge'))) continue;
    const citations = opts.claim
      ? draft(db, hit.item).content.claims.filter((c) => c.part === hit.n && c.kind === claim)
      : undefined;
    if (opts.claim && !citations?.length) continue;
    const key = row.sha + '#' + hit.n;
    if (evidence.has(key)) continue;
    if (characters + row.text.length > budget) {
      overBudget = true;
      continue;
    }
    characters += row.text.length;
    evidence.add(key);
    matches.push({
      id: hit.item,
      part: hit.n,
      via: hit.via,
      reference: hit.item + '#' + hit.n,
      similarity: hit.similarity === undefined ? undefined : Number(hit.similarity.toFixed(4)),
      citations,
      ...(row.kind === 'web' ? provenance(origin(db, hit.item)) : {}),
      ...row,
      location: sourceLocation(row.location),
    });
    if (matches.length >= limit) break;
  }
  return { query, mode, semantic, characters, matches, ...(overBudget ? { overBudget } : {}) };
}
