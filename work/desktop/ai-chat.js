(() => {
  const host = window.chrome?.webview;
  if (!host) return;
  const presets = {
    deepseek: ['DeepSeek', 'openai', 'https://api.deepseek.com', 'deepseek-flash'],
    qwen: ['通义千问 · 百炼北京', 'openai', 'https://dashscope.aliyuncs.com/compatible-mode/v1', 'qwen-flash'],
    glm: ['智谱 GLM', 'openai', 'https://open.bigmodel.cn/api/paas/v4', 'glm-5.3-flash'],
    kimi: ['月之暗面 Kimi', 'openai', 'https://api.moonshot.cn/v1', 'kimi-k3.1-pro'],
    openai: ['OpenAI', 'openai', 'https://api.openai.com/v1', ''],
    gemini: ['Gemini', 'openai', 'https://generativelanguage.googleapis.com/v1beta/openai', ''],
    claude: ['Claude', 'anthropic', 'https://api.anthropic.com/v1', ''],
    ollama: ['Ollama · 本机', 'openai', 'http://127.0.0.1:11434/v1', ''],
    custom: ['自定义', 'openai', '', '']
  };
  const listPane = document.createElement('section');
  listPane.id = 'aiHistory';
  listPane.setAttribute('aria-labelledby', 'aiHistoryTitle');
  listPane.hidden = true;
  listPane.innerHTML = `
    <header class="ai-history-head">
      <h1 id="aiHistoryTitle">聊天记录</h1>
      <button type="button" id="aiNew" class="primary">＋ 新对话</button>
      <label class="search">⌕ <input id="aiSearch" placeholder="搜索会话标题或模型" aria-label="搜索聊天记录"><kbd>Ctrl K</kbd></label>
    </header>
    <div id="aiThreadList"></div>
    <footer id="aiHistoryFooter">保存在本机</footer>`;

  const workspace = document.createElement('section');
  workspace.id = 'aiWorkspace';
  workspace.hidden = true;
  workspace.setAttribute('aria-labelledby', 'aiTitle');
  workspace.innerHTML = `
    <header class="ai-head">
      <div><h1 id="aiTitle">AI 聊天</h1><p id="aiConnectionInfo" class="muted">正在读取连接设置…</p></div>
      <div class="ai-actions">
        <output id="aiUsage" aria-live="polite">Token 0</output>
        <button type="button" id="aiSettings">连接设置</button>
        <button type="button" id="aiDelete" hidden>删除会话</button>
        <button type="button" id="aiBack" hidden>返回聊天</button>
        <button type="button" id="aiClose">返回日记</button>
      </div>
    </header>
    <div class="ai-content">
      <form id="aiConfig" hidden>
        <label class="feature-field">服务预设<select id="aiPreset"></select></label>
        <label class="feature-field">接口格式<select id="aiProtocol"><option value="openai">OpenAI 兼容 · Chat Completions</option><option value="anthropic">Anthropic · Messages</option></select></label>
        <label class="feature-field">API 地址<input id="aiAddress" type="url" placeholder="https://服务商地址/v1" spellcheck="false" maxlength="1000" required></label>
        <label class="feature-field">模型 ID<input id="aiModel" spellcheck="false" maxlength="180" placeholder="填写服务商提供的模型 ID" required></label>
        <label class="feature-field">API Key<input id="aiKey" type="password" autocomplete="off" spellcheck="false" maxlength="4096"></label>
        <label id="aiForgetField" class="check-field" hidden><input id="aiForget" type="checkbox"> 清除这个服务的 API Key</label>
        <p class="muted">每个服务的密钥在本机分别加密保存。这里保存的服务用于新对话。测试会向服务商发送一条测试消息，可能产生费用。</p>
        <div class="ai-actions"><button type="submit" class="primary">保存设置</button><button type="submit" id="aiTest">保存并测试</button></div>
      </form>
      <section id="aiChat">
        <p id="aiEmpty" class="muted">发一条消息开始对话，也可以选择一篇笔记，请 AI 总结或解释。</p>
        <div id="aiTranscript" role="log" aria-label="当前对话"></div>
        <form id="aiComposer">
          <div class="ai-actions">
            <button type="button" id="aiAttachNote" aria-haspopup="dialog">选择笔记</button>
            <button type="button" id="aiAttachSelection" hidden>添加选中文字</button>
          </div>
          <details id="aiAttachment" hidden>
            <summary id="aiAttachmentLabel"></summary>
            <pre id="aiAttachmentText"></pre>
            <button type="button" id="aiRemove">移除文字</button>
          </details>
          <label class="ai-message-label">消息<textarea id="aiPrompt" rows="3" maxlength="24000" placeholder="输入消息，Ctrl+Enter 发送"></textarea></label>
          <div class="ai-actions"><button type="submit" id="aiSend" class="primary">发送</button></div>
          <p class="muted">发送会附上最近的对话和你添加的文字。完成的对话自动保存在本机。</p>
        </form>
      </section>
      <div class="ai-actions ai-feedback"><p id="aiStatus" role="status" class="ai-status"></p>
        <button type="button" id="aiStop" hidden>停止等待</button><button type="button" id="aiRetrySave" hidden>重试保存</button>
      </div>
    </div>`;
  const deletion = document.createElement('dialog');
  deletion.className = 'feature-dialog ai-delete-dialog';
  deletion.setAttribute('aria-labelledby', 'aiDeleteTitle');
  deletion.innerHTML = `<h2 id="aiDeleteTitle">删除会话</h2><p id="aiDeleteDescription"></p><form method="dialog" class="ai-actions">
    <button value="cancel" autofocus>取消</button><button value="delete">确认删除</button></form>`;
  const picker = document.createElement('dialog');
  picker.className = 'feature-dialog ai-note-picker';
  picker.setAttribute('aria-labelledby', 'aiNotePickerTitle');
  picker.innerHTML = `
    <h2 id="aiNotePickerTitle">选择笔记</h2>
    <div class="ai-picker-columns">
      <section aria-labelledby="aiPickerBooksTitle"><h3 id="aiPickerBooksTitle">日记本</h3><div id="aiPickerBooks" class="ai-picker-list"></div></section>
      <section aria-labelledby="aiPickerNotesTitle">
        <h3 id="aiPickerNotesTitle">笔记</h3>
        <label class="search">⌕ <input id="aiPickerSearch" placeholder="搜索当前日记本" aria-label="搜索当前日记本的笔记标题" disabled></label>
        <div id="aiPickerNotes" class="ai-picker-list"></div>
      </section>
    </div>
    <p id="aiPickerError" class="ai-status error" role="alert"></p>
    <form method="dialog" class="ai-actions">
      <button>取消</button><button type="button" id="aiPickerAdd" class="primary" disabled>添加到对话</button>
    </form>`;
  document.body.append(listPane, workspace, deletion, picker);

  const el = id => document.getElementById(id);
  const transcript = el('aiTranscript'), prompt = el('aiPrompt'), configForm = el('aiConfig');
  const threadList = el('aiThreadList'), search = el('aiSearch');
  const journalMain = document.querySelector('main'), journalList = document.querySelector('.timeline');
  for (const [id, [name]] of Object.entries(presets)) el('aiPreset').append(new Option(name, id));
  let settings, pending, attachment, snippet, activeThread, outgoing;
  let pickerBooks, pickerBook, pickerNote;
  let db, loadingHistory = false, historyReady = false, write = Promise.resolve();
  const threads = new Map(), unsaved = new Set();

  function status(message, error = false) {
    el('aiStatus').textContent = message;
    el('aiStatus').classList.toggle('error', error);
  }
  const active = () => !workspace.hidden;
  const visibleChat = () => active() && configForm.hidden;
  function selectedConnection() {
    const profile = activeThread?.profile || settings?.active;
    const config = settings?.connections[profile];
    if (!config) return null;
    if (activeThread && (activeThread.address !== config.address ||
        activeThread.protocol !== config.protocol || activeThread.model !== config.model)) return null;
    return { profile, ...config };
  }
  function canChat() {
    const config = selectedConnection();
    if (!config) return false;
    const hostname = new URL(config.address).hostname;
    return config.hasKey || hostname === 'localhost' || hostname === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(hostname);
  }
  function updateControls() {
    const busy = !!pending;
    for (const field of workspace.querySelectorAll('form input, form select, form textarea, form button, #aiSettings, #aiBack, #aiDelete, #aiRetrySave'))
      field.disabled = busy;
    el('aiNew').disabled = busy || !historyReady;
    for (const button of threadList.querySelectorAll('button')) button.disabled = busy;
    el('aiStop').hidden = pending !== 'chat' && pending !== 'test';
    if (!busy) el('aiStop').disabled = false;
    el('aiDelete').hidden = !activeThread || !configForm.hidden;
    el('aiRetrySave').hidden = !unsaved.has(activeThread?.id);
    el('aiSend').disabled = busy || !historyReady || !canChat() || unsaved.has(activeThread?.id);
  }
  function call(kind, values = {}) {
    pending = kind;
    updateControls();
    host.postMessage({ kind: 'ai-' + kind, ...values });
  }

  function openHistory() {
    if (historyReady || loadingHistory) return;
    loadingHistory = true;
    const opening = indexedDB.open('shiguang-ai-history', 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore('threads', { keyPath: 'id' });
    opening.onerror = () => {
      loadingHistory = false;
      if (visibleChat()) status('无法读取聊天记录。可以返回日记后再进入 AI 重试。', true);
      el('aiHistoryFooter').textContent = '聊天记录暂时无法读取';
    };
    opening.onsuccess = () => {
      db = opening.result;
      const reading = db.transaction('threads').objectStore('threads').getAll();
      reading.onerror = opening.onerror;
      reading.onsuccess = () => {
        for (const thread of reading.result) threads.set(thread.id, thread);
        historyReady = true;
        loadingHistory = false;
        el('aiHistoryFooter').textContent = '保存在本机';
        if (threads.size && !activeThread) selectThread(orderedThreads()[0], false);
        else { renderList(); updateControls(); }
      };
    };
  }
  function writeHistory(operation, value) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction('threads', 'readwrite', { durability: 'strict' });
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
      tx.objectStore('threads')[operation](value);
    });
  }
  function saveThread(thread) {
    unsaved.add(thread.id);
    pending = 'writing';
    updateControls();
    write = writeHistory('put', thread).then(() => {
      unsaved.delete(thread.id);
      if (visibleChat() && activeThread === thread) status('');
    }).catch(() => {
      if (activeThread === thread) status('回复已收到，聊天记录保存失败。请重试保存。', true);
    }).finally(() => {
      pending = null;
      updateControls();
      if (visibleChat() && activeThread === thread && document.activeElement === document.body) prompt.focus();
    });
    return write;
  }

  const dateLabel = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  const tokenLabel = new Intl.NumberFormat('zh-CN');
  const orderedThreads = () => [...threads.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  function renderList() {
    const query = search.value.trim().toLowerCase();
    const matches = orderedThreads().filter(thread => [thread.title, thread.model, presets[thread.profile]?.[0]]
      .some(value => value?.toLowerCase().includes(query)));
    const rows = matches.map(thread => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'ai-thread';
      row.setAttribute('aria-pressed', String(thread === activeThread));
      row.disabled = !!pending;
      const title = document.createElement('strong');
      title.textContent = thread.title;
      const details = document.createElement('span');
      details.textContent = (presets[thread.profile]?.[0] || thread.model) + ' · ' + dateLabel.format(thread.updatedAt);
      row.append(title, details);
      row.onclick = () => selectThread(thread);
      return row;
    });
    if (!rows.length) {
      const empty = document.createElement('p');
      empty.className = 'ai-list-empty';
      empty.textContent = query ? '没有匹配的会话' : historyReady ? '还没有聊天记录' : '正在读取聊天记录…';
      rows.push(empty);
    }
    threadList.replaceChildren(...rows);
  }
  function showConnection() {
    const config = selectedConnection();
    el('aiTitle').textContent = activeThread?.title || 'AI 聊天';
    el('aiConnectionInfo').textContent = activeThread && !canChat()
      ? activeThread.model + ' · 请恢复原连接设置后继续'
      : config ? (presets[config.profile]?.[0] || config.profile) + ' · ' + config.model + ' · ' + new URL(config.address).host
        : '在连接设置中选择服务并填写 API Key';
  }
  function showUsage() {
    let turns = 0, reported = 0, total = 0, input = 0, output = 0, completeSplit = true;
    for (const message of activeThread?.messages || []) {
      if (message.role !== 'assistant') continue;
      turns++;
      const usage = message.usage;
      if (!Number.isSafeInteger(usage?.total) || usage.total < 0) continue;
      reported++;
      total += usage.total;
      if (Number.isSafeInteger(usage.input) && Number.isSafeInteger(usage.output)) {
        input += usage.input;
        output += usage.output;
      } else completeSplit = false;
    }
    const missing = turns - reported;
    const value = turns && !reported ? '未记录' : tokenLabel.format(total) + (missing ? '+' : '');
    const badge = el('aiUsage');
    badge.textContent = 'Token ' + value;
    let detail = '本会话已记录的 Token 用量';
    if (reported && completeSplit) detail += ' · 输入 ' + tokenLabel.format(input) + ' · 输出 ' + tokenLabel.format(output);
    if (missing) detail += ' · ' + missing + ' 次回复缺少用量记录';
    badge.title = detail;
    badge.setAttribute('aria-label', badge.textContent + '，' + detail);
  }
  function showSettings(show, profile = settings?.active || 'custom') {
    configForm.hidden = !show;
    el('aiChat').hidden = show;
    el('aiBack').hidden = !show;
    el('aiSettings').hidden = show;
    if (show) fillSettings(profile);
    else {
      el('aiKey').value = '';
      if (active()) prompt.focus();
    }
    updateControls();
  }
  function fillSettings(profile) {
    const preset = presets[profile] || presets.custom;
    const config = settings?.connections[profile];
    el('aiPreset').value = profile;
    el('aiProtocol').value = config?.protocol || preset[1];
    el('aiAddress').value = config?.address || preset[2];
    el('aiModel').value = config?.model || preset[3];
    el('aiKey').value = '';
    updateKeyField();
  }
  function updateKeyField() {
    const config = settings?.connections[el('aiPreset').value];
    const hasKey = config?.hasKey && config.address === el('aiAddress').value.trim() && config.protocol === el('aiProtocol').value;
    el('aiForgetField').hidden = !hasKey;
    el('aiForget').checked = false;
    el('aiKey').placeholder = hasKey ? '已保存，留空保留现有密钥' : '输入服务商 API Key，本机接口可留空';
  }
  function setAttachment(item) {
    attachment = item;
    el('aiAttachment').hidden = !item;
    el('aiAttachment').open = !!item;
    el('aiAttachmentLabel').textContent = item ? '发送预览 · ' + item.label + '（' + item.text.length + ' 字）' : '';
    el('aiAttachmentText').textContent = item?.text || '';
  }
  function addMessage({ role, content }) {
    const message = document.createElement('article');
    message.className = 'ai-message';
    message.dataset.role = role;
    const label = document.createElement('strong'), text = document.createElement('div');
    label.textContent = role === 'user' ? '你' : 'AI';
    text.textContent = content;
    message.append(label, text);
    if (role === 'assistant') {
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.textContent = '复制';
      copy.onclick = async () => {
        if (host.platform === 'android') { host.postMessage({ kind: 'copy-text', text: content }); return; }
        try { await navigator.clipboard.writeText(content); status('已复制回复。'); }
        catch { status('无法访问剪贴板。可以选择回复文字后按 Ctrl+C。', true); }
      };
      message.append(copy);
    }
    transcript.append(message);
    el('aiEmpty').hidden = true;
  }
  function selectThread(thread, focus = true) {
    if (thread && activeThread === thread && configForm.hidden) return;
    activeThread = thread;
    prompt.value = '';
    setAttachment(null);
    transcript.replaceChildren();
    el('aiEmpty').hidden = false;
    for (const item of thread?.messages || []) addMessage(item);
    transcript.scrollTop = transcript.scrollHeight;
    if (focus) showSettings(false);
    showConnection(); showUsage();
    status(unsaved.has(thread?.id) ? '聊天记录尚未保存，请重试。' : '', unsaved.has(thread?.id));
    renderList(); updateControls();
  }

  function open(preferSettings = false) {
    if (document.querySelector('dialog[open]') || window.shiguangFeatures?.isBusy()) return;
    if (!active()) {
      const surface = document.querySelector(document.body.dataset.writing === 'read' ? '#readingContent' : '#editor');
      const selection = getSelection();
      const range = selection?.rangeCount && selection.getRangeAt(0);
      snippet = range && surface.contains(range.commonAncestorContainer) ? selection.toString().trim() : '';
      el('aiAttachSelection').hidden = !snippet;
      document.body.classList.add('ai-workspace');
      listPane.hidden = workspace.hidden = false;
      journalMain.inert = journalList.inert = true;
      document.querySelector('nav button[data-view].active')?.classList.remove('active');
      document.querySelector('#books button.active')?.classList.remove('active');
      sideButton.classList.add('active');
      sideButton.setAttribute('aria-pressed', 'true');
      transcript.scrollTop = transcript.scrollHeight;
      showUsage();
    }
    if (preferSettings && !pending) showSettings(true);
    if (!settings && !pending) call('read');
    openHistory();
    renderList(); updateControls();
  }
  function leave() {
    if (!active()) return;
    document.body.classList.remove('ai-workspace');
    listPane.hidden = workspace.hidden = true;
    journalMain.inert = journalList.inert = !!window.shiguangFeatures?.isBusy();
    el('aiKey').value = '';
    if (pending !== 'test' && pending !== 'save') showSettings(false);
    sideButton.classList.remove('active');
    sideButton.setAttribute('aria-pressed', 'false');
    for (const button of document.querySelectorAll('nav button[data-view], #books button[data-book]'))
      button.classList.toggle('active', (button.dataset.view || button.dataset.book) === view);
  }

  const sideButton = document.createElement('button');
  sideButton.type = 'button';
  sideButton.id = 'aiSectionOpen';
  sideButton.textContent = '✦　AI';
  sideButton.setAttribute('aria-pressed', 'false');
  sideButton.onclick = () => open();
  document.querySelector('.sidebar nav').append(sideButton);
  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'aiOpen';
  button.textContent = 'AI 聊天';
  button.onmousedown = event => event.preventDefault();
  button.onclick = () => open();
  el('crumb').before(button);

  window.shiguangAiChat = { open, leave, waitForWrites: () => write, get dialogOpen() { return deletion.open || picker.open; } };
  const journalView = setView;
  setView = function (value) { leave(); journalView(value); };
  const createJournal = create;
  create = function (...args) { leave(); return createJournal(...args); };
  search.oninput = renderList;
  el('aiClose').onclick = () => { leave(); document.querySelector('nav button[data-view].active')?.focus(); };
  el('aiNew').onclick = () => selectThread(null);
  el('aiSettings').onclick = () => { showSettings(true, activeThread?.profile || settings?.active); status(''); };
  el('aiBack').onclick = () => { showSettings(false); status(''); };
  el('aiPreset').onchange = event => fillSettings(event.target.value);
  el('aiAddress').oninput = el('aiProtocol').onchange = updateKeyField;
  configForm.onsubmit = event => {
    event.preventDefault();
    if (pending) return;
    status('正在保存连接…');
    call('save', { profile: el('aiPreset').value, protocol: el('aiProtocol').value, address: el('aiAddress').value,
      model: el('aiModel').value, key: el('aiKey').value, removeKey: el('aiForget').checked, test: event.submitter === el('aiTest') });
    el('aiKey').value = '';
  };
  el('aiDelete').onclick = () => {
    if (!activeThread || pending) return;
    deletion.returnValue = '';
    el('aiDeleteDescription').textContent = '删除本机保存的「' + activeThread.title + '」及其中的聊天消息？';
    deletion.showModal();
  };
  deletion.addEventListener('close', () => {
    if (deletion.returnValue !== 'delete' || !activeThread || pending) return;
    const id = activeThread.id;
    pending = 'writing';
    updateControls();
    write = writeHistory('delete', id).then(() => {
      threads.delete(id);
      unsaved.delete(id);
      selectThread(orderedThreads()[0] || null);
    }).catch(() => status('无法删除本机记录，请重试。', true))
      .finally(() => { pending = null; updateControls(); });
  });
  el('aiRetrySave').onclick = () => { if (!pending && activeThread) saveThread(activeThread); };
  function attach(item, report = message => status(message, true)) {
    if (item.text.length > 60000) {
      report('文字超过 60,000 字，可以选取部分正文再发送。');
      return false;
    }
    setAttachment(item);
    status('');
    return true;
  }
  function titleOf(entry) { return entry.title.trim() || '无标题日记'; }
  function pickerRow(label, detail, pressed, onClick) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'ai-picker-row';
    row.setAttribute('aria-pressed', String(pressed));
    const title = document.createElement('span'), meta = document.createElement('small');
    title.textContent = label;
    meta.textContent = detail;
    row.append(title, meta);
    row.onclick = onClick;
    return row;
  }
  function renderPickerNotes() {
    const query = el('aiPickerSearch').value.trim().toLowerCase();
    const notes = pickerBooks.get(pickerBook) || [];
    const matches = notes.filter(entry => titleOf(entry).toLowerCase().includes(query));
    const list = el('aiPickerNotes');
    list.replaceChildren();
    for (const entry of matches) {
      const row = pickerRow(titleOf(entry), entry.date, pickerNote === entry.id, () => {
        pickerNote = entry.id;
        list.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
        row.setAttribute('aria-pressed', 'true');
        el('aiPickerAdd').disabled = false;
        el('aiPickerError').textContent = '';
      });
      list.append(row);
    }
    if (!matches.length) {
      const empty = document.createElement('p');
      empty.className = 'ai-picker-empty';
      empty.textContent = pickerBook === undefined ? '先选择一个日记本' : query ? '找不到匹配的笔记' : '这个日记本还没有笔记';
      list.append(empty);
    }
    el('aiPickerAdd').disabled = pickerNote === undefined;
  }
  el('aiAttachNote').onclick = () => {
    if (!ready || !window.shiguangStorageHealthy) { status('日记暂时无法读取。', true); return; }
    pickerBook = pickerNote = undefined;
    pickerBooks = new Map(state.books.map(name => [name, []]));
    for (const entry of state.entries) {
      if (!pickerBooks.has(entry.book)) pickerBooks.set(entry.book, []);
      pickerBooks.get(entry.book).push(entry);
    }
    const books = el('aiPickerBooks'), search = el('aiPickerSearch');
    books.replaceChildren();
    search.value = '';
    search.disabled = true;
    for (const [name, entries] of pickerBooks) {
      entries.sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || ''));
      const row = pickerRow(name || '未分类', entries.length + ' 篇', false, () => {
        pickerBook = name;
        pickerNote = undefined;
        books.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
        row.setAttribute('aria-pressed', 'true');
        search.value = '';
        search.disabled = false;
        el('aiPickerError').textContent = '';
        renderPickerNotes();
      });
      const mark = window.shiguangBookMarks.get(name);
      if (mark) row.prepend(window.shiguangBookMarks.element(mark));
      books.append(row);
    }
    el('aiPickerError').textContent = '';
    renderPickerNotes();
    picker.showModal();
    books.firstElementChild?.focus();
  };
  el('aiPickerSearch').oninput = () => {
    pickerNote = undefined;
    el('aiPickerError').textContent = '';
    renderPickerNotes();
  };
  function noteText(entry) {
    const source = typeof entry.source === 'string' ? entry.source : entry.html;
    if (entry.mode === 'text') return source.trim();
    const fragment = document.createElement('template');
    fragment.innerHTML = clean(source);
    fragment.content.querySelectorAll('img').forEach(image => image.remove());
    const article = document.createElement('article');
    article.className = 'ai-note-text-source';
    article.setAttribute('aria-hidden', 'true');
    article.append(fragment.content);
    document.body.append(article);
    try { return article.innerText.trim(); }
    finally { article.remove(); }
  }
  el('aiPickerAdd').onclick = () => {
    const entry = state.entries.find(item => item.id === pickerNote && item.book === pickerBook);
    const error = el('aiPickerError');
    if (!entry) { error.textContent = '找不到这篇笔记，请重新选择。'; return; }
    const title = titleOf(entry);
    const text = [title, noteText(entry)].filter(Boolean).join('\n\n');
    if (attach({ label: (entry.book || '未分类') + ' / ' + title, text }, message => { error.textContent = message; })) {
      picker.close();
      prompt.focus();
    }
  };
  el('aiAttachSelection').onclick = () => { if (snippet && attach({ label: '选中文字', text: snippet })) prompt.focus(); };
  el('aiRemove').onclick = () => setAttachment(null);
  el('aiStop').onclick = () => {
    el('aiStop').disabled = true;
    host.postMessage({ kind: 'ai-cancel' });
  };
  document.addEventListener('keydown', event => {
    if (!active() || !event.ctrlKey || !['n', 'k', 's'].includes(event.key.toLowerCase())) return;
    const key = event.key.toLowerCase();
    if (key === 's' && event.shiftKey && !deletion.open && !picker.open) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if (document.querySelector('dialog[open]')) return;
    if (key === 'k') search.focus();
    if (key === 'n' && !el('aiNew').disabled) el('aiNew').click();
  }, true);
  prompt.onkeydown = event => {
    if (event.ctrlKey && event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      if (!el('aiSend').disabled) el('aiComposer').requestSubmit();
    }
  };
  function contextFor(history, message) {
    let remaining = 160000 - message.content.length, start = history.length;
    while (start >= 2 && history.length - start < 80) {
      const count = history[start - 1].content.length + history[start - 2].content.length;
      if (count > remaining) break;
      remaining -= count;
      start -= 2;
    }
    return [...history.slice(start), message].map(({ role, content }) => ({ role, content }));
  }
  el('aiComposer').onsubmit = event => {
    event.preventDefault();
    if (el('aiSend').disabled) return;
    const question = prompt.value.trim();
    if (!question && !attachment) { prompt.focus(); return; }
    const { profile, protocol, address, model } = selectedConnection();
    const message = { role: 'user', content: attachment ? (question || '请概括下面的笔记。') + '\n\n附加文字\n' + attachment.text : question };
    const title = Array.from((question || attachment.label).replace(/\s+/g, ' '));
    outgoing = { message, thread: activeThread || {
      id: crypto.randomUUID(), profile, protocol, address, model, title: title.slice(0, 38).join('') + (title.length > 38 ? '…' : ''), messages: []
    } };
    status('正在等待模型回复…');
    call('chat', { profile, protocol, address, model, messages: contextFor(outgoing.thread.messages, message) });
  };
  host.addEventListener('message', event => {
    const msg = event.data;
    if (msg.kind !== 'ai-result' || msg.action !== pending) return;
    pending = null;
    updateControls();
    if (!msg.ok) { outgoing = null; status(msg.error, true); return; }
    if (msg.action === 'read') {
      settings = msg.result;
      showConnection();
      if (!configForm.hidden) fillSettings(settings.active);
    }
    if (msg.action === 'save') {
      settings = msg.result;
      if (activeThread && (activeThread.profile !== settings.active || !selectedConnection()))
        selectThread(null, false);
      showConnection();
      fillSettings(settings.active);
      if (msg.test) { status('正在发送测试消息…'); call('test'); return; }
      showSettings(false); status('连接设置已保存。');
    }
    if (msg.action === 'test') status('连接成功，模型已返回文字。');
    if (msg.action === 'chat') {
      const { thread, message } = outgoing;
      const answer = { role: 'assistant', content: msg.result.text, usage: msg.result.usage };
      outgoing = null;
      thread.messages.push(message, answer);
      thread.updatedAt = Date.now();
      threads.set(thread.id, thread);
      activeThread = thread;
      addMessage(message); addMessage(answer);
      transcript.scrollTop = transcript.scrollHeight;
      prompt.value = '';
      setAttachment(null);
      showConnection(); showUsage(); renderList();
      status('正在保存聊天记录…');
      saveThread(thread);
    }
    updateControls();
  });
})();

