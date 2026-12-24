import { tr } from './locale.ts';
// Studio writes only versioned proposals. The agent has no command to approve one.
import type { DatabaseSync } from 'node:sqlite';
import { digest } from './knowledge.ts';
import { ensure, validText } from './parse.ts';
import { fields } from './intake.ts';
import { tx, viewParts, provenance, writeEvent } from './storage.ts';
import { compile, scopeFor, hasStudies, type Sheet, type Guide } from './wiki.ts';

type Scope = ReturnType<typeof scopeFor>;
type Page = Sheet['pages'][string];
// The same passage can support several chapters. "Complete" refers to the
// local text, including cases where only excerpts were saved.
export function studyEvidence(scope: Scope, draft: NonNullable<Scope['draft']>, coverage: string) {
  const refs = draft.sections.flatMap((s) => s.refs);
  const excerpts = [...scope.docs.values()].filter((d) => d.clipping || d.video).length;
  const parts = new Set(refs.map((r) => r.id + '#' + r.part)).size;
  const unlinked = draft.guide?.applications.filter((a) => !a.sections?.length).length;
  const extent =
    coverage === 'complete'
      ? tr('覆盖库内已解析文字')
      : coverage === 'selected'
        ? tr('只用部分片段')
        : tr('旧稿，取材范围待核实');
  return {
    quotes: refs.length,
    scope: [
      scope.docs.size + tr(' 份原件'),
      excerpts && excerpts + tr(' 份为选摘'),
      parts + tr(' 处不同片段'),
      extent,
      unlinked && unlinked + tr(' 项推演未关联章节'),
    ]
      .filter(Boolean)
      .join(' · '),
  };
}
export type StudyInput = {
  intro: string;
  sections: { heading: string; body: string; refs: string[] }[];
  guide?: Guide | null;
};
export function studyPacket(db: DatabaseSync, dir: string, path: string, full = false) {
  const context = scopeFor(db, dir, path);
  return packet(db, context, full);
}
function packet(db: DatabaseSync, scope: Scope, full: boolean) {
  const { info, docs } = scope;
  ensure(docs.size <= 144, '这个主题超出了单篇可引用的范围，请选择更具体的子主题');
  const sources = [...docs.values()].sort((a, b) => a.id.localeCompare(b.id));
  const budget = full ? 150000 : 30000;
  // Short sources use their full text. Share the rest among the longer documents.
  const costs = db.prepare('SELECT sum(length(text)) AS chars FROM parts WHERE item=?');
  const sizes = sources.map((d) => Number(costs.get(d.id)?.chars || 0));
  let left = budget;
  const shares = new Map<string, number>();
  const order = sizes.map((_, i) => i).sort((a, b) => sizes[a] - sizes[b]);
  for (const [pos, i] of order.entries()) {
    const grant = Math.min(sizes[i], Math.floor(left / (order.length - pos)));
    shares.set(sources[i].id, grant);
    left -= grant;
  }
  let chars = 0;
  const documents = sources.map((d, i) => {
    const allowance = shares.get(d.id)!;
    ensure(!full || allowance >= sizes[i], '全文超出预算，请拆成更小主题或选取原文片段。尚未调用 Agent。');
    const raw = viewParts(db, d.id);
    const ranked = new Set<number>();
    if (sizes[i] > allowance) {
      for (const c of d.citations) ranked.add(c.part);
      ranked.add(1);
      ranked.add(raw.length);
      for (const c of d.citations) {
        ranked.add(c.part - 1);
        ranked.add(c.part + 1);
      }
      for (const n of [4, 8, 16, 32])
        for (let k = 1; k < n; k += 2) ranked.add(Math.ceil((k * raw.length) / n));
    }
    for (const p of raw) ranked.add(p.n);
    let remaining = allowance;
    const parts = [];
    for (const n of ranked) {
      const p = raw[n - 1];
      if (!p) continue;
      const size = Array.from(p.text).length;
      if (size > remaining) continue;
      parts.push({ n: p.n, role: p.role, at: p.at, ...(p.time ? { time: p.time } : {}), text: p.text });
      remaining -= size;
      chars += size;
      if (!remaining) break;
    }
    ensure(parts.length, '有一份资料无法在当前预算内提供完整片段，请加 --full 或缩小主题');
    parts.sort((a, b) => a.n - b.n);
    return {
      key: 'S' + (i + 1),
      id: d.id,
      revision: d.revision,
      title: d.title,
      kind: d.kind,
      ...provenance(d),
      url: d.href || undefined,
      status: d.status,
      total: d.parts,
      parts,
    };
  });
  const coverage = documents.every((d) => d.parts.length === d.total)
    ? ('complete' as const)
    : ('selected' as const);
  const payload = { path: info.path, coverage, chars, documents };
  ensure(JSON.stringify(payload).length <= 430000, '片段元数据超出预算，请缩小主题');
  const token = digest(JSON.stringify([scope.token, full, payload]));
  return { token, info, ...payload };
}
export type StudyPacket = ReturnType<typeof studyPacket>;

