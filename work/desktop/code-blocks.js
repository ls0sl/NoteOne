const codeLanguages = { text: '纯代码', html: 'HTML', javascript: 'JavaScript', c: 'C', java: 'Java' };
const defaultCodeBackground = '#1e1e1e';
const defaultCodeFont = 'Consolas, "Cascadia Code", monospace';
const codeFonts = [
  ['"Cascadia Code", Consolas, monospace', 'Cascadia Code'],
  ['Consolas, monospace', 'Consolas'],
  ['"Lucida Console", monospace', 'Lucida Console'],
  ['"Courier New", monospace', 'Courier New'],
];
const codePalettes = {
  dark: { text: '#d4d4d4', keyword: '#569cd6', control: '#c586c0', type: '#4ec9b0', string: '#ce9178', comment: '#6a9955', number: '#b5cea8', function: '#dcdcaa', attribute: '#9cdcfe', punctuation: '#808080' },
  light: { text: '#242424', keyword: '#0000b6', control: '#8b1775', type: '#267f99', string: '#a31515', comment: '#008000', number: '#098658', function: '#795e26', attribute: '#a31515', punctuation: '#646464' },
};
const codeKeywords = {
  c: new Set('auto const enum extern inline register restrict sizeof static struct typedef union volatile _Alignas _Alignof _Atomic _Generic _Static_assert'.split(' ')),
  java: new Set('abstract assert class default enum extends final implements import instanceof interface native new package private protected public record sealed static strictfp super synchronized this throws transient var volatile yields'.split(' ')),
  javascript: new Set('class const debugger delete extends false get in Infinity instanceof let NaN new null of set static super this true typeof undefined var void with'.split(' ')),
};
const controlWords = new Set('break case catch continue default do else finally for goto if return switch throw try while yield'.split(' '));
const typeWords = new Set('boolean bool byte char double float int long short signed unsigned void _Bool size_t String Object'.split(' '));
const javascriptControls = new Set('async await export function import'.split(' '));
const javascriptTypes = new Set('Array ArrayBuffer BigInt Boolean Date Error Map Number Object Promise RegExp Set String Symbol Uint8Array WeakMap WeakSet'.split(' '));
const javascriptScriptTypes = new Set(['', 'module', 'text/javascript', 'application/javascript', 'text/ecmascript', 'application/ecmascript']);

function validCodeBackground(color) {
  return /^#[0-9a-f]{6}$/i.test(color || '');
}

function codeOptions(pre) {
  let language = (pre.dataset.language || pre.querySelector('code')?.dataset.language || 'text').toLowerCase();
  if (language === 'xml' || language === 'markup') language = 'html';
  if (language === 'js' || language === 'mjs' || language === 'cjs') language = 'javascript';
  return {
    language: Object.hasOwn(codeLanguages, language) ? language : 'text',
    background: validCodeBackground(pre.dataset.background) ? pre.dataset.background : defaultCodeBackground,
    fontFamily: pre.style.fontFamily,
    fontSize: pre.style.fontSize,
  };
}

function pushCodeSize(sizes, start, end, size) {
  if (start >= end || !size) return;
  const last = sizes.at(-1);
  if (last?.end === start && last.size === size) last.end = end;
  else sizes.push({ start, end, size });
}

function readCode(pre) {
  let text = '';
  const sizes = [];
  const append = (part, size) => {
    pushCodeSize(sizes, text.length, text.length + part.length, size);
    text += part;
  };
  const visit = (node, inheritedSize) => {
    if (node.nodeType === Node.TEXT_NODE) { append(node.data, inheritedSize); return; }
    if (node.nodeName === 'BR') { append('\n', inheritedSize); return; }
    const size = node.nodeName === 'SPAN' && /^\d{1,2}px$/.test(node.style.fontSize) ? node.style.fontSize : inheritedSize;
    for (const child of node.childNodes) visit(child, size);
  };
  for (const child of (pre.querySelector(':scope > code') || pre).childNodes) visit(child, '');
  return { text, sizes };
}

