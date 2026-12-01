(() => {
  const editor = $('#editor');
  const dialog = document.createElement('dialog');
  dialog.id = 'highlightDialog';
  dialog.className = 'feature-dialog delete-book-dialog';
  dialog.setAttribute('aria-labelledby', 'highlightDialogTitle');
  dialog.innerHTML = `
    <h2 id="highlightDialogTitle"></h2>
    <p class="highlight-preview"><mark id="highlightPreview"></mark></p>
    <form>
      <div id="highlightColorField" hidden>
        <label class="feature-field">高亮颜色 <input id="highlightColor" type="color"></label>
        <div id="highlightPalette" aria-label="预设颜色"></div>
      </div>
      <div id="highlightCommentField" hidden>
        <label class="feature-field">悬停注释<textarea id="highlightComment" rows="5" placeholder="写下这段文字的补充说明"></textarea></label>
        <p class="muted">清空后保存可移除注释。</p>
      </div>
      <div class="delete-book-buttons"><button type="button" id="cancelHighlight">取消</button><button type="submit" id="saveHighlight" class="primary">保存</button></div>
    </form>`;
  document.body.append(dialog);
  const color = $('#highlightColor'), comment = $('#highlightComment'), preview = $('#highlightPreview');
  const cancel = $('#cancelHighlight'), submit = $('#saveHighlight');
  const palette = $('#highlightPalette');
  let target, entryId, field, initialColor, busy = false;

  function background(element) {
    const value = getComputedStyle(element).backgroundColor;
    return value !== 'transparent' && !/^rgba\([^)]*,\s*0(?:\.0+)?\)$/.test(value) ? value : '';
  }
  function highlightAt(node, annotationOnly = false) {
    const element = selectionElement(node);
    const surface = element?.closest('#editor, #readingContent');
    if (!surface || surface.hidden || element.closest('pre')) return null;
    for (let item = element; item !== surface; item = item.parentElement) {
      if (annotationOnly && !item.dataset.highlightNote) continue;
      if ((item.tagName === 'MARK' || item.style.backgroundColor) && background(item)) return item;
    }
    return null;
  }
  function hexColor(css) {
    const sample = document.createElement('canvas');
    sample.width = sample.height = 1;
    const context = sample.getContext('2d', { willReadFrequently: true });
    context.fillStyle = css;
    context.fillRect(0, 0, 1, 1);
    return '#' + [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)]
      .map(channel => channel.toString(16).padStart(2, '0')).join('');
  }
  for (const [name, value] of [
    ['浅黄', '#fff0ad'], ['浅绿', '#cbefc4'], ['浅蓝', '#c8e9ff'],
    ['浅粉', '#ffd4e4'], ['浅紫', '#e6d8ff'], ['浅橙', '#ffdfbd'],
  ]) {
    const swatch = document.createElement('button');
    swatch.type = 'button';
    swatch.dataset.color = value;
    swatch.textContent = name;
    swatch.style.backgroundColor = value;
    swatch.onclick = () => { color.value = value; refreshColor(); };
    palette.append(swatch);
  }
  function refreshColor() {
    preview.style.backgroundColor = color.value;
    for (const swatch of palette.children) swatch.setAttribute('aria-pressed', String(swatch.dataset.color === color.value));
  }
  function open(element, action) {
    if (!editor.contains(element) || document.querySelector('dialog[open]') || !current()) return;
    target = element;
    entryId = selected;
    field = action;
    const text = Array.from(element.textContent.trim());
    preview.textContent = (text.slice(0, 160).join('') || '当前高亮') + (text.length > 160 ? '…' : '');
    $('#highlightColorField').hidden = action !== 'color';
    $('#highlightCommentField').hidden = action !== 'comment';
    $('#highlightDialogTitle').textContent = action === 'color' ? '修改高亮颜色' : element.dataset.highlightNote ? '编辑悬停注释' : '添加悬停注释';
    if (action === 'color') {
      color.value = initialColor = hexColor(background(element));
      refreshColor();
    } else {
      preview.style.backgroundColor = background(element);
      comment.value = element.dataset.highlightNote || '';
    }
    dialog.showModal();
    (action === 'color' ? color : comment).focus();
  }
  color.oninput = refreshColor;
  cancel.onclick = () => { if (!busy) dialog.close(); };
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  dialog.addEventListener('close', () => { if (!dialog.open) { target = null; comment.value = ''; } });
  dialog.querySelector('form').onsubmit = async event => {
    event.preventDefault();
    if (busy || !target || !editor.contains(target) || entryId !== selected) return;
    const nextComment = comment.value.trim();
    if (field === 'color' ? color.value === initialColor : nextComment === (target.dataset.highlightNote || '')) {
      dialog.close();
      return;
    }
    busy = cancel.disabled = submit.disabled = color.disabled = comment.disabled = true;
    for (const swatch of palette.children) swatch.disabled = true;
    try {
      const element = target;
      const value = color.value;
      await window.shiguangDeletion.transaction(() => {
        if (!editor.contains(element) || entryId !== selected || document.body.dataset.writing === 'read')
          throw Error('这段高亮已发生变化，请重新选择。');
        if (field === 'color') element.style.backgroundColor = value;
        else if (nextComment) element.dataset.highlightNote = nextComment;
        else delete element.dataset.highlightNote;
        const entry = current();
        captureNoteBody(entry);
        entry.html = derivedHtml(entry);
      });
      dialog.close();
    } finally {
      busy = cancel.disabled = submit.disabled = color.disabled = comment.disabled = false;
      for (const swatch of palette.children) swatch.disabled = false;
    }
  };

  window.shiguangHighlights = {
    get dialogOpen() { return dialog.open; },
    annotatedAt: node => highlightAt(node, true),
    contextTarget(event) {
      if (document.body.dataset.writing === 'read' || !current()) return null;
      const element = highlightAt(event.target === editor && !event.clientX && !event.clientY ?
        getSelection().anchorNode : event.target);
      if (!element || !editor.contains(element)) return null;
      return {
        kind: 'highlight', element,
        items: [
          ['修改高亮颜色…', () => open(element, 'color')],
          [element.dataset.highlightNote ? '编辑悬停注释…' : '添加悬停注释…', () => open(element, 'comment')],
        ],
      };
    },
  };
})();
