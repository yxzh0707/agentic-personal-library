import { tr, sourceLocation, sourceWarning } from './locale.ts';
import { createInterface } from 'node:readline/promises';
import type { DatabaseSync } from 'node:sqlite';
import { readingRow } from './personal.ts';
import {
  promoteReading,
  applyCluster,
  decide,
  entries,
  preview,
  pendingItems,
  parkDraft,
  stance,
  withdraw,
  reopen,
  viewParts,
} from './storage.ts';
import { describePlan, groupPlans } from './semantic.ts';
import { ensure } from './parse.ts';
import { reviewPoint } from './projects.ts';
import { experiences, decideExperience } from './experience.ts';
import { reviewTrial } from './trials.ts';

export async function reviewStudy(db: DatabaseSync, dir: string, path: string, published = false) {
  ensure(process.stdin.isTTY && process.stdout.isTTY, '专题审批只接受本人在交互终端操作');
  const { scopeFor } = await import('./study-index.ts');
  const { decideStudy } = await import('./studies.ts');
  const first = scopeFor(db, dir, path, published);
  ensure(first.draft, '专题尚无有效草稿，请先整理或更新专题');
  print(
    [
      tr('专题  ') + path,
      first.draft.intro,
      first.draft.guide?.takeaway,
      first.info.status === 'approved'
        ? tr('本次仅查看或撤回已审综合。')
        : tr('本次共有 ') +
          first.info.pending +
          tr(' 份原文的整理稿尚未确认。这里只审核专题综合，不会批准单篇整理。'),
    ]
      .filter(Boolean)
      .join('\n'),
  );
  const { info, draft, token, docs } = scopeFor(db, dir, path, published);
  ensure(
    draft &&
      first.token === token &&
      info.revision === first.info.revision &&
      JSON.stringify(draft) === JSON.stringify(first.draft),
    '专题或成员已有变化，请刷新核对',
  );
  const g = draft.guide;
  print(
    [
      tr('\n综合 v') + info.revision + ' · ' + path,
      info.coverage === 'selected' ? tr('仅使用部分原文片段，请复核覆盖范围。') : '',
      g?.headline,
      draft.intro,
      g?.takeaway,
      g?.scope,
      ...(g?.comparison
        ? [
            g.comparison.title,
            g.comparison.columns.join(' / '),
            ...g.comparison.rows.map((r) => r.cells.join(' / ') + '  §' + r.sections.join(',')),
          ]
        : []),
      ...(g?.steps.map(
        (s) => s.kind + ' · ' + s.title + '  §' + s.sections.join(',') + '\n' + s.body + '\n' + s.decision,
      ) ?? []),
      ...(g?.examples.map((e) => e.title + '  §' + e.section + '\n' + e.body) ?? []),
      ...(g?.applications.flatMap((a) => [
        a.label + ' · ' + a.title + (a.sections ? '  §' + a.sections.join(',') : ''),
        a.summary,
        ...a.steps.map((s) => s.title + '  ' + s.body),
        a.result,
      ]) ?? []),
      ...(g?.reading?.map((r) => r.label + ' ' + r.url) ?? []),
      ...draft.sections.flatMap((s, i) => [
        tr('\n第 ') + (i + 1) + tr(' 节 ') + s.heading,
        s.body,
        ...s.refs.map(
          (r) => docs.get(r.id)!.label + ' · ' + r.location + ' ' + (r.time || '') + '  ' + r.text,
        ),
      ]),
      tr('\n审阅通过的综合仅供导航。它不成为新证据、个人偏好或执行授权。'),
    ]
      .filter(Boolean)
      .join('\n'),
  );
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const approved = info.status === 'approved';
    const answer = (
      await rl.question(
        (approved ? tr('[x] 撤回已审综合') : tr('[a] 确认这版综合')) + tr('  回车保留原状\n> '),
      )
    )
      .trim()
      .toLowerCase();
    if (answer === (approved ? 'x' : 'a'))
      return decideStudy(db, dir, path, token, approved ? 'withdraw' : 'approve', published);
  } finally {
    rl.close();
  }
}

export function clean(data: string) {
  return data.replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '');
}
export function print(data: string) {
  process.stdout.write(clean(data) + '\n');
}

