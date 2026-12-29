import { vaultStamp } from './read-model.ts';
import { tr } from './locale.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { IncomingMessage } from 'node:http';
import { randomBytes } from 'node:crypto';
import { connection } from './connection.ts';
import { link } from './x.ts';
import { reviewDesk, reviewHistory } from './review-desk.ts';
import { openVault } from './storage.ts';
import { queueRequest, requests } from './agent-input.ts';
import { inspectInput, submitInput, uploadLimit } from './intake.ts';
import { ensure, fields } from './parse.ts';
import { experiences, layeredSearch, proposeExperience } from './experience.ts';
import { assistant } from './assistant.ts';
import { experimentLimit } from './experiment-format.ts';
import { appendExperiments, previewExperiments } from './experiments.ts';
import { projectLinks } from './projects.ts';
import { runAgentTool, maxToolBytes } from './agent-actions.ts';
import { runLibraryTool } from './agent-tools.ts';
import { contractLimits } from './agent-protocol.ts';
import { navigationStatus } from './navigation.ts';
import { localVector, queryEncoder, requestIndexRefresh } from './query.ts';
import { readingDesk } from './reading-feed.ts';
import { bookmarks, bookmark } from './collection.ts';
import { adjustFiling, filing } from './filing.ts';
import { auditQueue } from './audit.ts';
import { wikiGroups, resetGroups, setWikiUse, uses } from './clusters.ts';

function bodyLimit(path: string) {
  if (path === 'action') return maxToolBytes;
  if (path === 'preview' || path === 'stage') return uploadLimit * 2 + 65536;
  if (path.startsWith('experiment-')) return experimentLimit + 1024;
  if (path === 'review-preview') return 131072;
  const envelope = 32768;
  // Allow the complete selection in addition to the question. Each hex ID
  // also needs two JSON quotes and a separator. Field limits still apply.
  const selection = contractLimits.selectionSources * (64 + 3);
  if (path === 'agent') return envelope + selection;
  if (path === 'tool') return envelope + selection + contractLimits.searchDocuments * (20 + 3);
  return envelope;
}

async function readBody(req: IncomingMessage, limit: number) {
  const items: Buffer[] = [];
  let bytes = 0;
  ensure(Number(req.headers['content-length'] ?? 0) <= limit, '请求过大，请缩小文件');
  for await (const part of req) {
    bytes += part.length;
    ensure(bytes <= limit, '请求过大，请缩小文件');
    items.push(part);
  }
  try {
    return JSON.parse(Buffer.concat(items).toString('utf8')) as unknown;
  } catch {
    throw new Error('提交内容不完整，请重新预览');
  }
}

