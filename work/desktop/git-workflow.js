(() => {
  const host = window.chrome?.webview, bridge = window.noteOneGitHost;
  if (!host || host.platform === 'android' || !bridge) return;

  const tr = (zh, en) => window.noteOneLanguage?.language === 'en' ? en : zh;
  const node = (tag, text, className) => {
    const element = document.createElement(tag);
    if (text != null) element.textContent = text;
    if (className) element.className = className;
    return element;
  };
  const button = (text, action, className) => {
    const result = node('button', text, className);
    result.type = 'button';
    result.onclick = action;
    return result;
  };
  const userText = (tag, text, className) => {
    const element = node(tag, text, className);
    element.dataset.userContent = '';
    return element;
  };
  const send = (kind, data = {}) => host.postMessage({ kind, ...data });
  const settings = node('section', null, 'git-workflow-settings');
  settings.hidden = true;
  const mode = node('select');
  mode.id = 'gitSyncMode';
  const modeLabel = node('label', null, 'feature-field');
  const modeText = node('span');
  modeLabel.append(modeText, mode);
  const developer = node('details', null, 'git-developer');
  const developerTitle = node('summary');
  const branchLabel = node('label', null, 'feature-field');
  const branchText = node('span');
  const branch = node('input');
  branch.id = 'gitBranch';
  branch.value = 'main';
  branch.spellcheck = false;
  branchLabel.append(branchText, branch);
  developer.append(developerTitle, branchLabel);
  const syncHistory = button('', () => openSyncHistory());
  syncHistory.id = 'gitBindingHistory';
  settings.append(modeLabel, developer, syncHistory);
  $('#gitStatus').before(settings);

  const historyButton = button('', () => openEntryHistory(current()?.id));
  historyButton.id = 'gitEntryHistory';
  historyButton.hidden = true;
  $('#exportOpen').before(historyButton);

  const dialog = node('dialog', null, 'feature-dialog git-workflow');
  const heading = node('header', null, 'git-workflow-heading');
  const title = node('h2');
  title.id = 'gitWorkflowTitle';
  const info = node('p', null, 'muted');
  const close = button('×', () => dismiss(), 'git-workflow-close');
  heading.append(title, close);
  const content = node('div', null, 'git-workflow-content');
  const notice = node('p', null, 'git-workflow-notice');
  notice.setAttribute('role', 'status');
  notice.hidden = true;
  const actions = node('footer', null, 'git-workflow-actions');
  dialog.setAttribute('aria-labelledby', title.id);
  dialog.append(heading, info, content, notice, actions);
  document.body.append(dialog);

  let enabled = false, stateResponse = null, requestInFlight = false, stageIsActive = false;
  let startSnapshot = null, blockedApply = false, screen = '', selectedConflict = 0, refreshed = false;
  let choices = new Map(), previousChoices = [], currentResolution, sessions, historyId, historyVersions, versionEntry;
  let pendingRecovery;
  let autoCheck;
  const cancelable = new Set(['snapshot', 'confirm', 'conflict', 'apply']);
  const syncKeys = ['books', 'entries', 'tombstones', 'bookTombstones', 'noteGroups'];
  const preferenceKey = 'noteone-git-sync-mode';
  function localize() {
    const preference = mode.value || localStorage.getItem(preferenceKey);
    mode.replaceChildren(
      new Option(tr('智能同步', 'Smart sync'), 'smart'),
      new Option(tr('手动确认同步', 'Review before merging'), 'manual'),
      new Option(tr('开发者模式', 'Developer mode'), 'developer'),
    );
    mode.value = ['manual', 'developer'].includes(preference) ? preference : 'smart';
    developer.hidden = mode.value !== 'developer';
    modeText.textContent = tr('同步方式', 'Sync mode');
    developerTitle.textContent = tr('开发者设置', 'Developer settings');
    branchText.textContent = tr('远程分支', 'Remote branch');
    syncHistory.textContent = tr('同步记录与恢复', 'Sync activity and recovery');
    historyButton.textContent = tr('历史版本', 'Version history');
    close.setAttribute('aria-label', tr('关闭', 'Close'));
  }
  localize();
  mode.onchange = () => { localStorage.setItem(preferenceKey, mode.value); localize(); };
  addEventListener('noteone-language-change', localize);
  addEventListener('noteone-language-change', () => { if (enabled) configure(true); });
  function configure(value, pendingStage = false) {
    enabled = value;
    settings.hidden = !value;
    historyButton.hidden = !value;
    if (!value) return;
    $('#gitDialogTitle').textContent = tr('Git 同步', 'Git sync');
    $('#gitDialogTitle').nextElementSibling.textContent = tr('使用私有 Git 仓库同步 NoteOne 日记。', 'Sync NoteOne journals with a private Git repository.');
    $('#gitImportHelp').parentElement.lastChild.textContent = tr(' 合并有冲突时，可以逐篇处理。', ' Resolve any conflicts before applying the result.');
    $('#gitImport').textContent = tr('仅拉取', 'Pull only');
    $('#gitSync').textContent = tr('合并并推送', 'Merge and push');
    if (pendingStage && !stageIsActive && !requestInFlight && bridge.ready) {
      bridge.lock(true);
      request('git-sync-status');
    }
  }
  function dismiss() {
    if (requestInFlight || stageIsActive && !blockedApply && stateResponse?.phase !== 'pushFailed') return;
    dialog.close();
    bridge.lock(false);
  }
  dialog.addEventListener('cancel', event => { event.preventDefault(); dismiss(); });
  function message(text) { notice.textContent = text || ''; notice.hidden = !text; }
  function show(name, description, key) {
    screen = key;
    title.textContent = name;
    info.textContent = description || '';
    message('');
    content.replaceChildren();
    actions.replaceChildren();
    close.hidden = stageIsActive && !blockedApply && stateResponse?.phase !== 'pushFailed';
    if (!dialog.open) dialog.showModal();
  }
  function request(kind, data) {
    if (requestInFlight) return false;
    requestInFlight = true;
    close.disabled = true;
    actions.querySelectorAll('button').forEach(control => { control.disabled = true; });
    send(kind, data);
    return true;
  }
  function stageMessage(phase) {
    return ({
      saving: tr('正在保存本机修改…', 'Saving local changes…'),
      snapshot: tr('本机快照已建立', 'Local snapshot created'),
      snapshotting: tr('正在建立同步前检查点…', 'Creating a checkpoint…'),
      fetching: tr('正在读取远程仓库…', 'Fetching the remote repository…'),
      analyzing: tr('正在分析两端改动…', 'Reviewing local and remote changes…'),
      confirm: tr('等待确认同步范围', 'Waiting for review'),
      merging: tr('正在合并本地和远程版本…', 'Merging local and remote versions…'),
      conflict: tr('等待处理合并冲突', 'Waiting for conflict resolution'),
      validating: tr('正在检查合并结果…', 'Validating the merge result…'),
      apply: tr('正在将合并结果保存到本机…', 'Applying the merge result locally…'),
      pushing: tr('已保存到本机，正在推送…', 'Saved locally. Pushing to the remote repository…'),
      pushFailed: tr('合并结果已保存在本机，远程推送失败。', 'The merged journal is saved locally. The push failed.'),
      completed: tr('本次同步已完成。', 'Sync completed.'),
      aborted: tr('本次合并已取消。', 'Merge cancelled.'),
      failed: tr('同步遇到问题。', 'Sync could not finish.'),
    })[phase] || phase;
  }
  function begin(syncMode, text) {
    if (stageIsActive) { request('git-sync-status'); return; }
    startSnapshot = JSON.parse(text);
    stageIsActive = true;
    stateResponse = null;
    blockedApply = false;
    bridge.status(stageMessage('snapshotting'));
    request('git-sync-start', { text, mode: syncMode, manual: mode.value !== 'smart' });
  }
  function changeSummary(changes, checkbox) {
    const list = node('ul', null, 'git-change-list');
    for (const item of changes || []) {
      const row = node('li'), label = node(checkbox ? 'label' : 'div', null, 'git-change-row');
      if (checkbox) {
        const input = node('input');
        input.type = 'checkbox'; input.value = item.id; input.checked = !item.blocked;
        input.disabled = !!item.blocked;
        label.append(input);
      }
      const changeLabel = ({
        local: tr('本机', 'Local'), remote: tr('远程', 'Remote'), result: tr('合并结果', 'Result'),
      })[item.side];
      const verb = ({
        added: tr('新增', 'Added'), modified: tr('修改', 'Modified'), deleted: tr('删除', 'Deleted'),
        changed: tr('修改', 'Modified'), removed: tr('删除', 'Deleted'),
      })[item.type] || item.type;
      label.append(userText('strong', item.title || item.id), userText('small', [changeLabel, verb, item.book].filter(Boolean).join(' · ')));
      row.append(label);
      list.append(row);
    }
    if (!list.children.length) list.append(node('li', tr('本次没有日记改动。', 'No journal entries changed.'), 'muted'));
    return list;
  }
  function technical(result) {
    if (mode.value !== 'developer') return;
    const details = node('details', null, 'git-developer');
    details.append(node('summary', tr('Git 技术信息', 'Git details')));
    const fields = [
      [tr('状态', 'Phase'), result.phase],
      [tr('本地检查点', 'Local checkpoint'), result.before],
      [tr('远程提交', 'Remote commit'), result.remote],
      [tr('结果提交', 'Result commit'), result.commit],
      [tr('分支', 'Branch'), result.branch || branch.value],
      [tr('仓库状态', 'Repository status'), result.status],
      [tr('执行日志', 'Command log'), result.log?.join?.('\n') || result.log],
    ];
    details.append(userText('pre', fields.filter(([, value]) => value).map(item => item.join(' · ')).join('\n')));
    content.append(details);
  }
  function stable(value) {
    if (Array.isArray(value)) return value.map(stable);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  }
  function journalFingerprint(value) {
    if (!value) return null;
    const projection = syncKeys.map(key => {
      let items = Array.isArray(value[key]) ? value[key] : [];
      if (key === 'entries') items = items.map(entry => {
        const copy = { ...entry };
        ensureSource(copy);
        delete copy.html;
        return copy;
      });
      const sortKey = item => typeof item === 'string' ? item : item.id || item.name || '';
      return items.slice().sort((a, b) => sortKey(a).localeCompare(sortKey(b))).map(stable);
    });
    return JSON.stringify(projection);
  }
  const matchesState = snapshot => snapshot && journalFingerprint(state) === journalFingerprint(snapshot);
  function allowRetry(result, options = {}) {
    actions.append(button(tr('重新检查', 'Check again'), () => request('git-sync-status')));
    if (options.retry) actions.append(button(tr('重试同步', 'Retry sync'), () => request('git-sync-retry', { token: result.token }), 'primary'));
    if (cancelable.has(result.phase)) {
      actions.append(button(tr('取消本次同步', 'Cancel sync'), () => request('git-sync-cancel', { token: result.token })));
    }
  }
  function later() {
    dialog.close();
    bridge.lock(false);
    bridge.status(tr('同步已暂停，可重新打开 Git 面板继续。', 'Sync paused. Open the Git panel to resume.'));
  }
  async function apply(result) {
    bridge.lock(true);
    show(tr('保存合并结果', 'Apply merge result'), tr('NoteOne 保存完成后才会继续推送。', 'NoteOne waits for local storage before pushing.'), 'apply');
    if (!matchesState(result.state) && !matchesState(result.beforeState || startSnapshot)) {
      blockedApply = true;
      close.hidden = false;
      bridge.lock(false);
      message(tr('检测到同步后写入的本机修改。同步检查点已保留，请先备份本机日记。', 'Local changes were saved after this sync started. The sync checkpoint is retained. Back up your local journal first.'));
      allowRetry(result);
      actions.prepend(button(tr('备份当前日记', 'Back up this journal'), () => download('NoteOne-backup-' + today() + '.json', JSON.stringify({ version: 1, ...state }))));
      return;
    }
    try {
      if (!matchesState(result.state)) await bridge.apply(result.state);
      if (window.noteOneStorage && !(await window.noteOneStorage.flush())) throw Error(tr('IndexedDB 保存未完成。', 'Local storage has not confirmed the write.'));
      request('git-sync-apply', { token: result.token });
    } catch (error) {
      blockedApply = true;
      close.hidden = false;
      bridge.lock(false);
      message(error.message);
      allowRetry(result);
    }
  }

  function conflictType(type) {
    return ({
      'add/add': tr('双方新增', 'Both added'),
      'modify/modify': tr('双方修改', 'Both edited'),
      'delete/modify': tr('删除与修改', 'Deletion versus edit'),
      'modify/delete': tr('修改与删除', 'Edit versus deletion'),
      metadata: tr('日记本或分组', 'Notebook or group'),
      invalid: tr('合并结果无效', 'Invalid merge result'),
    })[type] || tr('内容冲突', 'Content conflict');
  }
  function bodyHtml(entry) {
    if (!entry) return '';
    return derivedHtml({ ...entry, source: typeof entry.source === 'string' ? entry.source : entry.html });
  }
  function rawText(entry, metadata) {
    if (entry == null) return tr('此版本已删除或尚未创建。', 'This version was deleted or did not exist.');
    if (metadata) return JSON.stringify(stable(entry), null, 2);
    return (entry.source || entry.html || '').replace(/data:image\/(?:png|jpeg|gif|webp);base64,[\w+/=\s]+/gi, '[image]');
  }
  function compareText(value, other) {
    const lines = value.split('\n'), baseline = new Map();
    for (const line of other.split('\n')) baseline.set(line, (baseline.get(line) || 0) + 1);
    return lines.map(line => {
      const count = baseline.get(line) || 0;
      if (count) baseline.set(line, count - 1);
      return node('span', line + '\n', count ? '' : 'git-changed-line');
    });
  }
  function versionPane(label, entry, peer, metadata = false) {
    const pane = node('section', null, 'git-merge-pane');
    const header = node('h3', label);
    const date = !metadata && (entry?.modifiedAt || entry?.createdAt);
    if (date) header.append(userText('small', formatTime(date)));
    const body = userText('article', null, 'git-note-preview');
    if (metadata) {
      body.append(userText('pre', rawText(entry, true)));
    } else if (entry) {
      body.innerHTML = bodyHtml(entry);
      body.querySelectorAll('img').forEach(image => { image.loading = 'lazy'; });
    } else body.textContent = tr('此版本已删除或尚未创建。', 'This version was deleted or did not exist.');
    const raw = node('details', null, 'git-raw-version');
    const diff = userText('pre');
    raw.append(node('summary', tr('查看原文差异', 'View raw differences')), diff);
    raw.addEventListener('toggle', () => { if (raw.open && !diff.childNodes.length) diff.replaceChildren(...compareText(rawText(entry, metadata), rawText(peer, metadata))); });
    pane.append(header, body, raw);
    return pane;
  }
  function remember(id, resolution) {
    previousChoices.push([id, choices.get(id)]);
    choices.set(id, resolution);
    renderConflict(stateResponse);
  }
  function resolveChunks(conflict, update) {
    const fragments = new Map();
    const wrapper = node('fieldset', null, 'git-chunks');
    wrapper.append(node('legend', tr('按冲突块选择', 'Resolve individual chunks')));
    conflict.chunks.forEach((chunk, index) => {
      if (chunk.kind !== 'conflict') return;
      const row = node('div');
      row.append(node('strong', tr('冲突块 ', 'Chunk ') + (index + 1)));
      for (const [label, value] of [
        [tr('本地内容', 'Local text'), chunk.local],
        [tr('远程内容', 'Remote text'), chunk.remote],
        [tr('保留双方文字', 'Keep both excerpts'), [chunk.local, chunk.remote].filter(Boolean).join('\n')],
      ]) {
        const control = button(label, () => {
          fragments.set(index, value ?? '');
          row.querySelectorAll('button').forEach(item => item.setAttribute('aria-pressed', String(item === control)));
          update(conflict.chunks.map((part, partIndex) => part.kind === 'conflict' ? (fragments.get(partIndex) ?? part.local ?? '') : part.text).join(''));
        });
        control.title = value || tr('空文本', 'Empty text');
        row.append(control);
      }
      wrapper.append(row);
    });
    return wrapper;
  }
  function renderConflict(result) {
    currentResolution = null;
    const conflicts = result.conflicts || [], record = conflicts[selectedConflict] || conflicts[0];
    show(tr('处理合并冲突', 'Resolve merge conflicts'),
      tr(`已处理 ${choices.size} / ${conflicts.length}。选择完整版本，也可以编辑合并结果。`,
        `${choices.size} / ${conflicts.length} resolved. Choose a complete version or edit the merge result.`), 'conflict');
    if (!record) { message(result.error); allowRetry(result); return; }
    const metadata = record.id.startsWith(':');
    const selector = node('select');
    selector.setAttribute('aria-label', tr('选择冲突', 'Choose conflict'));
    conflicts.forEach((item, i) => selector.add(new Option(
      (choices.has(item.id) ? '✓ ' : '') + (item.title || item.id) + ' · ' + conflictType(item.type), i,
    )));
    selector.dataset.userContent = '';
    selector.value = selectedConflict;
    selector.onchange = () => { selectedConflict = Number(selector.value); renderConflict(result); };
    const summary = userText('p', [record.book, conflictType(record.type)].filter(Boolean).join(' · '), 'muted');
    const grid = node('div', null, 'git-merge-grid');
    const edit = node('section', null, 'git-merge-pane git-merge-result');
    edit.append(node('h3', tr('合并结果', 'Merge result')));
    const choice = choices.get(record.id);
    const chosenEntry = choice?.choice === 'edit' ? choice.value : choice?.choice === 'remote' ? record.remote : record.local ?? record.remote;
    const editable = !metadata && (record.local || record.remote);
    if (editable) {
      const mainEntry = chosenEntry || record.local || record.remote;
      const direct = mainEntry.mode === 'text';
      const editor = userText(direct ? 'textarea' : 'article', null, 'git-result-editor');
      editor.setAttribute('aria-label', tr('合并后的日记正文', 'Merged journal body'));
      if (direct) editor.value = mainEntry.source ?? mainEntry.html ?? '';
      else {
        editor.contentEditable = 'true';
        editor.setAttribute('role', 'textbox');
        editor.setAttribute('aria-multiline', 'true');
        editor.innerHTML = bodyHtml(mainEntry);
        editor.addEventListener('paste', event => {
          event.preventDefault();
          const html = event.clipboardData?.getData('text/html');
          const text = event.clipboardData?.getData('text/plain') || '';
          if (html) document.execCommand('insertHTML', false, clean(html));
          else document.execCommand('insertText', false, text);
        });
        editor.addEventListener('drop', event => event.preventDefault());
      }
      edit.append(editor);
      if (record.chunks?.some(chunk => chunk.kind === 'conflict')) edit.append(resolveChunks(record, text => {
        if (direct) editor.value = text;
        else editor.innerHTML = clean(text.replace(/\n/g, ''));
      }));
      function saveEdited() {
        const value = { ...mainEntry, id: record.id };
        value.source = direct ? editor.value : clean(editor.innerHTML);
        if (!direct) value.plainAttachments = [];
        value.html = bodyHtml(value);
        remember(record.id, { id: record.id, choice: 'edit', value });
      }
      currentResolution = saveEdited;
      edit.append(button(tr('保存编辑结果', 'Use edited result'), saveEdited));
    } else {
      edit.append(node('p', tr('请选择一侧的版本。', 'Choose one version.'), 'muted'));
    }
    const choose = (label, key) => button(label, () => remember(record.id, { id: record.id, choice: key }));
    const controls = node('div', null, 'git-merge-choices');
    controls.append(choose(tr('保留本地版本', 'Use local version'), 'local'), choose(tr('保留远程版本', 'Use remote version'), 'remote'));
    if (!metadata && record.local && record.remote) controls.append(choose(tr('分别保留两篇日记', 'Keep both as separate entries'), 'both'));
    const selectedLabel = choice && ({
      local: tr('已选择本地版本', 'Local version selected'),
      remote: tr('已选择远程版本', 'Remote version selected'),
      both: tr('将保留为两篇日记', 'Both versions will be kept as separate entries'),
      edit: tr('已保存手动编辑结果', 'Edited result saved'),
    })[choice.choice];
    if (selectedLabel) edit.append(node('p', selectedLabel, 'git-choice-confirmed'));
    grid.append(versionPane(tr('本地版本', 'Local version'), record.local, record.remote, metadata), edit,
      versionPane(tr('远程版本', 'Remote version'), record.remote, record.local, metadata));
    const base = node('details', null, 'git-base-version');
    base.append(node('summary', tr('查看共同祖先', 'Show common ancestor')));
    base.addEventListener('toggle', () => {
      if (base.open && base.children.length === 1) base.append(versionPane(tr('共同祖先', 'Common ancestor'), record.base, record.local, metadata));
    });
    content.append(selector, summary, grid, controls, base);
    technical(result);
    actions.append(button(tr('取消合并', 'Cancel merge'), () => request('git-sync-cancel', { token: result.token })));
    actions.append(button(tr('稍后处理', 'Resume later'), later));
    const undo = button(tr('撤销上一步选择', 'Undo last resolution'), () => {
      const [id, prior] = previousChoices.pop();
      if (prior) choices.set(id, prior); else choices.delete(id);
      selectedConflict = conflicts.findIndex(item => item.id === id);
      renderConflict(result);
    });
    undo.disabled = !previousChoices.length;
    const finish = button(tr('完成合并', 'Finish merge'), () => request('git-sync-resolve',
      { token: result.token, resolutions: conflicts.map(item => choices.get(item.id)) }), 'primary');
    finish.disabled = choices.size !== conflicts.length;
    actions.append(undo, finish);
  }

  async function handleStage(result) {
    stateResponse = result;
    bridge.status(stageMessage(result.phase));
    if (result.phase === 'idle') {
      stageIsActive = false; bridge.lock(false);
      if (dialog.open) dialog.close();
      return;
    }
    if (['completed', 'aborted'].includes(result.phase)) {
      stageIsActive = false;
      startSnapshot = null; blockedApply = false;
      choices.clear(); previousChoices = []; selectedConflict = 0;
      bridge.lock(false);
      if (dialog.open) dialog.close();
      toast(stageMessage(result.phase));
      if (mode.value === 'developer' && result.phase === 'completed') {
        show(tr('同步完成', 'Sync completed'), stageMessage(result.phase), 'completed');
        content.append(changeSummary(result.changes));
        technical(result);
      }
      return;
    }
    stageIsActive = true;
    bridge.lock(true);
    if (result.phase === 'apply') { await apply(result); return; }
    if (result.phase === 'conflict') { renderConflict(result); return; }
    if (result.phase === 'confirm') {
      show(tr('确认同步范围', 'Review sync changes'), tr('检查两端的变更，然后继续合并。', 'Review changes from both sides before merging.'), 'confirm');
      content.append(changeSummary(result.changes));
      technical(result);
      actions.append(button(tr('取消同步', 'Cancel sync'), () => request('git-sync-cancel', { token: result.token })),
        button(tr('稍后处理', 'Resume later'), later),
        button(tr('继续合并', 'Continue'), () => request('git-sync-continue', { token: result.token }), 'primary'));
      return;
    }
    if (result.phase === 'pushing' || result.phase === 'pushFailed' || result.phase === 'snapshot' || result.error) {
      const canDismiss = result.phase === 'pushFailed' || result.phase === 'failed';
      if (canDismiss) bridge.lock(false);
      show(tr('检查同步状态', 'Review sync status'), stageMessage(result.phase), result.phase);
      if (canDismiss) close.hidden = false;
      message(result.error || result.summary);
      technical(result);
      allowRetry(result, { retry: !!result.token });
      if (result.phase === 'snapshot') actions.append(button(tr('稍后处理', 'Resume later'), later));
    }
  }

  function formatTime(value) {
    const date = new Date(value);
    return value && Number.isFinite(+date) ? date.toLocaleString(document.documentElement.lang) : '';
  }
  function openEntryHistory(id) {
    if (!enabled || !id || stageIsActive || bridge.busy || document.querySelector('dialog[open]:not(#gitDialog):not(.git-workflow)')) return;
    historyId = id;
    historyVersions = [];
    versionEntry = null;
    show(tr('日记历史版本', 'Entry history'), tr('正在读取本机 Git 历史…', 'Reading local Git history…'), 'history');
    request('git-history', { id });
  }
  function renderHistory() {
    show(tr('日记历史版本', 'Entry history'),
      tr('恢复的版本会保存为一次新的本机修改。', 'Restoring a version saves it as a new local change.'), 'history');
    const picker = node('select');
    picker.setAttribute('aria-label', tr('选择历史提交', 'Choose historical commit'));
    picker.dataset.userContent = '';
    for (const item of historyVersions) picker.add(new Option([formatTime(item.time), item.message, item.commit?.slice(0, 8)].filter(Boolean).join(' · '), item.commit));
    if (!historyVersions.length) { message(tr('这篇日记还没有 Git 历史。', 'There is no Git history for this entry yet.')); return; }
    if (versionEntry) picker.value = versionEntry.commit;
    picker.onchange = () => request('git-history-version', { id: historyId, commit: picker.value });
    content.append(picker);
    if (!versionEntry) return;
    const currentEntry = state.entries.find(entry => entry.id === historyId);
    const grid = node('div', null, 'git-merge-grid git-history-grid');
    grid.append(versionPane(tr('当前版本', 'Current version'), currentEntry, versionEntry.entry),
      versionPane(tr('历史版本', 'Historical version'), versionEntry.entry, currentEntry));
    content.append(grid);
    if (!versionEntry.entry) return;
    actions.append(
      button(tr('复制正文', 'Copy text'), async () => {
        try { await navigator.clipboard.writeText(plain(bodyHtml(versionEntry.entry))); message(tr('已复制。', 'Copied.')); }
        catch (error) { message(error.message); }
      }),
      button(tr('另存为新日记', 'Save as a new entry'), () => recoverEntry(true)),
      button(tr('恢复这个版本', 'Restore this version'), () => recoverEntry(false), 'primary'),
    );
  }
  async function recoverEntry(asNew) {
    if (stageIsActive || bridge.busy || !versionEntry?.entry) return;
    const entry = structuredClone(versionEntry.entry);
    if (!asNew && !window.confirm(tr('将当前日记替换为所选历史版本？', 'Replace the current entry with this historical version?'))) return;
    bridge.lock(true);
    try {
      if (window.noteOneStorage && !(await window.noteOneStorage.flush())) throw Error(tr('请先保存当前日记。', 'Save the current journal first.'));
      if (asNew) entry.id = uid();
      entry.modifiedAt = new Date().toISOString();
      const books = [...new Set([...state.books, entry.book])];
      const entries = state.entries.filter(item => item.id !== entry.id);
      entries.unshift(entry);
      if (entry.groupId && !state.noteGroups?.some(group => group.id === entry.groupId && group.book === entry.book && !group.deletedAt)) delete entry.groupId;
      const recovered = { version: 1, books, entries,
        tombstones: state.tombstones?.filter(item => item.id !== entry.id) || [],
        bookTombstones: state.bookTombstones?.filter(item => item.name !== entry.book) || [],
      };
      pendingRecovery = { id: entry.id, state: recovered };
      if (!request('git-recovery-checkpoint', { text: JSON.stringify({ version: 1, ...state }) })) throw Error('另一个恢复请求正在处理。');
    } catch (error) { pendingRecovery = null; bridge.lock(false); message(error.message); }
  }
  function openSyncHistory() {
    if (stageIsActive || bridge.busy) return;
    show(tr('同步记录与恢复', 'Sync activity and recovery'), tr('正在读取本机同步记录…', 'Reading local sync activity…'), 'sync-history');
    request('git-sync-history');
  }
  function renderSyncHistory() {
    show(tr('同步记录与恢复', 'Sync activity and recovery'),
      tr('从同步记录中查看改动或恢复单篇日记。', 'Review changes in a sync or recover an individual entry.'), 'sync-history');
    const entries = state.entries;
    const list = node('ol', null, 'git-session-list');
    for (const session of sessions || []) {
      const row = node('li'), panel = node('details');
      const summary = formatTime(session.time) + ' · ' + stageMessage(session.phase);
      panel.append(node('summary', summary));
      panel.append(changeSummary(session.changes));
      if (mode.value === 'developer') {
        panel.append(userText('pre', [session.before, session.remote, session.commit].filter(Boolean).join('\n')));
      }
      const recovery = node('div', null, 'git-merge-choices');
      if (session.token && session.before && session.commit && session.before !== session.commit) {
        recovery.append(button(tr('预览撤销此同步', 'Preview undo for this sync'), () => request('git-sync-undo-preview',
          { token: session.token, text: JSON.stringify({ version: 1, ...state }) })));
      }
      for (const change of session.changes || []) {
        if (change.type === 'deleted' && change.id && !entries.some(entry => entry.id === change.id)) {
          recovery.append(button(tr('恢复：', 'Recover: ') + (change.title || change.id), () => openEntryHistory(change.id)));
        }
      }
      if (recovery.children.length) panel.append(recovery);
      row.append(panel); list.append(row);
    }
    if (!list.children.length) message(tr('暂无同步记录。', 'No sync activity yet.'));
    content.append(list);
  }
  function undoPreview(result) {
    show(tr('预览撤销同步', 'Preview sync undo'),
      tr('选择要恢复的日记。同步后再次修改过的日记需要另行处理。', 'Select entries to restore. Entries edited after this sync require separate review.'), 'undo-preview');
    const list = changeSummary(result.changes, true);
    content.append(list);
    actions.append(button(tr('返回同步记录', 'Back to sync activity'), renderSyncHistory),
      button(tr('恢复选中的日记', 'Restore selected entries'), async () => {
        const ids = [...list.querySelectorAll('input:checked:not(:disabled)')].map(input => input.value);
        if (!ids.length) { message(tr('请选择至少一篇日记。', 'Select at least one entry.')); return; }
        bridge.lock(true);
        if (window.noteOneStorage && !(await window.noteOneStorage.flush())) {
          bridge.lock(false); message(tr('请先保存当前日记。', 'Save the current journal first.')); return;
        }
        startSnapshot = structuredClone(state);
        request('git-sync-undo', { token: result.token, ids, text: JSON.stringify({ version: 1, ...state }) });
      }, 'primary'));
  }

  host.addEventListener('message', async event => {
    const { kind, result } = event.data;
    if (kind === 'git-error' && (stageIsActive || requestInFlight)) {
      pendingRecovery = null;
      requestInFlight = false;
      close.disabled = false;
      bridge.status(event.data.message);
      if (!stageIsActive) {
        message(event.data.message);
        bridge.lock(false);
      } else if (stateResponse?.token) {
        if (screen === 'conflict') renderConflict(stateResponse);
        else { actions.replaceChildren(); allowRetry(stateResponse, { retry: true }); }
        message(event.data.message);
      } else {
        stageIsActive = false;
        bridge.lock(false);
        if (dialog.open) { close.hidden = false; message(event.data.message); }
      }
      return;
    }
    if (kind === 'git-progress') { bridge.status(stageMessage(result?.phase || event.data.phase)); return; }
    if (!['git-stage', 'git-history-result', 'git-history-version-result', 'git-sync-history-result', 'git-sync-undo-preview-result', 'git-sync-undo-result', 'git-recovery-checkpoint-result'].includes(kind)) return;
    requestInFlight = false;
    close.disabled = false;
    try {
      if (kind === 'git-stage') await handleStage(result);
      if (kind === 'git-history-result' && result.id === historyId) {
        historyVersions = result.versions || [];
        renderHistory();
        if (historyVersions.length) request('git-history-version', { id: historyId, commit: historyVersions[0].commit });
      }
      if (kind === 'git-history-version-result' && result.id === historyId) { versionEntry = result; renderHistory(); }
      if (kind === 'git-sync-history-result') { sessions = result.sessions || []; renderSyncHistory(); }
      if (kind === 'git-sync-undo-preview-result') undoPreview(result);
      if (kind === 'git-recovery-checkpoint-result' && pendingRecovery) {
        const data = pendingRecovery;
        pendingRecovery = null;
        try {
          await bridge.apply(data.state);
          selected = data.id;
          load();
          dialog.close();
          toast(tr('已保存恢复后的日记。', 'The restored entry was saved.'));
        } finally { bridge.lock(false); }
      }
      if (kind === 'git-sync-undo-result') {
        if (!matchesState(result.beforeState || startSnapshot)) throw Error(tr('本机有新修改，请重新打开恢复预览。', 'Local changes were made. Open the restore preview again.'));
        await bridge.apply(result.state);
        renderSyncHistory();
        message(tr('日记已恢复并保存在本机，可在下次同步时提交。', 'Restored entries were saved locally and will be committed on the next sync.'));
        bridge.lock(false);
      }
    } catch (error) {
      bridge.status(error.message);
      bridge.lock(false);
      close.hidden = false;
      message(error.message);
    }
  });
  window.noteOneGitWorkflow = {
    configure, begin, openEntryHistory, openSyncHistory,
    get isOpen() { return dialog.open; },
    get handlesError() { return stageIsActive || requestInFlight; },
  };
  autoCheck = setInterval(() => {
    if (window.shiguangStorageHealthy === false) { clearInterval(autoCheck); return; }
    if (!ready || refreshed) return;
    refreshed = true; clearInterval(autoCheck);
    send('git-config');
  }, 50);
})();
