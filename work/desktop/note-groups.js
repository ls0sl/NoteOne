(() => {
  const all = '';
  const ungrouped = ':ungrouped';
  const filters = new Map();
  const reserved = ['all', 'today', 'star'];
  const isNotebook = book => !reserved.includes(book) && state.books.includes(book);
  const records = () => Array.isArray(state.noteGroups) ? state.noteGroups : [];
  const valid = group => typeof group?.id === 'string' && group.id.length &&
    ![all, ungrouped].includes(group.id) && typeof group.book === 'string' &&
    typeof group.name === 'string' && group.name.trim() && group.name.length <= 40;
  const groupsFor = book => records().filter(group => valid(group) && group.book === book && !group.deletedAt);
  const stamp = () => new Date().toISOString();

  const heading = document.createElement('div');
  heading.className = 'notebook-heading';
  $('#viewTitle').before(heading);
  heading.append($('#viewTitle'));
  const controls = document.createElement('div');
  controls.className = 'group-controls';
  controls.hidden = true;
  controls.innerHTML = '<select id="groupFilter" aria-label="筛选日记本分组"></select><button type="button" id="groupManage">管理分组</button><button type="button" id="groupImportFiles" hidden>导入到分组</button>';
  heading.append(controls);
  const filter = $('#groupFilter');

  const field = document.createElement('label');
  field.className = 'note-group-field';
  field.hidden = true;
  field.innerHTML = '<span>分组</span><select id="noteGroupSelect" aria-label="笔记所属分组"></select>';
  $('#book').after(field);
  const assignment = $('#noteGroupSelect');

  const dialog = document.createElement('dialog');
  dialog.className = 'group-dialog';
  dialog.setAttribute('aria-labelledby', 'groupHeading');
  dialog.innerHTML = `
    <header class="group-dialog-heading">
      <div><h2 id="groupHeading">管理分组</h2><p id="groupBookName" class="muted"></p></div>
      <button type="button" id="groupClose" aria-label="关闭">×</button>
    </header>
    <section id="groupOverview">
      <form id="groupEditForm" class="group-edit-form">
        <input id="groupName" maxlength="40" aria-label="分组名称" placeholder="新分组名称" required>
        <button id="groupSave" type="submit" class="primary">新建分组</button>
        <button id="groupCancelEdit" type="button" hidden>取消重命名</button>
      </form>
      <div id="groupRows"></div>
    </section>
    <section id="groupAddPanel" hidden>
      <div class="group-picker-actions">
        <input id="groupNoteSearch" type="search" placeholder="搜索本日记本里的日记" aria-label="搜索本日记本里的日记">
        <button id="groupSelectAll" type="button">全选当前结果</button>
      </div>
      <div id="groupNoteCandidates"></div>
      <div class="group-picker-actions">
        <button id="groupBack" type="button">返回分组</button>
        <button id="groupImportSelected" type="button" class="primary"></button>
      </div>
    </section>
    <p id="groupStatus" role="status"></p>`;
  document.body.append(dialog);
  let managedBook, editingId, removalId, busy = false;
  let addingGroup = null;
  const checked = new Set();

  function setOptions(select, choices, value) {
    const signature = JSON.stringify(choices);
    if (select.dataset.options !== signature) {
      select.replaceChildren(...choices.map(([id, label]) => new Option(label, id)));
      select.dataset.options = signature;
    }
    select.value = value;
    select.title = select.selectedOptions[0]?.text || '';
  }
  function updateAssignment() {
    const entry = current();
    const groups = entry ? groupsFor(entry.book) : [];
    field.hidden = !groups.length;
    assignment.disabled = document.body.dataset.writing === 'read';
    const active = groups.find(group => group.id === entry?.groupId);
    setOptions(assignment, [[all, '未分组'], ...groups.map(group => [group.id, group.name])], active?.id || all);
  }
  function listFilter(book) {
    controls.hidden = !isNotebook(book);
    if (controls.hidden) return () => true;
    const groups = groupsFor(book);
    const ids = new Set(groups.map(group => group.id));
    let value = filters.get(book) || all;
    if (value !== ungrouped && !ids.has(value)) value = all;
    setOptions(filter, [[all, '全部分组'], [ungrouped, '未分组'], ...groups.map(group => [group.id, group.name])], value);
    $('#groupImportFiles').hidden = !ids.has(value);
    if (value === all) return () => true;
    if (value === ungrouped) return entry => !ids.has(entry.groupId);
    return entry => entry.groupId === value;
  }
  function showVisibleEntry() {
    const rows = $$('#entries .entry');
    if (rows.length ? !rows.some(row => row.dataset.id === selected) : selected !== undefined) {
      selected = rows[0]?.dataset.id;
      load();
    }
  }
  filter.onchange = () => {
    filters.set(view, filter.value);
    renderList();
    showVisibleEntry();
  };
  function importFiles(group) {
    if (!group) return;
    if (dialog.open) dialog.close();
    window.shiguangTransfer?.open('import', 'note', { book: group.book, groupId: group.id, groupName: group.name });
  }
  $('#groupImportFiles').onclick = () => importFiles(groupsFor(view).find(group => group.id === filter.value));
  assignment.onchange = async () => {
    const entry = current();
    if (!entry || assignment.disabled) return;
    const value = assignment.value;
    if (value && !groupsFor(entry.book).some(group => group.id === value)) { updateAssignment(); return; }
    await window.shiguangDeletion.transaction(() => {
      if (value) entry.groupId = value;
      else delete entry.groupId;
    });
    updateAssignment();
  };

  function resetForm() {
    editingId = null;
    $('#groupName').value = '';
    $('#groupName').placeholder = '新分组名称';
    $('#groupSave').textContent = '新建分组';
    $('#groupCancelEdit').hidden = true;
  }
  function action(label, handler) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.onclick = handler;
    return button;
  }
  function candidates() {
    const query = $('#groupNoteSearch').value.trim().toLowerCase();
    return state.entries.filter(entry => entry.book === managedBook && entry.groupId !== addingGroup?.id &&
      (!query || (entry.title + ' ' + entry.tags + ' ' + entry.date).toLowerCase().includes(query)))
      .sort((a, b) => b.date.localeCompare(a.date));
  }
  function refreshImportButton() {
    const button = $('#groupImportSelected');
    button.textContent = checked.size ? '导入所选 ' + checked.size + ' 篇' : '导入所选日记';
    button.disabled = !checked.size;
  }
  function renderCandidates() {
    const container = $('#groupNoteCandidates');
    const names = new Map(groupsFor(managedBook).map(group => [group.id, group.name]));
    const matches = candidates();
    container.replaceChildren();
    $('#groupSelectAll').disabled = !matches.length;
    if (!matches.length) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = '没有符合条件的日记。';
      container.append(empty);
    }
    for (const entry of matches) {
      const row = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = checked.has(entry.id);
      const title = document.createElement('span');
      title.textContent = entry.title || '无标题日记';
      const detail = document.createElement('small');
      detail.textContent = entry.date + ' · ' + (names.get(entry.groupId) || '未分组');
      box.onchange = () => {
        if (box.checked) checked.add(entry.id);
        else checked.delete(entry.id);
        refreshImportButton();
      };
      row.append(box, title, detail);
      container.append(row);
    }
    refreshImportButton();
  }
  function showGroupList() {
    addingGroup = null;
    checked.clear();
    $('#groupHeading').textContent = '管理分组';
    $('#groupOverview').hidden = false;
    $('#groupAddPanel').hidden = true;
  }
  function showGroupPicker(group) {
    addingGroup = group;
    checked.clear();
    $('#groupHeading').textContent = '导入到「' + group.name + '」';
    $('#groupOverview').hidden = true;
    $('#groupAddPanel').hidden = false;
    $('#groupStatus').textContent = '选择本日记本里的日记。已有分组的日记会移到这一组。';
    $('#groupNoteSearch').value = '';
    renderCandidates();
    $('#groupNoteSearch').focus();
  }
  $('#groupNoteSearch').oninput = renderCandidates;
  $('#groupSelectAll').onclick = () => {
    for (const entry of candidates()) checked.add(entry.id);
    renderCandidates();
  };
  $('#groupBack').onclick = () => { showGroupList(); $('#groupStatus').textContent = ''; };
  $('#groupImportSelected').onclick = async () => {
    const group = addingGroup;
    if (!group || !checked.size) return;
    let count = 0;
    const ok = await changeGroups(() => {
      for (const entry of state.entries) {
        if (entry.book !== group.book || !checked.has(entry.id) || entry.groupId === group.id) continue;
        entry.groupId = group.id;
        count++;
      }
    });
    if (!ok) return;
    dialog.close();
    filters.set(group.book, group.id);
    $('#search').value = '';
    setView(group.book);
    toast('已导入 ' + count + ' 篇日记到「' + group.name + '」');
  };
  function renderGroups() {
    const list = $('#groupRows');
    const groups = groupsFor(managedBook);
    const counts = new Map();
    for (const entry of state.entries) {
      if (entry.book === managedBook && entry.groupId) counts.set(entry.groupId, (counts.get(entry.groupId) || 0) + 1);
    }
    list.replaceChildren();
    if (!groups.length) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = '这个日记本还没有分组。';
      list.append(empty);
    }
    for (const group of groups) {
      const row = document.createElement('div');
      row.className = 'group-row';
      const name = action(group.name + ' · ' + (counts.get(group.id) || 0) + ' 篇', () => showGroupPicker(group));
      name.className = 'group-row-name';
      name.title = '选择要加入此分组的日记';
      const rename = action('重命名', () => {
        editingId = group.id;
        $('#groupName').value = group.name;
        $('#groupName').placeholder = '修改分组名称';
        $('#groupSave').textContent = '保存名称';
        $('#groupCancelEdit').hidden = false;
        $('#groupStatus').textContent = '';
        $('#groupName').select();
      });
      const remove = action(removalId === group.id ? '确认移除' : '移除', async () => {
        if (removalId !== group.id) {
          removalId = group.id;
          $('#groupStatus').textContent = '移除「' + group.name + '」后，其中的日记会归入「未分组」。';
          renderGroups();
          $('#groupRows .confirm-group-removal')?.focus();
          return;
        }
        const ok = await changeGroups(() => {
          group.deletedAt = group.modifiedAt = stamp();
          for (const entry of state.entries) {
            if (entry.book === managedBook && entry.groupId === group.id) delete entry.groupId;
          }
        });
        if (!ok) return;
        if (filters.get(managedBook) === group.id) filters.delete(managedBook);
        if (editingId === group.id) resetForm();
        removalId = null;
        $('#groupStatus').textContent = '已移除分组，日记已归入「未分组」。';
        renderGroups();
      });
      if (removalId === group.id) remove.className = 'confirm-group-removal';
      row.append(name, action('导入文件', () => importFiles(group)), rename, remove);
      list.append(row);
    }
  }
  async function changeGroups(mutate) {
    if (busy) return false;
    busy = true;
    dialog.inert = true;
    try {
      return await window.shiguangDeletion.transaction(mutate);
    } finally {
      dialog.inert = false;
      busy = false;
      renderGroups();
    }
  }
  $('#groupManage').onclick = () => {
    if (!ready || !isNotebook(view) || document.querySelector('dialog[open]') || window.shiguangFeatures?.isBusy()) return;
    managedBook = view;
    removalId = null;
    showGroupList();
    resetForm();
    $('#groupStatus').textContent = '';
    $('#groupBookName').textContent = managedBook;
    renderGroups();
    dialog.showModal();
    $('#groupName').focus();
  };
  $('#groupCancelEdit').onclick = resetForm;
  $('#groupClose').onclick = () => dialog.close();
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  $('#groupEditForm').onsubmit = async event => {
    event.preventDefault();
    const name = $('#groupName').value.trim();
    if (!name) return;
    const groups = groupsFor(managedBook);
    if (groups.some(group => group.name === name && group.id !== editingId)) {
      $('#groupStatus').textContent = '这个日记本已有同名分组。';
      return;
    }
    const existing = groups.find(group => group.id === editingId);
    const ok = await changeGroups(() => {
      if (existing) Object.assign(existing, { name, modifiedAt: stamp() });
      else state.noteGroups = [...records(), { id: uid(), book: managedBook, name, modifiedAt: stamp() }];
    });
    if (ok) {
      resetForm();
      $('#groupStatus').textContent = existing ? '已重命名分组。' : '已新建分组。';
      $('#groupName').focus();
    }
  };

  const loadNote = load;
  load = function () { loadNote(); updateAssignment(); };
  const saveNote = save;
  save = function (event) {
    const result = saveNote(event);
    if (event?.target === $('#book')) updateAssignment();
    return result;
  };
  const openView = setView;
  setView = function (book) {
    openView(book);
    if (!controls.hidden && filter.value !== all) showVisibleEntry();
  };
  new MutationObserver(updateAssignment).observe(document.body, { attributes: true, attributeFilter: ['data-writing'] });
  window.shiguangNoteGroups = {
    listFilter,
    groupsFor,
    setFilter(book, groupId) { filters.set(book, groupId); },
    get dialogOpen() { return dialog.open; },
    groupForNewNote(book) {
      const value = filters.get(book);
      return groupsFor(book).some(group => group.id === value) ? value : undefined;
    },
    renameBook(oldName, name) {
      for (const group of groupsFor(oldName)) Object.assign(group, { book: name, modifiedAt: stamp() });
    },
    deleteBook(book) {
      const groups = groupsFor(book);
      for (const group of groups) group.deletedAt = group.modifiedAt = stamp();
      return groups.map(group => group.id);
    },
    restoreBook(ids) {
      for (const group of records()) {
        if (!ids?.includes(group?.id)) continue;
        delete group.deletedAt;
        group.modifiedAt = stamp();
      }
    },
    restore(data) {
      if (!Array.isArray(data.noteGroups)) return;
      const groups = new Map(records().filter(valid).map(group => [group.id, group]));
      for (const group of data.noteGroups) {
        if (valid(group) && !groups.has(group.id)) groups.set(group.id, group);
      }
      state.noteGroups = [...groups.values()];
    },
  };
  if (ready) { renderList(); updateAssignment(); }
})();
