(() => {
  const formats = window.shiguangTransferFormats;
  const noteFormats = [
    ['html', 'HTML'], ['md', 'Markdown'], ['json', 'JSON'], ['txt', 'TXT · 纯文字'],
    ['docx', 'Word (.docx)'], ['pdf', 'PDF'], ['pptx', 'PowerPoint (.pptx)'],
  ];
  const dialog = document.createElement('dialog');
  dialog.className = 'transfer-dialog';
  dialog.setAttribute('aria-labelledby', 'transferTitle');
  dialog.innerHTML = `
    <header><h2 id="transferTitle"></h2><button type="button" id="transferClose" aria-label="关闭">×</button></header>
    <div id="transferScope" class="transfer-scope" aria-label="选择操作对象">
      <button type="button" data-scope="book">日记本</button><button type="button" data-scope="note">日记</button>
    </div>
    <p id="transferContext" class="muted" hidden></p>
    <div id="transferOptions">
      <label id="transferBookField">日记本<select id="transferBook"></select></label>
      <label id="transferNameField">新日记本名称<input id="transferName" maxlength="30" placeholder="选择文件后自动填写"></label>
      <label id="transferNoteField">日记<select id="transferNote"></select></label>
      <label id="transferPackageField">导出方式<select id="transferPackage"><option value="zip">ZIP 压缩包</option><option value="folder">文件夹</option></select></label>
      <label>日记格式<select id="transferFormat"></select></label>
    </div>
    <p id="transferHint" class="muted" hidden></p>
    <input type="file" id="transferFiles" hidden>
    <p id="transferStatus" role="status"></p>
    <div class="transfer-actions">
      <button type="button" id="transferLegacy" hidden>旧版 JSON / ZIP</button>
      <button type="button" id="transferChoose" hidden>选择文件</button>
      <button type="button" id="transferRun" class="primary"></button>
    </div>`;
  document.body.append(dialog);
  const routeDialog = document.createElement('dialog');
  routeDialog.className = 'transfer-dialog';
  routeDialog.setAttribute('aria-labelledby', 'transferRouteTitle');
  routeDialog.innerHTML = '<header><h2 id="transferRouteTitle"></h2><button type="button" aria-label="关闭">×</button></header><div class="transfer-route-actions"></div>';
  document.body.append(routeDialog);
  routeDialog.querySelector('header button').onclick = () => routeDialog.close();
  const book = $('#transferBook'), note = $('#transferNote'), format = $('#transferFormat');
  const packaging = $('#transferPackage');
  const name = $('#transferName'), files = $('#transferFiles'), status = $('#transferStatus');
  const run = $('#transferRun');
  const host = chrome.webview;
  const android = host.platform === 'android';
  const replies = new Map();
  let operation, scope, origin, pending, busy = false;
  const exporting = () => operation === 'export';
  const forBook = () => scope === 'book';
  const originalName = () => name.value.trim();

  for (const [id, label, direction] of [['transferExportOpen', '⇩　导出', 'export'], ['transferImportOpen', '↥　导入', 'import']]) {
    const button = document.createElement('button');
    button.id = id;
    button.type = 'button';
    button.textContent = label;
    button.onclick = () => openRoute(direction);
    $('.sidebar-bottom p').before(button);
  }
  for (const id of ['dayOneOpen', 'gitOpen', 'importOpen', 'backup', 'restore']) $('#' + id).hidden = true;
  $('#exportOpen').textContent = '导出此日记';
  $('#exportOpen').onclick = () => { if (current()) open('export', 'note', { entry: current() }); };

  const canOpen = () => ready && !busy && !document.querySelector('dialog[open]') && !window.shiguangFeatures?.isBusy();
  function openRoute(direction) {
    if (!canOpen()) return;
    const routes = {
      export: {
        title: '导出',
        choices: [
          ['保存', '保存到本机或通过 Git 保存到远程仓库', () => openRoute('save')],
          ['导出文件', '选择日记或日记本及文件格式', () => open('export')],
        ],
      },
      save: {
        title: '保存',
        choices: [
          ['本地保存', '立即保存到本机', () => window.shiguangSaveLocal()],
          ['远程保存（Git）', '合并并上传到已绑定的仓库', () => window.shiguangFeatures.openGit('export')],
          ...(android ? [['备份全部记录', '将全部日记保存为 JSON 备份', () => $('#backup').click()]] : []),
        ],
      },
      import: {
        title: '导入',
        choices: [
          ['本地导入', '从文件导入日记或日记本', () => open('import')],
          ['远程导入（Git）', '读取已绑定的仓库并合并到本机', () => window.shiguangFeatures.openGit('import')],
          ...(android ? [['恢复全部备份', '从 NoteOne JSON 备份恢复笔记', () => $('#restore').click()]] : []),
          ...(android ? [['本机自动备份', '选择日期，将备份合并到当前记录', () => window.shiguangAndroidBackups.open()]] : []),
        ],
      },
    };
    const { title, choices } = routes[direction];
    $('#transferRouteTitle').textContent = title;
    const actions = routeDialog.querySelector('.transfer-route-actions');
    actions.replaceChildren(...choices.map(([label, detail, action]) => {
      const button = document.createElement('button');
      button.type = 'button';
      const description = document.createElement('small');
      description.textContent = detail;
      button.append(label, description);
      button.onclick = () => { routeDialog.close(); action(); };
      return button;
    }));
    if (direction === 'save') {
      const back = document.createElement('button');
      back.type = 'button';
      back.className = 'transfer-route-back';
      back.textContent = '返回';
      back.onclick = () => { routeDialog.close(); openRoute('export'); };
      actions.append(back);
    }
    routeDialog.showModal();
    actions.firstElementChild.focus();
  }

  function options(select, values) {
    select.replaceChildren(...values.map(([value, label]) => new Option(label, value)));
  }
  function updateNotes(id) {
    const entries = state.entries.filter(entry => entry.book === book.value);
    options(note, entries.map(entry => [entry.id, (entry.title || '无标题日记') + ' · ' + entry.date]));
    if (entries.some(entry => entry.id === id)) note.value = id;
    run.disabled = !note.value;
  }
  function updateFormat() {
    const selected = format.value;
    files.accept = (selected ? formats.extensions[selected] : Object.values(formats.extensions).flat())
      .filter(ext => forBook() || ext !== 'zip').map(ext => '.' + ext).join(',');
    const hint = $('#transferHint');
    let message = '';
    if (exporting() && forBook()) {
      message = packaging.value === 'folder'
        ? '在所选位置新建一个日记本文件夹，每篇日记保存为一个文件。'
        : '每篇日记保存为一个文件，打包进同一个 ZIP。ZIP 也包含可用于恢复整本日记的数据。';
      if (selected === 'txt') message += 'TXT 文件只保留文字。';
      if (android && selected === 'pdf') message += '批量 PDF 会将文字与图片按页面保存为图像。';
    }
    else if (selected === 'txt') message = 'TXT 只保留文字。';
    else if (android && exporting() && selected === 'pdf') message = '在系统打印界面的打印机列表中选择「另存为 PDF」。';
    else if (!exporting() && selected === 'pdf') message = 'PDF 提取可选中文字。扫描页和含图片的页面会附上页面图像。';
    else if (!exporting() && ['docx', 'pptx'].includes(selected)) message = '保留可读取的文字和图片。原文档的复杂版式可能会简化。';
    hint.textContent = message;
    hint.hidden = !message;
  }
  function layout() {
    const action = exporting() ? '导出' : '导入';
    $('#transferTitle').textContent = origin.entry ? '导出此日记' : action + (forBook() ? '日记本' : '日记');
    $('#transferScope').hidden = !!(origin.entry || origin.groupId);
    for (const tab of $$('#transferScope button')) tab.setAttribute('aria-pressed', tab.dataset.scope === scope);
    $('#transferBookField').hidden = !!(origin.entry || origin.groupId || (!exporting() && forBook()));
    $('#transferNameField').hidden = exporting() || !forBook();
    $('#transferNoteField').hidden = !exporting() || forBook() || !!origin.entry;
    $('#transferPackageField').hidden = !exporting() || !forBook();
    $('#transferChoose').hidden = exporting();
    $('#transferLegacy').hidden = exporting() || !!origin.groupId;
    files.multiple = forBook() || !!origin.groupId;
    const context = $('#transferContext');
    context.hidden = !(origin.entry || origin.groupId);
    context.textContent = origin.entry?.title || (origin.entry ? '无标题日记' : origin.book + ' / ' + origin.groupName);
    const choices = [...noteFormats];
    if (!exporting()) choices.unshift(['', '自动识别']);
    if (!exporting() && forBook()) choices.splice(1, 0, ['zip', 'ZIP 日记本']);
    options(format, choices);
    run.textContent = exporting() ? '导出' : '确认导入';
    run.disabled = !exporting();
    if (exporting() && !forBook() && !origin.entry) updateNotes(current()?.id);
    pending = null;
    status.textContent = '';
    updateFormat();
  }
  function open(direction, target, context = {}) {
    if (!canOpen()) return;
    operation = direction;
    scope = target || 'book';
    origin = context;
    options(book, state.books.map(value => [value, value]));
    book.value = context.book || (state.books.includes(view) ? view : current()?.book || state.books[0]);
    name.value = '';
    layout();
    dialog.showModal();
  }
  for (const tab of $$('#transferScope button')) tab.onclick = () => { scope = tab.dataset.scope; layout(); };
  book.onchange = () => { if (exporting() && !forBook()) updateNotes(); };
  packaging.onchange = updateFormat;
  format.onchange = () => {
    updateFormat();
    if (!exporting()) { pending = null; run.disabled = true; status.textContent = ''; }
  };
  $('#transferClose').onclick = () => { if (!busy) dialog.close(); };
  $('#transferLegacy').onclick = () => { dialog.close(); window.shiguangFeatures.openDayOne(); };
  $('#transferChoose').onclick = () => files.click();
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });

  function setBusy(value) {
    busy = value;
    $('#transferClose').disabled = value;
    $('#transferOptions').inert = value;
    $('#transferScope').inert = value;
    $('#transferLegacy').disabled = value;
    $('#transferChoose').disabled = value;
    run.disabled = value || (exporting() ? !forBook() && !origin.entry && !note.value : !pending);
  }
  host.addEventListener('message', event => {
    const { id } = event.data;
    const reply = replies.get(id);
    if (!reply || event.data.kind !== reply.kind) return;
    replies.delete(id);
    reply.resolve(event.data);
  });
  function request(kind, data) {
    const id = uid();
    return new Promise(resolve => {
      replies.set(id, { kind: kind + '-result', resolve });
      host.postMessage({ kind, id, ...data });
    });
  }
  function safeName(name, fallback) {
    let title = (name || fallback).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 100).trim().replace(/[. ]+$/, '');
    if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(title)) title = '_' + title;
    return title || fallback;
  }
  async function exportPdf(html) {
    const printStyle = '<style>@page{margin:16mm}body{max-width:none;margin:0;padding:0}img{break-inside:avoid}h1,h2,h3{break-after:avoid}table{border-collapse:collapse}td,th{border:1px solid #ddd;padding:4px}</style>';
    const pdf = await request('transfer-pdf', { html: html.replace('<body>', printStyle + '<body>') });
    if (!pdf.ok) throw Error(pdf.error || 'PDF 导出失败。');
    return { data: pdf.data };
  }
  async function exportNote(entry, format) {
    if (format === 'json') return { text: JSON.stringify({ format: 'shiguang-note', version: 1, entry }) };
    if (format === 'pdf') {
      if (android) return { data: await window.shiguangAndroidPdf.render(exportedNoteHtml(entry), noteSpacing(entry)) };
      return exportPdf(exportedNoteHtml(entry));
    }
    return formats.writeDocument(entry, format);
  }
  async function performExport() {
    await queue;
    const selected = format.value;
    if (!forBook()) {
      const entry = origin.entry || state.entries.find(item => item.id === note.value);
      if (!entry) throw Error('请先选择要导出的日记。');
      const name = safeName(entry.title, '无标题日记') + '.' + selected;
      if (android && selected === 'pdf') return request('print-note', { name, html: exportedNoteHtml(entry) });
      return request('export', { name, ...await exportNote(entry, selected) });
    }
    const bookName = book.value;
    const name = safeName(bookName, '日记本');
    const entries = state.entries.filter(entry => entry.book === bookName)
      .sort((a, b) => b.date.localeCompare(a.date));
    const folder = packaging.value === 'folder';
    if (entries.length > (folder ? 5000 : 4999)) throw Error('日记本篇数超过单次导出上限。');
    const archive = {};
    const exportedFiles = [];
    let size = 0;
    function count(bytes) {
      size += bytes;
      if (size > formats.maxFileBytes) throw Error('导出内容超过 160 MB。');
    }
    if (!folder) {
      const noteGroups = (state.noteGroups || []).filter(group => group.book === bookName && !group.deletedAt);
      const mark = window.shiguangBookMarks?.get(bookName);
      const manifest = JSON.stringify({ format: 'shiguang-notebook', version: 1, book: bookName, entries, noteGroups, mark });
      const bytes = formats.encoder.encode(manifest);
      count(bytes.length);
      archive['shiguang-notebook.json'] = bytes;
    }
    for (const [index, entry] of entries.entries()) {
      status.textContent = '正在生成第 ' + (index + 1) + ' / ' + entries.length + ' 篇日记…';
      const filename = String(index + 1).padStart(4, '0') + '-' + safeName(entry.title, '无标题日记') + '.' + selected;
      const contents = await exportNote(entry, selected);
      if (folder) {
        count(contents.data === undefined ? formats.encoder.encode(contents.text).length : Math.ceil(contents.data.length * .75));
        exportedFiles.push({ name: filename, ...contents });
      } else {
        const bytes = contents.data === undefined ? formats.encoder.encode(contents.text) : formats.from64(contents.data);
        count(bytes.length);
        archive['notes/' + filename] = bytes;
      }
    }
    status.textContent = folder ? '请选择保存位置。' : '正在打包 ZIP…';
    if (folder) return request('export-folder', { name, files: exportedFiles });
    return request('export', { name: name + '.zip', data: formats.to64(await formats.pack(archive)) });
  }
  function readJson(source) {
    const data = JSON.parse(source);
    if (data?.format === 'shiguang-notebook' && data.version === 1 && typeof data.book === 'string' && Array.isArray(data.entries))
      return { title: data.book, entries: data.entries, groups: data.noteGroups, mark: data.mark, notebook: true };
    if (data?.format === 'shiguang-note' && data.version === 1 && data.entry)
      return { title: data.entry.title, entries: [data.entry] };
    if (data?.version === 1 && validState(data))
      return { title: data.books.length === 1 ? data.books[0] : '', entries: data.entries, groups: data.noteGroups };
    if (typeof data?.title === 'string' && ['source', 'html', 'content'].some(key => typeof data[key] === 'string'))
      return { title: data.title, entries: [{ ...data, source: data.source ?? data.html ?? data.content, mode: data.mode || (typeof data.html === 'string' ? 'html' : 'text') }] };
    throw Error('无法识别这个日记 JSON。旧版导出请使用「旧版 JSON / ZIP」。');
  }
  async function readFile(file, skipped) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const type = formats.formatOf(file.name);
    if (format.value && format.value !== type) throw Error('文件扩展名与选中的格式不一致。');
    if (type === 'json') return readJson(formats.text(bytes));
    const progress = message => { status.textContent = message; };
    if (type !== 'zip') return { entries: [await formats.readDocument(file.name, bytes, null, progress)] };
    if (!forBook()) throw Error('ZIP 请从「导入日记本」打开。');
    const archive = await formats.unpack(bytes);
    const manifest = Object.keys(archive).find(path => /(^|\/)shiguang-notebook\.json$/i.test(path));
    if (manifest) return readJson(formats.text(archive[manifest]));
    const entries = [];
    const ordered = Object.keys(archive).sort((first, second) => first.localeCompare(second, undefined, { numeric: true }));
    for (const path of ordered) {
      const type = formats.formatOf(path);
      if (!type || type === 'zip') continue;
      try {
        if (type === 'json') for (const entry of readJson(formats.text(archive[path])).entries) entries.push(entry);
        else entries.push(await formats.readDocument(path, archive[path], archive, progress));
      } catch (error) { skipped.push(path + '：' + error.message); }
    }
    if (!entries.length) throw Error('ZIP 中没有可导入的日记。旧版导出请使用「旧版 JSON / ZIP」。');
    return { entries };
  }
  files.onchange = async () => {
    const chosen = [...files.files];
    files.value = '';
    if (!chosen.length || busy) return;
    const total = chosen.reduce((sum, file) => sum + file.size, 0);
    if (total > formats.maxFileBytes) { status.textContent = '所选文件总大小超过 160 MB，请分批导入。'; return; }
    pending = null;
    setBusy(true);
    const entries = [], groups = [], skipped = [];
    let title = '', mark, acceptEmpty = false;
    try {
      for (const file of chosen) {
        status.textContent = '正在读取 ' + file.name + '…';
        try {
          const result = await readFile(file, skipped);
          const valid = result.entries.filter(entry => entry && typeof entry.title === 'string' &&
            (typeof entry.source === 'string' || typeof entry.html === 'string'));
          if (valid.length !== result.entries.length) skipped.push(file.name + '：包含无效条目。');
          if (!forBook() && valid.length !== 1) throw Error('这个文件含多篇日记，请使用「导入日记本」。');
          entries.push(...valid);
          acceptEmpty ||= !!result.notebook && result.entries.length === 0;
          if (Array.isArray(result.groups)) groups.push(...result.groups);
          title ||= result.title || formats.baseName(file.name);
          mark ||= result.mark;
        } catch (error) { skipped.push(file.name + '：' + error.message); }
      }
      if (forBook() && !originalName()) name.value = title.trim().slice(0, 30);
      if (entries.length || acceptEmpty) pending = { entries, groups, mark };
      status.textContent = (entries.length ? '已读取 ' + entries.length + ' 篇日记。' : acceptEmpty ? '已读取空日记本。' : '没有可导入的日记。') +
        (skipped.length ? '\n未读取的内容\n' + skipped.join('\n') : '');
    } finally { setBusy(false); }
  };
  async function importData() {
    const target = forBook() ? originalName() : origin.book || book.value;
    if (forBook() && (!target || ['all', 'today', 'star'].includes(target) || state.books.includes(target)))
      throw Error('请输入一个尚未使用的日记本名称。');
    if (!forBook() && !state.books.includes(target)) throw Error('请选择存在的日记本。');
    if (origin.groupId && !window.shiguangNoteGroups.groupsFor(target).some(group => group.id === origin.groupId))
      throw Error('该分组已移除，请重新选择。');
    if (!pending) return false;
    const groupIds = new Map(), groupNames = new Map();
    if (forBook()) {
      for (const group of pending.groups) {
        if (group?.deletedAt || typeof group?.id !== 'string' || typeof group.name !== 'string' || !group.name.trim()) continue;
        const groupName = group.name.trim().slice(0, 40);
        if (!groupNames.has(groupName)) groupNames.set(groupName, { id: uid(), book: target, name: groupName, modifiedAt: new Date().toISOString() });
        groupIds.set(group.id, groupNames.get(groupName).id);
      }
    }
    const added = pending.entries.map(entry => {
      const copy = { id: uid(), title: entry.title, book: target,
        date: typeof entry.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(entry.date) ? entry.date : today(),
        tags: typeof entry.tags === 'string' ? entry.tags : '', mood: typeof entry.mood === 'string' ? entry.mood : '☁ 平平淡淡',
        star: !!entry.star, mode: entry.mode === 'text' ? 'text' : 'html', htmlView: 'visual',
        source: typeof entry.source === 'string' ? entry.source : entry.html };
      if (copy.mode === 'html') copy.source = clean(copy.source);
      for (const key of ['createdAt', 'modifiedAt', 'originalSource', 'originalFormat', 'dayOneUUID'])
        if (typeof entry[key] === 'string') copy[key] = entry[key];
      if (entry.dayOne && typeof entry.dayOne === 'object' && typeof entry.dayOne.creationDate === 'string') copy.dayOne = entry.dayOne;
      const spacing = noteSpacing(entry);
      if (spacing.lineHeight !== null || spacing.paragraphGap !== null) copy.spacing = spacing;
      if (Array.isArray(entry.plainAttachments)) {
        copy.plainAttachments = entry.plainAttachments.filter(image => typeof image?.src === 'string' && imageSrc(image.src)).map(image => ({
          src: image.src, name: typeof image.name === 'string' ? image.name : '',
          width: typeof image.width === 'string' ? image.width : '', offset: Number.isFinite(image.offset) ? image.offset : 0,
        }));
      }
      copy.html = derivedHtml(copy);
      const groupId = origin.groupId || groupIds.get(entry.groupId);
      if (groupId) copy.groupId = groupId;
      return copy;
    });
    const ok = await window.shiguangDeletion.transaction(() => {
      if (forBook()) state.books.push(target);
      if (groupNames.size) state.noteGroups = [...(state.noteGroups || []), ...groupNames.values()];
      state.entries.unshift(...added);
      selected = added[0]?.id;
    });
    if (ok) {
      window.shiguangNoteGroups.setFilter(target, origin.groupId || '');
      $('#search').value = '';
      selected = added[0]?.id;
      setView(target);
      load();
      window.shiguangAndroidShowNotes?.();
      const { mark } = pending;
      const marks = window.shiguangBookMarks;
      if (forBook() && marks?.validSymbol(mark?.symbol) && marks.validColor(mark.color)) {
        try { marks.set(target, mark); } catch { toast('日记已导入，日记本标记未能保存。'); return true; }
      }
      toast('已导入 ' + added.length + ' 篇日记');
    }
    return ok;
  }
  run.onclick = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (!exporting()) {
        if (await importData()) dialog.close();
        return;
      }
      status.textContent = '正在准备文件…';
      const result = await performExport();
      if (result.ok) {
        dialog.close();
        if (!result.print) toast(result.folder ? '已导出到文件夹「' + result.folder + '」' : '已导出文件');
      }
      else status.textContent = result.error || '已取消导出。';
    } catch (error) { status.textContent = error.message; }
    finally { setBusy(false); }
  };
  document.addEventListener('keydown', event => {
    if ((dialog.open || routeDialog.open) && event.ctrlKey && ['n', 'k', 's'].includes(event.key.toLowerCase())) {
      event.preventDefault(); event.stopImmediatePropagation();
    }
  }, true);
  window.shiguangTransfer = { open, get busy() { return busy; }, get dialogOpen() { return dialog.open || routeDialog.open; } };
})();
