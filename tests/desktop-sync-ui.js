(async () => {
  const host = chrome.webview;
  const received = [];
  host.addEventListener('message', event => received.push(event.data));
  const post = result => host.postMessage({ kind: 'qa-finished', result });
  async function waitFor(condition, label) {
    for (let i = 0; i < 1800; i++) {
      if (condition()) return;
      const error = received.find(message => message.kind === 'git-error');
      if (error) throw Error(label + ': ' + error.message);
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error('Timed out: ' + label + '. ' + $('#gitStatus')?.textContent);
  }
  const check = (valid, label) => { if (!valid) throw Error(label); };
  const control = (selector, text) => [...document.querySelectorAll(selector)].find(item => item.textContent === text);
  const stage = phase => received.find(message => message.kind === 'git-stage' && message.result.phase === phase)?.result;
  async function capture(name) {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    host.postMessage({ kind: 'qa-screenshot', name, id: name });
    await waitFor(() => received.some(message => message.kind === 'qa-ack' && message.id === name), 'capture ' + name);
  }
  try {
    await waitFor(() => ready && window.noteOneGitWorkflow, 'database and sync interface');
    window.noteOneLanguage.set('zh-CN');
    await window.noteOneGitHost.apply(window.noteOneUiFixture);
    await window.noteOneStorage.flush();
    window.shiguangFeatures.openGit();
    await waitFor(() => received.some(message => message.kind === 'git-config-result' && message.config.remote), 'saved binding');
    check($('#gitSync').textContent === '合并并推送', 'Native staged actions are missing');
    $('#gitSync').click();
    await waitFor(() => $('.git-workflow[open] .git-merge-grid') && stage('conflict'), 'Git conflict editor');
    check($('.git-merge-grid').children.length === 3, 'Three merge panes are missing');
    check($('main').inert, 'Editing must be paused during sync');
    check($('.git-merge-grid').textContent.includes('桌面端补充'), 'Local version is missing');
    check($('.git-merge-grid').textContent.includes('设备 B 的修改'), 'Remote version is missing');
    $('.git-base-version').open = true;
    await waitFor(() => $('.git-base-version').textContent.includes('起始版本'), 'common ancestor');
    $('.git-base-version').open = false;
    await capture('git-merge.png');
    control('.git-merge-choices button', '分别保留两篇日记').click();
    control('.git-workflow-actions button', '撤销上一步选择').click();
    check(control('.git-workflow-actions button', '完成合并').disabled, 'Undo did not clear the previous resolution');
    control('.git-merge-choices button', '分别保留两篇日记').click();
    control('.git-workflow-actions button', '完成合并').click();
    await waitFor(() => stage('completed') && !$('.git-workflow').open, 'confirmation and native push');
    check(state.entries.length === 2 && state.entries.some(entry => entry.conflictOf === 'example'), 'Merged notes were not persisted as two entries');
    check(await window.noteOneStorage.flush(), 'Local storage has not confirmed the write');
    $('#gitDialog').close();
    selected = 'example';
    load();
    $('#gitEntryHistory').click();
    await waitFor(() => $('.git-history-grid') && !$('.git-history-grid').textContent.includes('正在读取'), 'version history comparison');
    const picker = $('.git-workflow-content select');
    check(picker.options.length >= 2, 'History did not include the previous version');
    picker.selectedIndex = picker.options.length - 1;
    picker.dispatchEvent(new Event('change'));
    await waitFor(() => $('.git-history-grid')?.textContent.includes('起始版本'), 'original note contents');
    await capture('git-history.png');
    const historicalCount = picker.options.length;
    control('.git-workflow-actions button', '另存为新日记').click();
    await waitFor(() => state.entries.length === 3 && !$('.git-workflow').open, 'save historical version as a new entry');
    check(state.entries.some(entry => entry.id !== 'example' && entry.source.includes('起始版本')), 'Recovered body was not saved');
    check(state.entries.find(entry => entry.id === 'example').source.includes('桌面端补充'), 'Restoring a copy changed the current entry');
    post({ ok: true, syncedEntries: 2, histories: historicalCount, recoveryAsNew: true });
  } catch (error) { post({ ok: false, error: error.stack }); }
})();
