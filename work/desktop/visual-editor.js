const loadNoteChrome = load;

function ensureSource(entry) {
  if (!entry) return;
  if (typeof entry.source !== 'string') entry.source = entry.html || '';
  if (entry.mode !== 'text') entry.mode = 'html';
}

function derivedHtml(entry) {
  const attachments = (Array.isArray(entry.plainAttachments) ? entry.plainAttachments : []).filter(image => image && imageSrc(image.src));
  const picture = image => '<img src="' + image.src + '" alt="' + esc(image.name || '图片') + '" style="width:' + (validImageWidth(image.width) ? image.width : '100%') + '">';
  if (entry.mode !== 'text') return clean(entry.source) + attachments.map(image => '<p>' + picture(image) + '</p>').join('');

  const text = part => esc(part).replace(/\r\n?|\n/g, '<br>');
  let html = '', offset = 0;
  const length = entry.source.length;
  const position = image => Math.max(0, Math.min(length, Number(image.offset) || 0));
  for (const image of attachments.slice().sort((a, b) => position(a) - position(b))) {
    const index = position(image);
    html += text(entry.source.slice(offset, index)) + picture(image);
    offset = index;
  }
  return '<div style="white-space:pre-wrap">' + html + text(entry.source.slice(offset)) + '</div>';
}

function refreshMode() {
  const entry = current();
  if (!entry) return;
  $('#editor').innerHTML = derivedHtml(entry);
  renderCodeBlocks($('#editor'), true);
  ensureParagraphAfterCode($('#editor'));
  ensureTrailingParagraph($('#editor'), 'table', 'data-table-exit');
  $('#imageTools').hidden = true;
  count();
}

function appendPictures(entry, pictures) {
  ensureSource(entry);
  if (entry.mode === 'text') {
    if (!entry.beforePlainNote) {
      entry.beforePlainNote = { source: entry.source, mode: entry.mode, plainAttachments: structuredClone(entry.plainAttachments || []) };
    }
    entry.source = derivedHtml(entry);
    entry.mode = 'html';
    entry.htmlView = 'visual';
    entry.plainAttachments = [];
  }
  entry.source += pictures;
  entry.html = derivedHtml(entry);
}

load = function () {
  const entry = current();
  if (entry) {
    ensureSource(entry);
    entry.html = derivedHtml(entry);
  }
  loadNoteChrome();
  refreshMode();
};

count = function () {
  const entry = current();
  if (!entry) return;
  const size = (entry.mode === 'text' ? entry.source : plain(entry.html)).replace(/\s/g, '').length;
  const images = (entry.html.match(/<img\b/g) || []).length;
  $('#wordCount').textContent = size + ' 字' + (images ? ' · ' + images + ' 张图片' : '');
};

function captureNoteBody(entry) {
  const editor = $('#editor');
  renderCodeBlocks(editor, true);
  ensureParagraphAfterCode(editor);
  ensureTrailingParagraph(editor, 'table', 'data-table-exit');
  const canonical = editor.cloneNode(true);
  canonical.querySelector('[data-code-exit]')?.removeAttribute('data-code-exit');
  canonical.querySelector('[data-table-exit]')?.removeAttribute('data-table-exit');
  canonicalCodeBlocks(canonical);
  if (entry.mode === 'text') {
    if (!entry.beforePlainNote) {
      entry.beforePlainNote = { source: entry.source, mode: entry.mode, plainAttachments: structuredClone(entry.plainAttachments || []) };
    }
    entry.mode = 'html';
    entry.htmlView = 'visual';
  } else if (entry.htmlView === 'source') {
    entry.beforeVisualSource = entry.source;
    entry.beforeVisualAttachments = structuredClone(entry.plainAttachments || []);
    entry.htmlView = 'visual';
  }
  entry.source = canonical.innerHTML;
  entry.plainAttachments = [];
}

save = function (event) {
  const entry = current();
  if (!entry) return;
  if (event?.target === $('#editor')) {
    if (document.body.dataset.writing === 'read' || event.target.querySelector('[data-code-delete-boundary]')) return;
    captureNoteBody(entry);
  }
  const book = $('#book').value;
  if (entry.book !== book && window.shiguangNoteGroups) delete entry.groupId;
  Object.assign(entry, { title: $('#title').value, date: $('#date').value || today(), mood: $('#mood').value, book, tags: $('#tags').value });
  entry.html = derivedHtml(entry);
  $('#crumb').textContent = entry.book;
  count();
  queueNoteListRender();
  return persist({ entry });
};

const noteEditor = $('#editor');
const paragraphStyle = $('#block');
const styledParagraphs = 'h1,h2,h3,h4,h5,h6,blockquote';
const selectionElement = node => node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;

noteEditor.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) ||
      event.isComposing || event.keyCode === 229 || event.altKey || event.shiftKey) return;
  const selection = getSelection();
  let table = selectionElement(selection.anchorNode)?.closest('table');
  if (!noteEditor.contains(table) || !table.contains(selection.focusNode)) return;
  let enclosing;
  while ((enclosing = table.parentElement.closest('table')) && noteEditor.contains(enclosing)) table = enclosing;
  event.preventDefault();
  let paragraph = noteEditor.querySelector('[data-table-exit]');
  if (lastBlockAtEnd(paragraph?.previousSibling, 'table') !== table) paragraph = table.nextSibling;
  if (!(paragraph instanceof HTMLElement) || !paragraph.matches('p,div')) {
    paragraph = document.createElement('p');
    paragraph.append(document.createElement('br'));
    table.after(paragraph);
    save({ target: noteEditor });
  }
  noteEditor.focus();
  selection.collapse(paragraph, 0);
  savedRange = selection.getRangeAt(0).cloneRange();
});

