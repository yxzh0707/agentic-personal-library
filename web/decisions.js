import { tr, locale, unit } from './i18n.js';
import { esc, icon, post, $, api, setToken } from './ui.js';
const labels = {
  park: tr('搁置整理'),
  resume: tr('恢复整理'),
  approve: tr('批准收录'),
  source: tr('仅核对原文'),
  discard: tr('放弃'),
  withdraw: tr('撤回收录'),
  restore: tr('恢复待审'),
};
const names = {
  personal: tr('个人阅读'),
  strategy: tr('策略'),
  source: tr('资料'),
  experience: tr('经验'),
  study: tr('专题'),
  observation: tr('观察'),
  experiment: tr('实验判断'),
};
export const experimentActions = {
  trash: tr('移入回收站'),
  restore: tr('恢复记录'),
  approve: tr('复核研究判断'),
  withdraw: tr('撤回判断'),
  weaken: tr('下调可信度'),
  invalidate: tr('标记失效'),
  reopen: tr('恢复待审'),
};
const logNames = {
  'draft-park': tr('搁置整理'),
  'draft-resume': tr('恢复整理'),
  approved: tr('批准收录'),
  source: tr('仅核对原文'),
  rejected: tr('放弃'),
  withdrawn: tr('撤回收录'),
  reopen: tr('恢复待审'),
  pending: tr('恢复待审'),
  'study-approved': tr('批准专题'),
  'study-discarded': tr('放弃草稿'),
  'study-restored': tr('恢复草稿'),
  'study-withdrawn': tr('撤回专题'),
};
const instructions = {
  personal: {
    trash: tr('从阅读列表和检索中隐藏。仅供本人阅读的限制始终有效。'),
    restore: tr('恢复到个人阅读列表，仍然仅供本人查阅。'),
  },
  strategy: {
    trash: tr('本版将从策略库移除，全部只读授权立即停止。版本与授权记录保留，恢复后旧授权不会重新生效。'),
    restore: tr('已撤回、已被替换的版本保持停用。其余版本回到候选，需要重新批准和授权。'),
  },
  experiment: {
    trash: tr(
      '从实验列表和检索中移除，保留历史记录。依赖此版本的对照、研究判断和策略可能暂停。恢复后须重新复核。',
    ),
    restore: tr('恢复实验及版本关系，不会恢复已生效的判断。原有削弱、失效或撤回决定保留。'),
    approve: tr(
      '仅确认本版的阶段性研究判断。原件可直接核对。采纳这项判断不会授权 Agent 使用策略，关联结论与策略须单独审核。',
    ),
    withdraw: tr('撤回这版判断，原始数据和审核记录会保留。'),
    weaken: tr('这版判断的可信度降低，暂不作为已审结论使用。请写明反例或适用范围的变化。'),
    invalidate: tr('将这版判断标为失效，保留实验过程与结果供复盘。'),
    reopen: tr('恢复为待审状态，仍需本人重新复核研究判断。'),
  },
  observation: {
    approve: tr('将这条观察加入已审判断。它保留原文依据，不能单凭这次批准视为你的实践经验或偏好。'),
    discard: tr('搁置这条观察，不影响原始资料。'),
    withdraw: tr('本条观察退出已审判断，原始资料保持不变。'),
    restore: tr('恢复为待审观察，仍须本人另行确认。'),
  },
  source: {
    park: tr('仅收起这版整理稿。原件、所在主题及已有引用保持不变。稍后可在原文旁恢复整理稿。'),
    resume: tr('这版整理稿将回到待审阅，原文和已有的审核决定保持不变。'),
    approve: tr(
      '原文已可查阅。这里确认这版整理、摘录和主题归类。有逐字引文的摘要可供助手引用。作者观点、你的立场和专题审核各自独立。',
    ),
    source: tr('将原件列入「仅已审」筛选。原文已经可以检索。此操作不采纳整理稿，后续需要整理时须先恢复。'),
    discard: tr('从资料库和知识图中移出，相关专题会重新核对来源。原件保留，可从审核记录恢复。'),
    withdraw: tr(
      '移出原文检索，同时移除该资料的主题关联、向量和立场记录。依赖它的经验和综合将失效。恢复待审无法还原这些记录。',
    ),
    restore: tr('保留原始文件，以新版本再次送审。需重新确认引用它的专题和经验。'),
  },
  experience: {
    approve: tr('批准后，Agent 可以检索这条经验。判断哪些办法已试过，请核对观察结果和原文。'),
    discard: tr('移出待审列表，原始资料不变。可从审核记录恢复。'),
    withdraw: tr('停止向 Agent 提供这条经验，保留原始记录。'),
    restore: tr('根据绑定的原文重新送审，尚不加入经验检索。'),
  },
  study: {
    approve: tr('确认这版专题可作为判断参考。原文已保存，单篇整理与个人立场保持原状。'),
    discard: tr('隐藏这版综合草稿。原始资料和先前已发布的版本保留，可在此恢复草稿。'),
    withdraw: tr('撤回这版已发布的综合，原始资料不受影响。'),
    restore: tr('将这版综合恢复为待审草稿，不会自动发布。'),
  },
};
function label(type, action) {
  if (type === 'experiment') return experimentActions[action];
  if (type === 'observation')
    return { approve: tr('采纳观察'), discard: tr('放弃'), withdraw: tr('撤回'), restore: tr('恢复待审') }[
      action
    ];
  if (type === 'source' && action === 'discard') return tr('移出资料');
  if (type === 'source' && action === 'approve') return tr('批准整理');
  return (
    (type === 'study'
      ? {
          approve: tr('批准专题'),
          discard: tr('放弃草稿'),
          restore: tr('恢复草稿'),
          withdraw: tr('撤回专题'),
        }[action]
      : '') || labels[action]
  );
}
function reviewButtons(item, type = item.refs ? 'experience' : 'source', managed = false) {
  const d = type === 'study' ? item.info : item;
  const { status, revision } = d;
  const actions =
    type === 'experiment'
      ? d.actions.filter((a) => Object.hasOwn(experimentActions, a))
      : status === 'pending'
        ? type === 'source'
          ? d.parked
            ? ['discard', 'source', 'resume']
            : d.reviewState === 'raw'
              ? ['discard', 'source']
              : ['discard', 'source', 'park', 'approve']
          : (type === 'observation' || type === 'experience') && d.recheck
            ? ['discard']
            : ['discard', 'approve']
        : status === 'draft'
          ? ['discard', 'approve']
          : ['approved', 'source'].includes(status)
            ? ['withdraw']
            : ['rejected', 'withdrawn'].includes(status)
              ? ['restore']
              : [];
  const visible = managed ? actions.filter((a) => a !== 'discard' && a !== 'withdraw') : actions;
  if (!visible.length) return '';
  const key = type === 'study' ? item.path : d.id;
  const extra =
    type === 'experiment'
      ? ` data-review-project="${esc(d.project)}" data-review-token="${esc(d.token)}" data-review-reasons="${esc(d.feedbackRequired.join(' '))}"`
      : '';
  const buttons = visible
    .map((a) => {
      return `<button type="button" class="review-btn ${a === 'approve' || a === 'restore' ? 'review-main' : a === 'discard' || a === 'withdraw' || a === 'invalidate' ? 'review-park' : 'review-plain'}" data-decision="${esc(a)}">${a === 'approve' ? icon('check', 15) : ''}${label(type, a)}</button>`;
    })
    .join('');
  return `<div class="review-buttons" data-review-type="${type}" data-review-id="${esc(key)}" data-review-rev="${revision ?? ''}" data-review-status="${esc(type === 'experiment' ? d.review : status)}"${extra}>${buttons}</div>`;
}
function reviewHistory(history) {
  const { parked, log } = history;
  return `<div class="history-pane">${parked.length ? `<h3>${tr('可恢复的资料与经验')}</h3>${parked.map((d) => `<div class="history-row"><span>${esc(d.title)}</span>${reviewButtons(d, d.type)}</div>`).join('')}` : ''}
   <h3>${tr('最近审核')}</h3>${log.length ? log.map((l) => `<div class="history-event"><small>${esc(new Date(l.time).toLocaleString(locale, { hour12: false }))} · ${names[l.type]} · ${esc(l.type === 'observation' ? label(l.type, { approved: 'approve', withdrawn: 'withdraw', rejected: 'discard', pending: 'restore' }[l.status]) : logNames[l.status || l.action] || l.action)}</small><div>${esc(l.title || l.id)}</div>${l.feedback ? `<p>${esc(l.feedback)}</p>` : ''}</div>`).join('') : `<p>${tr('还没有审核记录。确认操作后，结果和反馈会出现在这里。')}</p>`}</div>`;
}
function installReview({ onChange, onError, reader = false }) {
  const channel = 'BroadcastChannel' in window ? new BroadcastChannel('personal-library:review') : null;
  if (channel) {
    channel.onmessage = () => onChange(null);
    document.addEventListener('library:reviewed', () => channel.postMessage('refresh'));
  }
  let pending = false;
  document.addEventListener('click', async (event) => {
    const btn = event.composedPath()[0]?.closest?.('[data-decision]');
    if (!btn || pending || !event.isTrusted) return;
    const {
      reviewType: type,
      reviewId: id,
      reviewRev: rev,
      reviewStatus: status,
      reviewProject: project,
      reviewToken: token,
      reviewReasons: reasons,
    } = btn.parentElement.dataset;
    const { decision: action, manage } = btn.dataset;
    const request = { type, id, status, action, ...(rev ? { revision: Number(rev) } : {}) };
    if (type === 'experiment' || type === 'strategy') Object.assign(request, { project, token });
    const reasonRequired = type === 'experiment' && (reasons || '').split(' ').includes(action);
    pending = true;
    try {
      if (reader) setToken((await api('workbench')).token);
      const { ticket, title, detail } = await post('review-preview', request);
      if (!btn.isConnected) {
        pending = false;
        return;
      }
      const dialog = document.createElement('dialog');
      dialog.className = 'decision-dialog';
      dialog.setAttribute('aria-labelledby', 'decision-header');
      const name =
        manage === 'trash' ? tr('删除') : manage === 'restore' ? tr('恢复') : label(type, action);
      dialog.innerHTML = `<header><h2 id="decision-header">${tr('确认{0}', name)}</h2><button type="button" aria-label="${tr('关闭审核')}" data-cancel>${icon('close')}</button></header>
    <div class="decision-main"><small>${names[type]}${rev ? ` · ${type === 'experiment' ? `${tr('审核修订')} ` + esc(rev) : `${tr('第 {0} 版', esc(rev))}`}` : ''}</small><h3>${esc(title)}</h3>
    ${
      detail?.brief && !manage
        ? `<section class="decision-detail"><div>${esc(detail.brief)}</div><small>${esc([...(detail.topics || []), detail.quotes + ` ${unit('条引用', detail.quotes)}`].join(' · '))}</small>
      ${detail.scope ? `<div>${esc(detail.scope)}</div>` : ''}
      ${detail.summary ? `<details><summary>${tr('核对{0}', { experiment: tr('实验记录'), experience: tr('建议和例外'), observation: tr('适用范围和验证方法'), study: tr('专题正文') }[type] || tr('整理稿'))}</summary><div>${esc(detail.summary)}</div></details>` : ''}</section>`
        : ''
    }
     <p>${manage === 'trash' ? tr('将此项移入回收站。') + ' ' : ''}${instructions[type][action]}</p>
     ${detail?.impact ? `<p>${esc(detail.impact)}</p>` : ''}
     ${type === 'personal' ? '' : `<label>${manage ? tr('备注') : tr('审核反馈')} <small>${reasonRequired ? tr('请填写原因') : tr('可选，仅存入审核记录')}</small><textarea maxlength="600" rows="3" ${reasonRequired ? 'required' : ''}></textarea></label>`}<div class="decision-error" role="alert"></div></div>
    <footer><button type="button" class="review-btn review-plain" data-cancel autofocus>${tr('取消')}</button><button type="button" class="review-btn ${manage === 'trash' || action === 'discard' || action === 'withdraw' || action === 'invalidate' ? 'review-stop' : 'review-main'}" data-confirm>${tr('确认{0}', name)}</button></footer>`;
      document.body.append(dialog);
      let sending = false;
      dialog.onclose = () => {
        pending = false;
        dialog.remove();
        if (btn.isConnected) btn.focus({ preventScroll: true });
      };
      dialog.oncancel = (e) => {
        if (sending) e.preventDefault();
      };
      dialog.onclick = async (e) => {
        if (sending) return;
        if (e.target.closest('[data-cancel]')) return dialog.close();
        const confirm = e.target.closest('[data-confirm]');
        if (!confirm || !e.isTrusted) return;
        const feedback = $('textarea', dialog)?.value.trim() || '';
        if (reasonRequired && !feedback) {
          $('.decision-error', dialog).textContent = tr('请先填写此次调整的原因。');
          $('textarea', dialog).focus();
          return;
        }
        sending = true;
        confirm.disabled = true;
        try {
          await post('review-confirm', { ticket, feedback }, type === 'personal');
        } catch (err) {
          $('.decision-error', dialog).textContent = err.message + tr('。请关闭并重新审阅。');
          sending = false;
          return;
        }
        dialog.close();
        channel?.postMessage('refresh');
        onChange({
          ...request,
          manage,
          message:
            manage === 'trash'
              ? tr('已移入回收站')
              : manage === 'restore'
                ? tr('已恢复记录')
                : tr('已{0} · 已记入审核记录', name),
        });
      };
      dialog.showModal();
    } catch (err) {
      pending = false;
      onError(err.message);
    }
  });
}