const schema = `CREATE TABLE IF NOT EXISTS studies (
  path TEXT NOT NULL, revision INTEGER NOT NULL, created TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('draft','approved','withdrawn','replaced')),
  coverage TEXT NOT NULL, body TEXT NOT NULL,
  PRIMARY KEY(path,revision)
) STRICT`;
function save(db: DatabaseSync, scope: Scope, sheet: Sheet, coverage: string, state: 'draft' | 'approved') {
  const revision = scope.info.revision + 1;
  const path = scope.info.path;
  const now = new Date().toISOString();
  const bindings = Object.fromEntries(
    [...scope.docs.values()].flatMap((d) =>
      d.projectVersion === undefined ? [] : [[d.id, d.projectVersion]],
    ),
  );
  db.exec(schema);
  db.prepare('INSERT INTO studies(path,revision,created,state,coverage,body) VALUES(?,?,?,?,?,?)').run(
    path,
    revision,
    now,
    state,
    coverage,
    JSON.stringify(Object.keys(bindings).length ? { ...sheet, bindings } : sheet),
  );
  return { path, revision, status: state, reviewOnly: state !== 'approved' };
}
function writeAudit(db: DatabaseSync, path: string, revision: number, action: string, feedback?: string) {
  writeEvent(db, null, action, { path, revision, feedback });
}
function singlePage(path: string, page: Page, sources: Sheet['sources']): Sheet {
  const used: Sheet['sources'] = Object.create(null);
  for (const section of page.sections) for (const [key] of section.refs) used[key] = sources[key];
  return { pages: { [path]: page }, sources: used };
}

// The browser preview and the transactional write must accept the same
// references, coverage and teaching guide. Never trust a previous preview.
export function validateStudy(
  db: DatabaseSync,
  dir: string,
  path: string,
  token: string,
  input: unknown,
  full = false,
) {
  const scope = scopeFor(db, dir, path);
  const { documents, token: current, coverage } = packet(db, scope, full);
  ensure(current === token, '专题或资料版本已变化，请重新准备，原来的综合没有被覆盖');
  const data = fields(input, ['intro', 'sections', 'guide']);
  const sources: Sheet['sources'] = Object.create(null);
  const seen = new Set<string>();
  for (const d of documents) {
    sources[d.key] = [d.id, d.revision];
    for (const p of d.parts) seen.add(d.key + '#' + p.n);
  }
  ensure(
    Array.isArray(data.sections) && data.sections.length > 0 && data.sections.length <= 12,
    '专题需要 1 至 12 节有依据的解释',
  );
  const sections = data.sections.map((block): Page['sections'][number] => {
    const { heading, body, refs } = fields(block, ['heading', 'body', 'refs']);
    ensure(
      Array.isArray(refs) && refs.length >= 1 && refs.length <= 12 && refs.length === new Set(refs).size,
      '每节需要 1 至 12 条不同的原文依据',
    );
    return {
      heading: validText(heading, 140, '章节标题'),
      body: validText(body, 1400, '章节正文'),
      refs: refs.map((ref): [string, number] => {
        ensure(typeof ref === 'string' && seen.has(ref), '引用不在本次提供的原文中，请核对来源和片段号');
        const [key, n] = ref.split('#');
        return [key, Number(n)];
      }),
    };
  });
  const page: Page = {
    intro: validText(data.intro, 600, '专题导读'),
    sections,
    ...(data.guide != null ? { guide: data.guide as Guide } : {}),
  };
  const sheet = singlePage(path, page, sources);
  const missing = documents.filter((d) => !sheet.sources[d.key]).map((d) => d.key);
  ensure(
    !missing.length,
    '每份资料至少要有一处可定位的原文引用，请补足 ' +
      missing.slice(0, 10).join('、') +
      (missing.length > 10 ? ' 等 ' + missing.length + ' 份' : ''),
  );
  const checked = compile(db, sheet, path, scope.docs);
  ensure(checked, '无法核对本次引用，请重新准备专题');
  ensure(data.guide == null || checked.guide, '导读、应用或引用序号不完整，未覆盖原稿');
  return { scope, checked, sheet, coverage };
}

