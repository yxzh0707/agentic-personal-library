import { tr } from './locale.ts';
// Archive only original sources. No report, prompt, task transcript or
// inferred preference is part of the collection or its searchable text.
import type { DatabaseSync } from 'node:sqlite';
import type { PageText } from './agent-model.ts';
import type { Evidence } from './evidence.ts';
import {
  canonical,
  supportedLead,
  type Lead,
  type Plan,
  type Round,
  type ResearchTask,
} from './research.ts';
import { guardReading } from './personal.ts';
import { digest, fold } from './knowledge.ts';
import { ensure } from './parse.ts';
import { projectRows, projectState, webVersions } from './projects.ts';
import { insertPrepared, prepareInput, tx, writeEvent } from './storage.ts';

type Role = ResearchTask['role'];
type Member = {
  id: string;
  role: Role;
  kind: 'page' | 'excerpt' | 'local';
  state: 'new' | 'existing' | 'updated';
  part?: number;
};
type Link = { title: string; url: string; role: Role; reason: string };
export type Batch = {
  id: string;
  at: string;
  topic: string;
  items: Member[];
  links: Link[];
};
type Options = {
  key: string;
  plan: Plan;
  rounds: Round[];
  pages: Map<string, PageText>;
  project?: string;
  day: string;
  local: { e: Evidence; role: Role }[];
  check: () => void;
};
type RecordInput = Awaited<ReturnType<typeof prepareInput>>;
type Candidate = {
  role: Role;
  lead: Lead;
  url: string;
  record?: RecordInput;
  page?: PageText;
  reason?: string;
};
const normal = (s: string) => fold(s).replace(/\s+/gu, ' ').trim();
const alive = (status: string) => ['source', 'approved', 'pending'].includes(status);
function safeURL(raw: string) {
  const key = canonical(raw);
  if (!key) return '';
  const u = new URL(raw);
  u.hash = '';
  for (const k of [...u.searchParams.keys()]) if (/^utm_/i.test(k)) u.searchParams.delete(k);
  if (
    !/^[\w.-]+\.[a-z]{2,}$/i.test(u.hostname) ||
    /\.(?:local|lan|invalid|internal|localhost|onion|home|arpa)$/i.test(u.hostname) ||
    [...u.searchParams.keys()].some((k) => /token|pass|signature|credential|secret|auth|key/i.test(k))
  )
    return '';
  return u.href;
}
async function candidate(o: Options, lead: Lead, role: Role): Promise<Candidate | undefined> {
  const url = safeURL(lead.url);
  if (!url) return;
  const base = { role, lead, url };
  if (lead.restricted) return { ...base, reason: tr('网页限制留存') };
  if (!supportedLead(lead))
    return {
      ...base,
      reason: !lead.opened ? tr('仅有检索结果') : !lead.author ? tr('缺署名') : tr('未核对原句'),
    };
  const linked = o.project
    ? { project: o.project, path: 'research/' + digest(canonical(url)).slice(0, 24) + '.md' }
    : undefined;
  const common = { url, kind: 'web' as const, topics: [o.plan.topic], linked };
  const found = o.pages.get(lead.url);
  // Only use the verifier's page if the selected quotation also appears
  // in its extracted body. Never read page text supplied by the planner.
  if (
    found &&
    lead.verified === 'page' &&
    url.startsWith('https://') &&
    found.body.length <= 512000 &&
    normal(found.body).includes(normal(lead.quote))
  ) {
    try {
      const record = await prepareInput({
        ...common,
        name: tr('网页正文.md'),
        title: found.title || lead.title || lead.label,
        bytes: Buffer.from(found.body),
      });
      if (record.parsed.parts.length) return { ...base, page: found, record };
    } catch {
      /* Keep the smaller, verified excerpt when parsing fails. */
    }
  }
  try {
    const clip = {
      title: lead.title || lead.label,
      label: lead.label || undefined,
      author: lead.author,
      url,
      accessed: o.day,
      excerpts: [lead.quote],
    };
    return {
      ...base,
      record: await prepareInput({
        ...common,
        name: '调研选摘.clip.json',
        bytes: Buffer.from(JSON.stringify(clip)),
      }),
    };
  } catch {
    return { ...base, reason: '选摘格式无法核对' };
  }
}