export function workbench(dir: string, db: DatabaseSync) {
  const token = randomBytes(24).toString('hex');
  const review = reviewDesk(db, dir);
  const agent = assistant(db, dir);
  const canCollectX = process.env.LIBRARY_X_PIPE === '1' && !!process.send && process.connected;
  let collecting = '';
  async function collectX(input: unknown) {
    const { requestId, summarize } = fields(input, ['requestId', 'summarize']);
    ensure(canCollectX && process.connected && process.send, '当前工作台仅支持登记采集要求');
    ensure(typeof requestId === 'string' && typeof summarize === 'boolean', '请明确选择原帖和整理方式');
    ensure(!collecting, '已有原帖正在读取，请稍后重试。');
    const task = requests(db, requestId)[0];
    ensure(task?.url, '采集任务缺少公开原帖链接');
    link(task.url);
    collecting = requestId;
    return new Promise((resolve, reject) => {
      const finish = () => {
        collecting = '';
        process.off('message', receive);
        clearTimeout(timer);
      };
      function receive(result: { requestId: string; state: string; id?: string }) {
        if (result.requestId !== requestId) return;
        finish();
        if (!result.id || !requests(db, requestId)[0].sources.some((s) => s.id === result.id)) {
          reject(new Error(tr('没有取得可核对的原帖。请检查公开范围、登录和链接，采集要求已保留。')));
        } else resolve(result);
      }
      const timer = setTimeout(() => {
        finish();
        reject(new Error(tr('本次读取超时，请刷新采集任务查看进度。')));
      }, 425000);
      process.on('message', receive);
      process.send!({ requestId, summarize }, (err) => {
        if (err) {
          finish();
          reject(new Error('采集程序已断开'));
        }
      });
    });
  }
  function overview(personal = false, owner = false) {
    return {
      token,
      saved: owner ? bookmarks(db, personal) : [],
      ...(owner
        ? {
            filing: filing(db, dir),
            wikiGroups: wikiGroups(db, dir),
            uses: Object.fromEntries(Object.entries(uses).map(([k, v]) => [k, tr(v)])),
            auditQueue: auditQueue(db, dir).map(({ id, compare }) => ({ id, compare: compare?.id })),
          }
        : {}),
      agent: { ...agent.overview(), libraryRevision: vaultStamp(db) },
      navigation: navigationStatus(db),
      uploadLimit,
      canCollectX,
      collecting,
      experiences: experiences(db, true),
      history: reviewHistory(db),
      requests: requests(db),
      projects: projectLinks(db, dir),
    };
  }
  async function post(path: string, req: IncomingMessage) {
    const input = await readBody(req, bodyLimit(path));
    const owner = req.headers['sec-fetch-site'] === 'same-origin';
    const personal = owner && req.headers['x-library-view'] === 'personal';
    if (path === 'connection') {
      ensure(owner && !personal, '请从本机助手生成接入信息');
      return connection(dir, fields(input, ['project', 'mode', 'folder']));
    }
    if (path === 'action') {
      ensure(owner && !personal, '请在本机助手操作。');
      if (
        input &&
        typeof input === 'object' &&
        'name' in input &&
        (input.name === 'review_queue' ||
          input.name === 'handoff' ||
          input.name === 'list_sources' ||
          input.name === 'browse_topics')
      )
        return runAgentTool(db, dir, input, { readOnly: true });
      const w = openVault(dir);
      try {
        return await runAgentTool(w, dir, input);
      } finally {
        w.close();
      }
    }
    if (path === 'reading') {
      ensure(owner && !personal, '请从本机工作台阅读和记笔记');
      const { op } = fields(input, ['op', 'id', 'ids', 'text', 'quote', 'part', 'revision', 'later']);
      if (op !== 'note' && op !== 'later') return readingDesk(db, input);
      const writer = openVault(dir);
      try {
        return readingDesk(writer, input);
      } finally {
        writer.close();
      }
    }
    if (path === 'bookmark') {
      ensure(owner, '请在本机工作台管理收藏');
      const writer = openVault(dir);
      try {
        return bookmark(writer, input, personal);
      } finally {
        writer.close();
      }
    }
    if (path === 'filing') {
      ensure(owner && !personal, '请在本机助手操作。');
      const w = openVault(dir);
      try {
        const view = (input as { view?: string } | null)?.view;
        if (view === 'reset-groups') return resetGroups(w, dir, input);
        if (view === 'wiki-use') return setWikiUse(w, dir, input);
        return adjustFiling(w, dir, input);
      } finally {
        w.close();
      }
    }
    if (path === 'agent') {
      if (['audit', 'grouping'].includes((input as { mode?: string } | null)?.mode || ''))
        ensure(owner && !personal, '请在本机助手操作。');
      return agent.post(input);
    }
    if (path === 'tool') return runLibraryTool(db, dir, input);
    if (path === 'review-preview' || path === 'review-confirm') {
      return review(path, input, { owner, personal });
    }
    if (path === 'collect-x') return collectX(input);
    if (path === 'experiment-preview') return previewExperiments(db, input);
    if (path === 'preview') return (await inspectInput(db, input)).card;
    if (path === 'search') {
      const { query, layer, topic, limit, budget, approved } = fields(input, [
        'approved',
        'query',
        'layer',
        'topic',
        'limit',
        'budget',
      ]);

      ensure(layer === 'source' || layer === 'experience' || layer === 'both', '检索层无效');
      ensure(approved === undefined || typeof approved === 'boolean', '请核对来源范围');
      ensure(
        typeof query === 'string' &&
          (topic === undefined || (typeof topic === 'string' && topic.length <= 180)),
        '请核对查询条件',
      );
      ensure(
        (typeof limit === 'number' || limit === undefined) &&
          (typeof budget === 'number' || budget === undefined),
        '检索预算无效',
      );
      const vector = await localVector(db, query.trim());
      return layeredSearch(
        db,
        query,
        layer,
        { directory: dir, originals: !approved, semantic: !!vector, topic, limit, budget },
        vector ? () => queryEncoder(query.trim(), vector) : undefined,
      );
    }
    ensure(
      path === 'stage' || path === 'experience' || path === 'request' || path === 'experiment-append',
      '无法执行该操作',
    );
    const writer = openVault(dir);
    try {
      if (path === 'experiment-append') {
        const { data, token } = fields(input, ['data', 'token']);
        return appendExperiments(writer, data, token);
      }
      if (path === 'request') return queueRequest(writer, input);
      if (path === 'experience') return proposeExperience(writer, input);
      const { data, fingerprint } = fields(input, ['data', 'fingerprint']);
      return await submitInput(writer, data, fingerprint);
    } finally {
      writer.close();
    }
  }
  return {
    token,
    overview,
    async post(path: string, req: IncomingMessage) {
      const watch =
        process.connected && ['stage', 'review-confirm', 'agent', 'collect-x', 'action'].includes(path);
      const before = watch && vaultStamp(db);
      try {
        return await post(path, req);
      } finally {
        if (before && before !== vaultStamp(db)) requestIndexRefresh(db);
      }
    },
  };
}