// Local, opt-in review. No draft becomes a chat turn, an instruction or
// a search result. A pass ends after one decision; skipping never writes.
export function lessonReview(cite, roleLabel) {
  let key,
    query = '',
    requested,
    part = 1,
    current = '',
    done = false,
    serial = 0;
  function mount(root, scope, restricted) {
    const { project, document: id, topic } = scope;
    const target = { project, document: id, topic };
    const nextKey = JSON.stringify(target);
    if (key !== nextKey || restricted || requested !== undefined) {
      key = nextKey;
      query = restricted ? '' : (requested ?? '');
      requested = undefined;
      part = 1;
      current = '';
      done = false;
    }
    serial++;
    if (restricted) {
      root.innerHTML = `<p class="agent-none">${tr('离开仅供本人阅读的原件后再审阅经验。')}</p>`;
      return;
    }
    root.innerHTML = `<form class="lesson-filter" role="search">
      <input type="search" autocomplete="off" maxlength="350" placeholder="${tr('任务关键词，留空看当前范围')}" aria-label="${tr('筛选待审经验')}" value="${esc(query)}">
      <button class="secondary" type="submit">${tr('筛选')}</button></form>
      <div class="lesson-pick" aria-live="polite"></div>`;
    const result = $('.lesson-pick', root);
    const field = $('input', root);
    const move = (n, label) =>
      `<button type="button" class="quiet" data-review-part="${n}">${label}</button>`;
    const show = async () => {
      const run = ++serial;
      current = '';
      if (done) {
        result.innerHTML = `<section class="lesson-done">${icon('checkCircle', 24)}
          <h3>${tr('这次就到这里')}</h3><p>${done === 'pause' ? tr('没有改变任何审核状态。需要时再看。') : tr('已处理这一条。其他草稿保持原状。')}</p>
          ${move(part, tr('再看一条'))}</section>`;
        return;
      }
      result.setAttribute('aria-busy', 'true');
      result.innerHTML = `<p>${tr('正在核对原件版本')}</p>`;
      const fetchPart = (n) =>
        post('action', {
          name: 'review_queue',
          type: 'experience',
          focus: true,
          ...target,
          ...(query ? { query } : {}),
          part: n,
        });
      try {
        let info = await fetchPart(part);
        if (run !== serial || !root.isConnected) return;
        if (!info.items.length && info.total && part > 1) {
          part = 1;
          info = await fetchPart(1);
          if (run !== serial || !root.isConnected) return;
        }
        const d = info.items[0]?.draft;
        const held = info.held
          ? `<p class="lesson-held">${tr('另有 {0} 条引用了旧版，已暂放。可在经验库回看。', info.held)}</p>`
          : '';
        if (!d) {
          result.innerHTML = `<section class="lesson-done"><h3>${tr('这里暂时没有需要你决定的经验')}</h3><p>${tr('普通原件依然可以直接查阅和总结。')}</p>${query ? '<button type="button" class="quiet" data-review-clear>' + tr('清除筛选') + '</button>' : ''}</section>${held}`;
          return;
        }
        current = d.id;
        const line = (name, text) => `<div><dt>${name}</dt><dd>${esc(text)}</dd></div>`;
        result.innerHTML = `<div class="lesson-progress">
          <span>${tr('第 {0} / {1} 组', info.group, info.groups)}</span>
          <span>${tr('同组第 {0} / {1} 条', part - info.groupStart + 1, info.groupSize)}</span></div>
          <article><small>${tr('待审经验')} · ${esc(d.topics[0])}</small>
          <h3>${esc(d.title)}</h3>
          <dl>${line(tr('下一次怎么做'), d.action)}${line(tr('适用条件'), d.when)}
          ${line(tr('观察结果'), d.result)}${line(tr('例外与未知'), d.exception)}</dl>
          <details><summary>${tr('核对 {0} 份原件 · {1} 处引用', info.sourceCount, d.refs.length)}</summary>
            ${d.refs.map((r) => `<blockquote>${esc(r.quote)}</blockquote>${cite(r.id, r.part, r.title + ' · ' + roleLabel(r.role) + ' · ' + tr('第 {0} 段', r.part), r.revision)}`).join('')}</details>
          <p class="lesson-note">${tr('只决定这一条。批准后可供 Agent 引用，放弃可在审核记录恢复。')}</p>
          <div class="lesson-actions"><button type="button" data-pause-review class="quiet">${tr('暂不决定')}</button>${reviewButtons(d, 'experience')}</div></article>
          <nav aria-label="${tr('浏览其他草稿')}">
            ${part > 1 ? move(part - 1, tr('上一条')) : ''}
            ${info.next ? move(info.next, info.next === info.nextGroup ? tr('下一组') : tr('同组下一条')) : ''}
            ${info.nextGroup && info.nextGroup !== info.next ? move(info.nextGroup, tr('跳过这组')) : ''}
            ${!info.next && part > 1 ? move(1, tr('回到第一条')) : ''}
          </nav>${held}`;
      } catch (err) {
        if (run === serial && root.isConnected)
          result.innerHTML = `<p role="alert">${esc(err.message)}</p>${move(part, tr('重试'))}`;
      } finally {
        if (run === serial) result.removeAttribute('aria-busy');
      }
    };
    function go(n) {
      done = false;
      part = n;
      root.closest('.agent-body').scrollTop = 0;
      show();
    }
    $('form', root).onsubmit = (e) => {
      e.preventDefault();
      e.stopPropagation();
      query = field.value.trim();
      go(1);
    };
    result.onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.hasAttribute('data-pause-review')) {
        done = 'pause';
        root.closest('.agent-body').scrollTop = 0;
        show();
        return;
      }
      if (b.hasAttribute('data-review-clear')) {
        query = field.value = '';
        go(1);
      }
      if (b.dataset.reviewPart) {
        field.value = query;
        go(Number(b.dataset.reviewPart));
      }
    };
    show();
  }
  return {
    mount,
    start(keywords = '') {
      requested = keywords;
    },
    reviewed(change) {
      if (
        change?.type === 'experience' &&
        change.id === current &&
        ['approve', 'discard'].includes(change.action)
      )
        done = true;
    },
  };
}
export { reviewButtons, reviewHistory, installReview };