export function proposeStudy(
  db: DatabaseSync,
  dir: string,
  path: string,
  token: string,
  input: unknown,
  full = false,
) {
  return tx(db, () => {
    const { scope, checked, sheet, coverage } = validateStudy(db, dir, path, token, input, full);
    if (JSON.stringify(checked) === JSON.stringify(scope.draft) && coverage === scope.info.coverage)
      return { ...scope.info, unchanged: true };
    const result = save(db, scope, sheet, coverage, 'draft');
    writeAudit(db, path, result.revision, 'study-proposed');
    return {
      ...result,
      coverage,
      sourceCount: scope.docs.size,
      brief: checked.guide?.takeaway || checked.intro,
    };
  });
}

// This operation is reachable only from the local owner's interactive review.
export function decideStudy(
  db: DatabaseSync,
  dir: string,
  path: string,
  token: string,
  action: 'approve' | 'withdraw' | 'discard' | 'restore',
  published = false,
  feedback?: string,
) {
  return tx(db, () => {
    ensure(!published || action === 'withdraw', '已审版本只支持撤回');
    const scope = scopeFor(db, dir, path, published);
    const { info, draft, sheet } = scope;
    ensure(scope.token === token && sheet, '来源或专题已经变化，请重新审阅');
    if (action === 'restore' || action === 'discard') {
      if (action === 'restore') {
        ensure(
          info.status === 'withdrawn' && compile(db, sheet, path, scope.docs),
          '来源已变动，需要重新整理专题',
        );
      } else ensure(info.status === 'draft' && draft, '仅可放弃当前待审的综合草稿');
      // Keep the exact text and its pins. Do not touch a separately published edition.
      const result = save(
        db,
        scope,
        singlePage(path, sheet.pages[path], sheet.sources),
        info.coverage,
        'draft',
      );
      if (action === 'discard')
        db.prepare("UPDATE studies SET state='withdrawn' WHERE path=? AND revision=?").run(
          path,
          result.revision,
        );
      writeAudit(
        db,
        path,
        result.revision,
        action === 'discard' ? 'study-discarded' : 'study-restored',
        feedback,
      );
      return { path, revision: result.revision, status: action === 'discard' ? 'withdrawn' : 'draft' };
    }
    ensure(draft, '来源或专题已经变化，请重新审阅');
    ensure(action === 'approve' || action === 'withdraw', '审批动作无效');
    let revision = info.revision;
    if (action === 'approve') {
      // Approve this version of the synthesis only. compile() has already
      // checked all source versions and passages. No item decision is implied.
      ensure(info.status === 'draft', '请先核对当前专题草稿');
      if (hasStudies(db))
        db.prepare("UPDATE studies SET state='replaced' WHERE path=? AND state='approved'").run(path);
      if (revision) {
        db.prepare("UPDATE studies SET state='approved' WHERE path=? AND revision=? AND state='draft'").run(
          path,
          revision,
        );
      } else {
        revision = save(
          db,
          scope,
          singlePage(path, sheet.pages[path], sheet.sources),
          info.coverage,
          'approved',
        ).revision;
      }
    } else {
      ensure(info.status === 'approved' && revision > 0, '只有已审综合可以撤回');
      db.prepare(
        "UPDATE studies SET state='withdrawn' WHERE path=? AND revision=? AND state='approved'",
      ).run(path, revision);
    }
    writeAudit(db, path, revision, action === 'approve' ? 'study-approved' : 'study-withdrawn', feedback);
    return { path, revision, status: action === 'approve' ? 'approved' : 'withdrawn' };
  });
}
export function studyHistory(db: DatabaseSync, path: string) {
  return db
    .prepare(
      "SELECT time,action,json_extract(data,'$.revision') AS revision FROM events WHERE item IS NULL AND action LIKE 'study-%' AND json_extract(data,'$.path')=? ORDER BY seq DESC LIMIT 100",
    )
    .all(path);
}