function updateCodeSizes(sizes, start, end, insertedLength, size) {
  const next = [];
  const shift = insertedLength - (end - start);
  for (const run of sizes) {
    if (run.start >= start) break;
    pushCodeSize(next, run.start, Math.min(run.end, start), run.size);
  }
  pushCodeSize(next, start, start + insertedLength, size);
  for (const run of sizes) {
    if (run.end <= end) continue;
    pushCodeSize(next, Math.max(run.start, end) + shift, run.end + shift, run.size);
  }
  return next;
}

function htmlScriptLanguage(attributes) {
  const attributePattern = /([^\s/=<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  for (const [, name, doubleQuoted, singleQuoted, unquoted] of attributes.matchAll(attributePattern)) {
    if (name.toLowerCase() !== 'type') continue;
    const type = (doubleQuoted ?? singleQuoted ?? unquoted ?? '').trim().toLowerCase();
    return javascriptScriptTypes.has(type) ? 'javascript' : 'text';
  }
  return 'javascript';
}

function colorTokens(source, language, add) {
  let offset = 0;
  if (language === 'html') {
    const tags = /<!--[\s\S]*?(?:-->|$)|<\/?[A-Za-z!](?:"[^"]*"|'[^']*'|[^'">])*>|&(?:#[0-9]+|#x[\da-f]+|[\w]+);/gi;
    for (let match; (match = tags.exec(source));) {
      add(source.slice(offset, match.index));
      const text = match[0];
      offset = tags.lastIndex;
      if (text.startsWith('<!--')) add(text, 'comment');
      else if (text.startsWith('&')) add(text, 'number');
      else {
        const head = text.match(/^(<\/?)([!\w:-]+)/);
        add(head[1], 'punctuation');
        add(head[2], 'keyword');
        for (const [part] of text.slice(head[0].length).matchAll(/"[^"]*"|'[^']*'|[\w:-]+|[^\w]/g)) {
          add(part, /^["']/.test(part) ? 'string' : /^[\w:-]/.test(part) ? 'attribute' : /^[=/>]$/.test(part) ? 'punctuation' : '');
        }
        const tag = head[2].toLowerCase();
        if (head[1] === '<' && ['script', 'style', 'textarea', 'title'].includes(tag)) {
          // HTML treats the contents of these elements as text up to the closing tag.
          const closingTag = new RegExp(`</${tag}(?=[\\s/>])`, 'gi');
          closingTag.lastIndex = offset;
          const end = closingTag.exec(source)?.index ?? source.length;
          const body = source.slice(offset, end);
          if (tag === 'script' && htmlScriptLanguage(text.slice(head[0].length, -1)) === 'javascript') {
            colorTokens(body, 'javascript', add);
          } else {
            add(body);
          }
          offset = tags.lastIndex = end;
        }
      }
    }
  } else if (language !== 'text') {
    const isJavascript = language === 'javascript';
    const tokens = isJavascript
      ? /(?<comment>\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|(?<string>`(?:\\[\s\S]|[^`\\])*`|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*')|(?<number>(?:\b(?:0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\d[\d_]*(?:\.[\d_]*)?)|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?n?(?![\w$]))|(?<word>[A-Za-z_$][\w$]*)/g
      : /(?<comment>\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|(?<string>"""[\s\S]*?(?:"""|$)|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*')|(?<number>\b(?:0[xX][\da-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.[\d_]*)?(?:[eE][+-]?[\d_]+)?)[uUlLfFdD]*\b)|(?<directive>[#@][A-Za-z_]\w*)|(?<word>\b[A-Za-z_$][\w$]*)/g;
    const types = isJavascript ? javascriptTypes : typeWords;
    for (const { 0: text, groups, index } of source.matchAll(tokens)) {
      add(source.slice(offset, index));
      let kind = ['comment', 'string', 'number'].find(key => groups[key]);
      if (groups.directive || controlWords.has(text) || (isJavascript && javascriptControls.has(text))) kind = 'control';
      else if (types.has(text)) kind = 'type';
      else if (codeKeywords[language].has(text) || ['true', 'false', 'null', 'NULL'].includes(text)) kind = 'keyword';
      else if (groups.word && /^\s*\(/.test(source.slice(index + text.length))) kind = 'function';
      add(text, kind);
      offset = index + text.length;
    }
  }
  add(source.slice(offset));
}

function createCodeContent({ text, sizes }, language = 'text', palette) {
  const code = document.createElement('code');
  let offset = 0, runIndex = 0;
  colorTokens(text, language, (part, kind) => {
    const start = offset;
    const end = start + part.length;
    while (offset < end) {
      while (sizes[runIndex]?.end <= offset) runIndex++;
      const run = sizes[runIndex];
      const size = run?.start <= offset ? run.size : '';
      const next = Math.min(end, (size ? run.end : run?.start) ?? end);
      const piece = part.slice(offset - start, next - start);
      if (kind || size) {
        const span = document.createElement('span');
        if (kind) span.style.color = palette[kind];
        if (size) span.style.fontSize = size;
        span.textContent = piece;
        code.append(span);
      } else {
        code.append(piece);
      }
      offset = next;
    }
  });
  return code;
}

function renderCodeBlocks(root, editable = false, allowWebPreview = editable) {
  for (const pre of root.querySelectorAll('pre')) {
    if (pre.classList.contains('code-preview')) continue;
    const { language, background, fontFamily } = codeOptions(pre);
    const rgb = background.slice(1).match(/../g).map(value => parseInt(value, 16));
    const palette = codePalettes[(rgb[0] * 299 + rgb[1] * 587 + rgb[2] * 114) / 1000 > 150 ? 'light' : 'dark'];
    const code = createCodeContent(readCode(pre), language, palette);
    code.style.fontFamily = fontFamily || defaultCodeFont;
    code.style.fontSize = 'inherit';
    pre.replaceChildren(code);
    pre.dataset.language = language;
    pre.dataset.background = background;
    pre.classList.add('code-preview');
    Object.assign(pre.style, { backgroundColor: background, color: palette.text, whiteSpace: 'pre', overflowX: 'auto', lineHeight: '1.55', padding: '14px 16px', tabSize: '4' });
    if (allowWebPreview && window.chrome?.webview && (language === 'html' || language === 'javascript')) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'code-run-preview';
      button.setAttribute('aria-label', `预览 ${codeLanguages[language]} 网页`);
      button.title = '在独立窗口运行代码';
      button.onclick = event => {
        event.stopPropagation();
        window.chrome.webview.postMessage({ kind: 'open-web-preview', language, source: readCode(pre).text });
      };
      pre.style.paddingTop = '42px';
      pre.prepend(button);
    }
    if (editable) {
      pre.contentEditable = 'false';
      pre.tabIndex = 0;
      pre.title = codeLanguages[language] + ' 代码块 · 双击编辑';
    }
  }
}

function canonicalCodeBlocks(root) {
  for (const pre of root.querySelectorAll('pre')) {
    const { language, background, fontFamily, fontSize } = codeOptions(pre);
    const code = createCodeContent(readCode(pre));
    for (const attr of [...pre.attributes]) pre.removeAttribute(attr.name);
    pre.dataset.language = language;
    pre.dataset.background = background;
    pre.style.fontFamily = fontFamily;
    pre.style.fontSize = fontSize;
    pre.replaceChildren(code);
  }
}

function lastContentNode(node) {
  while (node && (node.nodeType === Node.COMMENT_NODE ||
                  (node.nodeType === Node.TEXT_NODE && !node.data.trim()))) node = node.previousSibling;
  return node;
}

function lastBlockAtEnd(node, selector) {
  for (node = lastContentNode(node); node?.nodeType === Node.ELEMENT_NODE; node = lastContentNode(node.lastChild)) {
    if (node.matches(selector)) return node;
    if (node.matches('table,pre')) break;
  }
  return null;
}

function ensureTrailingParagraph(editor, selector, marker) {
  editor.querySelector('[' + marker + ']')?.removeAttribute(marker);
  let paragraph = lastContentNode(editor.lastChild);
  if (lastBlockAtEnd(paragraph, selector)) {
    paragraph = document.createElement('p');
    paragraph.append(document.createElement('br'));
    editor.append(paragraph);
  } else if (paragraph?.nodeType !== Node.ELEMENT_NODE || !paragraph.matches('p,div') ||
             paragraph.textContent.trim() || paragraph.querySelector(':not(br)') ||
             !lastBlockAtEnd(paragraph.previousSibling, selector)) {
    return null;
  }
  paragraph.setAttribute(marker, '');
  return paragraph;
}

function ensureParagraphAfterCode(editor) {
  return ensureTrailingParagraph(editor, 'pre.code-preview', 'data-code-exit');
}

(() => {
  const dialog = document.createElement('dialog');
  dialog.className = 'feature-dialog code-dialog';
  dialog.setAttribute('aria-labelledby', 'codeDialogTitle');
  dialog.innerHTML = `<h2 id="codeDialogTitle">代码块</h2>
    <div class="code-dialog-options">
      <label>语言 <select id="codeLanguage"></select></label>
      <label>背景色 <input type="color" id="codeBackground"></label>
      <label>字体 <select id="codeFontFamily"><option value="">默认等宽</option></select></label>
      <label>整块字号 <select id="codeFontSize"><option value="">默认</option></select></label>
      <select id="codeSelectionSize" aria-label="选区字号" title="拖选代码后调整选区字号" disabled>
        <option value="" disabled selected>选区字号</option>
        <option value="inherit">跟随整块</option>
      </select>
    </div>
    <textarea id="codeInput" aria-label="代码正文" spellcheck="false" wrap="off"></textarea>
    <div id="codeSizePreview" hidden><span>字号预览</span></div>
    <div class="code-dialog-actions">
      <button type="button" id="cancelCode">取消</button>
      <button type="button" class="primary" id="saveCode">保存代码块</button>
    </div>`;
  document.body.append(dialog);
  const language = $('#codeLanguage'), background = $('#codeBackground'), input = $('#codeInput'), editor = $('#editor');
  const fontFamily = $('#codeFontFamily'), fontSize = $('#codeFontSize');
  const selectionSize = $('#codeSelectionSize'), preview = $('#codeSizePreview');
  for (const [value, label] of Object.entries(codeLanguages)) language.add(new Option(label, value));
  for (const [value, label] of codeFonts) fontFamily.add(new Option(label, value));
  for (const px of [10, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48]) {
    fontSize.add(new Option(`${px} px`, `${px}px`));
    selectionSize.add(new Option(`${px} px`, `${px}px`));
  }
  const backgroundPreference = 'shiguang-last-code-background';
  const familyPreference = 'shiguang-last-code-font-family';
  const sizePreference = 'shiguang-last-code-font-size';
  const rememberedOptions = [
    [background, backgroundPreference],
    [fontFamily, familyPreference],
    [fontSize, sizePreference],
  ];
  let target, anchor, entryId, initialValues, draft, editStart;

  function selectCodeStyle(select, value) {
    select.querySelector('[data-imported]')?.remove();
    if (value && !Array.from(select.options).some(option => option.value === value)) {
      const option = new Option(`原有设置（${value}）`, value);
      option.dataset.imported = '';
      select.add(option);
    }
    select.value = value || '';
  }

  function createCodeBlock(content) {
    const pre = document.createElement('pre');
    pre.dataset.language = language.value;
    pre.dataset.background = background.value;
    pre.style.fontFamily = fontFamily.value;
    pre.style.fontSize = fontSize.value;
    pre.append(createCodeContent(content));
    return pre;
  }

  function updateDraft() {
    const text = input.value;
    if (draft.sizes.length && text !== draft.text) {
      const old = draft.text;
      // The edit position disambiguates edits beside repeated characters.
      const limit = Math.min(old.length, text.length, editStart ?? Infinity);
      let start = 0, oldEnd = old.length, newEnd = text.length;
      while (start < limit && old[start] === text[start]) start++;
      while (oldEnd > start && newEnd > start && old[oldEnd - 1] === text[newEnd - 1]) { oldEnd--; newEnd--; }
      const inherited = draft.sizes.find(run => run.start < start && run.end >= oldEnd && run.end > start)?.size;
      draft.sizes = updateCodeSizes(draft.sizes, start, oldEnd, newEnd - start, inherited);
    }
    draft.text = text;
    editStart = null;
  }

  function updateSizeSelection() {
    selectionSize.disabled = input.selectionStart === input.selectionEnd;
  }

  function refreshCodePreview() {
    input.style.fontFamily = fontFamily.value;
    input.style.fontSize = fontSize.value;
    preview.querySelector('pre')?.remove();
    preview.hidden = !draft.sizes.length;
    if (preview.hidden) return;
    preview.append(createCodeBlock(draft));
    renderCodeBlocks(preview);
  }

  fontFamily.onchange = fontSize.onchange = language.onchange = background.oninput = refreshCodePreview;
  input.addEventListener('select', updateSizeSelection);
  input.addEventListener('selectionchange', updateSizeSelection);
  input.addEventListener('beforeinput', event => {
    editStart = event.inputType.startsWith('history') ? null : input.selectionStart;
  });
  input.addEventListener('input', () => {
    if (editStart !== null) editStart = Math.min(editStart, input.selectionEnd);
    updateDraft();
    updateSizeSelection();
    refreshCodePreview();
  });
  selectionSize.onchange = () => {
    const size = selectionSize.value;
    const { selectionStart: start, selectionEnd: end, selectionDirection: direction } = input;
    selectionSize.value = '';
    if (!size || start === end) return;
    updateDraft();
    if (start === 0 && end === draft.text.length) {
      draft.sizes = [];
      if (size !== 'inherit') selectCodeStyle(fontSize, size);
    } else {
      draft.sizes = updateCodeSizes(draft.sizes, start, end, end - start, size === 'inherit' ? '' : size);
    }
    refreshCodePreview();
    input.focus();
    input.setSelectionRange(start, end, direction);
  };

  function open(pre, initialText = '') {
    if (!current() || document.body.dataset.writing === 'read' || dialog.open) return;
    target = pre;
    entryId = selected;
    anchor = savedRange?.cloneRange();
    const remembered = localStorage.getItem(backgroundPreference);
    const options = pre ? codeOptions(pre) : {
      language: 'text',
      background: validCodeBackground(remembered) ? remembered : defaultCodeBackground,
      fontFamily: localStorage.getItem(familyPreference),
      fontSize: localStorage.getItem(sizePreference),
    };
    language.value = options.language;
    background.value = options.background;
    selectCodeStyle(fontFamily, options.fontFamily);
    selectCodeStyle(fontSize, options.fontSize);
    initialValues = rememberedOptions.map(([control]) => control.value);
    draft = pre ? readCode(pre) : { text: initialText, sizes: [] };
    input.value = draft.text;
    editStart = null;
    input.setSelectionRange(0, 0);
    updateSizeSelection();
    refreshCodePreview();
    dialog.showModal();
    input.focus();
  }
  $('#cancelCode').onclick = () => dialog.close();
  $('#saveCode').onclick = () => {
    if (entryId !== selected || document.body.dataset.writing === 'read') { dialog.close(); return; }
    updateDraft();
    const pre = createCodeBlock(draft);
    for (const [index, [control, key]] of rememberedOptions.entries()) {
      if (control.value !== initialValues[index]) localStorage.setItem(key, control.value);
    }
    pre.contentEditable = 'false';
    dialog.close();
    if (target && editor.contains(target)) {
      target.replaceWith(pre);
      renderCodeBlocks(editor, true);
      save({ target: editor });
    } else {
      savedRange = anchor;
      cmd('insertHTML', pre.outerHTML + '<p><br></p>');
    }
  };
  $('#block').onchange = event => {
    const value = event.target.value;
    if (value !== 'pre') return cmd('formatBlock', value);
    event.target.value = 'p';
    const node = savedRange?.startContainer;
    const pre = (node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement)?.closest('pre');
    open(pre, savedRange?.toString());
  };
  $('#codeBlockOpen').onmousedown = event => event.preventDefault();
  $('#codeBlockOpen').onclick = () => {
    const node = savedRange?.startContainer;
    const pre = (node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement)?.closest('pre');
    open(pre, savedRange?.toString());
  };
  editor.addEventListener('dblclick', event => {
    if (event.target.closest('.code-run-preview')) return;
    const pre = event.target.closest('pre');
    if (pre) open(pre);
  });
  function deleteTrailingCodeBlock() {
    const selection = getSelection();
    if (!selection.isCollapsed || !selection.rangeCount || !editor.contains(selection.anchorNode) ||
        document.body.dataset.writing === 'read') return false;
    const container = selection.anchorNode;
    const element = container.nodeType === Node.ELEMENT_NODE ? container : container.parentElement;
    const exit = editor.querySelector('[data-code-exit]');
    if (!exit) return false;
    const atExit = element.closest('[data-code-exit]') === exit || (container === editor &&
      (editor.childNodes[selection.anchorOffset] === exit || editor.childNodes[selection.anchorOffset - 1] === exit));
    if (!atExit) return false;
    const code = lastBlockAtEnd(exit.previousSibling, 'pre.code-preview');
    if (!code) return false;

    // Give Chromium an editable selection boundary before the read-only code block.
    const boundary = document.createElement('span');
    boundary.dataset.codeDeleteBoundary = '';
    boundary.textContent = '\u200B';
    code.before(boundary);
    const target = document.createRange();
    target.setStart(boundary.firstChild, 1);
    target.setEndAfter(code);
    selection.removeAllRanges();
    selection.addRange(target);
    document.execCommand('delete');
    boundary.remove();
    if (editor.contains(code)) code.remove();
    if (!editor.contains(exit)) editor.append(exit);
    selection.collapse(exit, 0);
    savedRange = selection.getRangeAt(0).cloneRange();
    save({ target: editor });
    return true;
  }
  editor.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || !['Backspace', 'Delete'].includes(event.key) ||
        event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    if (deleteTrailingCodeBlock()) event.preventDefault();
  });
  editor.addEventListener('beforeinput', event => {
    if (event.defaultPrevented || !event.cancelable || event.isComposing ||
        !['deleteContentBackward', 'deleteContentForward'].includes(event.inputType)) return;
    if (deleteTrailingCodeBlock()) event.preventDefault();
  });
  editor.addEventListener('keydown', event => {
    if (!event.target.matches('pre.code-preview')) return;
    if (event.key === 'ArrowDown') {
      const paragraph = ensureParagraphAfterCode(editor);
      if (!paragraph || lastBlockAtEnd(paragraph.previousSibling, 'pre.code-preview') !== event.target) return;
      event.preventDefault();
      editor.focus();
      getSelection().collapse(paragraph, 0);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      open(event.target);
    }
  });
  input.addEventListener('keydown', event => {
    if (event.key === 'Tab' && !event.shiftKey) {
      event.preventDefault();
      editStart = input.selectionStart;
      input.setRangeText('    ', input.selectionStart, input.selectionEnd, 'end');
      updateDraft();
      updateSizeSelection();
      refreshCodePreview();
    }
    if (event.ctrlKey && event.key === 'Enter') { event.preventDefault(); $('#saveCode').click(); }
  });
})();
