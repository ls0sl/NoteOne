(() => {
  const editor = $('#editor');
  const selectedElement = () => selectionElement(getSelection().anchorNode);
  let splitting = false;

  function originalNumbers(element) {
    const numbers = new Map();
    for (let list = element.closest('ol'); list && editor.contains(list); list = list.parentElement.closest('ol')) {
      let number = list.hasAttribute('start') ? list.start : 1;
      for (const item of list.children) {
        if (item.tagName !== 'LI') continue;
        if (item.hasAttribute('value')) number = item.value;
        numbers.set(item, number++);
      }
    }
    return numbers;
  }
  function startParagraph() {
    const selection = getSelection();
    if (!selection.rangeCount || !editor.isContentEditable || document.body.dataset.writing === 'read') return false;
    const range = selection.getRangeAt(0);
    const element = selectionElement(range.startContainer);
    if (!element || !editor.contains(range.startContainer) || !editor.contains(range.endContainer) ||
        element.closest('pre')) return false;
    const cell = element.closest('td,th');
    if (cell && !element.closest('li')) {
      if (!cell.contains(range.endContainer)) return false;
      splitting = true;
      try { return document.execCommand('insertLineBreak'); }
      finally { splitting = false; }
    }
    const numbers = originalNumbers(element);
    splitting = true;
    try {
      if (!document.execCommand('insertParagraph')) return false;
      let list = selectedElement()?.closest('li')?.parentElement;
      while (list && editor.contains(list) && /^(OL|UL)$/.test(list.tagName)) {
        document.execCommand(list.tagName === 'OL' ? 'insertOrderedList' : 'insertUnorderedList');
        const nextList = selectedElement()?.closest('li')?.parentElement;
        if (nextList === list) break;
        list = nextList;
      }
      if (selectedElement()?.closest('blockquote')) document.execCommand('outdent');
      if (!selectedElement()?.closest('p') && !selectedElement()?.closest('li')) document.execCommand('formatBlock', false, 'p');
      const paragraph = selectedElement()?.closest('p');
      if (paragraph && !paragraph.closest('li,blockquote') && !paragraph.textContent.trim() &&
          !paragraph.querySelector('img,ul,ol,table,pre,hr')) {
        if (paragraph.hasAttribute('style') || paragraph.childNodes.length !== 1 ||
            paragraph.firstElementChild?.tagName !== 'BR') {
          paragraph.removeAttribute('style');
          paragraph.replaceChildren(document.createElement('br'));
          selection.collapse(paragraph, 0);
        }
        document.execCommand('removeFormat');
      }
      for (const [item, number] of numbers) {
        const parent = item.parentElement;
        if (parent?.tagName === 'OL' && editor.contains(parent) && parent.firstElementChild === item &&
            !item.hasAttribute('value') && parent.start !== number) parent.start = number;
      }
      if (selection.rangeCount) savedRange = selection.getRangeAt(0).cloneRange();
      $('#block').value = selectedElement()?.closest('h1,h2,h3,blockquote,pre')?.localName || 'p';
      save({ target: editor });
      return true;
    } finally { splitting = false; }
  }
  editor.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.key !== 'Enter' || event.isComposing || event.keyCode === 229 ||
        event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
    if (startParagraph()) event.preventDefault();
  }, true);
  editor.addEventListener('beforeinput', event => {
    if (splitting || event.defaultPrevented || event.isComposing || !event.cancelable || event.inputType !== 'insertParagraph') return;
    if (startParagraph()) event.preventDefault();
  }, true);

  for (const [alignment, command] of [['left', 'justifyLeft'], ['center', 'justifyCenter'], ['right', 'justifyRight']]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.cmd = command;
    button.innerHTML = '<span class="align-icon align-' + alignment + '" aria-hidden="true"><i></i><i></i><i></i><i></i></span>';
    button.onmousedown = event => event.preventDefault();
    button.onclick = () => cmd(command);
    $('#link').before(button);
  }

  const descriptions = [
    ['#toggleLibrary', '日记本。显示或折叠左侧日记本栏。'],
    ['#toggleList', '列表。显示或折叠中间的笔记列表。'],
    ['#layoutEdit', '可视化排版。打开正文编辑器和格式工具栏。'],
    ['#layoutRead', '阅读。以只读方式查看排好版的笔记。'],
    ['#draftOpen', '草稿。打开这篇笔记的浮动草稿。'],
    ['#uiTheme', '界面主题。切换时日记的界面配色。'],
    ['#aiOpen', 'AI 聊天。打开本机保存的对话和模型连接设置。'],
    ['#star', '星标收藏。给当前笔记添加或取消收藏。'],
    ['#exportOpen', '导出此日记。选择格式后保存到本机。'],
    ['#delete', '删除笔记。打开当前笔记的删除确认。'],
    ['#block', '段落样式。将当前段落改为正文、标题或引用，也可插入代码块。'],
    ['#noteFontFamily, #codeFontFamily', '字体。为选中的文字或整块代码选择字体。'],
    ['#noteFontSize', '字号。调整选中文字的大小。'],
    ['#noteFontImport, #codeFontImport', '导入字体。将本机的 TTF、OTF、WOFF 或 WOFF2 文件加入字体菜单。'],
    ['[data-cmd="bold"]', '加粗。突出显示选中的文字，快捷键 Ctrl+B。'],
    ['[data-cmd="italic"]', '斜体。让选中的文字倾斜，快捷键 Ctrl+I。'],
    ['[data-cmd="underline"]', '下划线。在选中文字下方划线，快捷键 Ctrl+U。'],
    ['[data-cmd="strikeThrough"]', '删除线。在选中文字中间划线。'],
    ['.toolbar .color', '文字颜色。打开取色器，为选中文字设置颜色。'],
    ['[data-cmd="hiliteColor"]', '高亮。为选中文字添加浅黄色背景，右键高亮可改色或加入注释。'],
    ['[data-cmd="insertUnorderedList"]', '项目列表。给选中的段落添加项目符号。'],
    ['[data-cmd="insertOrderedList"]', '编号列表。给选中的段落添加序号。'],
    ['[data-cmd="justifyLeft"]', '靠左。将光标所在或选中的段落靠左对齐。'],
    ['[data-cmd="justifyCenter"]', '居中。将光标所在或选中的段落居中对齐。'],
    ['[data-cmd="justifyRight"]', '靠右。将光标所在或选中的段落靠右对齐。'],
    ['#link', '插入链接。给选中的文字添加网页地址。'],
    ['[data-cmd="removeFormat"]', '清除文字格式。移除选中文字的颜色、字号等格式。'],
    ['#imageInsert', '插入图片。从本机选图，也可以把截图粘贴到正文里。'],
    ['[data-cmd="undo"]', '撤销。恢复上一步编辑前的内容。'],
    ['[data-cmd="redo"]', '重做。重新执行刚撤销的编辑。'],
    ['#codeBlockOpen', '代码块。插入代码，或编辑光标所在代码块的语言、背景和字体。'],
    ['#noteSpacingMenu > summary', '正文排版。调整这篇笔记的行距和段落间距。'],
    ['#noteLineHeight', '行距。设置正文每一行之间的距离。'],
    ['#customLineHeight', '自定义行距。输入倍数，例如 0.75 倍，按 Enter 或离开输入框保存。'],
    ['#noteParagraphGap', '段落间距。设置相邻段落之间的留白。'],
    ['#customParagraphGap', '自定义段距。输入像素数，例如 5.5，按 Enter 或离开输入框保存。'],
    ['#resetNoteSpacing', '恢复默认排版。将这篇笔记的行距和段落间距恢复为默认值。'],
    ['#formatDrag', '移动工具栏。拖住这一区域，将工具栏移到方便操作的位置。'],
    ['#formatDock', '停靠工具栏。把浮动工具栏放回正文上方。'],
    ['#codeLanguage', '代码语言。选择用于语法高亮或网页预览的语言。'],
    ['#codeBackground', '代码背景色。为当前代码块选择背景颜色。'],
    ['#codeFontSize', '整块字号。设置整个代码块的默认文字大小。'],
    ['#codeSelectionSize', '选区字号。拖选一段代码后，单独修改选中文字的大小。'],
    ['#imageWidth', '图片宽度。拖动滑杆，或用方向键微调所选图片的宽度。'],
    ['#imageView', '放大查看。打开所选图片的大图预览。'],
    ['#imageRemove', '移除图片。从当前笔记移除所选图片。'],
  ];
  for (const [selector, explanation] of descriptions) {
    for (const control of document.querySelectorAll(selector)) {
      control.dataset.toolHelp = explanation;
      control.removeAttribute('title');
      if (control.matches('[data-cmd]')) control.setAttribute('aria-label', explanation.split('。')[0]);
    }
  }
  const tooltip = document.createElement('span');
  tooltip.id = 'editorToolHint';
  tooltip.setAttribute('role', 'tooltip');
  tooltip.hidden = true;
  let active, tipTimer, leaveTimer, previousDescription;
  function hide() {
    clearTimeout(tipTimer);
    clearTimeout(leaveTimer);
    if (active && previousDescription !== undefined) {
      if (previousDescription === null) active.removeAttribute('aria-describedby');
      else active.setAttribute('aria-describedby', previousDescription);
    }
    active = null;
    previousDescription = undefined;
    tooltip.hidden = true;
    tooltip.remove();
  }
  function showLater(control) {
    if (control === active) { clearTimeout(leaveTimer); return; }
    if (!control) return;
    hide();
    active = control;
    tipTimer = setTimeout(() => {
      const bounds = control.getBoundingClientRect();
      if (!bounds.width || !bounds.height) { hide(); return; }
      tooltip.textContent = control.dataset.toolHelp || control.dataset.highlightNote;
      tooltip.classList.toggle('annotation-tooltip', !!control.dataset.highlightNote);
      (control.closest('dialog[open]') || document.body).append(tooltip);
      previousDescription = control.getAttribute('aria-describedby');
      control.setAttribute('aria-describedby', [previousDescription, tooltip.id].filter(Boolean).join(' '));
      tooltip.hidden = false;
      tooltip.style.left = Math.max(8, Math.min(bounds.left, innerWidth - tooltip.offsetWidth - 8)) + 'px';
      const below = bounds.bottom + 8;
      tooltip.style.top = (below + tooltip.offsetHeight > innerHeight - 8
        ? Math.max(8, bounds.top - tooltip.offsetHeight - 8) : below) + 'px';
    }, 550);
  }
  document.addEventListener('pointerover', event => {
    if (event.pointerType === 'touch') return;
    if (tooltip.contains(event.target)) { clearTimeout(leaveTimer); return; }
    showLater(event.target.closest('[data-tool-help]') || window.shiguangHighlights?.annotatedAt(event.target));
  });
  document.addEventListener('pointerout', event => {
    if (!active || (!active.contains(event.target) && !tooltip.contains(event.target)) ||
        active.contains(event.relatedTarget) || tooltip.contains(event.relatedTarget)) return;
    if (active.dataset.highlightNote && tooltip.isConnected) leaveTimer = setTimeout(hide, 220);
    else hide();
  });
  document.addEventListener('focusin', event => {
    if (event.target.matches(':focus-visible')) showLater(event.target.closest('[data-tool-help]'));
  });
  document.addEventListener('focusout', event => { if (active?.contains(event.target)) hide(); });
  document.addEventListener('pointerdown', event => { if (!tooltip.contains(event.target)) hide(); }, true);
  document.addEventListener('scroll', event => { if (event.target !== tooltip) hide(); }, true);
  document.addEventListener('keydown', event => { if (event.key === 'Escape') hide(); });
  addEventListener('resize', hide);
})();
