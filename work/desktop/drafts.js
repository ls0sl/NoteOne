(() => {
  const defaultColor = '#eeeeef';
  const validColor = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
  const drafts = new Map(), dirty = new Set();
  let active, drag, timer, writes = Promise.resolve(true);
  const card = document.createElement('aside');
  card.id = 'draftPad';
  card.hidden = true;
  card.setAttribute('aria-labelledby', 'draftHeading');
  card.innerHTML = `
    <header class="draft-pad-header">
      <button id="draftDrag" type="button" title="按住拖动草稿，也可以用方向键移动"><span aria-hidden="true">⠿</span> <strong id="draftHeading">草稿</strong></button>
      <button id="draftClose" type="button" title="关闭并保留草稿" aria-label="关闭草稿">×</button>
    </header>
    <div class="draft-toolbar">
      <select id="draftPrivacy" aria-label="草稿范围"><option value="private">私有</option><option value="shared">共享</option></select>
      <label class="draft-color">底色 <input type="color" id="draftColor" aria-label="草稿底色"></label>
      <button id="draftPadBook" type="button">草稿本</button>
      <button id="draftNewShared" type="button" title="新建一份独立的共享草稿">新建</button>
    </div>
    <textarea id="draftText" aria-label="草稿正文" placeholder="写下临时想法…"></textarea>
    <footer>
      <span class="draft-origin-status"><span id="draftOrigin"></span><span id="draftStatus" role="status"></span></span>
      <span id="draftScope"></span>
    </footer>`;
  const catalog = document.createElement('dialog');
  catalog.id = 'draftBookDialog';
  catalog.className = 'feature-dialog draft-book';
  catalog.setAttribute('aria-labelledby', 'draftBookTitle');
  catalog.innerHTML = `
    <header><h2 id="draftBookTitle">草稿本</h2><form method="dialog"><button aria-label="关闭草稿本">×</button></form></header>
    <p class="muted">从任意笔记打开本机的共享草稿。</p>
    <div id="draftBookEntries"></div>`;
  document.body.append(card, catalog);
  const textField = $('#draftText'), color = $('#draftColor'), privacy = $('#draftPrivacy');
  const indicator = $('#draftStatus'), grip = $('#draftDrag');
  const dateFormat = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  const database = new Promise((resolve, reject) => {
    const opening = indexedDB.open('shiguang-drafts', 2);
    opening.onupgradeneeded = event => {
      const cards = opening.result.createObjectStore('cards', { keyPath: 'id' });
      if (event.oldVersion !== 1) return;
      const legacy = opening.transaction.objectStore('drafts').openCursor();
      legacy.onsuccess = () => {
        const cursor = legacy.result;
        if (!cursor) return;
        const record = cursor.value;
        cards.put({ ...record, id: record.noteId });
        cursor.continue();
      };
    };
    opening.onerror = opening.onblocked = reject;
    opening.onsuccess = () => {
      const db = opening.result;
      db.onversionchange = () => db.close();
      const reading = db.transaction('cards').objectStore('cards').getAll();
      reading.onerror = reject;
      reading.onsuccess = () => {
        for (const record of reading.result) drafts.set(record.id, record);
        resolve(db);
      };
    };
  }).catch(() => null);

  function noteFor(record) { return state.entries.find(entry => entry.id === record.noteId); }
  function privateDraft(noteId) {
    return [...drafts.values()].find(record => !record.shared && record.noteId === noteId);
  }
  function storeBatch(db, records) {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('cards', 'readwrite', { durability: 'strict' });
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(transaction.error);
      for (const record of records) transaction.objectStore('cards').put(record);
    });
  }
  function flush() {
    clearTimeout(timer);
    writes = writes.then(async () => {
      if (!dirty.size) return true;
      const db = await database;
      const records = [...dirty].map(id => drafts.get(id));
      const copies = records.map(record => ({ ...record, position: record.position && { ...record.position } }));
      try {
        if (!db) throw Error('无法打开本机草稿库');
        await storeBatch(db, copies);
        for (const [index, record] of records.entries())
          if (record.revision === copies[index].revision) dirty.delete(record.id);
        if (active?.updatedAt && !dirty.has(active.id)) indicator.textContent = '已保存';
        return true;
      } catch {
        if (active) indicator.textContent = '保存失败';
        toast('草稿保存失败，文字仍可复制。');
        return false;
      }
    });
    return writes;
  }
  function update(record, changes) {
    Object.assign(record, changes, { updatedAt: Date.now(), revision: (record.revision || 0) + 1 });
    dirty.add(record.id);
    indicator.textContent = '保存中…';
    clearTimeout(timer);
    timer = setTimeout(flush, 250);
  }

  function applyColor(value) {
    card.style.setProperty('--draft-paper', value);
    const [red, green, blue] = value.slice(1).match(/../g).map(part => parseInt(part, 16));
    card.style.setProperty('--draft-ink', (red * 299 + green * 587 + blue * 114) >= 145000 ? '#25282a' : '#ffffff');
  }
  function place(x, y) {
    const bounds = card.getBoundingClientRect();
    const left = Math.max(8, Math.min(x, innerWidth - bounds.width - 8));
    const top = Math.max(8, Math.min(y, innerHeight - bounds.height - 8));
    card.style.left = left + 'px';
    card.style.top = top + 'px';
    return { x: left, y: top };
  }
  function position(record) {
    const point = record.position;
    if (Number.isFinite(point?.x) && Number.isFinite(point.y)) place(point.x, point.y);
    else place(innerWidth - card.offsetWidth - 22, ($('.editor-top').getBoundingClientRect().bottom || 54) + 18);
  }
  function updateScope() {
    const owner = noteFor(active);
    privacy.value = active.shared ? 'shared' : 'private';
    privacy.querySelector('[value="private"]').disabled = !(owner || (!active.noteId && current()));
    $('#draftOrigin').textContent = owner?.title || (owner ? '无标题日记' : '');
    $('#draftScope').textContent = active.shared ? '共享 · 本机全局草稿' : '私有 · 仅属于本笔记';
  }
  function show(record) {
    active = record;
    card.hidden = false;
    textField.value = record.text || '';
    updateScope();
    color.value = validColor(record.color) ? record.color : defaultColor;
    indicator.textContent = dirty.has(record.id) ? '保存中…' : (record.updatedAt ? '已保存' : '');
    applyColor(color.value);
    position(record);
    textField.focus({ preventScroll: true });
    textField.setSelectionRange(textField.value.length, textField.value.length);
  }
  function hide(returnFocus = false) {
    if (!active) return;
    card.hidden = true;
    drag = null;
    active = null;
    if (returnFocus) $('#draftOpen').focus({ preventScroll: true });
    flush();
  }
  function canOpen() {
    return ready && !document.querySelector('dialog[open]') && !window.shiguangFeatures?.isBusy();
  }
  function newDraft(noteId, shared) {
    const record = { id: uid(), noteId, shared, text: '', color: defaultColor };
    drafts.set(record.id, record);
    return record;
  }
  async function open() {
    const noteId = current()?.id;
    if (!noteId || !canOpen()) return;
    if (!(await database)) { toast('无法打开本机草稿库。'); return; }
    if (!canOpen() || current()?.id !== noteId) return;
    window.shiguangAiChat?.leave();
    const record = privateDraft(noteId) || [...drafts.values()]
      .filter(draft => draft.shared && draft.noteId === noteId)
      .sort((a, b) => b.updatedAt - a.updatedAt)[0] || newDraft(noteId, false);
    if (active === record) { textField.focus({ preventScroll: true }); return; }
    if (active) hide();
    show(record);
  }
  async function openNewShared() {
    const previous = active;
    if (!previous || !canOpen() || !(await database) || active !== previous || !canOpen()) return;
    hide();
    const record = newDraft(null, true);
    show(record);
    update(record, {});
  }
  async function openBook() {
    if (!canOpen()) return;
    if (!(await database)) { toast('无法打开本机草稿库。'); return; }
    if (!canOpen()) return;
    const list = $('#draftBookEntries');
    list.replaceChildren();
    const shared = [...drafts.values()].filter(record => record.shared)
      .sort((a, b) => b.updatedAt - a.updatedAt);
    for (const record of shared) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'draft-book-entry';
      const label = document.createElement('strong'), info = document.createElement('span');
      const owner = noteFor(record);
      label.textContent = record.text.trim().split('\n')[0] || '空白草稿';
      info.textContent = (owner?.title || (record.noteId ? (owner ? '无标题日记' : '原笔记已删除') : '全局草稿')) +
        ' · ' + dateFormat.format(record.updatedAt);
      row.append(label, info);
      row.onclick = () => {
        catalog.close();
        window.shiguangAiChat?.leave();
        if (active) hide();
        show(record);
      };
      list.append(row);
    }
    if (!shared.length) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = '暂无共享草稿。可在草稿浮窗点「新建」。';
      list.append(empty);
    }
    catalog.showModal();
  }
  const openButton = document.createElement('button');
  openButton.id = 'draftOpen';
  openButton.type = 'button';
  openButton.textContent = '草稿';
  openButton.onclick = open;
  $('.toolbar').append(openButton);
  const bookButton = document.createElement('button');
  bookButton.id = 'draftBookOpen';
  bookButton.type = 'button';
  bookButton.textContent = '▤　草稿本';
  bookButton.onclick = openBook;
  $('.sidebar nav').append(bookButton);

  textField.oninput = () => { if (active) update(active, { text: textField.value }); };
  color.oninput = () => {
    if (!active) return;
    applyColor(color.value);
    update(active, { color: color.value });
  };
  privacy.onchange = () => {
    if (!active) return;
    const shared = privacy.value === 'shared';
    if (shared === active.shared) return;
    if (shared) {
      update(active, { shared });
      updateScope();
      return;
    }
    const owner = noteFor(active) || (!active.noteId ? current() : null);
    const existing = owner && privateDraft(owner.id);
    if (!owner || existing?.updatedAt) {
      updateScope();
      toast(owner ? '这篇笔记已有私有草稿。' : '请选择一篇笔记，再设为私有。');
      return;
    }
    if (existing) drafts.delete(existing.id);
    update(active, { shared, noteId: owner.id });
    if (current()?.id !== owner.id) {
      hide();
      toast('已设为私有，请从原笔记打开。');
    } else updateScope();
  };
  $('#draftClose').onclick = () => hide(true);
  $('#draftPadBook').onclick = openBook;
  $('#draftNewShared').onclick = openNewShared;
  grip.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !active) return;
    event.preventDefault();
    grip.focus({ preventScroll: true });
    const bounds = card.getBoundingClientRect();
    drag = { id: event.pointerId, dx: event.clientX - bounds.left, dy: event.clientY - bounds.top };
    grip.setPointerCapture(event.pointerId);
  });
  function finishDrag(event) {
    if (drag?.id !== event.pointerId) return;
    if (drag.position && active) update(active, { position: drag.position });
    drag = null;
  }
  document.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    if (!event.buttons) { finishDrag(event); return; }
    drag.position = place(event.clientX - drag.dx, event.clientY - drag.dy);
  }, true);
  document.addEventListener('pointerup', finishDrag, true);
  document.addEventListener('pointercancel', finishDrag, true);
  grip.addEventListener('lostpointercapture', finishDrag);
  grip.addEventListener('keydown', event => {
    const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!direction || !active) return;
    event.preventDefault();
    const bounds = card.getBoundingClientRect();
    const step = event.shiftKey ? 32 : 12;
    update(active, { position: place(bounds.left + direction[0] * step, bounds.top + direction[1] * step) });
  });
  addEventListener('resize', () => { if (active) position(active); });
  const loadNote = load;
  load = function () {
    loadNote();
    if (active && !active.shared && current()?.id !== active.noteId) hide();
    if (active) updateScope();
  };
  new MutationObserver(() => { if (document.body.classList.contains('ai-workspace')) hide(); })
    .observe(document.body, { attributes: true, attributeFilter: ['class'] });
  window.shiguangDrafts = { open, openBook, flush, get dialogOpen() { return catalog.open; } };
})();
