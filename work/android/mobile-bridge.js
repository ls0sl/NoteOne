(() => {
  const events = new EventTarget();
  const queue = [];
  let port, incoming = '';
  function transmit(text) {
    let start = 0;
    while (start < text.length) {
      let end = Math.min(start + 48000, text.length);
      if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--;
      port.postMessage(JSON.stringify({ part: text.slice(start, end), end: end === text.length }));
      start = end;
    }
  }
  function connect(event) {
    if (event.data !== 'shiguang-native-v1' || event.ports.length !== 1 || port) return;
    window.removeEventListener('message', connect);
    port = event.ports[0];
    port.onmessage = event => {
      const frame = JSON.parse(event.data);
      incoming += frame.part;
      if (!frame.end) return;
      const raw = incoming;
      incoming = '';
      events.dispatchEvent(new MessageEvent('message', { data: JSON.parse(raw) }));
    };
    for (const data of queue.splice(0)) transmit(data);
  }
  window.addEventListener('message', connect);
  window.chrome ||= {};
  window.chrome.webview = {
    platform: 'android',
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    postMessage(message) {
      if (['ready', 'appearance-theme'].includes(message.kind)) return;
      const text = JSON.stringify(message);
      if (text.length > 64 * 1024 * 1024 && ['git-import', 'git-sync', 'snapshot'].includes(message.kind)) {
        const kind = message.kind === 'snapshot' ? 'snapshot-error' : 'git-error';
        queueMicrotask(() => events.dispatchEvent(new MessageEvent('message', { data: {
          kind, message: '日记数据超过手机单次处理上限。'
        } })));
        return;
      }
      if (text.length > 64 * 1024 * 1024 && ['export', 'export-folder', 'print-note'].includes(message.kind)) {
        queueMicrotask(() => events.dispatchEvent(new MessageEvent('message', { data: {
          kind: message.kind + '-result', id: message.id, ok: false, error: '内容超过手机单次导出上限，请分批导出。',
        } })));
        return;
      }
      if (port) transmit(text);
      else queue.push(text);
    }
  };
})();
