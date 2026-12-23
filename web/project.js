import { $, $$, post, icon, esc, copy, spin } from './ui.js';
import { reviewButtons } from './decisions.js';
import { itemActions } from './collection.js';

export const workspaceActions = {
  handoff: '查看项目交接',
  sync_project: '选择同步资料',
  feedback: '核对回传',
  rehearse_feedback: '演练反馈流程',
  save_note: '核对原文',
  manage: '管理原件',
};
const action = (name, data = {}) => post('action', { name, ...data });
const line = (label, name, value = '', max = 160, required = true) =>
  `<label>${label}<input name="${name}" value="${esc(String(value ?? ''))}" maxlength="${max}" ${required ? 'required' : ''}></label>`;
const button = (cmd, title, symbol = 'next') =>
  `<button type="button" class="secondary" data-task="${esc(cmd)}">${icon(symbol, 15)}${esc(title)}</button>`;
const notes = (
  r,
) => `<div class="task-meta">${r.kind === 'observed' ? '实测回传' : '建议'} · ${r.basis === 'historical' ? '历史依据' : '未审记录'} · ${esc(new Date(r.at).toLocaleDateString('zh-CN'))}</div><strong>${esc(r.task)}</strong>
 ${r.kind === 'observed' ? `<p>预期 · ${esc(r.expected)}<br>做法 · ${esc(r.action)}<br>结果 · ${esc(r.result)}<br>限制 · ${esc(r.exception)}</p>` : ''}
 <p>下一步 · ${esc(r.next)}</p>`;
const states = {
  added: '新增',
  changed: '更新',
  restored: '恢复旧版',
  missing: '源文件缺失',
  blocked: '已停用',
};
const asBase64 = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('文件读取失败，请重新选择。'));
    reader.readAsDataURL(file);
  });
const currentDate = (v) => new Date(v).toLocaleString('zh-CN', { hour12: false });

// Keep configuration local to the owner. Never add absolute paths to model prompts,
// support logs, the portable read-only handoff or the saved thread.
export function connectPanel(panel, scope) {
  const controls = document.createElement('details');
  controls.className = 'task-fields';
  controls.innerHTML = `<summary>让常用 Agent 直接操作资料库</summary>
    <p>${scope.project ? '固定在项目「' + esc(scope.project) + '」。' : '此连接可读取整个普通资料库，含未审原件。单篇或主题仅限制上方的只读任务。需要限制连接范围时，请先选定一个项目。'}仅在你信任的本机 MCP 客户端添加一次。配置含本机路径，请勿发到对话或公开仓库。</p>
    <label>连接权限<select><option value="contribute">可查阅、交付和提交草稿</option><option value="read-only">只读</option>${scope.project ? '' : '<option value="owner">本人使用，支持逐项确认</option>'}</select></label>
    ${
      scope.project
        ? `<label data-mount>资料文件夹绝对路径（可选）<input autocomplete="off" name="folder"></label>
      <p data-mount>只绑定本次要同步的文档目录。接入后仍需调用同步并核对预览。</p>`
        : ''
    }
    <p>普通连接不能批准内容。本人模式只用于能把每次确认请求交给你的客户端。</p>
    <button class="secondary" type="button" data-copy-connection>${icon('copy', 15)}复制 MCP 配置</button><small role="status"></small>`;
  const mode = $('select', controls);
  mode.onchange = () =>
    $$('[data-mount]', controls).forEach((el) => (el.hidden = mode.value === 'read-only'));
  $('[data-copy-connection]', controls).onclick = async () => {
    try {
      $('small', controls).textContent = '';
      const folder =
        mode.value === 'read-only' ? undefined : $('[name=folder]', controls)?.value.trim() || undefined;
      const config = await post('connection', { project: scope.project, mode: mode.value, folder });
      if (controls.isConnected) await copy(JSON.stringify(config, null, 2));
    } catch (e) {
      $('small', controls).textContent = e.message;
    }
  };
  panel.append(controls);
}

