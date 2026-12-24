import { tr } from './locale.ts';
// One CLI envelope per intent or source. An intent is never a searchable document.
// Network access, verification and choice of sources stay with the collecting Agent.
import type { DatabaseSync } from 'node:sqlite';
import { cliText } from './twitter.ts';
import { link as xLink } from './x.ts';
import { digest, topicLabels } from './knowledge.ts';
import { fields, textInput } from './intake.ts';
import { ensure, validText } from './parse.ts';
import { preview, prepareInput, saveInput, tx, getItem, writeEvent, type Input } from './storage.ts';
import { guardReading } from './personal.ts';
import { projectRows } from './projects.ts';

type Request = { requestId: string; ask: string; url?: string; topics: string[]; project?: string };
const idOf = (v: unknown) => {
  ensure(typeof v === 'string' && /^[0-9a-f]{20}$/.test(v), '编号格式有误');
  return v;
};
function requestDetails(db: DatabaseSync, key: unknown) {
  const row = db
    .prepare("SELECT data FROM events WHERE action='intake-request' AND json_extract(data,'$.requestId')=?")
    .get(idOf(key));
  ensure(row, '找不到这条采集要求');
  return JSON.parse(String(row.data)) as Request;
}
export function requests(db: DatabaseSync, key?: string) {
  if (key !== undefined) requestDetails(db, key);
  const tasks = new Map<
    string,
    Request & {
      created: string;
      delivered: boolean;
      hasLinks: boolean;
      sources: { id: string; title: string; status: string; url: string }[];
    }
  >();
  for (const r of db
    .prepare(
      `SELECT e.time,e.action,e.data,i.id,i.status,i.url,i.title FROM events e LEFT JOIN items i ON i.id=e.item
      WHERE e.action IN ('intake-request','intake-link','intake-deliver') ORDER BY e.seq`,
    )
    .all()) {
    const data = JSON.parse(String(r.data));
    if (key && data.requestId !== key) continue;
    if (r.action === 'intake-request')
      tasks.set(data.requestId, {
        ...data,
        ...(data.automatic ? { ask: tr(data.ask) } : {}),
        created: String(r.time),
        delivered: false,
        hasLinks: false,
        sources: [],
      });
    const t = tasks.get(data.requestId);
    if (!t) continue;
    if (r.action === 'intake-link' && r.id) {
      t.hasLinks = true;
      if (['approved', 'source', 'pending'].includes(String(r.status)))
        t.sources.push({
          id: String(r.id),
          title: String(r.title),
          status: String(r.status),
          url: String(r.url),
        });
      t.delivered = false;
    }
    if (r.action === 'intake-deliver') t.delivered = true;
  }
  return Array.from(tasks.values())
    .reverse()
    .map(({ delivered, hasLinks, ...t }) => ({
      ...t,
      status: !hasLinks
        ? 'queued'
        : !t.sources.length
          ? 'reviewed'
          : !delivered
            ? 'collecting'
            : t.sources.some((d) => d.status === 'pending')
              ? 'in_review'
              : 'reviewed',
    }));
}
export function queueRequest(db: DatabaseSync, input: unknown, project?: string) {
  const data = fields(input, ['ask', 'url', 'topics']);
  let url: string | undefined;
  if (data.url !== undefined) {
    const raw = validText(data.url, 2048, '网址');
    ensure(URL.canParse(raw), '请提供完整的来源地址');
    const u = new URL(raw);
    ensure(
      ['https:', 'http:'].includes(u.protocol) && !u.username && !u.password,
      '仅接受不带凭据的 HTTP(S) 网址',
    );
    if (
      /^(?:(?:www|mobile)\.)?(?:x|twitter)\.com$/.test(u.hostname) &&
      /^\/(?:[a-z0-9_]{1,15}\/(?:status|article)|i\/web\/status)\/\d+\/?$/i.test(u.pathname)
    ) {
      u.hash = '';
      u.search = '';
      u.pathname = u.pathname.replace(/\/$/, '');
      if (!u.port && u.protocol === 'https:') u.hostname = 'x.com';
    }
    url = u.href;
  }
  const ask =
    data.ask === undefined && url
      ? /^https:\/\/x\.com\/[a-z0-9_]{1,15}\/article\/\d+$/i.test(url)
        ? '核对这篇 X 长文对应的作者和原帖链接，取得完整正文后提交待审。'
        : '查阅该网页并整理有出处的原文资料'
      : validText(data.ask, 3000, '采集要求');
  const topics = topicLabels(data.topics ?? []);
  // Use the stable request template in the digest, even if the same URL is
  // queued from a different interface. Never translate a user's own request.
  const automatic = data.ask === undefined && !!url;
  const requestId = digest(
    'intake-request\n' + JSON.stringify([ask, url, topics, ...(project ? [project] : [])]),
  ).slice(0, 20);
  return tx(db, () => {
    guardReading(db, Buffer.from(ask));
    const prior = requests(db).find((r) => r.requestId === requestId);
    if (!prior)
      writeEvent(db, null, 'intake-request', {
        requestId,
        ask,
        url,
        topics,
        project,
        ...(automatic ? { automatic } : {}),
      });
    return {
      type: 'request',
      ...(prior ?? {
        requestId,
        ask: automatic ? tr(ask) : ask,
        url,
        topics,
        ...(project ? { project } : {}),
        status: 'queued',
        sources: [],
      }),
      duplicate: !!prior,
      next: tr(
        '由 Agent 查找并核对原始来源，逐份提交正文或选摘并附上 requestId。只登记要求，不会自动联网。',
      ),
    };
  });
}
function link(db: DatabaseSync, requestId: string, id: string) {
  const task = requests(db, requestId)[0];
  const source = getItem(db, id);
  if (task.project)
    ensure(
      db.prepare(`SELECT 1 FROM (${projectRows}) WHERE project=? AND item=?`).get(task.project, id),
      '请交付该项目内的原文',
    );
  ensure(['approved', 'source', 'pending'].includes(source.status), '资料当前已放弃或撤回');
  if (task.sources.some((r) => r.id === id)) return false;
  writeEvent(db, id, 'intake-link', { requestId });
  return true;
}
export function findX(db: DatabaseSync, url: string, note = '', project?: string) {
  const target = xLink(url);
  const row = db
    .prepare(
      `SELECT i.id FROM events e JOIN items i ON i.id=e.item LEFT JOIN (${projectRows}) p ON p.item=i.id
    WHERE e.action='download' AND json_extract(e.data,'$.statusId')=? AND (?='' OR i.note=?)
    AND p.project IS ?
    ORDER BY i.note='' DESC,e.seq DESC LIMIT 1`,
    )
    .get(target.id, note.trim(), note.trim(), project ?? null);
  if (!row) return null;
  const item = preview(db, String(row.id));
  ensure(
    !target.handle || item.source?.handle.toLowerCase() === target.handle.toLowerCase(),
    '已有帖号的作者和链接不一致',
  );
  return { ...item, duplicate: true };
}

