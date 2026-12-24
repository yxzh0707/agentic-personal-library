import { tr, unit } from './i18n.js';
import { diagramText, diagramBlocks } from './diagrams.js';
import { copy, $, $$, esc, icon, chips, toast, closeButton, openModal, spin, post } from './ui.js';
import { roleLabel, sizeLabel, clipDates } from './reader.js';
const accepted = '.txt,.md,.mdx,.markdown,.mmd,.mermaid,.pdf,.docx,.htm,.html,.json,.jsonl,.ndjson';
const topicValues = (s) =>
  s
    .split(/[,\n，、]/u)
    .map((t) => t.trim())
    .filter(Boolean);
const header = (name, iconName = 'file') =>
  `<div class="modal-h"><h2 id="modal-title">${icon(iconName, 22)}${name}</h2>${closeButton()}</div>`;
const err = (win, t) => {
  const field = $('.form-error', win);
  field.textContent = t;
  field.hidden = !t;
};
const fileToText = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(Error(tr('浏览器未能读取文件，请重新选择。')));
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.readAsDataURL(file);
  });
const footer = (label) => `<div class="form-error" role="alert" hidden></div>
 <div class="modal-foot"><button class="secondary" type="button" data-do="close">${tr('取消')}</button><span class="spacer"></span><button class="primary" type="submit">${label} ${icon('next', 16)}</button></div>`;
const topicInput = (initial = '') =>
  `<label>${tr('主题')} <small>${tr('用 / 分级，多个用逗号分开')}</small><input name="topics" value="${esc(initial)}" maxlength="420" autocomplete="off"></label>`;
