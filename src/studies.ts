import { tr } from './locale.ts';
// Studio writes only versioned proposals. The agent has no command to approve one.
import type { DatabaseSync } from 'node:sqlite';
import { digest } from './knowledge.ts';
import { ensure, fields, validText, type Part } from './parse.ts';
import { readingStart, comparisonGroup } from './reading.ts';
import { measurementPairs } from './identifiers.ts';
import { templateCaution } from './clusters.ts';
import { snapshot } from './read-model.ts';
import { tx, viewParts, provenance, writeEvent } from './storage.ts';
import {
  compile,
  scopeFor,
  hasStudies,
  studyEdits,
  projectStudy,
  type Sheet,
  type Guide,
} from './study-index.ts';

type Scope = ReturnType<typeof scopeFor>;
type Page = Sheet['pages'][string];
// The same passage can support several chapters. "Complete" refers to the
// local text, including cases where only excerpts were saved.
export function studyEvidence(
  scope: Scope,
  draft: NonNullable<Scope['draft']>,
  coverage: string,
  sheet = scope.sheet,
) {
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
  const update = sheet?.update;
  const counts = update?.passages;
  return {
    quotes: refs.length,
    scope: [
      update && tr('新增 {0} 份，修订 {1} 份，移出 {2} 份', update.added, update.revised, update.removed),
      counts &&
        tr('换版变化 {0} 段，提供 {1} 段，引用 {2} 段', counts.added, counts.selected, counts.cited),
      sheet?.comparisons?.length && tr('有 {0} 组数值差异待核对', sheet.comparisons.length),
      update?.sections.length && tr('新证据见第 {0} 节', update.sections.map((s) => s.section).join(', ')),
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
function reviewDelta(
  scope: Scope,
  draft: NonNullable<Scope['draft']>,
  documents: StudyPacket['documents'],
) {
  const { changes, updates } = scope.info;
  if (!changes || !updates) return;
  const changed = new Set([...updates.added, ...updates.revised]);
  const sections = draft.sections.flatMap((s, i) => {
    const picks = s.refs.flatMap((r, j) => (changed.has(r.id) ? [j + 1] : []));
    return picks.length ? [{ section: i + 1, picks }] : [];
  });
  const refs = new Set(draft.sections.flatMap((s) => s.refs.map((r) => r.id + '#' + r.part)));
  const passages = { added: 0, selected: 0, cited: 0 };
  for (const d of documents) {
    if (!d.delta) continue;
    passages.added += d.delta.added;
    passages.selected += d.delta.selected.length;
    passages.cited += d.delta.selected.filter((n) => refs.has(d.id + '#' + n)).length;
  }
  return { ...(scope.info.fileChanges ?? changes), sections, ...(passages.added ? { passages } : {}) };
}
export type StudyInput = {
  intro: string;
  sections: { heading: string; body: string; refs: string[] }[];
  guide?: Guide | null;
};
function studyScope(db: DatabaseSync, dir: string, path: string, project?: string) {
  const scope = scopeFor(db, dir, path);
  if (project) ensure(projectStudy(db, scope, project), '专题含其他项目资料，请选择本项目独立的子主题');
  return scope;
}
export function studyPacket(db: DatabaseSync, dir: string, path: string, full = false, project?: string) {
  return snapshot(db, () => packet(db, studyScope(db, dir, path, project), full));
}

// Reference checks must not load every report in a growing project. Resolve
// membership in the ordinary, current topic before selecting any passages.
// This response is deliberately unusable as a study proposal.
export function studySources(db: DatabaseSync, dir: string, path: string, selection: string) {
  const ids = selection.split(',');
  ensure(
    ids.length <= 32 && new Set(ids).size === ids.length && ids.every((id) => /^[0-9a-f]{20}$/.test(id)),
    '请选择 1 至 32 个不同的原件编号，使用英文逗号分隔',
  );
  const scope = scopeFor(db, dir, path);
  const requested = new Set(ids);
  const docs = new Map([...scope.docs].filter(([id]) => requested.has(id)));
  const { documents, chars } = packet(db, { ...scope, docs }, true, true);
  return {
    path: scope.info.path,
    requested: ids.length,
    missing: ids.length - docs.size,
    chars,
    documents: documents.map(({ id, revision, title, status, total, parts }) => ({
      id,
      revision,
      title,
      status,
      total,
      parts,
    })),
  };
}
type Edits = ReturnType<typeof studyEdits>;
type SourceCost = { size: number; min: number; changed: number[] };
const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);

function updateExcerpts(db: DatabaseSync, scope: Scope, edits: Edits) {
  const excerpt = new Map<string, Part[]>();
  const start = readingStart(db);
  const select = db.prepare(
    "SELECT n,location AS at,role,time,text FROM parts WHERE item=? AND n IN (SELECT value FROM json_each(?)) AND role NOT IN ('system','tool') ORDER BY n",
  );
  for (const [id, pins] of scope.anchors) {
    const raw = select.all(id, JSON.stringify([...pins, start(id)])) as Part[];
    if (raw.length) excerpt.set(id, raw);
  }
  // For a local edit, keep the changed passages in context. An edition
  // with only deletions or a new ordering still needs a fresh reading.
  for (const [id, edit] of edits) {
    if (!edit.added.length || edit.summary.reordered) continue;
    const ns = new Set([start(id), ...edit.pins]);
    for (const n of edit.added) {
      ns.add(n - 1);
      ns.add(n);
      ns.add(n + 1);
    }
    excerpt.set(id, select.all(id, JSON.stringify([...ns])) as Part[]);
  }
  return excerpt;
}

function readingShares(cost: SourceCost[], budget: number) {
  // Reserve one whole passage per file before sharing space. A change is
  // preferable to a shorter neighbor whenever the batch can afford it.
  let shares = cost.map((c) => (c.changed.length ? Math.min(...c.changed) : c.min));
  if (sum(shares) > budget) shares = cost.map((c) => c.min);
  let left = budget - sum(shares);
  ensure(left >= 0, '有一份资料无法在当前预算内提供完整片段，请加 --full 或缩小主题');
  function distribute(changes: boolean) {
    const demand = cost.map((c, i) => (changes && c.changed.length ? sum(c.changed) : c.size) - shares[i]);
    const order = demand.map((_, i) => i).sort((a, b) => demand[a] - demand[b]);
    for (const [pos, i] of order.entries()) {
      const cap = shares[i] + Math.min(demand[i], Math.floor(left / (order.length - pos)));
      // Give spare characters from indivisible passages to the next file.
      const grant =
        changes && cost[i].changed.length
          ? cost[i].changed.reduce((used, size) => (used + size <= cap ? used + size : used), 0)
          : cap;
      if (grant > shares[i]) {
        left -= grant - shares[i];
        shares[i] = grant;
      }
    }
  }
  if (cost.some((c) => c.changed.length)) distribute(true);
  if (left) distribute(false);
  return shares;
}

function packet(db: DatabaseSync, scope: Scope, full: boolean, originalOnly = false) {
  const { info, docs } = scope;
  ensure(docs.size <= 144, '这个主题超出了单篇可引用的范围，请选择更具体的子主题');
  const sources = [...docs.values()].sort((a, b) => a.id.localeCompare(b.id));
  const budget = full ? 150000 : 30000;
  // Short sources use their full text. Share the rest among the longer documents.
  // For an update, revisit the actual lines previously cited plus an
  // opening passage for orientation. Never use the old summary as evidence.
  // Give the remaining budget to new and changed originals. Full still means
  // a fresh read, including unselected passages from the previous edition.
  const delta =
    !originalOnly && info.maintenance && info.changes
      ? {
          ...info.maintenance,
          changes: info.fileChanges ?? info.changes,
          fromRevision: info.revision,
        }
      : undefined;
  const edits: Edits = delta ? studyEdits(db, scope) : new Map();
  const excerpt = delta && !full ? updateExcerpts(db, scope, edits) : undefined;
  const costs = db.prepare(
    'SELECT sum(length(text)) AS chars, min(length(text)) AS shortest FROM parts WHERE item=?' +
      (originalOnly ? '' : " AND role NOT IN ('system','tool')"),
  );
  const cost = sources.map(({ id }): SourceCost => {
    const raw = excerpt?.get(id);
    if (!raw) {
      const row = costs.get(id)!;
      return { size: Number(row.chars), min: Number(row.shortest), changed: [] };
    }
    const added = new Set(edits.get(id)?.added);
    const sizes = raw.map((p) => Array.from(p.text).length);
    return {
      size: sum(sizes),
      min: Math.min(...sizes),
      changed: sizes.filter((_, i) => added.has(raw[i].n)),
    };
  });
  const shares = readingShares(cost, budget);
  let chars = 0;
  const documents = sources.map((d, i) => {
    const allowance = shares[i];
    ensure(
      !full || allowance >= cost[i].size,
      '全文超出预算，请拆成更小主题或选取原文片段。尚未调用 Agent。',
    );
    const picked = excerpt?.get(d.id);
    const raw = picked ?? viewParts(db, d.id);
    const byNumber = picked && new Map(picked.map((p) => [p.n, p]));
    const ranked = new Set<number>();
    const edit = edits.get(d.id);
    const pins = edit?.pins ?? scope.anchors.get(d.id);
    if (edit) {
      for (const n of edit.added) ranked.add(n);
      for (const n of edit.pins) ranked.add(n);
    }
    if (picked) {
      for (const p of picked) if (pins?.has(p.n)) ranked.add(p.n);
    } else if (cost[i].size > allowance) {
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
      const p = byNumber ? byNumber.get(n) : raw[n - 1];
      if (!p || (!originalOnly && (p.role === 'system' || p.role === 'tool'))) continue;
      const size = Array.from(p.text).length;
      if (size > remaining) continue;
      parts.push({ n: p.n, role: p.role, at: p.at, ...(p.time ? { time: p.time } : {}), text: p.text });
      remaining -= size;
      chars += size;
      if (!remaining) break;
    }
    ensure(parts.length, '有一份资料无法在当前预算内提供完整片段，请加 --full 或缩小主题');
    parts.sort((a, b) => a.n - b.n);
    const changed = new Set(edit?.added);
    const selected: number[] = [];
    if (edit) for (const p of parts) if (changed.delete(p.n)) selected.push(p.n);
    return {
      key: 'S' + (i + 1),
      id: d.id,
      revision: d.revision,
      title: d.title,
      kind: d.kind,
      ...(d.templateHint ? { templateHint: d.templateHint } : {}),
      ...provenance(d),
      url: d.href || undefined,
      status: d.status,
      ...(delta
        ? {
            change:
              !edit && info.updates?.added.includes(d.id)
                ? 'added'
                : edit || info.updates?.revised.includes(d.id)
                  ? 'revised'
                  : 'retained',
            previousPins: parts.filter((p) => pins?.has(p.n)).map((p) => p.n),
            ...(edit
              ? {
                  delta: {
                    added: edit.summary.added,
                    removed: edit.summary.removed,
                    reordered: edit.summary.reordered,
                    selected,
                    ...(changed.size ? { firstOmitted: changed.values().next().value } : {}),
                  },
                }
              : {}),
          }
        : {}),
      total: d.parts,
      parts,
    };
  });
  const coverage = documents.every((d) => d.parts.length === d.total)
    ? ('complete' as const)
    : ('selected' as const);
  const comparisons = originalOnly
    ? []
    : measurementPairs(
        documents.flatMap((d) => {
          const group = comparisonGroup(docs.get(d.id)!, info.path);
          if (!group) return [];
          return d.parts
            .filter((p) => p.role === 'author')
            .map((p) => ({
              id: d.id,
              group,
              text: p.text,
              ref: d.key + '#' + p.n,
            }));
        }),
      );
  const payload = {
    path: info.path,
    coverage,
    chars,
    documents,
    ...(delta ? { delta } : {}),
    ...(comparisons.length ? { comparisons } : {}),
  };
  ensure(JSON.stringify(payload).length <= 430000, '片段元数据超出预算，请缩小主题');
  const token = digest(JSON.stringify([scope.token, full, payload]));
  return { token, info, ...payload };
}
export type StudyPacket = ReturnType<typeof studyPacket>;

export function studyChecks(packet: StudyPacket, say = tr) {
  const edits = packet.documents.some((doc) => doc.delta)
    ? say(
        ' delta.selected 是已提供的本版变化段号。若少于 added，须说明未读全。firstOmitted 仅定位首个遗漏段，不能引用。removed 只计上版独有的段落，reordered 表示顺序变化。核对原话和适用条件，不能据此推断旧文、含义改变或实际执行。\n',
      )
    : '';
  return (
    edits +
    (packet.documents.some((d) => d.templateHint) ? say(templateCaution) + '\n' : '') +
    (packet.comparisons
      ? say(
          ' comparisons 列出相同表述中数值不同的两处原段。成对核对范围、时间和适用条件，引用双方。无法判定时保留差异，不自行选定数值。\n',
        )
      : '')
  );
}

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
  project?: string,
) {
  const scope = studyScope(db, dir, path, project);
  const { documents, token: current, coverage, comparisons } = packet(db, scope, full);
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
  sheet.update = reviewDelta(scope, checked, documents);
  const gaps = documents.flatMap(({ id, delta }) =>
    delta?.firstOmitted ? [{ id, part: delta.firstOmitted }] : [],
  );
  if (gaps.length) sheet.gaps = gaps;
  if (comparisons)
    sheet.comparisons = comparisons.map((pair) =>
      pair.map((ref) => {
        const [key, n] = ref.split('#');
        return { id: sources[key][0], part: Number(n) };
      }),
    );
  return { scope, checked, sheet, coverage };
}

export function proposeStudy(
  db: DatabaseSync,
  dir: string,
  path: string,
  token: string,
  input: unknown,
  full = false,
  project?: string,
) {
  return tx(db, () => {
    const { scope, checked, sheet, coverage } = validateStudy(db, dir, path, token, input, full, project);
    if (JSON.stringify(checked) === JSON.stringify(scope.draft) && coverage === scope.info.coverage)
      return { ...scope.info, unchanged: true };
    const result = save(db, scope, sheet, coverage, 'draft');
    writeAudit(db, path, result.revision, 'study-proposed');
    return {
      ...result,
      ...(sheet.update ? { update: sheet.update } : {}),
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
        {
          ...singlePage(path, sheet.pages[path], sheet.sources),
          update: sheet.update,
          comparisons: sheet.comparisons,
          gaps: sheet.gaps,
        },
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