noteEditor.addEventListener('focus', () => document.execCommand('defaultParagraphSeparator', false, 'p'));
noteEditor.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.key !== 'Tab' || event.isComposing || event.keyCode === 229 ||
      event.ctrlKey || event.altKey || event.metaKey || !event.target.isContentEditable) return;
  const selection = getSelection();
  const element = selectionElement(selection.anchorNode);
  if (!element || !noteEditor.contains(element) || element.closest(`${styledParagraphs},pre,li,td,th`)) return;

  let paragraph = element.closest('p,div');
  if (!paragraph || paragraph === noteEditor || !noteEditor.contains(paragraph) ||
      paragraph.querySelector(`p,div,${styledParagraphs},pre,ul,ol,table`)) {
    if (event.shiftKey) return;
    document.execCommand('formatBlock', false, 'p');
    paragraph = selectionElement(selection.anchorNode)?.closest('p');
    if (!paragraph || !noteEditor.contains(paragraph)) return;
  }

  const indentation = event.shiftKey ? '' : '2em';
  if (event.shiftKey && !paragraph.style.textIndent) return;
  event.preventDefault();
  if (paragraph.style.textIndent !== indentation) {
    paragraph.style.textIndent = indentation;
    save({ target: noteEditor });
  }
});

noteEditor.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.key !== 'Enter' || event.isComposing || event.keyCode === 229 ||
      event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
  const selection = getSelection();
  if (!selection.rangeCount) return;
  const range = selection.getRangeAt(0);
  const block = selectionElement(range.startContainer)?.closest(styledParagraphs);
  if (!block || !noteEditor.contains(block) || !block.contains(range.endContainer)) return;
  if (selectionElement(range.startContainer).closest('li,pre,td,th')) return;

  event.preventDefault();
  if (!document.execCommand('insertParagraph')) return;
  let next = selectionElement(selection.anchorNode);
  if (next?.closest('blockquote')) {
    document.execCommand('outdent');
    next = selectionElement(selection.anchorNode);
  }
  if (!next?.closest('p')) document.execCommand('formatBlock', false, 'p');
  paragraphStyle.value = 'p';
});

document.addEventListener('selectionchange', () => {
  const element = selectionElement(getSelection().anchorNode);
  if (!element || !noteEditor.contains(element)) return;
  const style = element.closest('h1,h2,h3,blockquote,pre')?.localName;
  paragraphStyle.value = style || 'p';
});

const textFontControls = [
  ['fontName', '字体', [
    ['"Microsoft YaHei", sans-serif', '微软雅黑'],
    ['SimSun, serif', '宋体'],
    ['KaiTi, serif', '楷体'],
    ['"Segoe UI", sans-serif', 'Segoe UI'],
    ['Cambria, serif', 'Cambria'],
    ['Consolas, monospace', 'Consolas'],
  ]],
  ['fontSize', '字号', [10, 13, 16, 18, 24, 32, 48].map((px, index) => [String(index + 1), `${px} px`])],
];
for (const [command, label, options] of textFontControls) {
  const select = document.createElement('select');
  select.id = command === 'fontName' ? 'noteFontFamily' : 'noteFontSize';
  select.className = 'text-font-control';
  select.setAttribute('aria-label', label);
  select.title = label;
  const placeholder = new Option(label, '', true, true);
  placeholder.disabled = true;
  select.add(placeholder);
  for (const [value, text] of options) select.add(new Option(text, value));
  select.onchange = () => {
    const value = select.value;
    select.value = '';
    if (!current() || document.body.dataset.writing === 'read' || !value) return;
    const usedCss = document.queryCommandState('styleWithCSS');
    document.execCommand('styleWithCSS', false, true);
    try { cmd(command, value); }
    finally { document.execCommand('styleWithCSS', false, usedCss); }
  };
  $('.toolbar .divider').before(select);
}

const openNoteExport = $('#exportOpen').onclick;
$('#exportOpen').onclick = () => {
  $('#exportOriginal').hidden = typeof current()?.originalSource !== 'string';
  openNoteExport();
};
$('#exportSource').onclick = () => {
  const entry = current();
  download((entry.title || '日记') + '.txt', entry.source, 'text/plain;charset=utf-8');
  $('#exportDialog').close();
};
$('#exportOriginal').onclick = () => {
  const entry = current();
  download((entry.title || '日记') + '-原始导入.' + (entry.originalFormat === 'md' ? 'md' : 'html'), entry.originalSource, 'text/plain;charset=utf-8');
  $('#exportDialog').close();
};
const exportNoteMarkdown = $('#exportMd').onclick;
$('#exportMd').onclick = () => {
  const entry = current();
  if (entry.mode !== 'text' || entry.plainAttachments?.length) return exportNoteMarkdown();
  download((entry.title || '日记') + '.md', entry.source, 'text/markdown;charset=utf-8');
  $('#exportDialog').close();
};

init();