// Keep the actual input nodes (including File objects and editor selection)
// only while the nested step is open. Nothing is copied to browser storage.
function nextForm(win, open) {
  const previous = [...win.childNodes],
    top = win.scrollTop,
    focus = document.activeElement;
  open();
  const back = $('.modal-foot [data-do="close"]', win);
  back.removeAttribute('data-do');
  back.innerHTML = icon('prev', 15) + tr('返回编辑');
  back.onclick = () => {
    if ($('button[type=submit]', win)?.disabled) return;
    win.replaceChildren(...previous);
    win.scrollTop = top;
    focus?.focus({ preventScroll: true });
  };
}
function intake(refresh, onTask, canX = false, attach) {
  const project = attach?.project;
  const win = openModal(
    `${header(attach ? tr('添加到知识助手') : tr('添加资料'), 'plus')}
  <form id="intake"><div class="modal-body">
    <div class="seg input-modes"><button type="button" data-input="text" aria-pressed="true">${icon('pen', 16)}${tr('粘贴文字')}</button>
     <button type="button" data-input="file" aria-pressed="false">${icon('tray', 16)}${tr('上传文件')}</button>${canX ? `<button type="button" data-input="x" aria-pressed="false">${tr('X 链接')}</button>` : ''}<button type="button" data-input="task" aria-pressed="false">${icon('spark', 16)}${tr('交给 Agent')}</button></div>
    <div class="form-line"><label>${tr('资料来源')}<select name="kind">
       <option value="document">${tr('参考文档')}</option><option value="note">${tr('本人笔记')}</option><option value="conversation">${tr('AI 对话')}</option>
       <option value="web">${tr('网页摘录')}</option><option value="memory">${tr('外部记忆')}</option><option value="code">${tr('公式与代码')}</option>
      </select></label>
      <label>${tr('标题')} <small>${tr('可自动提取')}</small><input name="title" maxlength="220" autocomplete="off"></label>
    </div>
    <label id="web-field" hidden>${tr('原文链接')} <small>${tr('同时提供正文')}</small><input type="url" name="url" maxlength="2048" autocomplete="off"></label>
    <div id="type-tip" class="tip" hidden></div>
    <label id="text-field">${tr('正文')} <small>${tr('可粘贴 Mermaid 图表或登记链接')}</small><textarea name="text" rows="6" required></textarea></label>
    <div id="file-field" hidden><input hidden type="file" name="file" id="new-file" accept="${accepted}">
     <button id="drop" type="button" class="dropzone">${icon('tray', 26)}<strong>${tr('选择文件或拖到这里')}</strong><span>${tr('Markdown、TXT、Mermaid、PDF、DOCX、HTML、文字 JSON / JSONL')}</span><small>${tr('单份不超过 12 MiB')}</small></button>
     <p class="tip">${tr('只接收文字正文，跳过媒体、工程、字幕和表格。扫描件需先提取文字。已核对的网页选摘用 .clip.json，B 站视频摘录用 .bili.json。')}</p>
    </div>
    ${project ? `<label>${tr('保存到项目「{0}」', esc(project))}<small>${tr('可填相对路径。留空沿用文件名或自动生成笔记名。')}</small><input name="path" maxlength="500" autocomplete="off"></label>` : ''}
    <details class="extra" ${attach?.topic ? 'open' : ''}><summary>${tr('主题与随附说明')} <small>${tr('可选')}</small></summary>${topicInput(attach?.topic)}<label>${tr('随附说明')} <small>${tr('与原文分开保留')}</small><textarea rows="2" name="note" maxlength="3000"></textarea></label></details>
    ${attach ? `<p class="tip">${tr('保存后在助手里切到这份原文，保留未发送的问题。确认发送后才会提问。')}</p>` : ''}
    <p class="tip">${icon('info', 14)} ${tr('保存后可直接查原文。整理稿、专题和经验须另行审核。')}</p>
  </div>${footer(tr('预览资料'))}</form>
  <section id="intake-preview" hidden></section>`,
    'intake-dialog',
  );
  const form = $('#intake'),
    file = $('#new-file'),
    drop = $('#drop');
  const f = form.elements,
    defaultDrop = drop.innerHTML;
  let input = 'text',
    picked = null;
  function updateKind() {
    const k = f.kind.value,
      hint = $('#type-tip');
    $('#web-field').hidden = k !== 'web';
    f.url.disabled = k !== 'web';
    hint.textContent =
      {
        note: tr('只有你的原话才选本人笔记。收录不会自动生成个人偏好。'),
        web: tr('只记录来源地址，不访问外部网站。'),
        conversation: tr('每轮以「我：」或「AI：」开头。JSON 对话保留原说话者，未署名处标注未知。'),
        memory: tr('保留外部记忆的身份，不视为本人原话。'),
        code: tr('仅保存原文与行号，不执行代码。可粘贴或上传 TXT、.mmd 和 .mermaid，独立公式请分开保存。'),
      }[k] || '';
    hint.hidden = !hint.textContent;
  }
  function selectMode(mode) {
    if (mode === 'x' || mode === 'task') {
      const body = input === 'text' ? f.text.value.trim() : '';
      const url = /^https?:\/\/\S+$/i.test(body) ? body : f.kind.value === 'web' ? f.url.value.trim() : '';
      const note = f.note.value.trim();
      const topics = f.topics.value;
      if (mode === 'x')
        return nextForm(win, () =>
          xIntake(refresh, onTask, isXUrl(url) || articleLink(url) ? url : '', null, {
            topics,
            note,
            project,
          }),
        );
      return nextForm(win, () =>
        requestIntake(onTask, url, topics, note || (!url && body.length <= 3000 ? body : ''), project),
      );
    }
    input = mode;
    for (const el of $$('[data-input]', form))
      el.setAttribute('aria-pressed', String(mode === el.dataset.input));
    $('#text-field').hidden = mode !== 'text';
    $('#file-field').hidden = mode !== 'file';
    f.text.required = mode === 'text';
    err(form, '');
    updateKind();
    (mode === 'file' ? drop : f.text).focus({ preventScroll: true });
  }
  function choose(files) {
    if (!files?.length) return;
    picked = null;
    err(form, '');
    drop.innerHTML = defaultDrop;
    if (files.length !== 1) return err(form, tr('一次请只选择一份资料。'));
    const doc = files[0],
      ext = doc.name.match(/\.[^.]+$/)?.[0].toLowerCase();
    if (!accepted.split(',').includes(ext))
      return err(form, tr('这个入口只收文字资料。工程、媒体、字幕和表格请保留在原项目。'));
    if (!doc.size || doc.size > 12 * 1024 * 1024) return err(form, tr('请选择非空、12 MiB 以内的文件。'));
    if (doc.name.endsWith('.bili.json') || doc.name.endsWith('.clip.json')) {
      f.kind.value = 'document';
      updateKind();
      $('#type-tip').hidden = false;
      $('#type-tip').textContent = doc.name.endsWith('.clip.json')
        ? tr('网页选摘保留原题、署名、网址和查阅日期。')
        : tr('B 站视频摘录会自动识别为外部来源，沿用文件中的标题、时间点和发布者。');
    }
    picked = doc;
    drop.innerHTML = `${icon('file', 25)}<strong>${esc(doc.name)}</strong><small>${sizeLabel(doc.size)} · ${tr('点击更换')}</small>`;
  }
  $$('[data-input]', form).forEach((el) => (el.onclick = () => selectMode(el.dataset.input)));
  f.kind.onchange = updateKind;
  updateKind();
  file.onchange = () => choose(file.files);
  drop.onclick = () => file.click();
  drop.ondragover = (e) => {
    e.preventDefault();
    drop.classList.add('dragging');
  };
  drop.ondragleave = () => drop.classList.remove('dragging');
  drop.ondrop = (e) => {
    e.preventDefault();
    drop.classList.remove('dragging');
    choose(e.dataTransfer.files);
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    err(form, '');
    const btn = $('[type=submit]', form),
      before = btn.innerHTML;
    if (input === 'file' && !picked) return err(form, tr('请先选择一份文字文件。'));
    if (input === 'text' && !f.text.value.trim()) return err(form, tr('请先粘贴正文或填写网页链接。'));
    if (input === 'text' && /^https?:\/\/\S+$/i.test(f.text.value.trim()))
      return selectMode(canX && isXUrl(f.text.value.trim()) ? 'x' : 'task');
    const data = {
      title: f.title.value.trim(),
      ...(project ? { linked: { project, path: f.path.value.trim() || undefined } } : {}),
      topics: topicValues(f.topics.value),
      note: f.note.value.trim(),
      kind: f.kind.value,
    };
    if (data.kind === 'web') data.url = f.url.value.trim();
    btn.disabled = true;
    btn.innerHTML = spin() + tr('正在解析');
    try {
      if (input === 'file') {
        data.name = picked.name;
        data.base64 = await fileToText(picked);
      } else data.text = f.text.value;
      const item = await post('preview', data);
      if (form.isConnected && win.open) present(win, form, data, item, refresh, !!attach);
    } catch (e) {
      err(form, e.message);
    } finally {
      btn.innerHTML = before;
      btn.disabled = false;
    }
  };
  if (attach?.files?.length) {
    selectMode('file');
    choose(attach.files);
  } else f.text.focus();
}
function present(win, form, data, item, refresh, attach) {
  const preview = $('#intake-preview'),
    dupe = item.duplicate,
    visible = dupe && ['source', 'pending', 'approved'].includes(dupe.status),
    restore = visible && item.linked?.change === 'restored';
  const parts = diagramBlocks(
    { filename: data.name || tr('文字资料.md'), kind: item.kind, clipping: item.clipping },
    item.parts,
  );
  form.hidden = true;
  preview.hidden = false;
  win.scrollTop = 0;
  preview.innerHTML = `<div class="modal-body">
    <div><div class="eyebrow">${tr('确认内容')}</div><h3>${esc(item.title)}</h3></div>
    ${item.linked ? `<p class="sub">${esc(item.linked.project)} · ${esc(item.linked.path)}</p>` : ''}
    ${item.linked?.change === 'updated' ? `<p class="advice">${tr('这会更新该位置的当前版本，旧版仍可查询。')}</p>` : ''}
    ${item.clipping ? `<div class="sub">${esc(item.clipping.author)} · ${esc(clipDates(item.clipping))}<br>${esc(item.url)}</div>` : ''}
    <div class="parse-stats"><strong>${item.count}</strong> ${unit('段', item.count)} <strong>${item.characters}</strong> ${tr('字符')} <span class="spacer"></span>${Object.entries(
      item.roles,
    )
      .map(([k, n]) => `<span>${esc(roleLabel(k))} ${n}</span>`)
      .join('')}</div>
    ${dupe ? `<div class="advice">${restore ? tr('这是以前的版本。确认后将把它恢复为该位置的当前版本，相关经验需重新核对。') : visible ? tr('相同资料已存在，将打开已有版本。') : tr('这份资料已被搁置或撤回。可在回收站核对归档，不会重复保存。')}</div>` : ''}
    ${item.warnings.map((w) => `<div class="advice">${esc(w)}</div>`).join('')}
    ${item.topics.length ? `<div><div class="sub">${tr('建议主题')}</div><div class="chips">${chips(item.topics)}</div></div>` : ''}
    <div class="peek"><div class="sub">${tr('原文预览')} ${item.count > item.parts.length ? `· ${tr('前')} ` + item.parts.length + ` ${unit('段', item.parts.length)}` : ''}</div>
     ${parts.map((p) => `<article><div class="meta">${esc(roleLabel(p.role))} · ${esc(p.at)}${p.time ? ' · ' + esc(p.time) : ''}</div><p>${p.diagrams ? diagramText(p.text, esc, p.diagrams) : esc(p.text)}</p></article>`).join('')}</div>
    ${data.note ? `<div><strong>${tr('随附说明')}</strong><p>${esc(data.note)}</p></div>` : ''}
    <p class="tip">${tr('分段和主题建议来自本机解析，尚未进行 AI 总结。')}</p></div>
    <div class="form-error" role="alert" hidden></div><div class="modal-foot">
     <button class="secondary" type="button" id="back-edit">${icon('prev', 16)} ${tr('返回编辑')}</button><span class="spacer"></span>
     ${!dupe || visible ? `<button class="primary" id="store">${restore ? tr('恢复为当前版本') : dupe ? (attach ? tr('在助手中打开') : tr('打开已有资料')) : attach ? tr('保存并切到本文') : tr('保存原文')}</button>` : ''}</div>`;
  const back = $('#back-edit', win);
  back.onclick = () => {
    form.hidden = false;
    preview.hidden = true;
    win.scrollTop = 0;
    $('[type=submit]', form).focus();
  };
  back.focus({ preventScroll: true });
  const save = $('#store', win);
  if (save)
    save.onclick = async () => {
      if (visible && !restore) {
        win.close();
        if (attach) return refresh(item.id);
        document.dispatchEvent(new CustomEvent('library:read', { detail: { id: item.id } }));
        return;
      }
      save.disabled = true;
      back.disabled = true;
      err(preview, '');
      try {
        const result = await post('stage', { data, fingerprint: item.fingerprint });
        if (preview.isConnected && win.open) win.close();
        await refresh(result.id);
        toast(
          restore
            ? tr('已恢复为当前版本')
            : result.duplicate
              ? tr('已存在，未重复写入')
              : tr('原文已入库，可直接查阅'),
        );
      } catch (e) {
        err(preview, e.message);
        save.disabled = false;
        back.disabled = false;
      }
    };
}
function reflect(doc, refresh) {
  const d = doc.card;
  const parts = doc.blocks.flatMap((b) =>
    b.positions.map((p) => ({ n: p.n, text: b.text.slice(p.start, p.end), time: b.time })),
  );
  const win = openModal(`${header(tr('提炼经验'), 'idea')}<form id="make"><div class="modal-body">
  <label>${tr('原文依据')} <small>${esc(d.label)}</small><select name="at">${parts.map((p) => `<option value="${p.n}">${p.time ? esc(p.time) : `${tr('第 {0} 段', p.n)}`} · ${esc(p.text.slice(0, 38))}</option>`).join('')}</select></label>
  <blockquote class="paper-note" id="chosen-part"></blockquote>
  <label>${tr('标题')}<input name="title" required maxlength="120"></label>
  ${topicInput(d.topics.slice(0, 3).join(tr('、')))}
  <label>${tr('适用条件')}<textarea name="when" required rows="2" maxlength="240"></textarea></label>
  <label>${tr('下一次怎么做')}<textarea name="action" required rows="2" maxlength="360"></textarea></label>
  <label>${tr('观察结果')} <small>${tr('谁做了什么，实际发生了什么')}</small><textarea name="result" required rows="2" maxlength="360"></textarea></label>
  <label>${tr('例外或未知')}<textarea name="exception" rows="2" required maxlength="240"></textarea></label>
  <p class="tip">${tr('经验另行审核，原文不会被改写。')}</p>
  </div>${footer(tr('提交经验待审'))}</form>`);
  const form = $('#make', win),
    f = form.elements;
  f.topics.required = true;
  const quote = () => parts.find((p) => p.n === Number(f.at.value));
  f.at.onchange = () => ($('#chosen-part').textContent = quote()?.text ?? '');
  f.at.onchange();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('button[type="submit"]', form);
    btn.disabled = true;
    err(form, '');
    try {
      const data = Object.fromEntries(new FormData(form));
      delete data.at;
      data.topics = topicValues(data.topics);
      data.refs = [{ id: d.id, part: quote().n, revision: d.revision, quote: quote().text }];
      const result = await post('experience', data);
      if (form.isConnected && win.open) win.close();
      await refresh(result.id);
      toast(result.duplicate ? tr('相同经验已存在') : tr('已提交经验待审'));
    } catch (e) {
      err(form, e.message);
    } finally {
      btn.disabled = false;
    }
  };
}

