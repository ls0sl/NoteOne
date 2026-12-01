(() => {
  const themeLabel = document.createElement('label'); themeLabel.className = 'theme-control';
  themeLabel.innerHTML = '<span>主题</span><select id="uiTheme" aria-label="界面主题"><option value="blue">淡蓝</option><option value="mint">薄荷</option><option value="lavender">淡紫</option><option value="gray">灰白</option></select>';
  document.querySelector('.editor-top').insertBefore(themeLabel, document.querySelector('#crumb'));
  let theme = localStorage.getItem('shiguang-ui-theme') || 'blue';
  const knownThemes = new Set(['blue', 'mint', 'lavender', 'gray']);
  function applyTheme(value) {
    theme = knownThemes.has(value) ? value : 'blue';
    document.body.dataset.uiTheme = theme;
    document.querySelector('#uiTheme').value = theme;
    localStorage.setItem('shiguang-ui-theme', theme);
    window.chrome?.webview?.postMessage({ kind: 'appearance-theme', theme });
  }
  document.querySelector('#uiTheme').onchange = event => applyTheme(event.target.value);
  window.shiguangAppearance = { setTheme: applyTheme };
  applyTheme(theme);

  const markKey = 'shiguang-book-marks-v1';
  const greek = [...'αβγδεζηθικλμνξοπρστυφχψω'];
  const colors = ['#1975b9', '#198156', '#7956aa', '#a35d19', '#ac4c72', '#167a83'];
  const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : null;
  const validSymbol = symbol => typeof symbol === 'string' && symbol.length <= 20 &&
    /[^\s\p{C}\p{M}]/u.test(symbol) && (segmenter ? [...segmenter.segment(symbol)] : [...symbol]).length === 1;
  const validColor = color => typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color);
  let marks = new Map();
  try {
    marks = new Map(Object.entries(JSON.parse(localStorage.getItem(markKey)) || {})
      .filter(([, mark]) => validSymbol(mark?.symbol) && validColor(mark?.color)));
  } catch {}

  function saveMarks(next) {
    localStorage.setItem(markKey, JSON.stringify(Object.fromEntries(next)));
    marks = next;
  }
  function fillMarks() {
    const next = new Map(marks);
    const used = new Set(state.books.map(name => next.get(name)?.symbol));
    state.books.forEach((name, index) => {
      if (next.has(name)) return;
      const symbol = greek.find(letter => !used.has(letter)) || greek[index % greek.length];
      next.set(name, { symbol, color: colors[index % colors.length] });
      used.add(symbol);
    });
    if (next.size === marks.size) return;
    if (ready && window.shiguangStorageHealthy) {
      try { saveMarks(next); return; } catch {}
    }
    marks = next;
  }
  function markElement(mark) {
    const badge = document.createElement('span');
    badge.className = 'book-mark';
    badge.setAttribute('aria-hidden', 'true');
    badge.textContent = mark.symbol;
    badge.style.backgroundColor = mark.color;
    const [r, g, b] = mark.color.slice(1).match(/../g).map(hex => {
      const n = parseInt(hex, 16) / 255;
      return n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4;
    });
    badge.style.color = .2126 * r + .7152 * g + .0722 * b > .179 ? '#000' : '#fff';
    return badge;
  }
  const existingBooks = books;
  books = function () {
    existingBooks();
    fillMarks();
    for (const button of document.querySelectorAll('#books button[data-book]')) {
      button.querySelector('.dot').replaceWith(markElement(marks.get(button.dataset.book)));
    }
  };
  window.shiguangBookMarks = {
    greek, get: name => marks.get(name), validSymbol, validColor, element: markElement,
    set(name, mark) {
      const next = new Map(marks).set(name, mark);
      saveMarks(next);
      books(); renderList();
    },
    rename(oldName, name, mark) {
      if (!mark) return;
      const next = new Map(marks).set(name, mark);
      next.delete(oldName);
      try { saveMarks(next); } catch { marks = next; toast('日记本标记暂时无法保存在本机'); }
      books(); renderList();
    }
  };

  const cached = new WeakMap();
  function summary(e) {
    const attached = e.plainAttachments?.[0]?.src;
    const existing = cached.get(e);
    if (existing && existing.html === e.html && existing.source === e.source && existing.attached === attached && existing.mode === e.mode) return existing;
    const body = new DOMParser().parseFromString(e.html || '', 'text/html').body;
    const text = e.mode === 'text' ? e.source || '' : body.textContent || '';
    const image = attached || body.querySelector('img')?.getAttribute('src');
    const data = { html: e.html, source: e.source, attached, mode: e.mode, text,
      excerpt: text.slice(0, 500).replace(/\s+/g, ' ').trim(), image: imageSrc(image) ? image : '' };
    cached.set(e, data);
    return data;
  }
  const timeline = document.querySelector('#entries');
  const weekNames = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const timeFormat = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  const rowHeight = 104, monthHeight = 28, overscan = rowHeight * 6;
  let visible = [], items = [], totalHeight = 0, appliedWindow, frame, lastFilter;
  const needsVirtualization = () => visible.length > 100;
  const monthMarkup = month => `<div class="month-heading">${esc(month.slice(0, 4))}年${Number(month.slice(5))}月</div>`;
  function rowMarkup({ entry: e, showDate }) {
    const data = summary(e), t = window.noteOneLanguage.translate;
    const week = weekNames[new Date(e.date + 'T12:00:00').getDay()] || '';
    const date = showDate ? `<span>${week}</span><strong>${Number(e.date.slice(-2))}日</strong>` : '';
    const stamp = new Date(e.createdAt || e.dayOne?.creationDate || '');
    const time = Number.isFinite(+stamp) ? ' · ' + timeFormat.format(stamp) : '';
    const mark = marks.get(e.book);
    return `<button class="entry journal-row ${e.id === selected ? 'selected' : ''} ${data.image ? 'with-thumbnail' : ''}" data-id="${esc(e.id)}" aria-pressed="${e.id === selected}"><span class="date-chip">${date}</span><span class="row-copy"><h3>${esc(e.title || t('无标题日记'))}</h3><p>${esc(data.excerpt || t('还没有写下正文…'))}</p><span class="row-meta"><span class="row-book">${mark ? markElement(mark).outerHTML : ''}${esc(e.book)}</span>${esc(time)}${e.tags ? ' · ' + esc(e.tags) : ''}</span></span>${data.image ? `<img class="entry-thumb" loading="lazy" decoding="async" src="${data.image}" alt="笔记图片缩略图">` : ''}${e.star ? '<span class="row-star" aria-label="已收藏">★</span>' : ''}</button>`;
  }
  function itemAt(position) {
    let left = 0, right = items.length;
    while (left < right) {
      const middle = (left + right) >>> 1;
      if (items[middle].bottom <= position) left = middle + 1;
      else right = middle;
    }
    return left;
  }
  const spacer = height => height ? `<div aria-hidden="true" style="height:${height}px"></div>` : '';
  function paintTimeline(force = false) {
    if (!items.length) {
      timeline.innerHTML = '<div class="no-results">这里还没有记录<br><br>试着写一篇，或换一个搜索词。</div>';
      return;
    }
    const virtual = needsVirtualization();
    const start = virtual ? itemAt(Math.max(0, timeline.scrollTop - overscan)) : 0;
    const end = virtual ? Math.min(items.length, itemAt(timeline.scrollTop + (timeline.clientHeight || 550) + overscan) + 1) : items.length;
    if (!force && appliedWindow?.start === start && appliedWindow.end === end) return;
    appliedWindow = { start, end };
    const focus = document.activeElement?.matches('#entries .entry') ? document.activeElement.dataset.id : null;
    let top = start ? items[start - 1].bottom : 0;
    const carried = start && items[start]?.entry ? monthMarkup(items[start].month) : '';
    if (carried) top -= monthHeight;
    const rows = items.slice(start, end).map(item => item.entry ? rowMarkup(item) : monthMarkup(item.month)).join('');
    timeline.innerHTML = spacer(top) + carried + rows + spacer(totalHeight - (items[end - 1]?.bottom ?? 0));
    if (focus) timeline.querySelector(`.entry[data-id="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
  }
  function scheduleTimelinePaint() {
    if (!needsVirtualization() || frame) return;
    frame = requestAnimationFrame(() => { frame = null; paintTimeline(); });
  }
  timeline.addEventListener('scroll', scheduleTimelinePaint, { passive: true });
  new ResizeObserver(scheduleTimelinePaint).observe(timeline);
  timeline.addEventListener('click', event => {
    const button = event.target.closest('.entry');
    if (!button) return;
    selected = button.dataset.id;
    load();
    document.body.classList.remove('mobile-list');
  });
  timeline.addEventListener('keydown', event => {
    const button = event.target.closest('.entry');
    if (!button || !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    const offset = event.key === 'ArrowDown' ? 1 : -1;
    const id = visible[visible.findIndex(entry => entry.id === button.dataset.id) + offset]?.id;
    if (!id) return;
    event.preventDefault();
    const next = items.find(item => item.entry?.id === id);
    if (next.bottom > timeline.scrollTop + timeline.clientHeight) timeline.scrollTop = next.bottom - timeline.clientHeight;
    else if (next.bottom - rowHeight < timeline.scrollTop + monthHeight) timeline.scrollTop = next.bottom - rowHeight - monthHeight;
    paintTimeline();
    timeline.querySelector(`.entry[data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  });
  window.noteOneTimeline = { ids: () => visible.map(entry => entry.id) };
  renderList = function () {
    const q = document.querySelector('#search').value.trim().toLowerCase();
    const dateToday = today();
    const matchesGroup = window.shiguangNoteGroups?.listFilter(view);
    const matchesText = entry => {
      if (!q || `${entry.title} ${entry.tags}`.toLowerCase().includes(q)) return true;
      const data = summary(entry);
      data.folded ??= data.text.toLowerCase();
      return data.folded.includes(q);
    };
    visible = state.entries.filter(e => (view === 'all' || view === 'today' && e.date === dateToday || view === 'star' && e.star || e.book === view) && (!matchesGroup || matchesGroup(e)) && matchesText(e))
      .sort((a, b) => (ascending ? 1 : -1) * a.date.localeCompare(b.date));
    document.querySelector('#total').textContent = state.entries.length;
    document.querySelector('#summary').textContent = `${visible.length} 篇记录`;
    let month = '', day = '';
    totalHeight = 0;
    items = [];
    for (const entry of visible) {
      const thisMonth = entry.date.slice(0, 7);
      if (month !== thisMonth) items.push({ month: thisMonth, bottom: totalHeight += monthHeight });
      items.push({ month: thisMonth, entry, showDate: day !== entry.date, bottom: totalHeight += rowHeight });
      month = thisMonth;
      day = entry.date;
    }
    const filter = JSON.stringify([view, q, ascending, document.querySelector('#groupFilter')?.value]);
    if (lastFilter !== filter) timeline.scrollTop = 0;
    lastFilter = filter;
    paintTimeline(true);
  };
  const existingLoad = load;
  addEventListener('noteone-language-change', () => { if (ready) renderList(); });
  load = function () { existingLoad(); document.title = current()?.title ? current().title + ' · NoteOne' : 'NoteOne'; };
  const footer = document.querySelector('.timeline>footer'); footer.textContent = '记录每一天';
  const observer = new ResizeObserver(() => {
    const main = document.querySelector('main');
    document.body.style.setProperty('--main-width', main.clientWidth + 'px');
  });
  observer.observe(document.querySelector('main'));
  if (ready) { books(); renderList(); }
})();
