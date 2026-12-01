// Plain text remains a literal string; images are separate, anchored attachments.
// No clipboard HTML is inserted into the plain notebook.
(() => {
  const validImages = e => (Array.isArray(e.plainAttachments) ? e.plainAttachments : []).filter(a => a && imageSrc(a.src));
  function read(root) {
    let text = ''; const images = [];
    function walk(node) {
      if (node.nodeType === Node.TEXT_NODE) { text += node.nodeValue; return; }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      if (node.matches('figure[data-plain-image]')) {
        const img = node.querySelector('img');
        if (img && imageSrc(img.getAttribute('src'))) images.push({ id: node.dataset.plainImage, offset: text.length, src: img.getAttribute('src'), name: img.alt || '截图', width: node.dataset.width || '100%' });
        return;
      }
      if (node.tagName === 'IMG') {
        if (imageSrc(node.getAttribute('src'))) images.push({ id: node.dataset.id || 'legacy-' + images.length, offset: text.length, src: node.getAttribute('src'), name: node.alt || '图片', width: /^(25|50|75|100)%$/.test(node.style.width) ? node.style.width : '100%' });
        return;
      }
      if (node.tagName === 'BR') { text += '\n'; return; }
      const block = /^(DIV|P|H[1-6]|LI|BLOCKQUOTE|PRE|TR)$/.test(node.tagName), before = text.length;
      if (block && text && !text.endsWith('\n')) text += '\n';
      if (block && node.childNodes.length === 1 && node.firstChild.nodeName === 'BR') { if (text.length === before) text += '\n'; return; }
      for (const child of node.childNodes) walk(child);
      if (block && node.nextSibling && text && !text.endsWith('\n')) text += '\n';
    }
    for (const child of root.childNodes) walk(child);
    return { text, images };
  }
  function figure(a) {
    const f = document.createElement('figure'); f.contentEditable = 'false'; f.dataset.plainImage = a.id; f.dataset.width = a.width || '100%'; f.className = 'plain-image';
    const img = document.createElement('img'); img.src = a.src; img.alt = a.name || '截图'; img.draggable = false; img.style.width = /^(25|50|75|100)%$/.test(a.width) ? a.width : '100%';
    const tools = document.createElement('figcaption');
    const label = document.createElement('span'); label.textContent = img.alt;
    const size = document.createElement('select'); size.setAttribute('aria-label', '截图宽度');
    for (const width of ['25%', '50%', '75%', '100%']) { const option = new Option(width, width); size.add(option); }
    size.value = f.dataset.width;
    const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = '移除图片'; remove.dataset.removePlainImage = a.id;
    tools.append(label, size, remove); f.append(img, tools); return f;
  }
  function render(root, e) {
    if (!e) { root.replaceChildren(); root._entryId = ''; return; }
    const desired = {
      text: e.source,
      images: validImages(e).map(a => ({ ...a, offset: Math.max(0, Math.min(e.source.length, Number(a.offset) || 0)) })),
    };
    const existing = read(root);
    if (root._entryId === e.id && desired.text === existing.text && JSON.stringify(desired.images) === JSON.stringify(existing.images)) return;
    const content = document.createDocumentFragment(); let offset = 0;
    for (const a of desired.images.slice().sort((a, b) => a.offset - b.offset)) {
      content.append(document.createTextNode(desired.text.slice(offset, a.offset)), figure(a)); offset = a.offset;
    }
    content.append(document.createTextNode(desired.text.slice(offset)));
    root.replaceChildren(content); root._entryId = e.id;
  }
  function shifted(images, before, after) {
    let start = 0, end = 0;
    while (start < before.length && start < after.length && before[start] === after[start]) start++;
    while (end < before.length - start && end < after.length - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
    const oldEnd = before.length - end, newEnd = after.length - end;
    return images.map(a => ({ ...a, offset: a.offset < start ? a.offset : a.offset >= oldEnd ? a.offset + after.length - before.length : newEnd }));
  }
  const originalDerived = derivedHtml;
  derivedHtml = function (e) {
    const images = validImages(e); if (!images.length) return originalDerived(e);
    const picture = a => '<img src="' + a.src + '" alt="' + esc(a.name || '截图') + '" style="width:' + (/^(25|50|75|100)%$/.test(a.width) ? a.width : '100%') + '">';
    if (e.mode !== 'text') return originalDerived(e) + images.map(a => '<p>' + picture(a) + '</p>').join('');
    let result = '', offset = 0;
    for (const a of images.slice().sort((a, b) => a.offset - b.offset)) {
      const position = Math.max(offset, Math.min(e.source.length, Number(a.offset) || 0));
      result += esc(e.source.slice(offset, position)).replace(/\n/g, '<br>') + picture(a); offset = position;
    }
    return '<div style="white-space:pre-wrap">' + result + esc(e.source.slice(offset)).replace(/\n/g, '<br>') + '</div>';
  };
  const originalRefresh = refreshMode;
  refreshMode = function () {
    originalRefresh(); const e = current(); if (!e) return;
    if (e.mode === 'html' && validImages(e).length) {
      document.querySelector('#sourcePreview').innerHTML = derivedHtml(e);
      if (isVisualEditing(e)) document.querySelector('#editor').innerHTML = derivedHtml(e);
    }
  };
  const oldVisual = document.querySelector('#visualView').onclick;
  document.querySelector('#visualView').onclick = () => { const e = current(); if (e && e.htmlView !== 'visual') e.beforeVisualAttachments = structuredClone(validImages(e)); oldVisual(); };
  const oldRecovery = document.querySelector('#restoreSource').onclick;
  document.querySelector('#restoreSource').onclick = () => {
    const e = current(); if (e && Array.isArray(e.beforeVisualAttachments)) { const now = structuredClone(validImages(e)); e.plainAttachments = e.beforeVisualAttachments; e.beforeVisualAttachments = now; }
    oldRecovery();
  };
  const oldCount = count;
  count = function () { oldCount(); const e = current(); if (e?.mode === 'text' && validImages(e).length) document.querySelector('#wordCount').textContent = e.source.replace(/\s/g, '').length + ' 字 · ' + validImages(e).length + ' 张图片'; };

  function commit(root) { root.dispatchEvent(new Event('input', { bubbles: true })); }
  function filesFromClipboard(data) {
    const files = [...(data?.files || [])].filter(f => f.type.startsWith('image/'));
    if (!files.length) for (const item of data?.items || []) if (item.type.startsWith('image/')) { const file = item.getAsFile(); if (file) files.push(file); }
    return files;
  }
  async function insertImages(root, files) {
    if (imageBusy || !current()) return;
    const entryId = selected, selection = getSelection();
    const range = selection?.rangeCount && root.contains(selection.anchorNode) ? selection.getRangeAt(0).cloneRange() : null;
    imageBusy = true; toast('正在插入截图…');
    const images = [], errors = [];
    try {
      for (const file of files) try { images.push({ id: uid(), src: await prepareImage(file), name: file.name || '截图.png', width: '100%' }); } catch (error) { errors.push(error.message); }
      if (!images.length) { toast(errors.join('；') || '未找到图片'); return; }
      if (selected === entryId && document.body.dataset.writing === 'plain') {
        root.focus(); const s = getSelection(); s.removeAllRanges();
        if (range && root.contains(range.commonAncestorContainer)) s.addRange(range);
        else { const tail = document.createRange(); tail.selectNodeContents(root); tail.collapse(false); s.addRange(tail); }
        document.execCommand('insertHTML', false, images.map(a => figure(a).outerHTML).join('') + '<br>');
        commit(root);
      } else {
        const e = state.entries.find(item => item.id === entryId);
        if (e) {
          const position = e.source.length;
          e.plainAttachments = [...validImages(e), ...images.map(a => ({ ...a, offset: position }))];
          e.html = derivedHtml(e); await persist(); renderList();
        }
      }
      await queue; toast(errors.join('；') || '已插入 ' + images.length + ' 张截图');
    } finally { imageBusy = false; }
  }
  function setup(root) {
    root.addEventListener('beforeinput', event => { if (event.inputType?.startsWith('format')) event.preventDefault(); });
    root.addEventListener('keydown', event => { if ((event.ctrlKey || event.metaKey) && ['b', 'i', 'u'].includes(event.key.toLowerCase())) event.preventDefault(); });
    root.addEventListener('paste', event => {
      event.preventDefault();
      const files = filesFromClipboard(event.clipboardData);
      if (files.length) { insertImages(root, files).catch(error => toast('截图插入失败：' + error.message)); return; }
      document.execCommand('insertText', false, event.clipboardData?.getData('text/plain') || '');
    });
    root.addEventListener('dragover', event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); });
    root.addEventListener('drop', event => { if (event.dataTransfer.files.length) { event.preventDefault(); insertImages(root, [...event.dataTransfer.files]).catch(error => toast(error.message)); } });
    root.addEventListener('click', event => {
      const remove = event.target.closest('[data-remove-plain-image]');
      if (remove) { event.preventDefault(); remove.closest('figure').remove(); commit(root); }
    });
    root.addEventListener('change', event => {
      if (event.target.matches('figure select')) { const f = event.target.closest('figure'); f.dataset.width = event.target.value; f.querySelector('img').style.width = event.target.value; commit(root); }
    });
    const md = document.querySelector('#exportMd').onclick;
    document.querySelector('#exportMd').onclick = () => {
      const e = current(); if (e?.mode !== 'text' || !validImages(e).length) return md();
      let result = '', offset = 0;
      for (const a of validImages(e).slice().sort((a, b) => a.offset - b.offset)) { result += e.source.slice(offset, a.offset) + '\n\n![' + (a.name || '截图').replace(/[\[\]\n]/g, '') + '](' + a.src + ')\n\n'; offset = a.offset; }
      download((e.title || '日记') + '.md', result + e.source.slice(offset), 'text/markdown;charset=utf-8'); document.querySelector('#exportDialog').close();
    };
  }
  window.plainNotes = { read, render, shifted, setup, validImages };
})();