function requestIntake(onSaved, initial = '', topics = '', request = '', project) {
  const win = openModal(
    `${header(tr('交给 Agent 采集'), 'spark')}<form id="collect-request"><div class="modal-body">
     ${project ? `<p class="sub">${tr('采集到项目「{0}」', esc(project))}</p>` : ''}
     <label>${tr('查找要求')} <small>${tr('也可以只填原帖链接')}</small><textarea name="ask" maxlength="3000" rows="4"></textarea></label>
     <label>${tr('网页或 X 链接')} <small>${tr('可选')}</small><input type="url" name="url" autocomplete="off" maxlength="2048"></label>
     ${topicInput()}
     <p class="tip">${tr('先把要求保存在本机。由 Agent 接手查找，取得的原文可直接查阅，整理结果另行审核。任务本身不会成为知识。')}</p>
     </div>${footer(tr('登记采集要求'))}</form>`,
    'intake-dialog',
  );
  const form = $('#collect-request', win),
    f = form.elements;
  f.url.value = initial;
  f.topics.value = topics;
  f.ask.value =
    request ||
    (articleLink(initial) ? tr('核对这篇 X 长文对应的作者和原帖链接，保存完整正文，整理稿另行审核。') : '');
  f.ask.focus();
  form.onsubmit = async (e) => {
    e.preventDefault();
    err(form, '');
    let ask = f.ask.value.trim(),
      url = f.url.value.trim();
    if (!url && /^https?:\/\/\S+$/i.test(ask)) {
      url = ask;
      ask = '';
    }
    if (!ask && !url) return err(form, tr('请输入查找要求或原始链接。'));
    const submit = $('[type=submit]', form);
    submit.disabled = true;
    try {
      const task = await queue(project, {
        ask: ask || undefined,
        url: url || undefined,
        topics: topicValues(f.topics.value),
      });
      if (!form.isConnected || !win.open) return;
      win.close();
      await onSaved(task);
      toast(task.duplicate ? tr('已找到相同的采集要求') : tr('已登记，等待 Agent 接手'));
    } catch (e) {
      err(form, e.message);
    } finally {
      submit.disabled = false;
    }
  };
}
const queue = (project, data) =>
  project ? post('action', { name: 'ingest', project, data }) : post('request', data);