export async function captureSource(db: DatabaseSync, input: Input, requestId?: unknown) {
  const task = requestId === undefined ? undefined : requestDetails(db, requestId);
  // CLI file and X deliveries inherit the exact project of their collection
  // request. The display filename alone must not overwrite a different request.
  if (task?.project && !input.linked)
    input = {
      ...input,
      linked: { project: task.project, path: 'imports/' + task.requestId + '/' + input.name },
    };
  if (task) ensure(task.project === input.linked?.project, '资料与采集要求的项目不一致');
  if (!input.topics?.length && task) input = { ...input, topics: task.topics };
  const prepared = await prepareInput(input);
  ensure(
    !(
      prepared.parsed.parts.length === 1 && /^https?:\/\/\S+$/iu.test(prepared.parsed.parts[0].text.trim())
    ),
    '网址没有正文，请作为采集要求提交',
  );
  return saveInput(db, prepared, task ? (id) => link(db, task.requestId, id) : undefined);
}

export async function agentSource(db: DatabaseSync, input: Input, key?: unknown) {
  const task = key === undefined ? undefined : requestDetails(db, key);
  if (!input.topics?.length && task) input = { ...input, topics: task.topics };
  const old =
    !input.linked && input.url && input.name.endsWith('.xtext.json')
      ? findX(db, input.url, input.note, task?.project)
      : null;
  if (old) {
    if (task) tx(db, () => link(db, task.requestId, old.id));
    return {
      type: 'source',
      requestId: task?.requestId,
      id: old.id,
      title: old.title,
      duplicate: true,
      status: old.status,
      revision: old.revision,
      parts: old.parts,
    };
  }
  const saved = await captureSource(db, input, key);
  return {
    type: 'source',
    id: saved.id,
    title: saved.title,
    kind: saved.kind,
    url: saved.url || undefined,
    revision: saved.revision,
    status: saved.status,
    reviewState: saved.reviewState,
    duplicate: saved.duplicate,
    parts: saved.parts,
    topics: saved.content.topics,
    requestId: task?.requestId,
    ...(saved.status === 'pending'
      ? { token: saved.token, next: tr('原文已入库。需要整理时再用 propose 提交草稿，结论须由本人审核。') }
      : {}),
  };
}
export async function agentInput(db: DatabaseSync, input: unknown, linked?: Input['linked']) {
  const v = fields(input, [
    'ask',
    'url',
    'topics',
    'requestId',
    'sourceId',
    'action',
    'title',
    'note',
    'text',
    'kind',
    'name',
    'base64',
    'clip',
    'twitter',
  ]);
  if (v.twitter !== undefined) {
    fields(v, ['twitter', 'url', 'topics', 'note', 'requestId']);
    const original = validText(v.url, 2048, 'X 原帖链接');
    const raw = cliText(v.twitter, xLink(original));
    return agentSource(
      db,
      {
        name: raw.id + '.xtext.json',
        bytes: Buffer.from(JSON.stringify(raw)),
        kind: 'web',
        linked,
        url: 'https://x.com/' + raw.handle + '/status/' + raw.id,
        topics: topicLabels(v.topics ?? []),
        note: v.note === undefined ? undefined : validText(v.note, 3000, '说明'),
      },
      v.requestId,
    );
  }
  if (v.action !== undefined || v.sourceId !== undefined) {
    fields(v, ['action', 'requestId', 'sourceId']);
    const requestId = idOf(v.requestId);
    return tx(db, () => {
      if (v.action === 'deliver') {
        ensure(v.sourceId === undefined, '交付操作不能混入来源');
        const task = requests(db, requestId)[0];
        ensure(task.sources.length, '先提交至少一份可查阅的原始资料');
        if (task.status === 'collecting') writeEvent(db, null, 'intake-deliver', { requestId });
        return requests(db, requestId)[0];
      }
      ensure(v.action === undefined, '不支持该操作');
      const sourceId = idOf(v.sourceId);
      return { requestId, sourceId, linked: link(db, requestId, sourceId) };
    });
  }
  if (
    v.ask !== undefined ||
    (v.url !== undefined && v.text === undefined && v.base64 === undefined && v.clip === undefined)
  )
    return queueRequest(db, v);
  const { requestId, clip, ...data } = v;
  if (clip !== undefined) {
    fields(v, ['requestId', 'clip', 'topics', 'note']);
    data.name = 'source.clip.json';
    data.kind = 'web';
    data.base64 = Buffer.from(JSON.stringify(clip)).toString('base64');
  }
  return agentSource(db, { ...textInput(data), linked }, requestId);
}
