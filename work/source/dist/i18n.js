(() => {
  const key = 'noteone-interface-language';
  const messages = new Map(window.noteOneEnglish.split('\n').filter(line => line.includes('|')).map(line => {
    const split = line.indexOf('|');
    return [line.slice(0, split), line.slice(split + 1)];
  }));
  const systemLanguage = () => /^zh\b/i.test(navigator.language) ? 'zh-CN' : 'en';
  let preference = 'system';
  try { preference = localStorage.getItem(key) || preference; } catch {}
  if (!['system', 'en', 'zh-CN'].includes(preference)) preference = 'system';
  const language = () => preference === 'system' ? systemLanguage() : preference;
  document.documentElement.lang = language();

  const patterns = [
    [/^(\d+) 篇记录$/, '$1 entries'],
    [/^(\d+) 篇(日记|笔记)$/, '$1 entries'],
    [/^(\d+) 字$/, '$1 characters'],
    [/^(\d+) 字 · (\d+) 张图片$/, '$1 characters · $2 images'],
    [/^(\d{4})年(\d+)月$/, '$1 / $2'],
    [/^(\d+)日$/, '$1'],
    [/^计时 (.+)$/, 'Timer $1'],
    [/^已导入 (\d+) 篇日记$/, 'Imported $1 entries'],
    [/^已读取 (\d+) 篇日记。$/, 'Read $1 entries.'],
    [/^已合并恢复 (\d+) 篇记录（含图片）$/, 'Merged $1 restored entries, including images'],
    [/^Git 导入完成，已保存到本机。本机共有 (\d+) 篇日记。$/, 'Git import completed. $1 entries are stored locally.'],
    [/^Git 导出完成，已同步到远程仓库。本机共有 (\d+) 篇日记。$/, 'Git export completed. $1 entries are stored locally.'],
    [/^正在生成第 (.+) 篇日记…$/, 'Creating entry $1…'],
    [/^正在读取 PDF 第 (.+) 页…$/, 'Reading PDF page $1…'],
    [/^正在读取 (.+)…$/, 'Reading $1…'],
    [/^已导出到文件夹「(.+)」$/, 'Exported to the folder “$1”'],
    [/^导入 (\d+) 篇笔记$/, 'Import $1 entries'],
    [/^原有设置（(.+)）$/, 'Existing value ($1)'],
    [/^(.+) 代码块 · 双击编辑$/, '$1 code block · double-click to edit'],
    [/^预览 (.+) 网页$/, 'Preview $1 web page'],
    [/^AI · (.+)$/, 'AI · $1'],
  ];
  function translate(value) {
    if (language() !== 'en' || !/[\u3400-\u9fff]/.test(value)) return value;
    const label = value.trim();
    const decorated = /^([↥⇩⇄↻▤▧◷☆◐➕＋⠿⛶☀☁☂✦]\s*)(.*)$/.exec(label);
    const phrase = decorated?.[2] || label;
    const result = messages.get(label) || (messages.has(phrase) ? decorated?.[1] + messages.get(phrase) : undefined);
    if (result) return value.replace(label, () => result);
    for (const [pattern, replacement] of patterns) {
      if (pattern.test(label)) return value.replace(label, label.replace(pattern, replacement));
    }
    return value;
  }

  // The editor, previews, and user-supplied titles and labels share the DOM with the UI.
  const userContent = '#editor,#readingContent,#sourcePreview,#codeInput,#codeSizePreview,#highlightPreview,' +
    '#dayOnePreview,#importPreview,#books,#crumb,#viewTitle[data-user-content],#book,#importBook,#dayOneBook,' +
    '#transferBook,#transferNote,#transferContext,.entry .row-copy,.shelf-book-name,.workspace-shelf-card strong,' +
    '#aiMessages,#aiAttachmentPreview,#aiAttachmentText,.ai-message,.ai-thread-title,.ai-picker-row,' +
    '#draftBody,#draftOrigin,.draft-book-entry,.draft-book-title,.group-row-name,.android-pdf-stage,[data-user-content]';
  const ignored = 'script,style,textarea,[contenteditable],.code-preview code,' + userContent;
  const textCache = new WeakMap(), attributeCache = new WeakMap();
  const attrs = ['aria-label', 'title', 'placeholder', 'data-placeholder', 'data-tool-help'];
  function localizeText(node) {
    const parent = node.parentElement;
    if (!parent || parent.closest(ignored)) return;
    const previous = textCache.get(node);
    const original = previous?.shown === node.data ? previous.original : node.data;
    const shown = translate(original);
    if (shown === node.data && (!previous || previous.original === original)) return;
    if (parent.tagName === 'OPTION' && !parent.hasAttribute('value')) parent.value = parent.textContent;
    textCache.set(node, { original, shown });
    if (node.data !== shown) node.data = shown;
  }
  function localizeAttributes(element) {
    if (!(element instanceof HTMLElement) || element.closest(ignored) && !element.matches('textarea[placeholder],#editor')) return;
    let cached = attributeCache.get(element);
    for (const name of attrs) {
      const value = element.getAttribute(name);
      if (value === null) continue;
      const previous = cached?.[name];
      const original = previous?.shown === value ? previous.original : value;
      const shown = translate(original);
      if (shown === value && (!previous || previous.original === original)) continue;
      if (!cached) { cached = {}; attributeCache.set(element, cached); }
      cached[name] = { original, shown };
      if (shown !== value) element.setAttribute(name, shown);
    }
  }
  function localize(node) {
    if (node.nodeType === Node.TEXT_NODE) { localizeText(node); return; }
    if (!(node instanceof HTMLElement)) return;
    localizeAttributes(node);
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: item => item instanceof HTMLElement && item.matches(ignored) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
    });
    for (let item = walker.nextNode(); item; item = walker.nextNode()) {
      if (item.nodeType === Node.TEXT_NODE) localizeText(item);
      else localizeAttributes(item);
    }
    node.querySelectorAll('textarea[placeholder], #editor').forEach(localizeAttributes);
  }
  function applyLanguage() {
    document.documentElement.lang = language();
    if (document.body) localize(document.body);
    window.chrome?.webview?.postMessage({ kind: 'ui-language', language: language() });
    window.dispatchEvent(new Event('noteone-language-change'));
  }
  document.addEventListener('DOMContentLoaded', () => {
    applyLanguage();
    new MutationObserver(changes => {
      for (const change of changes) {
        if (change.type === 'attributes') localizeAttributes(change.target);
        else if (change.type === 'characterData') localizeText(change.target);
        else for (const node of change.addedNodes) localize(node);
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: attrs });
  }, { once: true });
  addEventListener('languagechange', () => { if (preference === 'system') applyLanguage(); });
  window.noteOneLanguage = {
    get preference() { return preference; },
    get language() { return language(); },
    translate,
    set(value) {
      if (!['system', 'en', 'zh-CN'].includes(value)) return;
      preference = value;
      try { localStorage.setItem(key, value); } catch {}
      applyLanguage();
    },
  };
})();
