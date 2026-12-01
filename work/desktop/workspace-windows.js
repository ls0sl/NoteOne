(() => {
  const body = document.body;
  body.classList.add('journal-workspace');
  $('.theme-control').hidden = true;
  const sidebar = $('.sidebar'), timeline = $('.timeline');
  const storageKey = 'shiguang-workspace-v1';
  const isColor = value => typeof value === 'string' && /^#[\da-f]{6}$/i.test(value);
  const themes = {
    blue: { name: '淡蓝', library: '#f4faff', list: '#ffffff', paper: '#ffffff', ink: '#496b80' },
    mint: { name: '薄荷', library: '#f4fbf7', list: '#f9fcfa', paper: '#fcfffd', ink: '#287c68' },
    lavender: { name: '淡紫', library: '#faf8ff', list: '#fcfaff', paper: '#fffdfd', ink: '#6c5bad' },
    gray: { name: '灰白', library: '#f8fafb', list: '#f8fafc', paper: '#ffffff', ink: '#526675' },
  };
  const panelFields = [['library', '日记本列背景'], ['list', '列表列背景'], ['paper', '正文列背景']];
  const topFields = [
    ['headerFrame', '顶部操作栏底板', '.editor-top', true],
    ['notebooks', '日记本按钮', '#toggleLibrary'], ['timeline', '列表按钮', '#toggleList'],
    ['edit', '可视化排版', '#layoutEdit'], ['read', '阅读', '#layoutRead'],
    ['ai', 'AI 聊天', '#aiOpen'], ['saved', '保存状态', '#saveState'],
    ['star', '星标', '#star'], ['export', '导出此日记', '#exportOpen'], ['delete', '删除日记', '#delete'],
  ];
  const toolbarFields = [
    ['toolbarFrame', '工具栏底板', '.editor-format-panel', true],
    ['grip', '移动工具栏', '#formatDrag'], ['block', '段落样式', '#block'],
    ['family', '字体', '#noteFontFamily'], ['importFont', '导入字体', '#noteFontImport'],
    ['size', '字号', '#noteFontSize'], ['textColor', '文字颜色按钮', '.toolbar .color'],
    ['link', '插入链接', '#link'], ['image', '插入图片', '#imageInsert'],
    ['code', '代码块', '#codeBlockOpen'], ['spacing', '正文排版', '#noteSpacingMenu > summary'], ['draft', '草稿', '#draftOpen'],
    ...$$('.toolbar button[data-cmd]').map(button => [
      button.dataset.cmd, button.getAttribute('aria-label') || button.textContent.trim(),
      '.toolbar [data-cmd="' + button.dataset.cmd + '"]',
    ]),
  ];
  const parts = [...topFields, ...toolbarFields].filter(([, , selector]) => $(selector));
  const partKeys = new Set(parts.map(([key]) => key));
  const themeOf = key => Object.hasOwn(themes, key) ? key : 'blue';
  function normalizeScheme(value) {
    const base = themeOf(value?.base || body.dataset.uiTheme);
    const columns = Object.fromEntries(panelFields.map(([key]) => [key,
      isColor(value?.columns?.[key]) ? value.columns[key] : themes[base][key]]));
    const colors = Object.fromEntries(Object.entries(value?.colors || {}).filter(([key, color]) => partKeys.has(key) && isColor(color)));
    return { base, columns, colors };
  }
  let stored;
  try { stored = JSON.parse(localStorage.getItem(storageKey)); } catch {}
  const textures = [['plain', '纯色'], ['paper', '细纹纸'], ['ruled', '横线纸'], ['dotted', '点阵纸']];
  let texture = textures.some(([key]) => key === stored?.texture) ? stored.texture : 'plain';
  let scheme = normalizeScheme(stored?.scheme);
  let preset = typeof stored?.preset === 'string' ? stored.preset : scheme.base;
  const custom = (Array.isArray(stored?.custom) ? stored.custom : [])
    .filter(item => typeof item?.id === 'string' && typeof item.name === 'string')
    .map(item => ({ id: item.id, name: item.name, scheme: normalizeScheme(item.scheme) }));
  if (!Object.hasOwn(themes, preset) && !custom.some(item => item.id === preset)) preset = '';
  const savedWidths = {};
  for (const key of ['library', 'list'])
    if (Number.isFinite(stored?.widths?.[key]) && stored.widths[key] > 0) savedWidths[key] = stored.widths[key];
  function savePrefs() {
    try { localStorage.setItem(storageKey, JSON.stringify({ scheme, preset, custom, widths: savedWidths, texture })); }
    catch { toast('工作区设置暂时无法保存在本机。'); }
  }
  function applyScheme() {
    if (body.dataset.uiTheme !== scheme.base) window.shiguangAppearance.setTheme(scheme.base);
    for (const [key, color] of Object.entries(scheme.columns)) body.style.setProperty('--workspace-' + key, color);
    for (const [key, , selector, frame] of parts) {
      const element = $(selector);
      if (!element) continue;
      const color = scheme.colors[key];
      element.classList.toggle(frame ? 'workspace-tinted-frame' : 'workspace-tinted-control', !!color);
      if (color) element.style.setProperty('--workspace-tint', color);
      else element.style.removeProperty('--workspace-tint');
    }
  }
  function action(label, onClick, id) {
    const button = document.createElement('button');
    button.type = 'button';
    if (id) button.id = id;
    button.textContent = label;
    button.onclick = onClick;
    return button;
  }
  function createDialog(id, title) {
    const dialog = document.createElement('dialog');
    dialog.id = id;
    dialog.className = 'workspace-dialog';
    dialog.setAttribute('aria-labelledby', id + 'Title');
    const header = document.createElement('header');
    const heading = document.createElement('h2');
    heading.id = id + 'Title';
    heading.textContent = title;
    const close = action('×', () => dialog.close());
    close.setAttribute('aria-label', '关闭');
    header.append(heading, close);
    dialog.append(header);
    body.append(dialog);
    return dialog;
  }
  function openable() {
    return ready && !document.querySelector('dialog[open]') && !window.shiguangFeatures?.isBusy();
  }
  const colorsDialog = createDialog('workspaceColors', '配色');
  colorsDialog.insertAdjacentHTML('beforeend', `
    <label class="workspace-language">界面语言
      <select id="interfaceLanguage">
        <option value="system">跟随系统</option>
        <option value="zh-CN">简体中文</option>
        <option value="en">English</option>
      </select>
    </label>
    <div class="workspace-preset-bar">
      <label>配色预设<select id="workspacePreset"></select></label>
      <button type="button" id="workspaceAddPreset">新增预设</button>
    </div>
    <form id="workspacePresetForm" hidden>
      <input id="workspacePresetName" maxlength="24" required placeholder="给这套配色命名" aria-label="配色预设名称">
      <button type="submit" class="primary">保存预设</button>
      <button type="button" id="workspacePresetCancel">取消</button>
    </form>
    <section aria-labelledby="workspaceReadingTitle">
      <h3 id="workspaceReadingTitle">护眼</h3>
      <div class="workspace-texture-picker">
        <p id="workspaceTextureLabel">正文背景质感</p>
        <div id="workspaceTextures" role="group" aria-labelledby="workspaceTextureLabel"></div>
      </div>
      <button type="button" id="workspaceRestTimer">休息计时</button>
    </section>
    <section aria-labelledby="workspaceColumnsTitle"><h3 id="workspaceColumnsTitle">列背景</h3><div id="workspacePanelColors"></div></section>
    <section aria-labelledby="workspaceEditorTitle">
      <h3 id="workspaceEditorTitle">编辑区界面</h3>
      <label>应用到<select id="workspaceColorTarget"></select></label>
      <div id="workspaceEditorColor"></div>
    </section>`);
  const target = $('#workspaceColorTarget'), presetSelect = $('#workspacePreset');
  const interfaceLanguage = $('#interfaceLanguage');
  interfaceLanguage.value = window.noteOneLanguage.preference;
  interfaceLanguage.onchange = () => window.noteOneLanguage.set(interfaceLanguage.value);
  const presetForm = $('#workspacePresetForm'), presetName = $('#workspacePresetName');
  const tones = Object.values(themes);
  const textureButtons = textures.map(([key, label]) => {
    const button = action(label, () => {
      texture = key;
      applyTexture();
      savePrefs();
    });
    button.dataset.texture = key;
    return button;
  });
  $('#workspaceTextures').append(...textureButtons);
  function applyTexture() {
    $('#document').dataset.texture = texture;
    for (const button of textureButtons)
      button.setAttribute('aria-pressed', String(button.dataset.texture === texture));
  }
  applyTexture();

  const restDialog = createDialog('restTimer', '休息计时');
  restDialog.insertAdjacentHTML('beforeend', `
    <form class="rest-form">
      <label for="restInterval">提醒间隔（分钟）</label>
      <input id="restInterval" type="number" min="1" max="1440" step="1" inputmode="numeric" required>
      <p id="restState" role="status"></p>
      <p id="restCountdown" role="timer" aria-label="剩余时间"></p>
      <div class="rest-actions">
        <button type="submit" class="primary" id="restMainAction">开始计时</button>
        <button type="button" id="restStop" hidden>结束计时</button>
      </div>
    </form>`);
  const restBanner = document.createElement('section');
  restBanner.className = 'rest-banner';
  restBanner.hidden = true;
  restBanner.innerHTML = `
    <div><strong role="status">到点了，休息一下</strong><p>准备好了再开始下一轮。</p></div>
    <div class="rest-actions">
      <button type="button" class="primary" id="restNext">开始下一轮</button>
      <button type="button" id="restDismiss">结束计时</button>
    </div>`;
  body.append(restBanner);
  const restButton = action('休息计时', openRestTimer, 'restTimerOpen');
  $('#layoutRead').after(restButton);
  $('#workspaceRestTimer').onclick = () => {
    colorsDialog.close();
    openRestTimer();
  };

  const restKey = 'shiguang-rest-timer-v1', minute = 60_000;
  const intervalField = $('#restInterval'), restState = $('#restState'), countdown = $('#restCountdown');
  const restMainAction = $('#restMainAction'), restStop = $('#restStop');
  let savedTimer;
  try { savedTimer = JSON.parse(localStorage.getItem(restKey)); } catch {}
  const validInterval = value => Number.isInteger(value) && value >= 1 && value <= 1440;
  let interval = validInterval(savedTimer?.interval) ? savedTimer.interval : 25;
  let deadline = Number.isFinite(savedTimer?.deadline) && savedTimer.deadline > 0 ? savedTimer.deadline : 0;
  let paused = Number.isFinite(savedTimer?.paused) && savedTimer.paused > 0 ? savedTimer.paused : 0;
  let expired = Boolean(deadline && deadline <= Date.now());
  let tick;
  intervalField.value = interval;

  function openRestTimer() {
    if (!openable()) return;
    restDialog.showModal();
    renderRestTimer();
  }
  function storeRestTimer() {
    try { localStorage.setItem(restKey, JSON.stringify({ interval, deadline, paused })); }
    catch { toast('休息计时设置暂时无法保存在本机。'); }
  }
  function renderRestTimer() {
    clearTimeout(tick);
    const remaining = deadline ? Math.max(0, deadline - Date.now()) : paused;
    const running = Boolean(deadline && remaining);
    expired = Boolean(deadline && !remaining);
    const seconds = Math.ceil(remaining / 1000);
    const time = String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
    const text = expired ? '时间到' : running ? '计时 ' + time : paused ? '已暂停' : '休息计时';
    if (restButton.textContent !== text) restButton.textContent = text;
    restButton.classList.toggle('active', running || expired);
    restButton.toggleAttribute('data-expired', expired);
    const label = expired ? '到点了，休息一下' : running ? '计时中' : paused ? '计时已暂停' : '';
    if (restState.textContent !== label) restState.textContent = label;
    restState.hidden = !label;
    if (countdown.textContent !== time) countdown.textContent = time;
    countdown.hidden = !remaining;
    intervalField.disabled = running || Boolean(paused);
    const actionText = expired ? '开始下一轮' : running ? '暂停' : paused ? '继续计时' : '开始计时';
    if (restMainAction.textContent !== actionText) restMainAction.textContent = actionText;
    restStop.hidden = !deadline && !paused;
    restBanner.hidden = !expired || restDialog.open;
    if (running) tick = setTimeout(renderRestTimer, document.hidden ? remaining : (remaining % 1000 || 1000));
  }
  function startRestTimer(duration = interval * minute) {
    deadline = Date.now() + duration;
    paused = 0;
    storeRestTimer();
    renderRestTimer();
  }
  function stopRestTimer() {
    deadline = paused = 0;
    storeRestTimer();
    renderRestTimer();
  }
  intervalField.onchange = () => {
    if (!validInterval(intervalField.valueAsNumber)) return;
    interval = intervalField.valueAsNumber;
    storeRestTimer();
  };
  restDialog.querySelector('form').onsubmit = event => {
    event.preventDefault();
    if (paused) startRestTimer(paused);
    else if (deadline && !expired) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) { renderRestTimer(); return; }
      paused = remaining;
      deadline = 0;
      storeRestTimer();
      renderRestTimer();
    } else if (validInterval(intervalField.valueAsNumber)) {
      interval = intervalField.valueAsNumber;
      startRestTimer();
    }
  };
  restStop.onclick = stopRestTimer;
  $('#restNext').onclick = () => { intervalField.value = interval; startRestTimer(); };
  $('#restDismiss').onclick = stopRestTimer;
  restDialog.addEventListener('close', renderRestTimer);
  document.addEventListener('visibilitychange', renderRestTimer);
  window.addEventListener('focus', renderRestTimer);
  renderRestTimer();
  function colorRow(parent, key, label, swatches, onColor) {
    const row = document.createElement('div');
    row.className = 'workspace-color-row';
    const title = document.createElement('label');
    title.htmlFor = 'workspace-color-' + key;
    title.textContent = label;
    const choices = document.createElement('div');
    choices.className = 'workspace-swatches';
    const unique = new Set();
    for (const [name, color] of swatches) {
      if (unique.has(color)) continue;
      unique.add(color);
      const button = action('', () => onColor(color));
      button.style.setProperty('--workspace-swatch', color);
      button.dataset.color = color;
      button.title = name + ' ' + color;
      button.setAttribute('aria-label', label + '选择' + name + ' ' + color);
      choices.append(button);
    }
    const input = document.createElement('input');
    input.type = 'color';
    input.id = title.htmlFor;
    input.title = label + '自定义颜色';
    input.oninput = () => onColor(input.value);
    row.append(title, choices, input);
    parent.append(row);
    return value => {
      input.value = value;
      for (const button of choices.children) button.setAttribute('aria-pressed', button.dataset.color === value);
    };
  }
  function updatePresetOptions() {
    presetSelect.replaceChildren(new Option('当前自定义配色', ''),
      ...Object.entries(themes).map(([key, theme]) => new Option(theme.name, key)),
      ...custom.map(item => new Option(item.name, item.id)));
    presetSelect.value = preset;
  }
  function updateEditorColor() {
    updateEditorRow(scheme.colors[target.value] || (target.value ? themes[scheme.base].ink : scheme.colors[topFields[0][0]] || themes[scheme.base].ink));
  }
  function updateControls() {
    presetSelect.value = preset;
    for (const [key, update] of panelControls) update(scheme.columns[key]);
    updateEditorColor();
  }
  function changeColor(change) {
    change();
    preset = '';
    applyScheme();
    updateControls();
    savePrefs();
  }
  const panelControls = panelFields.map(([key, label]) => [key, colorRow($('#workspacePanelColors'), key, label,
    tones.map(theme => [theme.name, theme[key]]).concat([['暖白', '#fff9ee'], ['浅蓝', '#edf5ff'], ['浅绿', '#eff8f0'], ['浅紫', '#f3eefb']]),
    color => changeColor(() => { scheme.columns[key] = color; }))]);
  target.append(new Option('全部编辑区控件', ''));
  for (const [label, fields] of [['顶部操作栏', topFields], ['正文工具栏', toolbarFields]]) {
    const group = document.createElement('optgroup');
    group.label = label;
    group.append(...fields.filter(([key]) => partKeys.has(key)).map(([key, title]) => new Option(title, key)));
    target.append(group);
  }
  const updateEditorRow = colorRow($('#workspaceEditorColor'), 'controls', '界面颜色',
    tones.map(theme => [theme.name, theme.ink]).concat([['暖棕', '#8a5439']]),
    color => changeColor(() => {
      if (target.value) scheme.colors[target.value] = color;
      else for (const [key] of parts) scheme.colors[key] = color;
    }));
  target.onchange = updateEditorColor;
  presetSelect.onchange = () => {
    if (!presetSelect.value) { presetSelect.value = preset; return; }
    preset = presetSelect.value;
    scheme = normalizeScheme(custom.find(item => item.id === preset)?.scheme || { base: preset });
    applyScheme();
    savePrefs();
    updateControls();
  };
  $('#workspaceAddPreset').onclick = () => {
    presetForm.hidden = false;
    presetName.value = '';
    presetName.focus();
  };
  $('#workspacePresetCancel').onclick = () => { presetForm.hidden = true; };
  presetForm.onsubmit = event => {
    event.preventDefault();
    const name = presetName.value.trim();
    if (!name) return;
    if (tones.some(theme => theme.name === name) || custom.some(item => item.name === name)) { toast('已有同名配色预设。'); return; }
    preset = uid();
    custom.push({ id: preset, name, scheme: structuredClone(scheme) });
    savePrefs();
    updatePresetOptions();
    presetForm.hidden = true;
    presetSelect.focus();
  };
  function openColors() {
    if (!openable()) return;
    presetForm.hidden = true;
    updatePresetOptions();
    updateControls();
    colorsDialog.showModal();
    presetSelect.focus();
  }
  $('#transferImportOpen').after(action('◐　配色', openColors, 'workspaceColorsOpen'));
  updatePresetOptions();
  applyScheme();

  const shelf = createDialog('workspaceShelf', '全部日记本');
  const shelfSearch = document.createElement('input');
  shelfSearch.type = 'search';
  shelfSearch.placeholder = '搜索日记本';
  shelfSearch.setAttribute('aria-label', '搜索日记本');
  const cards = document.createElement('div');
  cards.className = 'workspace-shelf-grid';
  shelf.append(shelfSearch, cards);
  function renderShelf() {
    const query = shelfSearch.value.trim().toLowerCase();
    cards.replaceChildren();
    const marks = window.shiguangBookMarks;
    const counts = new Map();
    for (const entry of state.entries) counts.set(entry.book, (counts.get(entry.book) || 0) + 1);
    for (const name of state.books) {
      if (query && !name.toLowerCase().includes(query)) continue;
      const card = action('', () => {
        shelf.close();
        setView(name);
        if (body.classList.contains('hide-list')) window.shiguangFeatures.toggle('list');
        if (current()?.book !== name) { selected = $('#entries .entry')?.dataset.id; load(); }
        window.shiguangAndroidShowNotes?.();
      });
      card.className = 'workspace-shelf-card';
      if (name === view && !body.classList.contains('ai-workspace')) card.setAttribute('aria-current', 'true');
      const mark = marks?.get(name);
      const icon = mark ? marks.element(mark) : document.createElement('span');
      if (!mark) { icon.className = 'book-mark'; icon.textContent = name.slice(0, 1); }
      const caption = document.createElement('strong'), count = document.createElement('small');
      caption.textContent = name;
      count.textContent = (counts.get(name) || 0) + ' 篇日记';
      card.append(icon, caption, count);
      cards.append(card);
    }
    if (!cards.childElementCount) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = '没有匹配的日记本。';
      cards.append(empty);
    }
  }
  shelfSearch.oninput = renderShelf;
  function openShelf() {
    if (!openable()) return;
    shelfSearch.value = '';
    renderShelf();
    shelf.showModal();
    shelfSearch.focus();
  }
  $('#addBook').before(action('查看全部', openShelf, 'workspaceShelfOpen'));
  const shelfLabel = $('.sidebar .section-label');
  shelfLabel.classList.add('workspace-shelf-label');
  const shelfHeading = document.createElement('span');
  shelfHeading.className = 'workspace-shelf-heading';
  shelfHeading.textContent = shelfLabel.firstChild.textContent.trim();
  shelfLabel.firstChild.replaceWith(shelfHeading);
  window.shiguangWorkspace = { get dialogOpen() { return colorsDialog.open || shelf.open || restDialog.open; } };
  document.addEventListener('keydown', event => {
    if (window.shiguangWorkspace.dialogOpen && event.ctrlKey && ['n', 'k', 's'].includes(event.key.toLowerCase())) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);

  const handles = {};
  for (const [key, label] of [['library', '调整日记本列宽'], ['list', '调整列表和正文列宽']]) {
    const handle = document.createElement('div');
    handle.className = 'workspace-resizer';
    handle.id = 'resize-' + key;
    handle.tabIndex = 0;
    handle.setAttribute('role', 'separator');
    handle.setAttribute('aria-label', label);
    handle.setAttribute('aria-orientation', 'vertical');
    handle.title = label;
    body.append(handle);
    handles[key] = handle;
  }
  let actual = { library: 0, list: 0 }, defaults = { library: 0, list: 0 }, drag;
  const limits = () => ({ library: Math.min(145, innerWidth * .24), list: Math.min(185, innerWidth * .28), editor: Math.min(360, innerWidth * .4) });
  const clamp = (width, low, high) => Math.round(Math.max(low, Math.min(width, high)));
  function boundaryRange(key, widths) {
    const min = limits();
    if (key === 'library') return [min.library, widths.list ? widths.library + widths.list - min.list : innerWidth - min.editor];
    return [min.list, innerWidth - min.editor - widths.library];
  }
  function displayWidths(widths) {
    actual = widths;
    for (const [key, resizeKey] of [['library', 'resizeLibrary'], ['list', 'resizeList']]) {
      if (widths[key] === defaults[key]) delete body.dataset[resizeKey];
      else {
        body.dataset[resizeKey] = '';
        body.style.setProperty('--workspace-width-' + key, widths[key] + 'px');
      }
      const handle = handles[key];
      handle.hidden = !widths[key];
      handle.style.left = (key === 'library' ? widths.library : widths.library + widths.list) + 'px';
      const [min, max] = boundaryRange(key, widths);
      handle.setAttribute('aria-valuemin', Math.round(min));
      handle.setAttribute('aria-valuemax', Math.round(max));
      handle.setAttribute('aria-valuenow', widths[key]);
    }
  }
  function refreshWidths() {
    delete body.dataset.resizeLibrary;
    delete body.dataset.resizeList;
    if (body.classList.contains('ai-workspace')) {
      handles.library.hidden = handles.list.hidden = true;
      return;
    }
    defaults = { library: sidebar.offsetWidth, list: timeline.offsetWidth };
    const min = limits();
    const available = innerWidth - min.editor;
    const library = defaults.library ? clamp(savedWidths.library ?? defaults.library, min.library, available - (defaults.list ? min.list : 0)) : 0;
    const list = defaults.list ? clamp(savedWidths.list ?? defaults.list, min.list, available - library) : 0;
    displayWidths({ library, list });
  }
  function resizeFrom(key, start, delta) {
    const [min, max] = boundaryRange(key, start);
    const width = clamp(start[key] + delta, min, max);
    const next = { ...start, [key]: width };
    if (key === 'library' && start.list) next.list = start.list - (width - start.library);
    displayWidths(next);
  }
  function rememberWidths(key) {
    savedWidths[key] = actual[key];
    if (key === 'library' && actual.list) savedWidths.list = actual.list;
    savePrefs();
  }
  for (const [key, handle] of Object.entries(handles)) {
    handle.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      drag = { key, start: actual, x: event.clientX, pointerId: event.pointerId };
      handle.setPointerCapture(event.pointerId);
      body.classList.add('workspace-resizing');
      event.preventDefault();
    });
    handle.addEventListener('lostpointercapture', finishResize);
    handle.onkeydown = event => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      const delta = (event.key === 'ArrowRight' ? 1 : -1) * (event.shiftKey ? 32 : 12);
      resizeFrom(key, actual, delta);
      rememberWidths(key);
    };
  }
  function finishResize(event) {
    if (drag?.pointerId !== event.pointerId) return;
    if (event.type === 'lostpointercapture' && event.buttons) return;
    if (event.type === 'pointerup') resizeFrom(drag.key, drag.start, event.clientX - drag.x);
    if (actual[drag.key] !== drag.start[drag.key]) rememberWidths(drag.key);
    drag = null;
    body.classList.remove('workspace-resizing');
  }
  document.addEventListener('pointermove', event => {
    if (drag?.pointerId !== event.pointerId) return;
    if (!event.buttons) { finishResize(event); return; }
    resizeFrom(drag.key, drag.start, event.clientX - drag.x);
  }, true);
  document.addEventListener('pointerup', finishResize, true);
  document.addEventListener('pointercancel', finishResize, true);
  let layoutState;
  function onLayout() {
    const next = ['hide-library', 'hide-list', 'ai-workspace'].map(key => body.classList.contains(key)).join();
    if (next === layoutState) return;
    layoutState = next;
    refreshWidths();
  }
  new MutationObserver(onLayout).observe(body, { attributes: true, attributeFilter: ['class'] });
  addEventListener('resize', refreshWidths);
  onLayout();
})();