// A short-lived view in the assistant rail. Selecting another scope, clearing
// the turn or closing the panel drops pending file bytes and confirmation tokens.
export async function projectPanel(panel, { host, scope, job, initial, select, notify }) {
  let project = scope.project || '',
    packet,
    files,
    preview,
    report,
    active = false,
    screen = initial;
  const source = host.context().docs.find((d) => d.id === scope.document);
  const field = (name) => $('[name="' + name + '"]', panel);
  const show = (title, body) => {
    panel.innerHTML = `<div class="task-head"><button type="button" class="quiet" data-transfer-back>${icon('prev', 16)} 返回对话</button>${screen === 'home' ? '' : button('home', '切换项目', 'folder')}</div>
      <h3>${esc(title)}</h3>${body}<div class="task-error" role="status"></div>`;
    panel.scrollTop = 0;
  };
  const call = (name, data) => action(name, { project, ...data });
  const label = (task) => `<p class="task-label">${esc(project)} · ${esc(task)}</p>`;
  const get = (path) => host.context().docs.find((d) => d.id === path);
  const dashboard = () => {
    const { total, files, reports, lessons, unavailable } = packet;
    const count =
      total.files + ' 份当前原件 · ' + total.reports + ' 条回传 · ' + total.lessons + ' 条已审经验';
    show(
      project,
      `<p class="task-label">${esc(count)}</p>
    <div class="task-buttons">${button('sync_project', '同步资料', 'refresh')}${button('feedback', '回传结果', 'pen')}${button('select', '在对话中使用', 'chat')}</div>
    <p>依据最近同步的版本。回传仅作工作记录，结论需另行审核。</p>
    ${packet.recheck ? '<p class="agent-warn">' + packet.recheck + ' 条经验引用了已换版的资料。请先复核，本次交接已排除。</p>' : ''}
    ${unavailable.map((r) => `<p class="agent-warn">${esc(r.path)} · ${r.reason === 'missing' ? '源文件缺失' : '已停用'}，不会回退到旧稿。</p>`).join('')}
    <section class="task-list"><h4>项目回传</h4>
    ${
      reports
        .map((r, i) =>
          r.basis === 'unavailable'
            ? '<p>一条历史回传的依据已失效，正文已隐藏。</p>'
            : `<article>${notes(r)}
    ${r.refs.map((p) => button('read/' + p.id + '/' + p.part, '原文 · 第 ' + p.part + ' 段', 'file')).join('')}
    ${r.kind === 'observed' && r.basis === 'current' && !r.proposal ? button('draft/' + i, '提炼为经验', 'idea') : r.proposal ? `<small>${r.adopted ? '已采纳为经验' : '经验已提交，尚未生效'}</small>` : ''}
    </article>`,
        )
        .join('') || '<p>还没有项目回传。可以先用独立样本演练。</p>'
    }</section>
    <section class="task-list"><h4>已审经验</h4>
    ${
      lessons
        .map(
          (
            l,
          ) => `<article><strong>${esc(l.title)}</strong><p>${esc(l.when)}<br>上次结果 · ${esc(l.result)}<br>行动建议 · ${esc(l.action)}<br>例外 · ${esc(l.exception)}</p>
    ${l.followUps.map((f) => `<small>后续回传 · ${{ supports: '支持', challenges: '有反例', unclear: '暂无定论' }[f.verdict]}，待核对</small>`).join('')}</article>`,
        )
        .join('') || '<p>当前没有适用的已审经验。</p>'
    }</section>
    ${packet.recheckItems.length ? `<section class="task-list"><h4>依据已换版 · 等待复核</h4>${packet.recheckItems.map((l) => `<article><strong>${esc(l.title)}</strong>${l.refs.map((r) => button('read/' + r.id + '/' + r.part, '旧依据 · ' + r.path, 'file')).join('')}</article>`).join('')}</section>` : ''}
    <section class="task-list"><h4>当前文件</h4>${files.map((f) => `<button type="button" class="task-file" data-task="read/${esc(f.id)}">${icon('file', 16)}<span>${esc(f.path)}<small>${currentDate(f.at)}</small></span></button>`).join('') || '<p>选择资料同步第一份文字快照。</p>'}</section>
    <div class="task-buttons">${packet.previous ? button('page/' + packet.previous, '上一批', 'prev') : ''}${packet.next ? button('page/' + packet.next, '下一批') : ''}${button('rehearse_feedback', '演练闭环', 'flask')}</div>`,
    );
    connectPanel(panel, { project });
  };
  function form() {
    let data = {};
    try {
      data = JSON.parse(job?.result?.instruction) || {};
    } catch {}
    const match = job?.result?.evidence?.[data.ref - 1];
    const doc = match?.kind === 'source' ? match : null;
    const selected = packet.files.find((f) => f.id === doc?.id && f.revision === doc.revision);
    const isResult = !!(data.result && selected);
    const available = packet.files;
    show(
      '回传工作结果',
      label('只保存到本项目，不会直接变成经验') +
        `<form class="task-fields" data-task-form="record">
      ${line('任务', 'task', data.task)}
      <label>记录类型<select name="kind"><option value="suggestion">下一步建议</option><option value="observed" ${isResult ? 'selected' : ''}>有原始依据的实测结果</option></select></label>
      <fieldset ${isResult ? '' : 'disabled hidden'}>
        ${line('原先预期', 'expected', data.expected, 360)}${line('实际动作', 'action', data.action, 360)}${line('实际结果', 'result', data.result, 360)}${line('例外与局限', 'exception', data.exception, 240)}
        <label>核对当前原件<select name="source" required><option value="">选择一份已同步的资料</option>${available.map((f) => `<option value="${esc(f.id)}" ${f.id === selected?.id ? 'selected' : ''}>${esc(f.path)}</option>`).join('')}</select></label>
        <label>原文段落<select name="part" required></select></label>
        <label>逐字引文<textarea name="quote" maxlength="450" required></textarea></label>
        <div class="task-buttons">${button('prev', '前 3 段', 'prev')}${button('next', '后 3 段')}</div>
        ${packet.lessons.map((l, i) => `<label>${esc(l.title)}<select name="use${i}"><option value="">未使用</option><option value="considered">仅参考</option><option value="supports">采纳，结果支持</option><option value="challenges">采纳，出现反例</option><option value="unclear">采纳，仍不确定</option></select></label>`).join('')}
      </fieldset>
      ${line('下次建议', 'next', data.next, 360)}
      <button class="primary">回传到项目</button></form>`,
    );
    if (isResult) return pages(doc.part, data.quote);
    $('[data-task=prev]', panel).disabled = $('[data-task=next]', panel).disabled = true;
  }
  let offset = 1,
    batch = [];
  async function pages(part = 1, quote) {
    const doc = packet.files.find((f) => f.id === field('source').value);
    field('part').innerHTML = '';
    field('quote').value = '';
    batch = [];
    $('[data-task=prev]', panel).disabled = $('[data-task=next]', panel).disabled = true;
    if (!doc) return;
    const p = await action('read_source', {
      scope: { project },
      document: doc.id,
      revision: doc.revision,
      part,
    });
    if (!field('source') || field('source').value !== doc.id) return;
    if (!p.evidence.length || !p.evidence[0].latestSaved) throw Error('资料已变化，请重新交接后再回传。');
    offset = part;
    batch = p.evidence;
    field('part').innerHTML = batch
      .map((e) => `<option value="${e.part}">第 ${e.part} 段 · ${esc(e.text.slice(0, 50))}</option>`)
      .join('');
    field('quote').value = (quote && batch[0].text.includes(quote) ? quote : batch[0].text).slice(0, 450);
    $('[data-task=prev]', panel).disabled = part <= 1;
    $('[data-task=next]', panel).disabled = !p.next;
  }

  async function visit(cmd) {
    const [key, arg, pin] = cmd.split('/');
    if (key === 'read') return host.read(arg, Number(pin || 0));
    if (key === 'select') return select(project);
    if (key === 'prev' || key === 'next')
      return pages(key === 'prev' ? Math.max(1, offset - 3) : offset + 3);
    files = null;
    preview = null;
    screen = key;
    if (
      key === 'home' ||
      (!project && !['project', 'rehearse_feedback', 'save_note', 'manage'].includes(key))
    ) {
      screen = 'home';
      const data = await action('library_status');
      show(
        '项目工具',
        `<form class="task-fields" data-task-form="open">${line('选择或新建项目', 'project', project, 64).replace('<input ', '<input list="agent-projects" ')}
      <datalist id="agent-projects">${data.projects.map((p) => `<option value="${esc(p)}"></option>`).join('')}</datalist>
      <button class="primary">${key === 'feedback' ? '继续回传' : key === 'sync_project' ? '选择同步文件' : '查看交接'}</button></form>
      <p>项目名只用文字、数字、点、短横线和下划线。第一次保存资料或回传时建立项目。</p>
      <div class="task-list">${data.projects.map((p, i) => `<button class="task-file" data-task="project/${encodeURIComponent(p)}">${icon('folder', 16)}${esc(p)}</button>`).join('')}</div>
      <div class="task-buttons">${button('rehearse_feedback', '演练反馈闭环', 'flask')}${source ? button('manage', '管理当前原件', 'file') : ''}</div>`,
      );
      return;
    }
    if (key === 'project') project = decodeURIComponent(arg);
    if (['handoff', 'page', 'project'].includes(key)) {
      packet = await call('handoff', { part: Number(key === 'page' ? arg : 1) });
      return dashboard();
    }
    if (key === 'rehearse_feedback') {
      const rehearsal = await action(key);
      show(
        '反馈闭环演练',
        `<p>只使用临时样本和模拟审批。正式资料库不会变化。</p>
      <ol class="task-steps">${rehearsal.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
      <p class="task-ok">${icon('checkCircle', 16)} 流程验证通过 · 未写入个人资料</p>${project ? button('handoff', '回到交接') : ''}`,
      );
    } else if (key === 'sync_project') {
      show(
        '同步资料',
        label('本次仅比较你选中的文件，未选择的文件保持不变。') +
          `<form class="task-fields" data-task-form="preview"><label>选择文字资料<input type="file" name="files" multiple required accept=".txt,.md,.markdown,.mmd,.mermaid,.mdx,.docx,.pdf,.html,.htm,.json,.jsonl,.ndjson"></label>
        ${line('项目内子目录（可选）', 'prefix', '', 200, false)}
        <p>同一项目内按相对路径识别版本。预览后再保存。批量目录同步可在 MCP 接入时绑定本机文件夹。</p>
        <button class="primary">比较变化</button></form>`,
      );
    } else if (key === 'feedback') {
      packet = await call('handoff', { references: true });
      return form();
    } else if (key === 'draft') {
      report = packet.reports[Number(arg)];
      show(
        '提炼为经验',
        notes(report) +
          `<form class="task-fields" data-task-form="propose">
        ${line('经验名称', 'title', report.task, 120)}${line('适用条件', 'when', '', 240)}${line('归入主题', 'topics', get(report.refs[0]?.id)?.topics?.[0] || '', 180)}
        <p>保留原结果、限制、建议和引文。待你审核通过后，其他任务才可以调用。</p>
        <button class="primary">提交待审稿</button></form>`,
      );
    } else if (key === 'save_note') {
      show(
        '保存原文',
        `<form class="task-fields" data-task-form="note"><p>请核对要保存的原话，助手的解读不会写入原文。</p>
        <label>原文<textarea name="text" rows="6" required>${esc(job.result.instruction)}</textarea></label>
        ${project ? line('项目内位置', 'path', '', 500) : ''}
        <button class="primary">确认保存原文</button></form>`,
      );
    } else if (key === 'manage') {
      if (!source) throw Error('请先在对话上方选择一篇原件。');
      show(
        '管理原件',
        `<h4>${esc(source.label || source.title)}</h4>${itemActions(source, 'source')}${reviewButtons(source, 'source', true)}`,
      );
    }
  }
  const success = (title, text, extra = '') =>
    show(
      title,
      `<p class="task-ok">${icon('checkCircle', 16)} ${esc(text)}</p>${extra}<div class="task-buttons">${project ? button('handoff', '查看交接') : ''}</div>`,
    );
  async function submit(form) {
    const v = new FormData(form);
    const data = Object.fromEntries(v);
    const key = form.dataset.taskForm;
    if (key === 'open') {
      project = data.project.trim();
      return visit(['sync_project', 'feedback'].includes(initial) ? initial : 'handoff');
    }
    if (key === 'preview') {
      const chosen = v.getAll('files');
      if (
        chosen.some((f) => !f.size || f.size > 12 * 1024 * 1024) ||
        chosen.reduce((n, f) => n + f.size, 0) > 18 * 1024 * 1024
      )
        throw Error('请选择非空文件。浏览器每批合计最多 18 MiB，单份最多 12 MiB。');
      const prefix = data.prefix.trim().replace(/\/+$/, '');
      files = await Promise.all(
        chosen.map(async (f) => ({
          path: (prefix ? prefix + '/' : '') + f.name,
          base64: await asBase64(f),
        })),
      );
      preview = await call('sync_project', { files });
      show(
        '同步预览',
        label(`${preview.changed} 份变化 · ${preview.unchanged} 份未变 · ${preview.blocked} 份停用`) +
          preview.changes
            .map((r) => `<p><strong>${states[r.change]}</strong> · ${esc(r.path)}</p>`)
            .join('') +
          (preview.recheck.length ? '<p>原有版本和引文保留。引用旧版的经验会提示复核。</p>' : '') +
          (preview.changed
            ? '<form data-task-form="apply"><button class="primary">确认同步</button></form>'
            : '<p>没有需要写入的内容。</p>') +
          `<div class="task-buttons">${button('sync_project', '重新选择')}${button('handoff', '查看交接')}</div>`,
      );
      if (!preview.changed) files = null;
      return;
    }
    if (key === 'apply') {
      const saved = await call('sync_project', { files, token: preview.token });
      files = null;
      preview = null;
      success('同步完成', '已更新 ' + saved.changed + ' 份文件。旧版本已保留。');
    } else if (key === 'note') {
      const saved = await action('ingest', {
        project: project || undefined,
        path: data.path,
        data: { text: data.text, topics: scope.topic ? [scope.topic] : [] },
      });
      success('原文已保存', saved.title, button('read/' + saved.id, '查看原文', 'file'));
    } else if (key === 'record') {
      const report = {
        task: data.task,
        kind: data.kind,
        next: data.next,
        context: packet.context,
      };
      if (data.kind === 'observed') {
        const doc = packet.files.find((f) => f.id === data.source);
        if (!doc) throw Error('请先选择可核对的原件。');
        const refs = [{ id: doc.id, revision: doc.revision, part: Number(data.part), quote: data.quote }];
        const considered = [],
          used = [];
        packet.lessons.forEach((l, i) => {
          const verdict = data['use' + i];
          if (verdict) considered.push(l.id);
          if (verdict && verdict !== 'considered') used.push({ id: l.id, verdict });
        });
        Object.assign(report, {
          expected: data.expected,
          action: data.action,
          result: data.result,
          exception: data.exception,
          refs,
          considered,
          used,
        });
      }
      const saved = await call('feedback', report);
      success(
        '工作回传',
        saved.duplicate ? '之前已回传，没有重复写入。' : '已保存项目记录。未自动转为经验。',
      );
    } else if (key === 'propose') {
      const saved = await call('submit_draft', {
        type: 'feedback',
        id: report.id,
        data: { ...data, topics: [data.topics] },
      });
      success(
        saved.status === 'pending' ? '经验等待审核' : '已有相同经验',
        data.title,
        saved.status === 'pending' ? reviewButtons(saved, 'experience') : '',
      );
    }
    await host.refresh();
  }
  async function run(fn) {
    if (active || !panel.isConnected || host.context().restricted) return;
    active = true;
    const buttons = $$('button:not(:disabled):not([data-task=prev]):not([data-task=next])', panel);
    buttons.forEach((b) => (b.disabled = true));
    panel.inert = true;
    try {
      await fn();
    } catch (e) {
      const error = $('.task-error', panel);
      if (error) {
        error.textContent = e.message;
        error.scrollIntoView({ block: 'nearest' });
      } else {
        show('项目工具', '');
        notify(e.message);
      }
    } finally {
      active = false;
      panel.inert = false;
      buttons.forEach((b) => {
        if (b.isConnected) b.disabled = false;
      });
    }
  }
  panel.addEventListener('click', (e) => {
    const b = e.target.closest('[data-task]');
    if (b) {
      e.preventDefault();
      run(() => visit(b.dataset.task));
    }
  });
  panel.addEventListener('change', (e) => {
    if (e.target.name === 'kind') {
      const group = $('fieldset', panel);
      group.hidden = group.disabled = e.target.value !== 'observed';
    }
    if (e.target.name === 'source') run(() => pages());
    if (e.target.name === 'part')
      field('quote').value = batch.find((p) => p.part === Number(e.target.value))?.text.slice(0, 450) || '';
  });
  panel.addEventListener('submit', (e) => {
    e.preventDefault();
    e.stopPropagation();
    run(() => submit(e.target));
  });
  panel.innerHTML = spin();
  await run(() => visit(initial));
}