const articleLink = (value) =>
  /^https:\/\/(?:(?:www|mobile)\.)?(?:x|twitter)\.com\/[a-z0-9_]{1,15}\/article\/\d{15,20}\/?(?:[?#].*)?$/i.test(
    value,
  );
const isXUrl = (value) =>
  /^https:\/\/(?:(?:www|mobile)\.)?(?:x|twitter)\.com\/(?:[a-z0-9_]{1,15}|i\/web)\/status\/\d{15,20}\/?(?:[?#].*)?$/i.test(
    value,
  );
function xIntake(refresh, onTask, source = '', task = null, context = {}) {
  const win = openModal(
    `${header(tr('导入 X 原帖'), 'link')}<form id="x-import"><div class="modal-body">
    ${task?.project || context.project ? `<p class="sub">${tr('采集到项目「{0}」', esc(task?.project || context.project))}</p>` : ''}
    <label>${tr('X 或 Twitter 原帖链接')}<input name="url" type="url" required maxlength="2048" autocomplete="off" ${task ? 'readonly' : ''}></label>
    ${task ? '' : topicInput(context.topics)}
    ${!task && context.note ? `<label>${tr('采集说明')} <small>${tr('仅保存在本机任务中')}</small><textarea name="note" maxlength="3000" rows="2"></textarea></label>` : ''}
    <label class="x-check"><input name="summarize" type="checkbox" checked>${tr('交给 已接入的 Agent 生成简报、摘录与主题建议')}</label>
    <p class="tip">${tr('仅请求这一条原帖。优先使用已配置的 twitter-cli，否则使用公开的 FxTwitter 服务。勾选整理后会把这篇文字发给 已接入的 Agent，原文直接入库，整理稿待审。')}</p>
    <p class="tip x-state" role="status" hidden></p></div>
    ${footer(tr('读取并暂存'))}</form>`,
    'intake-dialog',
  );
  const form = $('#x-import', win),
    f = form.elements;
  f.url.value = source;
  if (f.note) f.note.value = context.note;
  f.url.focus();
  let busy = false;
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    err(form, '');
    const url = f.url.value.trim();
    if (articleLink(url)) {
      nextForm(win, () =>
        requestIntake(
          onTask,
          url,
          f.topics?.value || '',
          f.note?.value.trim(),
          task?.project || context.project,
        ),
      );
      $('#collect-request .tip', win).textContent = tr(
        '这个链接只有文章编号。请登记为查找任务，Agent 找到对应的作者原帖后才能核对正文。也可以直接粘贴带 status 的分享链接。',
      );
      return;
    }
    if (!isXUrl(url)) return err(form, tr('请粘贴含作者和 status 编号的原帖链接，不能使用文章内部编号。'));
    const clean = new URL(url);
    clean.search = '';
    clean.hash = '';
    const submit = $('[type="submit"]', form);
    busy = true;
    submit.disabled = true;
    const state = $('.x-state', form);
    state.hidden = false;
    state.innerHTML = spin() + ` ${tr('正在核对原帖。可以关闭窗口，稍后在采集任务中刷新查看。')}`;
    submit.textContent = tr('正在读取…');
    const summarize = f.summarize.checked;
    f.summarize.disabled = true;
    f.url.readOnly = true;
    try {
      const req =
        task ||
        (await queue(context.project, {
          url: clean.href,
          topics: topicValues(f.topics.value),
          ask: f.note?.value.trim() || undefined,
        }));
      const result = await post('collect-x', { requestId: req.requestId, summarize });
      const focus = form.isConnected && win.open;
      if (focus) win.close();
      if (focus) await onTask(result.id);
      else await refresh('', false, true);
      toast(
        result.state === 'partial'
          ? tr('原文已保存，简报未完成。可在采集任务里重试。')
          : result.duplicate
            ? tr('已找到原帖，沿用已有资料')
            : result.ready
              ? tr('原文已入库，整理稿待审')
              : tr('原文已入库'),
      );
    } catch (error) {
      if (form.isConnected && win.open) {
        err(form, error.message);
        state.innerHTML = `<button type="button" class="quiet">${tr('查看采集任务')}</button>`;
        $('button', state).onclick = () => {
          win.close();
          onTask();
        };
      } else toast(error.message);
    } finally {
      busy = false;
      submit.disabled = false;
      submit.textContent = tr('读取并暂存');
      f.summarize.disabled = false;
      f.url.readOnly = !!task;
    }
  };
}

function requestList(main, tasks, docs, canX = false, collecting = '') {
  const status = {
    queued: tr('待查找'),
    collecting: tr('收集中'),
    in_review: tr('整理待审'),
    reviewed: tr('已审阅'),
  };
  const x = (t) => t.url && isXUrl(t.url);
  const byId = new Map(docs.map((d) => [d.id, d]));
  main.innerHTML = `<section class="request-list"><header><h1>${tr('采集任务')} <small>${tasks.length}</small></h1>
     <button class="primary" data-do="task-add">${icon('plus', 15)}${tr('新增要求')}</button></header>
     <p class="task-lead">${tr('从问题或链接出发。复制任务交给 Agent，交回的原文可直接阅读，整理稿由你审核。')}</p>
     ${
       tasks
         .map(
           (t) => `<article class="task-item">
      <div class="task-meta"><span>${t.status === 'in_review' && !t.sources.some((s) => (byId.get(s.id)?.reviewState ?? s.status) === 'pending') ? tr('原文已入库') : status[t.status]}</span><small>${esc(t.created.slice(0, 10))}</small>${t.url ? `<a class="quiet" rel="noopener noreferrer" href="${esc(t.url)}">${esc(new URL(t.url).hostname)} ${icon('link', 13)}</a>` : ''}</div>
       <h2>${esc(x(t) && t.sources.length === 1 && /^(?:查阅该网页|Check the page and collect attributable source material)/.test(t.ask) ? t.sources[0].title : t.ask)}</h2>
       ${t.topics.length ? `<div class="chips">${t.topics.map((p) => `<span class="chip">${esc(p.replaceAll('/', ' / '))}</span>`).join('')}</div>` : ''}
       <div class="task-buttons">${x(t) && canX && ['queued', 'collecting'].includes(t.status) ? `<button class="secondary" data-do="x-open" data-id="${t.requestId}" ${collecting ? 'disabled' : ''}>${collecting === t.requestId ? tr('读取中…') : tr('导入 X 原帖')}</button>` : ''}<button class="quiet" data-copy-task="${t.requestId}">${icon('copy', 14)}${tr('复制给 Agent')}</button>${x(t) ? `<button class="quiet" data-copy-x="${t.requestId}">${icon('link', 14)}${tr('复制 X 导入命令')}</button>` : ''}</div>
       ${
         t.sources.length
           ? `<details><summary>${tr('查看 {0} 份资料', t.sources.length)}</summary>${t.sources.map((s) => `<button data-do="task-open" data-id="${s.id}" class="task-doc">${icon('file', 16)}<span>${esc(byId.get(s.id)?.label || s.title)}</span><small>${byId.get(s.id)?.reviewState === 'raw' ? tr('原文已入库') : s.status === 'pending' ? tr('整理待审') : tr('已收录')}</small>${icon('next', 15)}</button>`).join('')}</details>`
           : `<p class="tip">${t.status === 'reviewed' ? tr('已交回的资料均已放弃或撤回。') : tr('还没有交回资料。可把任务交给 Agent 或从领域调研开始。')}</p>`
       }</article>`,
         )
         .join('') || `<div class="empty">${tr('还没有采集任务')}</div>`
     }
      </section>`;
  for (const b of $$('[data-copy-task]', main))
    b.onclick = () =>
      copy(
        `${tr('在 Agentic Personal Library 项目中接手这条采集任务。先用 ./library inspect requests')} ` +
          b.dataset.copyTask +
          ` ${tr('--json 读取要求与已有来源，核对作者、出处及版本后通过 intake 提交。原件直接入库，整理稿留待本人审核，说明已覆盖和缺失的部分。')}`,
      );
  for (const b of $$('[data-copy-x]', main))
    b.onclick = () => copy('./library x --for ' + b.dataset.copyX + ' --json');
}

export { intake, reflect, requestList, requestIntake, xIntake };
