(() => {
  const host = window.chrome?.webview;
  const send = message => host?.postMessage(message);
  const elem = (tag, attrs = {}, text = '') => Object.assign(document.createElement(tag), attrs, { textContent: text });
  let prefs;
  try { prefs = JSON.parse(localStorage.getItem('shiguang-layout-v2')) || {}; } catch { prefs = {}; }
  prefs = { library: true, list: true, mode: 'edit', ...prefs };
  if (!['edit', 'read'].includes(prefs.mode)) prefs.mode = 'edit';
  let syncBusy = false, importing = false, tracking = null, trackedBooks = null, skipTracking = false, packageData = null, staged = [];

  const spacingMenu = elem('details', { id: 'noteSpacingMenu', className: 'note-spacing' });
  spacingMenu.innerHTML = `<summary>正文排版</summary>
    <div class="note-spacing-panel">
      <label>行距 <select id="noteLineHeight"><option value="">默认</option></select></label>
      <label id="customLineHeightField" hidden>自定义行距（倍） <input id="customLineHeight" type="number" step="any" inputmode="decimal" placeholder="如 0.75" aria-describedby="noteSpacingError"></label>
      <label id="paragraphGapField">段落间距 <select id="noteParagraphGap"><option value="">默认</option></select></label>
      <label id="customParagraphGapField" hidden>自定义段距（像素） <input id="customParagraphGap" type="number" step="any" min="0" inputmode="decimal" placeholder="如 5.5" aria-describedby="noteSpacingError"></label>
      <p id="noteSpacingError" role="alert" hidden></p>
      <button id="resetNoteSpacing" type="button">恢复默认</button>
    </div>`;
  const noteDocument = document.querySelector('#document');
  const spacingError = spacingMenu.querySelector('#noteSpacingError');
  const spacingControls = [
    { key: 'lineHeight', selectId: 'noteLineHeight', inputId: 'customLineHeight', presets: noteLineHeights,
      unit: ' 倍', accepts: validNoteLineHeight, error: '行距请输入大于 0 的倍数。' },
    { key: 'paragraphGap', selectId: 'noteParagraphGap', inputId: 'customParagraphGap', presets: noteParagraphGaps,
      unit: ' 像素', accepts: validNoteParagraphGap, error: '段落间距请输入 0 或正数。' },
  ].map(control => ({
    ...control,
    select: spacingMenu.querySelector('#' + control.selectId),
    input: spacingMenu.querySelector('#' + control.inputId),
  }));
  let spacingEntryId;
  function clearSpacingError() {
    spacingError.hidden = true;
    spacingError.textContent = '';
    for (const { input } of spacingControls) input.removeAttribute('aria-invalid');
  }

  function refreshSpacing(entry) {
    const values = noteSpacing(entry);
    const { lineHeight, paragraphGap } = values;
    if (spacingEntryId !== entry?.id) spacingMenu.open = false;
    spacingEntryId = entry?.id;
    for (const { key, select, input, presets } of spacingControls) {
      const value = values[key];
      const isCustom = value !== null && !presets.includes(value);
      select.value = isCustom ? 'custom' : (value ?? '');
      input.value = value ?? '';
      input.parentElement.hidden = !isCustom;
    }
    clearSpacingError();
    noteDocument.toggleAttribute('data-custom-paragraph-gap', paragraphGap !== null);
    for (const [property, value] of [
      ['--note-line-height', lineHeight],
      ['--note-paragraph-gap', paragraphGap === null ? null : paragraphGap + 'px'],
    ]) {
      if (value === null) noteDocument.style.removeProperty(property);
      else noteDocument.style.setProperty(property, value);
    }
  }

  function saveSpacing(changes) {
    const entry = current();
    if (!ready || !entry || syncBusy || prefs.mode === 'read') return;
    const spacing = { ...entry.spacing };
    let changed = false;
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) {
        if (Object.hasOwn(spacing, key)) { delete spacing[key]; changed = true; }
      } else if (spacing[key] !== value) { spacing[key] = value; changed = true; }
    }
    if (Object.keys(spacing).length) entry.spacing = spacing;
    else delete entry.spacing;
    refreshSpacing(entry);
    if (changed) persist();
  }

  for (const { key, select, input, presets, unit, accepts, error } of spacingControls) {
    for (const value of presets) select.add(new Option(value + unit, value));
    select.add(new Option('自定义…', 'custom'));
    select.onchange = () => {
      if (select.value === 'custom') {
        input.parentElement.hidden = false;
        input.focus();
        input.select();
        placeSpacingMenu();
      } else saveSpacing({ [key]: select.value === '' ? null : Number(select.value) });
    };
    function saveCustom() {
      if (!accepts(input.valueAsNumber)) {
        input.setAttribute('aria-invalid', 'true');
        spacingError.textContent = error;
        spacingError.hidden = false;
        placeSpacingMenu();
        return;
      }
      saveSpacing({ [key]: input.valueAsNumber });
    }
    input.oninput = clearSpacingError;
    input.onchange = saveCustom;
    input.onkeydown = event => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        saveCustom();
      }
    };
  }
  spacingMenu.querySelector('#resetNoteSpacing').onclick = () => saveSpacing({ lineHeight: null, paragraphGap: null });
  spacingMenu.addEventListener('keydown', event => {
    if (event.key === 'Escape' && spacingMenu.open) {
      event.stopPropagation();
      refreshSpacing(current());
      spacingMenu.open = false;
      spacingMenu.querySelector('summary').focus();
    }
  });
  document.addEventListener('click', event => {
    if (!spacingMenu.contains(event.target)) spacingMenu.open = false;
  });
  const spacingPanel = spacingMenu.querySelector('.note-spacing-panel');
  function placeSpacingMenu() {
    if (!spacingMenu.open) return;
    const anchor = spacingMenu.getBoundingClientRect();
    const offset = Math.max(8 - anchor.left, Math.min(0, innerWidth - spacingPanel.offsetWidth - anchor.left - 8));
    spacingPanel.style.left = offset + 'px';
    spacingPanel.classList.toggle('above', anchor.bottom + spacingPanel.offsetHeight + 8 > innerHeight && anchor.top > spacingPanel.offsetHeight + 8);
  }
  spacingMenu.addEventListener('toggle', placeSpacingMenu);
  new ResizeObserver(placeSpacingMenu).observe(spacingPanel);

  const layoutBar = elem('div', { className: 'layout-controls' });
  layoutBar.innerHTML = '<button id="toggleLibrary" title="折叠 / 展开日记本">◧ 日记本</button><button id="toggleList" title="折叠 / 展开笔记列表">☷ 列表</button><span class="layout-divider"></span><button id="layoutEdit">可视化排版</button><button id="layoutRead">阅读</button>';
  document.querySelector('.editor-top').prepend(layoutBar);
  const editor = document.querySelector('#editor');
  const reader = elem('article', { id: 'readingContent', className: 'rendered', tabIndex: 0 });
  reader.setAttribute('aria-label', '日记阅读');
  editor.after(reader);

  const main = document.querySelector('main'), header = document.querySelector('.editor-top');
  const dock = elem('div', { className: 'format-dock' });
  const panel = elem('div', { id: 'editorFormatPanel', className: 'editor-format-panel' });
  panel.innerHTML = '<div class="format-panel-header"><button type="button" id="formatDrag" title="拖动浮动面板">⠿ 移动工具栏</button><button type="button" id="formatDock" hidden>停靠</button></div>';
  const toolbar = document.querySelector('.toolbar');
  toolbar.before(dock);
  dock.append(panel);
  panel.append(toolbar);
  toolbar.append(spacingMenu);

  const imageTools = $('#imageTools');
  const imageWidth = elem('input', { id: 'imageWidth', type: 'range', min: '1', max: '100' });
  const widthLabel = elem('label', {}, '图片宽度');
  const widthValue = elem('output');
  widthValue.setAttribute('for', 'imageWidth');
  widthLabel.append(imageWidth);
  imageTools.replaceChildren(widthLabel, widthValue, $('#imageView'), $('#imageRemove'));
  panel.append(imageTools);

  function showImageWidth() {
    widthValue.value = imageWidth.value + '%';
    imageWidth.setAttribute('aria-valuetext', widthValue.value);
  }
  editor.onclick = event => {
    chosenImage = event.target instanceof HTMLImageElement ? event.target : null;
    imageTools.hidden = !chosenImage;
    if (!chosenImage) return;
    imageWidth.value = validImageWidth(chosenImage.style.width) ? parseInt(chosenImage.style.width, 10) : 100;
    showImageWidth();
  };
  imageWidth.oninput = () => {
    if (!editor.contains(chosenImage)) { imageTools.hidden = true; return; }
    showImageWidth();
    chosenImage.style.width = widthValue.value;
  };
  imageWidth.onchange = () => { if (editor.contains(chosenImage)) save({ target: editor }); };

  let drag = null;

  function placePanel(x, y) {
    panel.style.left = Math.max(6, Math.min(x, innerWidth - panel.offsetWidth - 6)) + 'px';
    panel.style.top = Math.max(6, Math.min(y, innerHeight - panel.offsetHeight - 6)) + 'px';
    placeSpacingMenu();
  }
  function floatPanel() {
    const bounds = panel.getBoundingClientRect();
    panel.style.width = Math.min(bounds.width, 720) + 'px';
    panel.classList.add('floating');
    document.body.append(panel);
    document.querySelector('#formatDock').hidden = false;
    placePanel(bounds.left, bounds.top);
  }
  document.querySelector('#formatDock').onclick = () => {
    panel.classList.remove('floating');
    for (const property of ['left', 'top', 'width']) panel.style.removeProperty(property);
    dock.append(panel);
    document.querySelector('#formatDock').hidden = true;
  };
  const grip = document.querySelector('#formatDrag');
  grip.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    event.preventDefault();
    if (!panel.classList.contains('floating')) floatPanel();
    const bounds = panel.getBoundingClientRect();
    drag = { id: event.pointerId, x: event.clientX - bounds.left, y: event.clientY - bounds.top };
    grip.setPointerCapture(event.pointerId);
  });
  grip.addEventListener('pointermove', event => {
    if (drag?.id === event.pointerId) placePanel(event.clientX - drag.x, event.clientY - drag.y);
  });
  grip.addEventListener('lostpointercapture', () => { drag = null; });
  grip.onclick = () => { if (!panel.classList.contains('floating')) floatPanel(); };
  new ResizeObserver(() => main.style.setProperty('--editor-header-height', header.offsetHeight + 'px')).observe(header);
  new ResizeObserver(() => {
    if (panel.classList.contains('floating') && !panel.hidden) placePanel(panel.offsetLeft, panel.offsetTop);
  }).observe(panel);
  addEventListener('resize', () => {
    if (panel.classList.contains('floating') && !panel.hidden) placePanel(panel.offsetLeft, panel.offsetTop);
    else placeSpacingMenu();
  });

  function updateNoteView() {
    const entry = current();
    refreshSpacing(entry);
    const reading = prefs.mode === 'read';
    panel.hidden = reading || !entry;
    dock.hidden = reading || !entry;
    editor.hidden = reading;
    reader.hidden = !reading;
    if (reading && entry) {
      reader.innerHTML = derivedHtml(entry);
      renderCodeBlocks(reader, false, true);
    }
  }
  function applyLayout() {
    document.body.classList.remove('focus');
    document.body.classList.toggle('hide-library', !prefs.library);
    document.body.classList.toggle('hide-list', !prefs.list);
    document.body.dataset.writing = prefs.mode;
    document.querySelector('#toggleLibrary').setAttribute('aria-pressed', String(prefs.library));
    document.querySelector('#toggleList').setAttribute('aria-pressed', String(prefs.list));
    for (const [id, mode] of [['layoutEdit', 'edit'], ['layoutRead', 'read']]) {
      const button = document.querySelector('#' + id);
      button.classList.toggle('active', prefs.mode === mode);
      button.setAttribute('aria-pressed', String(prefs.mode === mode));
    }
    document.querySelector('#focus').textContent = !prefs.library && !prefs.list ? '⛶ 恢复侧栏' : '⛶ 专注书写';
    const reading = prefs.mode === 'read';
    document.querySelector('#title').readOnly = reading;
    document.querySelector('#tags').readOnly = reading;
    for (const id of ['date', 'book', 'mood']) document.querySelector('#' + id).disabled = reading;
    localStorage.setItem('shiguang-layout-v2', JSON.stringify(prefs));
    updateNoteView();
  }
  function toggle(part) { prefs[part] = !prefs[part]; applyLayout(); }
  function setMode(mode) {
    prefs.mode = mode === 'read' ? 'read' : 'edit';
    spacingMenu.open = false;
    applyLayout();
  }
  document.querySelector('#toggleLibrary').onclick = () => toggle('library');
  document.querySelector('#toggleList').onclick = () => toggle('list');
  document.querySelector('#layoutEdit').onclick = () => setMode('edit');
  document.querySelector('#layoutRead').onclick = () => setMode('read');
  document.querySelector('#focus').onclick = () => { const show = !prefs.library && !prefs.list; prefs.library = show; prefs.list = show; applyLayout(); };
  document.addEventListener('keydown', event => {
    if (event.ctrlKey && event.key.toLowerCase() === 'k') { prefs.list = true; applyLayout(); }
    if (event.key === 'Escape' && !document.querySelector('dialog[open]') && !prefs.library && !prefs.list) { prefs.library = true; prefs.list = true; applyLayout(); }
  });
  const refreshWritingMode = refreshMode;
  refreshMode = function () { refreshWritingMode(); updateNoteView(); };

  // Track edits/deletions for three-way Git merging without changing existing IDs.
  const signature = ({ modifiedAt, ...entry }) => copyRecord(entry);
  function resetTracking() { tracking = new Map(state.entries.map(e => [e.id, signature(e)])); trackedBooks = new Set(state.books); }
  const beforePersist = persist;
  function trackEntry(entry, now) {
    const prior = tracking.get(entry.id);
    if (sameRecord(prior, signature(entry))) return;
    if (prior) entry.modifiedAt = now;
    else entry.modifiedAt ||= now;
    entry.createdAt ||= now;
    tracking.set(entry.id, signature(entry));
  }
  persist = function (change) {
    if (tracking && !skipTracking && change?.entry) {
      trackEntry(change.entry, new Date().toISOString());
      return beforePersist(change);
    }
    if (tracking && !skipTracking) {
      const now = new Date().toISOString(), ids = new Set(state.entries.map(e => e.id));
      state.tombstones = Array.isArray(state.tombstones) ? state.tombstones : [];
      state.bookTombstones = Array.isArray(state.bookTombstones) ? state.bookTombstones : [];
      for (const name of trackedBooks || []) if (!state.books.includes(name) && !state.bookTombstones.some(t => t.name === name)) state.bookTombstones.push({ name, deletedAt: now });
      state.bookTombstones = state.bookTombstones.filter(t => !state.books.includes(t.name));
      const deleted = new Set(state.tombstones.map(t => t.id));
      for (const id of tracking.keys()) {
        if (ids.has(id)) continue;
        if (!deleted.has(id)) state.tombstones.push({ id, deletedAt: now });
        tracking.delete(id);
      }
      for (const entry of state.entries) trackEntry(entry, now);
      trackedBooks = new Set(state.books);
    } else {
      resetTracking();
    }
    return beforePersist(change);
  };

  const side = document.querySelector('.sidebar-bottom');
  const dayOneButton = elem('button', { id: 'dayOneOpen' }, '↥　导入 JSON');
  const gitButton = elem('button', { id: 'gitOpen' }, '⇄　远程保存');
  side.prepend(dayOneButton, gitButton);
  const dayDialog = elem('dialog', { id: 'dayOneDialog', className: 'feature-dialog' });
  dayDialog.innerHTML = '<form method="dialog"><button class="close" aria-label="关闭">×</button></form><h2>导入 JSON</h2><p class="muted">选择包含 entries 条目数组的日记导出 JSON，也可以选择包含这些 JSON 和照片的 ZIP。导入时保留日期、标签、星标和可匹配的照片。</p><button id="chooseDayOne" class="primary">选择 JSON / ZIP 文件</button><label class="feature-field">导入到<select id="dayOneBook"></select></label><label class="check-field"><input id="dayOneKeepBooks" type="checkbox" checked> 有日记本名称时保留原分类</label><div id="dayOneStatus" class="feature-status" aria-live="polite">尚未选择文件。</div><div id="dayOnePreview" class="preview"></div><button id="confirmDayOne" class="primary" disabled>确认导入</button>';
  document.body.append(dayDialog);
  function openDayOne() {
    if (!ready || syncBusy) return;
    document.querySelector('#dayOneBook').innerHTML = state.books.map(b => '<option>' + esc(b) + '</option>').join('');
    if (!dayDialog.open) dayDialog.showModal();
  }
  dayOneButton.onclick = openDayOne;
  document.querySelector('#chooseDayOne').onclick = () => { document.querySelector('#dayOneStatus').textContent = '正在读取文件…'; send({ kind: 'dayone-select' }); };
  const dateInZone = (value, zone) => {
    const date = new Date(value); if (!Number.isFinite(+date)) throw new Error('有条目缺少有效创建日期');
    try {
      const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone || 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date).map(p => [p.type, p.value]));
      return `${parts.year}-${parts.month}-${parts.day}`;
    } catch { return date.toISOString().slice(0, 10); }
  };
  function stageDayOne(pkg) {
    const photos = new Map();
    for (const photo of pkg.photos || []) { photos.set(photo.name.toLowerCase(), photo); photos.set(photo.stem.toLowerCase(), photo); }
    const warnings = [...(pkg.warnings || [])];
    const entries = [];
    for (const doc of pkg.documents || []) {
      if (!Array.isArray(doc.data?.entries)) throw new Error('日记 JSON 的 entries 必须是数组');
      for (const raw of doc.data.entries) {
        if (!raw || typeof raw.text !== 'string' || typeof raw.uuid !== 'string') throw new Error('条目缺少 text 或 uuid；没有导入任何条目');
        const used = new Set(), matched = new Map();
        for (const photo of raw.photos || []) {
          const names = [photo.identifier, photo.md5, photo.filename, photo.fileName, photo.uuid].filter(Boolean).map(String);
          const found = names.map(n => photos.get(n.toLowerCase()) || photos.get(n.toLowerCase().replace(/\.[^.]+$/, ''))).find(Boolean);
          if (found) for (const name of names) matched.set(name.toLowerCase(), found);
          else warnings.push('「' + raw.text.split('\n')[0].slice(0, 40) + '」有照片未在导出包中找到');
        }
        const converted = raw.text.replace(/!\[([^\]]*)\]\((dayone(?:-moment)?:\/\/[^)]+)\)/gi, (_, alt, uri) => {
          const names = uri.replace(/^.*?:\/\//, '').split('/').filter(Boolean).reverse();
          const photo = names.map(n => matched.get(n.toLowerCase()) || photos.get(n.toLowerCase())).find(Boolean);
          if (!photo) { warnings.push('有图片引用缺少对应文件'); return '[图片未找到：' + alt + ']'; }
          used.add(photo.name); return '![' + alt + '](' + photo.src + ')';
        });
        let html = clean(window.marked ? marked.parse(converted, { breaks: true, gfm: true }) : markdown(converted));
        for (const photo of new Set(matched.values())) if (!used.has(photo.name)) html += '<p><img src="' + photo.src + '" alt="' + esc(photo.name) + '"></p>';
        const unsupported = ['videos', 'audios', 'pdfAttachments'].reduce((sum, key) => sum + (Array.isArray(raw[key]) ? raw[key].length : 0), 0);
        if (unsupported) warnings.push('有音视频或 PDF 附件暂不展示，元数据已保留');
        const title = raw.text.split(/\r?\n/).find(l => l.trim())?.replace(/^#{1,6}\s*/, '').replace(/\\([\\`*_{}\[\]()#+\-.!>])/g, '$1').slice(0, 160) || '导入的日记';
        let journal = raw.journalName || raw.journal?.name || doc.journal;
        if (typeof journal !== 'string' || /^(journal|entries|export)$/i.test(journal)) journal = '';
        entries.push({ id: 'dayone-' + raw.uuid.toLowerCase(), dayOneUUID: raw.uuid, title, date: dateInZone(raw.creationDate, raw.timeZone), createdAt: raw.creationDate, modifiedAt: raw.modifiedDate || raw.creationDate, book: journal, mood: '☁ 平平淡淡', tags: (raw.tags || []).filter(t => typeof t === 'string').join(', '), star: !!raw.starred, source: html, html, mode: 'html', htmlView: 'visual', originalSource: raw.text, originalFormat: 'md', dayOne: structuredClone(raw) });
      }
    }
    return { entries, warnings: [...new Set(warnings)] };
  }
  function receivePackage(pkg) {
    packageData = pkg;
    const result = stageDayOne(pkg); staged = result.entries;
    const existing = new Set(state.entries.filter(e => e.dayOneUUID && !e.conflictOf).map(e => e.dayOneUUID.toLowerCase()));
    const duplicates = staged.filter(e => existing.has(e.dayOneUUID.toLowerCase())).length;
    document.querySelector('#dayOneStatus').textContent = `找到 ${staged.length} 篇；已有 ${duplicates} 篇将跳过。` + (result.warnings.length ? '\n' + result.warnings.join('\n') : '');
    document.querySelector('#dayOnePreview').innerHTML = staged.slice(0, 3).map(e => '<h3>' + esc(e.title) + '</h3><small>' + esc(e.date) + '</small>' + e.html).join('<hr>');
    document.querySelector('#confirmDayOne').disabled = !staged.length;
  }
  document.querySelector('#confirmDayOne').onclick = async () => {
    if (importing || syncBusy) return;
    importing = true; document.querySelector('#confirmDayOne').disabled = true;
    try {
      const existing = new Set(state.entries.filter(e => e.dayOneUUID && !e.conflictOf).map(e => e.dayOneUUID.toLowerCase()));
      const removed = new Set((state.tombstones || []).map(t => t.id));
      const incoming = [];
      for (const entry of staged) {
        const id = entry.dayOneUUID.toLowerCase(); if (existing.has(id) || removed.has(entry.id)) continue;
        const e = structuredClone(entry);
        e.book = document.querySelector('#dayOneKeepBooks').checked && e.book ? e.book : document.querySelector('#dayOneBook').value;
        existing.add(id); incoming.push(e);
      }
      state.books = [...new Set([...state.books, ...incoming.map(e => e.book)])];
      state.entries.unshift(...incoming); if (incoming.length) selected = incoming[0].id;
      if (!(await persist())) throw new Error('本地保存失败，请立即导出备份');
      books(); setView('all'); load(); dayDialog.close(); toast(`已导入 ${incoming.length} 篇，跳过 ${staged.length - incoming.length} 篇重复或已删除记录`);
      staged = []; packageData = null;
    } catch (error) { document.querySelector('#dayOneStatus').textContent = error.message; }
    finally { importing = false; document.querySelector('#confirmDayOne').disabled = !staged.length; }
  };

  const gitDialog = elem('dialog', { id: 'gitDialog', className: 'feature-dialog' });
  gitDialog.innerHTML = `
    <form method="dialog"><button class="close" aria-label="关闭">×</button></form>
    <h2 id="gitDialogTitle">Git 导入与导出</h2>
    <p class="muted">使用 GitHub 私有仓库 main 分支的 shiguang/ 目录保存日记。</p>
    <label class="feature-field">仓库 SSH 地址<input id="gitRemote" placeholder="git@github.com:用户名/仓库.git" spellcheck="false"></label>
    <label class="feature-field">SSH 私钥<div class="key-row"><input id="gitKeyPath" readonly placeholder="留空则使用已配置的 SSH agent"><button id="gitChooseKey">选择私钥文件</button><button id="gitClearKey">清除</button></div></label>
    <p class="muted">加密私钥可在此解锁，密码仅本次运行有效。</p>
    <div class="git-actions"><button id="gitSave">保存绑定</button><button id="gitTest">测试连接</button><button id="gitTerminal">打开 Git 目录终端</button></div>
    <div class="git-actions git-transfer-actions">
      <button id="gitImport" aria-describedby="gitImportHelp">Git 导入</button>
      <button id="gitSync" aria-describedby="gitExportHelp">Git 导出</button>
    </div>
    <p class="muted"><span id="gitImportHelp">Git 导入将远程日记合并到本机。</span> <span id="gitExportHelp">Git 导出会先合并两端日记，再上传正文和图片。</span> 两种操作都会应用已同步的删除记录，并保留冲突副本。</p>
    <div id="gitStatus" class="feature-status" aria-live="polite">尚未绑定仓库。</div>`;
  gitDialog.setAttribute('aria-labelledby', 'gitDialogTitle');
  document.body.append(gitDialog);
  if (host?.platform === 'android') $('#gitTerminal').hidden = true;
  const gitPort = elem('label', { className: 'feature-field' });
  gitPort.innerHTML = 'SSH 连接端口<select id="gitSshPort"><option value="22">22 · 默认</option><option value="443">443 · ssh.github.com</option></select>';
  gitDialog.querySelector('#gitRemote').parentElement.after(gitPort);
  const unlockRow = elem('div', { className: 'git-actions' });
  unlockRow.innerHTML = '<button id="gitPassphrase" type="button">输入私钥密码</button><span id="gitPassphraseState" class="muted" role="status"></span>';
  gitDialog.querySelector('#gitKeyPath').closest('label').after(unlockRow);
  const keyState = unlocked => { $('#gitPassphraseState').textContent = unlocked ? '已解锁 · 本次运行有效' : ''; };
  let savedConfig = null, pendingSync = null, stagedSync = false;
  const config = () => ({ remote: $('#gitRemote').value.trim(), keyPath: $('#gitKeyPath').value,
    sshPort: $('#gitSshPort').value, ...(stagedSync ? { branch: $('#gitBranch').value.trim() || 'main' } : {}) });
  const gitStatus = message => { document.querySelector('#gitStatus').textContent = message; };
  function lockSync(value) {
    syncBusy = value; document.body.classList.toggle('sync-running', value);
    for (const id of ['gitSave', 'gitTest', 'gitImport', 'gitSync', 'gitTerminal', 'gitChooseKey', 'gitClearKey', 'gitPassphrase']) document.querySelector('#' + id).disabled = value;
    document.querySelector('main').inert = value;
    document.querySelector('.sidebar').inert = value;
    document.querySelector('.timeline').inert = value;
    for (const id of ['gitRemote', 'gitSshPort']) document.querySelector('#' + id).disabled = value;
    if ($('#gitBranch')) $('#gitBranch').disabled = value;
    if ($('#gitSyncMode')) $('#gitSyncMode').disabled = value;
    if ($('#gitBindingHistory')) $('#gitBindingHistory').disabled = value;
  }
  async function applyJournalState(value, preserveSelection = true) {
    if (!validState(value) || new Set(value.entries.map(e => e.id)).size !== value.entries.length)
      throw new Error('合并结果格式无效，本机日记未改动');
    const oldState = state, oldSelected = selected, oldView = view;
    const merged = structuredClone({ ...state, ...value });
    for (const entry of merged.entries) { ensureSource(entry); entry.html = derivedHtml(entry); }
    delete merged.version;
    state = merged;
    selected = preserveSelection && merged.entries.some(e => e.id === oldSelected) ? oldSelected : merged.entries[0]?.id;
    let ok = false;
    skipTracking = true;
    try { ok = await persist(); }
    finally {
      skipTracking = false;
      if (!ok) { state = oldState; selected = oldSelected; resetTracking(); }
    }
    if (!ok) throw new Error('本机保存失败，视图已恢复。');
    books();
    setView(['all', 'today', 'star'].includes(oldView) || state.books.includes(oldView) ? oldView : 'all');
    load();
  }
  function openGit(mode = 'export') {
    if (document.querySelector('dialog[open]')) return;
    const importingGit = mode === 'import';
    $('#gitImport').classList.toggle('primary', importingGit);
    $('#gitSync').classList.toggle('primary', !importingGit);
    gitDialog.showModal();
    $(importingGit ? '#gitImport' : '#gitSync').focus();
    send({ kind: 'git-config' });
  }
  gitButton.onclick = () => openGit();
  document.querySelector('#gitChooseKey').onclick = () => send({ kind: 'git-key-select' });
  document.querySelector('#gitClearKey').onclick = () => { $('#gitKeyPath').value = ''; keyState(false); send({ kind: 'git-key-clear' }); };
  $('#gitPassphrase').onclick = () => {
    if (syncBusy) return;
    const keyPath = $('#gitKeyPath').value;
    if (!keyPath) return gitStatus('请先选择 SSH 私钥文件。');
    lockSync(true);
    gitStatus('等待验证私钥密码…');
    send({ kind: 'git-passphrase', keyPath });
  };
  document.querySelector('#gitSave').onclick = () => send({ kind: 'git-save', config: config() });
  document.querySelector('#gitTest').onclick = () => { if (syncBusy) return; lockSync(true); gitStatus('正在测试 SSH 连接…'); send({ kind: 'git-test', config: config() }); };
  $('#gitTerminal').onclick = () => {
    if (syncBusy) return;
    lockSync(true);
    gitStatus('正在准备 Git 目录…');
    send({ kind: 'git-terminal', config: config() });
  };
  async function syncGit(mode = 'export') {
    if (syncBusy || !ready || importing || window.shiguangDeletion?.busy || window.shiguangTransfer?.busy) return;
    if (!gitDialog.open) { openGit(mode); return; }
    if (!savedConfig || !savedConfig.remote || JSON.stringify(config()) !== JSON.stringify(savedConfig)) {
      gitStatus('请先保存仓库绑定。');
      return;
    }
    lockSync(true);
    try {
      const flushed = window.noteOneStorage ? await window.noteOneStorage.flush() : (await queue, lastSaved >= revision);
      if (!flushed || imageBusy) throw new Error('请等待图片处理和本机保存完成。');
      if (stagedSync && window.noteOneGitWorkflow) {
        window.noteOneGitWorkflow.begin(mode, JSON.stringify({ version: 1, ...state }));
        return;
      }
      const importingGit = mode === 'import';
      gitStatus(importingGit ? '正在读取远程仓库并合并到本机…' : '正在拉取、合并并上传到远程仓库…');
      send({ kind: importingGit ? 'git-import' : 'git-sync', text: JSON.stringify({ version: 1, ...state }) });
    } catch (error) {
      gitStatus(error.message);
      lockSync(false);
    }
  }
  $('#gitImport').onclick = () => syncGit('import');
  $('#gitSync').onclick = () => syncGit('export');
  gitDialog.addEventListener('cancel', event => { if (syncBusy) event.preventDefault(); });
  gitDialog.querySelector('form').onsubmit = event => { if (syncBusy) event.preventDefault(); };
  host?.addEventListener('message', async event => {
    const m = event.data;
    try {
      if (m.kind === 'dayone-package') receivePackage(m.package);
      if (m.kind === 'dayone-cancelled') document.querySelector('#dayOneStatus').textContent = '已取消选择文件。';
      if (m.kind === 'dayone-error') document.querySelector('#dayOneStatus').textContent = m.message;
      if (m.kind === 'git-key-selected') { $('#gitKeyPath').value = m.path; keyState(m.keyUnlocked); }
      if (m.kind === 'git-passphrase-result') { keyState(m.keyUnlocked); gitStatus(m.message); lockSync(false); }
      if (m.kind === 'git-config-result' || m.kind === 'git-config-saved') {
        const c = m.config;
        stagedSync = !!m.stagedSync && !!window.noteOneGitWorkflow;
        $('#gitRemote').value = c.remote || ''; $('#gitKeyPath').value = c.keyPath || '';
        document.querySelector('#gitSshPort').value = String(c.sshPort) === '443' ? '443' : '22';
        if ($('#gitBranch')) $('#gitBranch').value = c.branch || 'main';
        window.noteOneGitWorkflow?.configure(stagedSync, m.pendingStage);
        keyState(m.keyUnlocked);
        savedConfig = config();
        gitStatus(m.kind === 'git-config-saved' ? '绑定已保存。' : c.remote ? '已绑定仓库。' : '尚未绑定仓库。');
      }
      if (m.kind === 'git-test-result') { gitStatus(m.message); lockSync(false); }
      if (m.kind === 'git-terminal-result') {
        gitStatus('已在 NoteOne 的 Git 目录打开 PowerShell。');
        lockSync(false);
      }
      if (m.kind === 'git-error' && !window.noteOneGitWorkflow?.handlesError) { gitStatus(m.message); pendingSync = null; lockSync(false); }
      if (m.kind === 'git-sync-result') {
        const result = m.result;
        if (!validState(result.state)) throw new Error('合并结果格式无效，本机日记未改动');
        const oldState = state, oldSelected = selected;
        const merged = structuredClone(result.state);
        for (const e of merged.entries) { ensureSource(e); e.html = derivedHtml(e); }
        state = merged;
        selected = state.entries.some(e => e.id === oldSelected) ? oldSelected : state.entries[0]?.id;
        skipTracking = true;
        const ok = await persist(); skipTracking = false;
        if (!ok) { state = oldState; selected = oldSelected; resetTracking(); throw new Error('本机保存失败，视图已恢复。'); }
        books(); setView('all'); load();
        pendingSync = { conflicts: result.conflicts, mode: m.mode };
        send({ kind: 'git-ack', workspace: result.workspace, token: result.token });
      }
      if (m.kind === 'git-ack-result') {
        const completed = pendingSync?.mode === 'import' ? 'Git 导入完成，已保存到本机' : 'Git 导出完成，已同步到远程仓库';
        gitStatus(completed + '。本机共有 ' + state.entries.length + ' 篇日记。' + (pendingSync?.conflicts ? `保留 ${pendingSync.conflicts} 份冲突副本，可搜索“合并冲突”。` : ''));
        lockSync(false); pendingSync = null; toast(completed);
      }
    } catch (error) {
      skipTracking = false;
      if (m.kind.startsWith('dayone')) document.querySelector('#dayOneStatus').textContent = error.message;
      else { gitStatus(error.message); pendingSync = null; lockSync(false); }
    }
  });
  // Keyboard handlers from the original app must not modify state during sync.
  document.addEventListener('keydown', event => {
    if ((gitDialog.open || window.noteOneGitWorkflow?.isOpen) && (event.ctrlKey || event.metaKey) && ['n', 's', 'k'].includes(event.key.toLowerCase())) { event.preventDefault(); event.stopImmediatePropagation(); }
  }, true);
  window.shiguangFeatures = { openDayOne, openGit, syncGit, toggle, setMode, refreshTracking: resetTracking, isBusy: () => syncBusy || importing || !!window.shiguangDeletion?.busy, resetLayout() { Object.assign(prefs, { library: true, list: true }); setMode('edit'); }, stageDayOne, receivePackage };
  window.noteOneGitHost = { dialog: gitDialog, lock: lockSync, status: gitStatus, apply: applyJournalState,
    get ready() { return ready && !!window.shiguangStorageHealthy; }, get busy() { return syncBusy || importing || !!window.shiguangDeletion?.busy || !!window.shiguangTransfer?.busy; } };
  applyLayout();
  const initialized = setInterval(() => {
    if (ready) { resetTracking(); updateNoteView(); }
    if (window.shiguangStorageHealthy !== undefined) clearInterval(initialized);
  }, 50);
})();