export async function archiveResearch(db: DatabaseSync, o: Options) {
  const { key, plan, rounds, project } = o;
  ensure(plan.archive === true, '本次调研未开启原文收录');
  const items: Member[] = [],
    links: Link[] = [];
  const batch: Batch = {
    id: digest('reading/' + key).slice(0, 20),
    topic: plan.topic,
    at: new Date().toISOString(),
    items,
    links,
  };
  const material: Candidate[] = [];
  const seen = new Set<string>();
  for (const round of rounds) {
    const role = plan.tasks?.[(round.task ?? 1) - 1]?.role ?? 'verify';
    for (const lead of round.leads) {
      const entry = await candidate(o, lead, role);
      if (!entry) continue;
      const address = canonical(entry.url);
      if (seen.has(address)) continue;
      if (entry.record) seen.add(address);
      material.push(entry);
    }
  }
  const previous = db.prepare(`SELECT i.id,i.sha,i.status,i.filename,i.url,p.path FROM items i
      LEFT JOIN (${projectRows}) p ON p.item=i.id WHERE i.url<>'' AND i.kind='web' AND p.project IS ?
      ORDER BY i.created DESC,i.rowid DESC`);
  const parts = db.prepare('SELECT text FROM parts WHERE item=? ORDER BY n');
  const active = db.prepare('SELECT status,url FROM items WHERE id=?');
  const contains = (id: string, quote: string) => {
    const q = normal(quote);
    for (const p of parts.iterate(id)) if (normal(String(p.text)).includes(q)) return true;
    return false;
  };
  const add = (m: Member) => {
    if (!items.some((i) => i.id === m.id)) items.push(m);
  };
  const result = tx(db, () => {
    o.check();
    // Batch identity is local and distinct from the assistant session.
    const prior = db
      .prepare("SELECT data FROM events WHERE action='reading-batch' AND json_extract(data,'$.id')=?")
      .get(batch.id);
    if (prior) return JSON.parse(String(prior.data)) as Batch;
    const { heads, versions } = webVersions(db);
    const projectHeads = project ? projectState(db, project).heads : undefined;
    const rows = new Map<string, ReturnType<typeof previous.all>>();
    for (const row of previous.iterate(project ?? null)) {
      const key = canonical(String(row.url));
      if (!seen.has(key)) continue;
      if (!rows.has(key)) rows.set(key, []);
      rows.get(key)!.push(row);
    }
    for (const { lead, role, url, record, page, reason } of material) {
      const link = (why: string) => links.push({ title: lead.title || lead.label, url, role, reason: why });
      const address = canonical(url);
      if (!record) {
        if (!seen.has(address) && !links.some((l) => canonical(l.url) === address))
          link(reason || tr('仅有链接'));
        continue;
      }
      try {
        guardReading(db, Buffer.from(lead.quote));
        guardReading(db, record.input.bytes);
      } catch {
        continue;
      }
      const prior = rows.get(address) ?? [];
      const head = record.linked ? projectHeads?.get(record.linked.path) : heads.get(address);
      const current = prior.find((r) => r.id === head?.id) ?? prior[0];
      if (head?.id === null || (current && !alive(String(current.status)))) {
        link('原件已移出资料库');
        continue;
      }
      const matched = prior.find(
        (r) =>
          alive(String(r.status)) &&
          (!r.path || projectHeads?.get(String(r.path))?.id === r.id || r.path === record.linked?.path) &&
          (r.sha === record.sha ||
            (!page &&
              !versions.get(String(r.id))?.superseded &&
              (!r.path || projectHeads?.get(String(r.path))?.id === r.id) &&
              contains(String(r.id), lead.quote))),
      );
      // A new excerpt alone is insufficient evidence to replace an entire page.
      if (!page && !matched && current && !String(current.filename).endsWith('.clip.json')) {
        link(tr('新选摘与已有正文不符，待核对'));
        continue;
      }
      const id = matched ? String(matched.id) : record.id;
      const existing = active.get(id);
      if (existing && !alive(String(existing.status))) {
        link('原件已移出资料库');
        continue;
      }
      let kind: Member['kind'] = page ? 'page' : 'excerpt';
      if (matched) kind = String(matched.filename).endsWith('.clip.json') ? 'excerpt' : 'page';
      // An unchanged known source stays in its original folder. The new
      // collection links to its ID without changing its draft or review.
      if (!matched || matched.id === record.id) {
        const saved = insertPrepared(db, record);
        if (!saved.duplicate && page)
          writeEvent(db, id, 'web-page', {
            author: page.author || lead.author,
            accessed: o.day,
            published: page.published,
          });
      }
      const reverted =
        page &&
        existing &&
        head &&
        head.id !== id &&
        (project ? matched?.path === record.linked?.path : versions.has(id));
      const state = reverted ? 'updated' : existing ? 'existing' : prior.length ? 'updated' : 'new';
      if (!project && (!existing || reverted)) writeEvent(db, id, 'research-current', { url: address });
      if (project && reverted && matched?.id !== record.id)
        writeEvent(db, id, 'project-current', record.linked);
      add({ id, kind, role, state });
    }
    for (const { e, role } of o.local) {
      if (e.kind === 'source' && e.latestSaved !== false && alive(String(active.get(e.id)?.status))) {
        add({ id: e.id, kind: 'local', role, state: 'existing', part: e.part });
      }
    }
    const order: Role[] = ['foundation', 'case', 'compare', 'counter', 'verify'];
    items.sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role));
    if (items.length || links.length) writeEvent(db, null, 'reading-batch', batch, batch.at);
    return batch;
  });
  const saved = new Map(
    result.items
      .filter((i) => i.kind !== 'local')
      .map((i) => [canonical(String(active.get(i.id)?.url)), i.id]),
  );
  for (const round of rounds)
    for (const lead of round.leads) {
      const id = saved.get(canonical(lead.url));
      if (id && !lead.restricted && supportedLead(lead)) lead.saved = id;
    }
  return result;
}

// Reading order is metadata. Resolve active IDs again on every read so
// trash, withdrawal and restoration apply to old collections as well.
export function readingBatches(db: DatabaseSync) {
  const rows = db.prepare("SELECT data FROM events WHERE action='reading-batch' ORDER BY seq DESC").all();
  const active = new Set(
    db
      .prepare("SELECT id FROM items WHERE status IN ('pending','source','approved')")
      .all()
      .map((r) => String(r.id)),
  );
  return rows
    .map((row) => {
      const b = JSON.parse(String(row.data)) as Batch;
      return { ...b, items: b.items.filter((i) => active.has(i.id)) };
    })
    .filter((b) => b.items.length || b.links.length);
}