export function card(p: ReturnType<typeof preview>) {
  const { content: c } = p;
  const refs = p.citations.map(
    (e) =>
      '  ' +
      e.number +
      '. [' +
      e.role +
      ' · ' +
      tr(e.kind) +
      ' · ' +
      sourceLocation(e.location) +
      (e.time ? ' · ' + e.time : '') +
      '] ' +
      e.quote,
  );
  const state = {
    pending: p.reviewState === 'raw' ? tr('原文已入库') : tr('整理待审'),
    approved: tr('已收录'),
    source: tr('只收原文'),
    withdrawn: tr('已撤回'),
    rejected: tr('已搁置'),
  }[p.status];
  return [
    tr('《{0}》', p.title) + '  ' + state + '  v' + p.revision,
    p.id + '  ·  ' + p.kind + '  ·  ' + tr('{0} 段  ·  ', p.parts) + p.filename,
    p.url,
    p.clipping
      ? tr('网页选摘  ') +
        p.clipping.author +
        ' · ' +
        (p.clipping.published ? p.clipping.published + tr(' 发布') : tr('发布日期未注明')) +
        ' · ' +
        p.clipping.accessed +
        tr(' 查阅')
      : '',
    p.video
      ? tr('B 站视频摘录  ') + p.video.creator + ' · ' + p.video.published + ' · ' + p.video.bvid
      : '',
    p.source
      ? '@' +
        p.source.handle +
        '  ·  ' +
        p.source.published.slice(0, 10) +
        '  ·  ' +
        p.source.textBlocks +
        tr(' 个文本区块  ·  ') +
        p.source.provider
      : '',
    p.assets?.length ? tr('附件  ') + p.assets.map((f) => f.number + '. ' + f.name).join(tr('，')) : '',
    p.note ? tr('随附说明  ') + p.note : '',
    ...p.warnings.map((x: string) => tr('注意  ') + sourceWarning(x)),
    ...(c.brief
      ? [
          tr('\n简报\n') + c.brief,
          tr('\n摘要\n') + (c.summary || tr('尚未由 Agent 提炼。当前简报为自动摘录。')),
          tr('\n详解\n') + (refs.length ? refs.join('\n') : tr('尚无逐字摘录。可用 read 查看原文。')),
          tr('\n主题  ') +
            ((p.status === 'approved' ? p.filed : c.topics).join(tr('，')) || tr('暂不归类')),
          tr('标签  ') + (c.tags.join(tr('，')) || tr('无')),
          c.practice
            ? tr('\n我们能学到什么 · 第 ') +
              c.practice.part +
              tr(' 段\n') +
              c.practice.lesson +
              tr('\n我们可以做什么 · AI 建议\n') +
              c.practice.action
            : '',
          ...p.stances.map(
            (r) =>
              tr('摘录 ') +
              r.claim +
              ' · ' +
              r.scope +
              ' · ' +
              { principle: tr('当前原则'), agree: tr('已认同'), retired: tr('已撤销') }[String(r.status)],
          ),
        ]
      : [tr('此版本未发布摘要、摘录与主题。')]),
    tr('\n提案版本  ') + p.token,
  ]
    .filter(Boolean)
    .join('\n');
}

