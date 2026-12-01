(async () => {
  const { count, withImages, populate } = window.noteOneBenchmark;
  const post = result => chrome.webview.postMessage({ kind: 'qa-finished', result });
  const elapsed = start => Number((performance.now() - start).toFixed(1));
  const check = (valid, message) => { if (!valid) throw Error(message); };
  try {
    for (let i = 0; !ready && i < 500; i++) await new Promise(resolve => setTimeout(resolve, 20));
    check(ready, 'Could not open benchmark journal');
    const startupMs = Number(performance.now().toFixed(1));
    const picture = '<p><img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jLsQAAAAASUVORK5CYII="></p>';
    if (populate) {
      state = {
        books: ['Benchmark'],
        entries: Array.from({ length: count }, (_, i) => {
          const source = '<p>行 ' + i + ' · benchmark text ' + (i % 13 ? 'random example' : 'searchneedle') +
            ' · sample with an ordinary paragraph.</p>' + (i < withImages ? picture : '');
          return { id: 'benchmark-' + i, title: 'Benchmark ' + i, date: '2026-11-' + String(1 + i % 28).padStart(2, '0'),
            book: 'Benchmark', mood: '', tags: 'fixture', source, html: source, mode: 'html' };
        }),
      };
      window.shiguangFeatures.refreshTracking();
      check(await persist(), 'Could not save benchmark fixture');
      books();
      selected = state.entries[0].id;
      setView('all');
      load();
    }
    check(state.entries.length === count, 'Entry count differs after opening profile');
    if (withImages) check(state.entries[0].source.includes('data:image/png;base64'), 'Image is missing after opening profile');
    let start = performance.now();
    renderList();
    const listMs = elapsed(start);
    const rendered = document.querySelectorAll('#entries .entry').length;
    start = performance.now();
    $('#search').value = 'searchneedle';
    renderList();
    const coldSearchMs = elapsed(start);
    const warm = [];
    for (let i = 0; i < 3; i++) {
      start = performance.now();
      renderList();
      warm.push(elapsed(start));
    }
    check($('#summary').textContent.startsWith(Math.ceil(count / 13) + ' '), 'Full-text search count differs');
    $('#search').value = '';
    start = performance.now();
    $('#title').value += ' edited';
    const pending = save({ target: $('#title') });
    if (window.noteOneStorage) check(await window.noteOneStorage.flush(), 'Flush failed');
    check(await pending, 'Save failed');
    const singleSaveMs = elapsed(start);
    const heap = performance.memory?.usedJSHeapSize;
    post({ ok: true, count, withImages, startupMs, listMs, coldSearchMs, warmSearchMs: warm.sort((a, b) => a - b)[1],
      singleSaveMs, rendered, approximateHeapMiB: heap ? Number((heap / (1024 * 1024)).toFixed(1)) : null });
  } catch (error) { post({ ok: false, error: error.stack }); }
})();
