// Native backup and main-window lifecycle for the shared journal store.
(() => {
  const host = window.chrome?.webview;
  if (!host) return;
  let snapshotTimer, lastSnapshotAt = 0;
  const snapshot = () => JSON.stringify({ version: 1, ...state });
  const originalPersist = persist;
  persist = function (change) {
    const result = originalPersist(change);
    result.then(ok => {
      if (!ok || !window.shiguangStorageHealthy || snapshotTimer) return;
      snapshotTimer = setTimeout(() => {
        snapshotTimer = null;
        if (lastSaved !== revision) return;
        host.postMessage({ kind: 'snapshot', text: snapshot() });
        lastSnapshotAt = Date.now();
      }, Math.max(1500, lastSnapshotAt + 60000 - Date.now()));
    });
    return result;
  };
  download = function (name, text) {
    host.postMessage({ kind: 'export', name, text });
  };
  host.addEventListener('message', event => {
    const message = event.data;
    if (message.kind === 'export-result' && !message.id) {
      if (message.ok) toast('已导出到所选文件');
      else if (message.error) toast('导出失败：' + message.error);
    }
    if (message.kind === 'snapshot-error') toast('自动备份失败，请手动导出备份');
  });
  window.shiguangDesktopClose = async () => {
    try {
      if (window.shiguangFeatures?.isBusy() || window.shiguangTransfer?.busy) {
        host.postMessage({ kind: 'close-blocked', message: '导入或 Git 同步正在进行，请稍候再关闭。' });
        return;
      }
      const journalSaved = !window.shiguangStorageHealthy || await window.noteOneStorage.flush();
      await window.shiguangAiChat?.waitForWrites();
      if (window.shiguangDrafts && !(await window.shiguangDrafts.flush())) {
        host.postMessage({ kind: 'close-blocked', message: '草稿还没有保存成功。草稿仍保留在窗口中，请稍后重试。' });
        return;
      }
      if (imageBusy) {
        host.postMessage({ kind: 'close-blocked', message: '图片正在处理，请稍候再关闭。' });
        return;
      }
      if (!journalSaved) {
        host.postMessage({ kind: 'close-blocked', message: '内容尚未保存成功，请先导出全部备份。' });
        return;
      }
      clearTimeout(snapshotTimer);
      host.postMessage({ kind: 'close-ready', text: ready && db && window.shiguangStorageHealthy ? snapshot() : null });
    } catch (error) {
      host.postMessage({ kind: 'close-blocked', message: '保存未完成，请先导出全部备份。' });
    }
  };
  window.shiguangSaveLocal = async () => {
    if (!ready || !window.shiguangStorageHealthy || window.shiguangFeatures?.isBusy()) return;
    if (imageBusy) { toast('正在处理图片，请稍候再保存'); return; }
    if (!(await window.noteOneStorage.flush())) return;
    if (window.shiguangDrafts && !(await window.shiguangDrafts.flush())) return;
    toast('已保存到本机');
  };
  document.addEventListener('keydown', event => {
    if (!event.ctrlKey) return;
    if (event.key.toLowerCase() === 'n') { event.preventDefault(); create(); }
    if (event.key.toLowerCase() === 's') {
      event.preventDefault();
      if (event.shiftKey) $('#backup').click();
      else window.shiguangSaveLocal();
    }
  });
  const platformName = host.platform === 'android' ? '安卓版' : '桌面版';
  document.querySelector('.sidebar-bottom p').innerHTML = '<i></i> ' + platformName + ' · 保存在本机<br><small>给平凡的日子，留一点位置。</small>';
  document.querySelector('.search kbd').textContent = 'Ctrl K';
  host.postMessage({ kind: 'ready' });
})();