export async function review(db: DatabaseSync, args: string[], scope?: string) {
  ensure(
    process.stdin.isTTY && process.stdout.isTTY,
    '审批只接受本人在交互终端操作，不支持管道或 JSON 批准',
  );
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const ask = async (options: string) =>
      (await rl.question('\n' + options + tr('  回车保留原状\n> '))).trim().toLowerCase();
    let [id, key, value] = args;
    if (id === 'trial') return await reviewTrial(db, args.slice(1), ask, print);
    if (id === 'promote') {
      ensure(args.length === 2, '请指定一篇特殊标记原文');
      const row = readingRow(db, key);
      ensure(row, '未找到指定的个人阅读文章');
      print(row.title + '\n' + row.id + tr(' · 特殊标记'));
      if (
        (await ask(
          tr(
            '升格将解除仅本人阅读限制，允许整理并送审。原文可由助手检索和总结，采纳整理稿仍需另行审核。确认请输入 升格',
          ),
        )) === tr('升格')
      )
        return promoteReading(db, row.id, row.fingerprint);
      return;
    }
    if (id === 'experience') {
      const reviewedAt = reviewPoint(db);
      const e = experiences(db, true).find((item) => item.id === key);
      ensure(e, '没有有效的经验或原文依据，无法审核');
      print(
        [
          e.title,
          e.id + ' · ' + e.topics.join(tr('、')),
          tr('适用条件  ') + e.when,
          tr('行动建议  ') + e.action,
          tr('观察结果  ') + e.result,
          tr('不适用或未知  ') + e.exception,
          ...e.refs.map(
            (r) =>
              '[' +
              r.id +
              '#' +
              r.part +
              tr(' · 提案 v') +
              r.revision +
              ' · ' +
              r.role +
              '] ' +
              r.title +
              '\n' +
              r.quote,
          ),
        ].join('\n'),
      );
      const a = await ask(e.status === 'pending' ? tr('[a] 收录经验  [x] 搁置') : tr('[x] 撤回经验'));
      if (a === 'x')
        return decideExperience(
          db,
          key,
          e.status === 'pending' ? 'rejected' : 'withdrawn',
          undefined,
          reviewedAt,
        );
      if (a === 'a' && e.status === 'pending')
        return decideExperience(db, key, 'approved', undefined, reviewedAt);
      return;
    }
    if (id === 'cluster') {
      const plan = groupPlans(db, entries(db)).find((c) => c.token === key);
      ensure(plan, '找不到该分组提案，请刷新 clusters');
      print(
        tr('新增归属  ') +
          plan.path +
          '\n' +
          plan.members
            .map((x) => (plan.add.includes(x.id) ? '+ ' : '  ') + x.id + '  ' + x.title)
            .join('\n') +
          describePlan(plan),
      );
      if ((await ask(tr('[a] 确认添加主题关联'))) === 'a') return applyCluster(db, plan.token);
      return;
    }
    if (id === 'stance' || id === 'withdraw' || id === 'reopen') {
      const item = preview(db, key);
      print(card(item));
      if (id === 'reopen') {
        if ((await ask(tr('[a] 将已搁置或已撤回资料重新送审'))) === 'a')
          return reopen(db, item.id, item.token);
        return;
      }
      if (id === 'withdraw') {
        if ((await ask(tr('[x] 退出检索和当前原则，保留历史'))) === 'x')
          return withdraw(db, item.id, item.token);
        return;
      }
      const c = item.citations[Number(value) - 1];
      ensure(c && scope && scope.trim(), '需要有效摘录编号和 --scope 适用范围');
      print(
        tr('原文片段  ') +
          viewParts(db, key, c.part, 1)[0].text +
          tr('\n适用范围  ') +
          scope +
          tr('\n本人要标记的原话  [') +
          c.role +
          '] ' +
          c.quote,
      );
      const a = await ask(tr('[y] 认同   [p] 升格为该范围内的原则   [r] 撤销标记'));
      if (['y', 'p', 'r'].includes(a))
        return stance(
          db,
          item.id,
          item.token,
          c.number,
          scope,
          a === 'p' ? 'principle' : a === 'r' ? 'retired' : 'agree',
        );
      return;
    }
    if (!id) {
      const queue = pendingItems(db).filter((d) => d.reviewState === 'pending');
      if (!queue.length) {
        print(tr('没有待审的单篇整理。原文已直接入库。'));
        return;
      }
      print(queue.map((x, i) => i + 1 + '. ' + x.title).join('\n'));
      const pos = await ask(tr('输入要查看的编号'));
      if (!pos) return;
      id = String(queue[Number(pos) - 1]?.id ?? '');
    }
    const reviewedAt = reviewPoint(db);
    const item = preview(db, id);
    ensure(item.status === 'pending', '该资料不在待审区');
    print(card(item));
    print(tr('\n原文已可检索和总结。此处决定是否采纳整理。认同和升格需另行确认。'));
    for (;;) {
      const choice = await ask(
        (item.parked
          ? tr('[r] 恢复整理')
          : item.reviewState === 'raw'
            ? tr('[a] 发布原文和归类')
            : tr('[a] 批准整理  [p] 搁置整理')) + tr('  [s] 仅核对原文  [v] 查看全部片段  [x] 移出资料'),
      );
      if (choice === 'p' || choice === 'r') return parkDraft(db, id, item.token, choice === 'p');
      if (choice === 'v') {
        for (const p of db
          .prepare('SELECT n,role,location,time,text FROM parts WHERE item=? ORDER BY n')
          .iterate(id))
          print(
            '[' +
              p.n +
              ' · ' +
              p.role +
              ' · ' +
              sourceLocation(String(p.location)) +
              (p.time ? ' · ' + p.time : '') +
              '] ' +
              p.text,
          );
        continue;
      }
      if (['a', 's', 'x'].includes(choice))
        return decide(
          db,
          item.id,
          item.token,
          choice === 'a' ? 'approved' : choice === 's' ? 'source' : 'rejected',
          undefined,
          reviewedAt,
        );
      return;
    }
  } finally {
    rl.close();
  }
}
