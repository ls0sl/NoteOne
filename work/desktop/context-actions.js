(() => {
  let busy = false, lastUndo = null, undoTimer;
  const $ = s => document.querySelector(s);
  const menu = document.createElement('div');
  menu.id = 'deleteContextMenu'; menu.className = 'delete-context-menu'; menu.hidden = true;
  menu.setAttribute('role', 'menu'); menu.setAttribute('aria-label', '日记操作');
  document.body.append(menu);
  const undoBar = document.createElement('div'); undoBar.className = 'delete-undo-bar'; undoBar.id = 'deleteUndoBar'; undoBar.hidden = true; undoBar.setAttribute('role', 'status');
  undoBar.innerHTML = '<span></span><button id="undoDeletion" type="button">撤销</button>'; document.body.append(undoBar);
  const dialog = document.createElement('dialog');
  dialog.id = 'deleteConfirmation';
  dialog.className = 'feature-dialog delete-book-dialog';
  dialog.setAttribute('aria-labelledby', 'deleteConfirmationTitle');
  dialog.setAttribute('aria-describedby', 'deleteConfirmationDescription');
  dialog.innerHTML = `
    <p id="deleteConfirmationStep" class="muted" aria-live="polite"></p>
    <h2 id="deleteConfirmationTitle"></h2>
    <p id="deleteConfirmationDescription" class="muted"></p>
    <div id="deleteBookChoices" hidden>
      <label class="delete-book-option"><input type="radio" name="deleteBookAction" value="move" checked><span>保留日记，移到其他日记本</span></label>
      <label class="feature-field">移至<select id="deleteBookDestination" aria-label="移动到日记本"></select></label>
      <label class="delete-book-option"><input type="radio" name="deleteBookAction" value="delete"><span>连同其中的日记和图片一起删除</span></label>
    </div>
    <div class="delete-book-buttons">
      <button type="button" id="cancelDeletion" autofocus>取消</button>
      <button type="button" id="confirmDeletion"></button>
    </div>`;
  document.body.append(dialog);
  let deletion = null, menuTarget = null, renameTarget = null;
  const renameDialog = document.createElement('dialog');
  renameDialog.id = 'renameBookDialog';
  renameDialog.className = 'feature-dialog delete-book-dialog';
  renameDialog.setAttribute('aria-labelledby', 'renameBookTitle');
  renameDialog.innerHTML = `
    <h2 id="renameBookTitle">重命名日记本</h2>
    <form>
      <label class="feature-field">新名称<input id="renameBookName" maxlength="30" required autofocus></label>
      <p id="renameBookError" class="muted" role="alert" hidden></p>
      <div class="delete-book-buttons"><button type="button" id="cancelBookRename">取消</button><button type="submit" id="confirmBookRename" class="primary">保存名称</button></div>
    </form>`;
  document.body.append(renameDialog);
  const marks = window.shiguangBookMarks;
  const markDialog = document.createElement('dialog');
  markDialog.id = 'bookMarkDialog';
  markDialog.className = 'feature-dialog delete-book-dialog';
  markDialog.setAttribute('aria-labelledby', 'bookMarkTitle');
  markDialog.innerHTML = `
    <h2 id="bookMarkTitle">颜色与符号</h2>
    <p id="bookMarkPreview" class="book-mark-preview"></p>
    <form>
      <label class="feature-field">颜色<input type="color" id="bookMarkColor"></label>
      <label class="feature-field">选用希腊字母<select id="bookMarkGreek"><option value="">选择字母…</option>${marks.greek.map(letter => `<option>${letter}</option>`).join('')}</select></label>
      <label class="feature-field">符号<input id="bookMarkSymbol" maxlength="20" required autofocus placeholder="例如 α、学、📘"></label>
      <p id="bookMarkError" class="muted" role="alert"></p>
      <div class="delete-book-buttons"><button type="button" id="cancelBookMark">取消</button><button type="submit" class="primary">保存标记</button></div>
    </form>`;
  document.body.append(markDialog);
  let markTarget;
  function markInput() {
    return { color: $('#bookMarkColor').value, symbol: $('#bookMarkSymbol').value.trim() };
  }
  function previewMark() {
    const mark = markInput();
    $('#bookMarkGreek').value = marks.greek.includes(mark.symbol) ? mark.symbol : '';
    $('#bookMarkPreview').replaceChildren(marks.element({ ...mark, symbol: marks.validSymbol(mark.symbol) ? mark.symbol : '·' }), document.createTextNode(markTarget));
    $('#bookMarkError').textContent = '';
  }
  function requestMark(name) {
    if (!allowed() || !state.books.includes(name)) return;
    const mark = marks.get(name);
    markTarget = name;
    $('#bookMarkColor').value = mark.color;
    $('#bookMarkSymbol').value = mark.symbol;
    previewMark();
    markDialog.showModal();
    $('#bookMarkSymbol').select();
  }
  $('#bookMarkColor').oninput = $('#bookMarkSymbol').oninput = previewMark;
  $('#bookMarkGreek').onchange = event => {
    if (event.target.value) $('#bookMarkSymbol').value = event.target.value;
    previewMark();
  };
  $('#cancelBookMark').onclick = () => markDialog.close();
  markDialog.querySelector('form').onsubmit = event => {
    event.preventDefault();
    const mark = markInput();
    if (!marks.validSymbol(mark.symbol) || !marks.validColor(mark.color)) {
      $('#bookMarkError').textContent = '请输入一个可见符号。';
      return;
    }
    if (!allowed() || !state.books.includes(markTarget)) return;
    try { marks.set(markTarget, mark); markDialog.close(); }
    catch { $('#bookMarkError').textContent = '无法在本机保存标记，请重试。'; }
  };

  function allowed() {
    if (!ready || !window.shiguangStorageHealthy) { toast('请先等待本机数据库就绪'); return false; }
    if (busy || imageBusy || window.shiguangFeatures?.isBusy()) { toast('正在保存、处理图片或同步，请稍候再操作'); return false; }
    return true;
  }
  function lock(value) {
    busy = value;
    for (const selector of ['main', '.sidebar', '.timeline']) $(selector).inert = value;
    for (const id of ['confirmDeletion', 'cancelDeletion', 'confirmBookRename', 'cancelBookRename', 'undoDeletion']) $('#' + id).disabled = value;
  }
  function closeMenu(focusBack = false) {
    const previous = menuTarget; menu.hidden = true; menuTarget = null;
    if (focusBack && previous?.element?.isConnected) previous.element.focus();
  }
  function repaint() {
    if (!['all', 'today', 'star'].includes(view) && !state.books.includes(view)) view = 'all';
    books(); setView(view);
    if (!state.entries.some(e => e.id === selected)) selected = $('#entries .entry')?.dataset.id;
    load();
  }
  async function transaction(mutate) {
    if (!allowed()) return false;
    lock(true); let before, oldSelected, oldView, oldRevision, oldSaved, committed = false;
    try {
      await queue;
      if (lastSaved < revision) throw Error('还有内容未保存成功，请先导出备份');
      before = structuredClone(state); oldSelected = selected; oldView = view;
      oldRevision = revision; oldSaved = lastSaved;
      mutate();
      if (!(await persist())) throw Error('本机保存失败，原记录已保留');
      committed = true;
      repaint(); return true;
    } catch (error) {
      if (committed) { toast('操作已保存，请重新打开窗口刷新界面'); return true; }
      if (before) { state = before; selected = oldSelected; view = oldView; revision = oldRevision; lastSaved = oldSaved; window.shiguangFeatures.refreshTracking(); repaint(); $('#saveState').textContent = '原记录已保留'; }
      toast(error.message); return false;
    } finally { lock(false); }
  }
  function showUndo(payload, message) {
    clearTimeout(undoTimer); lastUndo = payload; undoBar.querySelector('span').textContent = message; undoBar.hidden = false;
    undoTimer = setTimeout(() => { lastUndo = null; undoBar.hidden = true; }, 12000);
  }
  function nextSelection(id) {
    const visible = [...document.querySelectorAll('#entries .entry')].map(n => n.dataset.id), index = visible.indexOf(id);
    return visible[index + 1] || visible[index - 1];
  }
  async function deleteEntry(id) {
    let undo;
    const ok = await transaction(() => {
      const entry = state.entries.find(e => e.id === id); if (!entry) throw Error('这篇日记已不存在');
      undo = { entries: [structuredClone(entry)], moved: [], selectedBefore: selected, viewBefore: view };
      if (selected === id) selected = nextSelection(id);
      state.entries = state.entries.filter(e => e.id !== id);
    });
    if (ok) {
      dialog.close();
      undo.selectedAfter = selected; undo.viewAfter = view;
      showUndo(undo, '已删除日记');
    }
  }
  const fallbackName = name => name === '未分类' ? '默认日记本' : '未分类';
  async function deleteBook(name, action, destination) {
    let undo;
    const ok = await transaction(() => {
      const index = state.books.indexOf(name); if (index < 0) throw Error('这个日记本已不存在');
      const entries = state.entries.filter(e => e.book === name);
      undo = { book: name, bookIndex: index, entries: [], moved: [], selectedBefore: selected, viewBefore: view, fallback: null };
      state.books = state.books.filter(b => b !== name);
      undo.groups = window.shiguangNoteGroups?.deleteBook(name);
      if (action === 'move' && entries.length) {
        if (!destination || destination === name) throw Error('请选择其他日记本');
        if (!state.books.includes(destination)) { if (state.books.length) throw Error('目标日记本已不存在'); state.books.push(destination); undo.fallback = destination; }
        for (const entry of entries) {
          undo.moved.push({ id: entry.id, destination, groupId: entry.groupId });
          entry.book = destination;
          if (window.shiguangNoteGroups) delete entry.groupId;
        }
      } else if (action === 'delete') {
        undo.entries = structuredClone(entries); const ids = new Set(entries.map(e => e.id)); state.entries = state.entries.filter(e => !ids.has(e.id));
      }
      if (!state.books.length) { const fallback = fallbackName(name); state.books.push(fallback); undo.fallback = fallback; }
      if (view === name) view = action === 'move' && entries.length ? destination : 'all';
    });
    if (ok) {
      if (dialog.open) dialog.close(); undo.selectedAfter = selected; undo.viewAfter = view;
      showUndo(undo, undo.entries.length ? `已删除日记本及 ${undo.entries.length} 篇日记` : undo.moved.length ? `已删除日记本，保留 ${undo.moved.length} 篇日记` : '已删除空日记本');
    }
  }
  function showDeleteStep() {
    const { kind, name, count, step, total, action, destination } = deletion;
    const notebook = kind === 'book', final = step === total;
    const type = notebook ? '日记本' : '日记';
    $('#deleteConfirmationStep').textContent = `第 ${step} / ${total} 次确认`;
    $('#deleteConfirmationTitle').textContent = `删除${type}「${name}」`;
    $('#deleteBookChoices').hidden = !(notebook && step === 1 && count > 0);
    let description = '此操作会删除这篇日记及其中的图片。';
    if (notebook) {
      if (!count) description = '这是一个空日记本。';
      else if (step === 1) description = `这个日记本有 ${count} 篇日记，请选择如何处理。`;
      else if (action === 'move') description = `${count} 篇日记将移到「${destination}」，随后移除原日记本。`;
      else description = `这会删除日记本及其中的 ${count} 篇日记和图片。`;
    }
    if (final) description += ' 删除后可在 12 秒内撤销。';
    $('#deleteConfirmationDescription').textContent = description;
    const confirm = $('#confirmDeletion');
    confirm.textContent = final ? `删除${type}` : step === 1 ? '继续' : '确认并继续';
    confirm.classList.toggle('danger-button', final);
    $('#cancelDeletion').focus();
  }
  function requestDeletion(target) {
    if (!allowed() || dialog.open || renameDialog.open) return;
    if (target.kind === 'entry') {
      const entry = state.entries.find(e => e.id === target.id);
      if (!entry) return;
      deletion = { ...target, name: entry.title || '无标题日记', step: 1, total: 2 };
    } else {
      if (!state.books.includes(target.name)) return;
      const count = state.entries.filter(e => e.book === target.name).length;
      deletion = { ...target, count, step: 1, total: 3, action: 'delete' };
      const destinations = state.books.filter(b => b !== target.name);
      const select = $('#deleteBookDestination');
      select.replaceChildren();
      if (destinations.length) for (const b of destinations) select.add(new Option(b, b));
      else {
        const fallback = fallbackName(target.name);
        select.add(new Option(fallback + '（新建）', fallback));
      }
      $('input[name="deleteBookAction"][value="move"]').checked = true;
      select.disabled = false;
    }
    showDeleteStep();
    dialog.showModal();
  }
  dialog.querySelectorAll('[name="deleteBookAction"]').forEach(radio => radio.onchange = () => $('#deleteBookDestination').disabled = dialog.querySelector('[name="deleteBookAction"]:checked').value !== 'move');
  $('#cancelDeletion').onclick = () => dialog.close();
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  dialog.addEventListener('close', () => { if (!dialog.open) deletion = null; });
  $('#confirmDeletion').onclick = event => {
    if (!deletion || !dialog.open || event.detail > 1 || !allowed()) return;
    if (deletion.step < deletion.total) {
      if (deletion.kind === 'book' && deletion.step === 1 && deletion.count) {
        deletion.action = dialog.querySelector('[name="deleteBookAction"]:checked').value;
        deletion.destination = $('#deleteBookDestination').value;
      }
      deletion.step++;
      showDeleteStep();
    } else if (deletion.kind === 'book') {
      deleteBook(deletion.name, deletion.action, deletion.destination);
    } else {
      deleteEntry(deletion.id);
    }
  };

  function requestRename(name) {
    if (!allowed() || !state.books.includes(name)) return;
    renameTarget = name;
    $('#renameBookName').value = name;
    $('#renameBookError').hidden = true;
    renameDialog.showModal();
    $('#renameBookName').select();
  }
  $('#cancelBookRename').onclick = () => renameDialog.close();
  renameDialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  renameDialog.querySelector('form').onsubmit = async event => {
    event.preventDefault();
    const oldName = renameTarget, name = $('#renameBookName').value.trim();
    if (!renameDialog.open || !allowed()) return;
    if (name === oldName) { renameDialog.close(); return; }
    const error = $('#renameBookError');
    if (!name || state.books.includes(name) || ['all', 'today', 'star'].includes(name)) {
      error.textContent = !name ? '请输入日记本名称。' : '这个名称已被使用，请换一个。';
      error.hidden = false;
      return;
    }
    error.hidden = true;
    const mark = marks.get(oldName);
    const ok = await transaction(() => {
      const index = state.books.indexOf(oldName);
      if (index < 0) throw Error('这个日记本已不存在');
      state.books[index] = name;
      window.shiguangNoteGroups?.renameBook(oldName, name);
      for (const entry of state.entries) if (entry.book === oldName) entry.book = name;
      if (view === oldName) view = name;
    });
    if (!ok) return;
    marks.rename(oldName, name, mark);
    if (lastUndo) {
      for (const entry of lastUndo.entries) if (entry.book === oldName) entry.book = name;
      for (const moved of lastUndo.moved) if (moved.destination === oldName) moved.destination = name;
      for (const key of ['viewBefore', 'viewAfter']) if (lastUndo[key] === oldName) lastUndo[key] = name;
      if (lastUndo.fallback === oldName) lastUndo.fallback = null;
    }
    renameDialog.close();
    toast('已重命名日记本');
  };
  $('#undoDeletion').onclick = async () => {
    const payload = lastUndo; if (!payload || !allowed()) return;
    clearTimeout(undoTimer);
    const ok = await transaction(() => {
      if (payload.book && !state.books.includes(payload.book)) state.books.splice(Math.min(payload.bookIndex, state.books.length), 0, payload.book);
      const ids = new Set(state.entries.map(e => e.id)), restored = new Set();
      for (const entry of payload.entries) if (!ids.has(entry.id)) {
        const copy = structuredClone(entry); copy.modifiedAt = new Date().toISOString(); copy.restoredAt = copy.modifiedAt;
        state.entries.unshift(copy); restored.add(copy.id); if (!state.books.includes(copy.book)) state.books.push(copy.book);
      }
      window.shiguangNoteGroups?.restoreBook(payload.groups);
      for (const moved of payload.moved) {
        const entry = state.entries.find(e => e.id === moved.id);
        if (entry?.book !== moved.destination) continue;
        entry.book = payload.book;
        if (window.shiguangNoteGroups) {
          if (moved.groupId) entry.groupId = moved.groupId;
          else delete entry.groupId;
        }
      }
      state.tombstones = (state.tombstones || []).filter(t => !restored.has(t.id));
      if (payload.fallback && state.books.length > 1 && !state.entries.some(e => e.book === payload.fallback)) state.books = state.books.filter(b => b !== payload.fallback);
      if (selected === payload.selectedAfter && state.entries.some(e => e.id === payload.selectedBefore)) selected = payload.selectedBefore;
      if (view === payload.viewAfter && (state.books.includes(payload.viewBefore) || ['all', 'today', 'star'].includes(payload.viewBefore))) view = payload.viewBefore;
    });
    if (ok) { lastUndo = null; undoBar.hidden = true; toast('已撤销删除'); }
    else showUndo(payload, '未能撤销，请重试');
  };
  function openMenu(target, x, y) {
    closeMenu(); if (!allowed()) return;
    menuTarget = target;
    menu.setAttribute('aria-label', target.kind === 'highlight' ? '高亮操作' : '日记操作');
    const items = target.kind === 'book' ? [
      ['在此新建日记', () => {
        if (allowed() && state.books.includes(target.name)) {
          if (document.body.dataset.writing === 'read') window.shiguangFeatures.setMode('edit');
          create(target.name);
        }
      }],
      ['重命名…', () => requestRename(target.name)],
      ['颜色与符号…', () => requestMark(target.name)],
      ['删除日记本…', () => requestDeletion(target), true],
    ] : target.items || [['删除日记…', () => requestDeletion(target), true]];
    menu.replaceChildren(...items.map(([label, action, danger]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('role', 'menuitem');
      button.className = danger ? 'context-menu-item context-delete-item' : 'context-menu-item';
      button.textContent = label;
      if (label === '在此新建日记') button.dataset.newEntry = '';
      button.onclick = () => { closeMenu(); action(); };
      return button;
    }));
    menu.hidden = false;
    const bounds = menu.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(x, innerWidth - bounds.width - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(y, innerHeight - bounds.height - 8)) + 'px';
    menu.firstElementChild.focus();
  }
  document.addEventListener('contextmenu', event => {
    const entry = event.target.closest('#entries .entry[data-id]'), book = event.target.closest('#books button[data-book]');
    const target = entry ? { kind: 'entry', id: entry.dataset.id, element: entry } :
      book ? { kind: 'book', name: book.dataset.book, element: book } : window.shiguangHighlights?.contextTarget(event);
    if (!target) { closeMenu(); return; }
    event.preventDefault();
    const bounds = target.element.getBoundingClientRect();
    openMenu(target, event.clientX || bounds.left + 20, event.clientY || bounds.top + 20);
  });
  document.addEventListener('pointerdown', event => { if (!menu.contains(event.target)) closeMenu(); });
  document.addEventListener('scroll', () => closeMenu(), true); addEventListener('resize', () => closeMenu()); addEventListener('blur', () => closeMenu());
  document.addEventListener('keydown', event => {
    if ((window.shiguangDeletion.dialogOpen || window.shiguangNoteGroups?.dialogOpen || window.shiguangDrafts?.dialogOpen) && event.ctrlKey && ['n', 'k', 's'].includes(event.key.toLowerCase())) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    if (menu.hidden) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeMenu(true); }
    if (event.key === 'Tab') { closeMenu(true); return; }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const items = [...menu.children], index = items.indexOf(document.activeElement);
      items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
    }
  }, true);
  $('#delete').onclick = () => { if (current()) requestDeletion({ kind: 'entry', id: selected }); };
  window.shiguangDeletion = {
    transaction, get busy() { return busy; },
    get dialogOpen() { return dialog.open || renameDialog.open || markDialog.open || !!window.shiguangHighlights?.dialogOpen; },
  };
})();
