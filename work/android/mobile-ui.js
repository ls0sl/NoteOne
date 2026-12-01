(() => {
  const body = document.body;
  const compact = matchMedia('(max-width: 820px)');
  const nav = document.createElement('nav');
  nav.id = 'androidBar';
  nav.setAttribute('aria-label', '页面导航');
  nav.innerHTML = `
    <button id="androidBack" type="button" aria-label="返回上一页">‹</button>
    <strong id="androidPageTitle">NoteOne</strong>
    <button type="button" data-android-target="library">日记本</button>
    <button type="button" data-android-target="notes">列表</button>
    <button type="button" data-android-target="ai-history">AI</button>`;
  body.prepend(nav);
  const pane = () => body.dataset.androidPane;
  const isAi = () => body.classList.contains('ai-workspace');
  function show(value) {
    body.dataset.androidPane = value;
    const titles = { library: 'NoteOne', notes: '笔记列表', entry: '笔记', 'ai-history': '聊天记录', 'ai-chat': 'AI 聊天' };
    document.getElementById('androidPageTitle').textContent = titles[value];
    document.getElementById('androidBack').hidden = value === 'library';
    for (const button of nav.querySelectorAll('[data-android-target]')) {
      const target = value === 'entry' ? 'notes' : value === 'ai-chat' ? 'ai-history' : value;
      button.setAttribute('aria-pressed', String(button.dataset.androidTarget === target));
    }
  }
  function navigate(value) {
    if (value === 'ai-history') {
      window.shiguangAiChat.open();
      if (!isAi()) return;
    } else window.shiguangAiChat.leave();
    show(value);
  }
  window.shiguangAndroidShowNotes = () => navigate('notes');
  const backups = document.createElement('dialog');
  backups.className = 'transfer-dialog';
  backups.setAttribute('aria-labelledby', 'androidBackupTitle');
  backups.innerHTML = '<header><h2 id="androidBackupTitle">本机自动备份</h2><button type="button" aria-label="关闭">×</button></header><p class="muted" role="status"></p><div class="transfer-route-actions"></div>';
  body.append(backups);
  const backupStatus = backups.querySelector('p'), backupActions = backups.querySelector('.transfer-route-actions');
  const host = chrome.webview;
  backups.querySelector('header button').onclick = () => backups.close();
  window.shiguangAndroidBackups = { open() {
    backupActions.replaceChildren();
    backupStatus.textContent = '正在读取备份…';
    backups.showModal();
    host.postMessage({ kind: 'snapshot-list' });
  } };
  host.addEventListener('message', event => {
    if (!backups.open) return;
    const message = event.data;
    if (message.kind === 'snapshot-list-result') {
      backupStatus.textContent = message.names.length ? '选择要合并恢复的备份。' : '还没有自动备份。';
      backupActions.replaceChildren(...message.names.map(name => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = name;
        button.onclick = () => {
          for (const choice of backupActions.children) choice.disabled = true;
          backupStatus.textContent = '正在读取备份…';
          host.postMessage({ kind: 'snapshot-read', name });
        };
        return button;
      }));
    }
    if (message.kind === 'snapshot-read-result') {
      if (!message.text) {
        backupStatus.textContent = message.message;
        for (const button of backupActions.children) button.disabled = false;
        return;
      }
      const restore = $('#restoreFile');
      const files = new DataTransfer();
      files.items.add(new File([message.text], message.name, { type: 'application/json' }));
      restore.files = files.files;
      backups.close();
      restore.dispatchEvent(new Event('change'));
    }
  });
  window.shiguangAndroidBack = () => {
    const modal = document.querySelector('dialog[open]');
    if (modal) {
      if (modal.dispatchEvent(new Event('cancel', { cancelable: true }))) modal.close();
      return true;
    }
    const menu = document.querySelector('#deleteContextMenu:not([hidden])');
    if (menu) {
      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return true;
    }
    switch (pane()) {
      case 'ai-chat': show('ai-history'); return true;
      case 'ai-history': navigate('library'); return true;
      case 'entry': navigate('notes'); return true;
      case 'notes': navigate('library'); return true;
      default:
        if (isAi()) { navigate('library'); return true; }
        return false;
    }
  };
  document.getElementById('androidBack').onclick = window.shiguangAndroidBack;
  nav.onclick = event => {
    const target = event.target.closest('[data-android-target]')?.dataset.androidTarget;
    if (target) navigate(target);
  };
  const getDiaryContext = event => event.target.closest('#books button[data-book], #entries .entry[data-id]');
  let hold, handled = false;
  document.addEventListener('click', event => {
    if (handled && getDiaryContext(event)) {
      handled = false;
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    const target = event.target;
    const newEntry = target.closest('#new, #emptyNew');
    if (newEntry && document.body.dataset.writing === 'read') window.shiguangFeatures.setMode('edit');
    let next;
    if (target.closest('nav button[data-view], #books button')) next = 'notes';
    if (target.closest('#entries .entry, #new, #emptyNew')) next = 'entry';
    if (target.closest('#aiSectionOpen')) next = 'ai-history';
    if (target.closest('#aiOpen, #aiNew, #aiThreadList .ai-thread')) next = 'ai-chat';
    if (target.closest('#aiClose')) next = 'library';
    if (target.closest('#deleteContextMenu button[data-new-entry]')) next = 'entry';
    if (next) setTimeout(() => {
      if (next.startsWith('ai-') === isAi()) {
        show(next);
        if (newEntry && compact.matches) document.getElementById('title').focus();
      }
    }, 0);
  }, true);
  function clearHold() { if (hold) clearTimeout(hold.timer); hold = null; }
  document.addEventListener('pointerdown', event => {
    clearHold();
    handled = false;
    const target = getDiaryContext(event);
    if (event.pointerType !== 'touch' || !event.isPrimary || !target) return;
    hold = { x: event.clientX, y: event.clientY, timer: setTimeout(() => {
      handled = true;
      target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: event.clientX, clientY: event.clientY }));
    }, 580) };
  });
  document.addEventListener('pointermove', event => {
    if (hold && Math.hypot(hold.x - event.clientX, hold.y - event.clientY) > 12) clearHold();
  });
  for (const name of ['pointerup', 'pointercancel', 'scroll']) document.addEventListener(name, clearHold, true);
  document.querySelector('#gitOpen')?.setAttribute('hidden', '');
  document.querySelector('.search kbd')?.remove();
  document.querySelector('#aiSearch + kbd')?.remove();
  document.querySelector('#aiPrompt').placeholder = '输入消息';
  new MutationObserver(() => {
    if (!isAi() && pane()?.startsWith('ai-')) show('notes');
  }).observe(body, { attributes: true, attributeFilter: ['class'] });
  compact.addEventListener('change', event => { if (event.matches && isAi()) show('ai-chat'); });
  show('library');
})();
