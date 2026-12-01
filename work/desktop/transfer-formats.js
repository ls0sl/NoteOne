(() => {
  const vendor = './transfer-vendor/';
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const maxFileBytes = 160 * 1024 * 1024;
  const extensions = {
    html: ['html', 'htm'], md: ['md', 'markdown'], json: ['json'], txt: ['txt'],
    docx: ['docx'], pdf: ['pdf'], pptx: ['pptx'], zip: ['zip'],
  };
  const extension = name => name.toLowerCase().split('.').pop();
  const baseName = name => name.split('/').pop().replace(/\.[^.]+$/, '');
  const formatOf = name => Object.keys(extensions).find(format => extensions[format].includes(extension(name)));
  const libraries = new Map();
  function library(file, global) {
    if (!libraries.has(file)) {
      const loaded = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = vendor + file;
        script.onload = () => window[global] ? resolve(window[global]) : reject(Error('无法初始化 ' + global));
        script.onerror = () => reject(Error('无法加载 ' + global));
        document.head.append(script);
      });
      libraries.set(file, loaded);
      loaded.catch(() => libraries.delete(file));
    }
    return libraries.get(file);
  }
  function from64(data) {
    return Uint8Array.from(atob(data), char => char.charCodeAt(0));
  }
  function to64(bytes) {
    const chunks = [];
    for (let i = 0; i < bytes.length; i += 16384) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 16384)));
    return btoa(chunks.join(''));
  }
  function text(bytes) {
    if (bytes[0] === 255 && bytes[1] === 254) return new TextDecoder('utf-16le').decode(bytes);
    if (bytes[0] === 254 && bytes[1] === 255) return new TextDecoder('utf-16be').decode(bytes);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { return new TextDecoder('gb18030').decode(bytes); }
  }
  function parseXml(bytes) {
    if (!bytes) throw Error('文档缺少必要的结构文件。');
    const doc = new DOMParser().parseFromString(decoder.decode(bytes), 'application/xml');
    if (doc.querySelector('parsererror')) throw Error('文档结构无效。');
    return doc;
  }
  async function unpack(bytes) {
    const zip = await library('fflate.js', 'fflate');
    let count = 0, total = 0;
    return zip.unzipSync(bytes, { filter(file) {
      if (++count > 5000 || (total += file.originalSize) > maxFileBytes) throw Error('压缩包内容超过 160 MB 或 5000 个文件。');
      if (file.name.includes('\\') || file.name.startsWith('/') || file.name.split('/').some(part => ['..', '__proto__', 'constructor', 'prototype'].includes(part)))
        throw Error('压缩包包含无效路径。');
      return !file.name.endsWith('/') && !file.name.startsWith('__MACOSX/');
    } });
  }
  async function pack(payload) {
    const zip = await library('fflate.js', 'fflate');
    const size = Object.values(payload).reduce((total, bytes) => total + bytes.length, 0);
    if (size > maxFileBytes || Object.keys(payload).length > 5000) throw Error('日记本压缩包超过 160 MB 或 5000 个文件，可单独导出部分日记。');
    return zip.zipSync(payload, { level: 3 });
  }
  function imageData(bytes, name) {
    const mime = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', webp: 'webp', gif: 'gif' }[extension(name)];
    return bytes && mime ? 'data:image/' + mime + ';base64,' + to64(bytes) : '';
  }
  function localPath(base, relative) {
    try {
      const raw = decodeURIComponent(relative.split(/[?#]/)[0]);
      if (/^([a-z][a-z\d+.-]*:|\/\/)/i.test(raw) || raw.includes('\\')) return '';
      const parts = raw.startsWith('/') ? [] : base.split('/').slice(0, -1);
      for (const part of raw.split('/')) {
        if (part === '..') { if (!parts.length) return ''; parts.pop(); }
        else if (part && part !== '.') parts.push(part);
      }
      return parts.join('/');
    } catch { return ''; }
  }
  function embedArchivePictures(doc, name, archive) {
    if (!archive) return;
    for (const image of doc.querySelectorAll('img[src]')) {
      const path = localPath(name, image.getAttribute('src'));
      const src = imageData(archive[path], path);
      if (src) image.setAttribute('src', src);
    }
  }
  function htmlNote(html, name, archive) {
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    const title = parsed.querySelector('title')?.textContent.trim() || parsed.querySelector('h1')?.textContent.trim() || baseName(name);
    embedArchivePictures(parsed, name, archive);
    if (parsed.querySelector('header[data-shiguang-note] + article')) {
      return richNote(title, parsed.querySelector('header[data-shiguang-note] + article').innerHTML);
    }
    return richNote(title, parsed.body.innerHTML);
  }
  function richNote(title, source) {
    const html = clean(source);
    return { title, source: html, html, mode: 'html', htmlView: 'visual' };
  }
  function relationships(archive, path) {
    const marker = path.lastIndexOf('/') + 1;
    const rels = path.slice(0, marker) + '_rels/' + path.slice(marker) + '.rels';
    const result = new Map();
    if (!archive[rels]) return result;
    for (const link of parseXml(archive[rels]).getElementsByTagNameNS('*', 'Relationship')) {
      if (link.getAttribute('TargetMode') !== 'External') result.set(link.getAttribute('Id'), localPath(path, link.getAttribute('Target') || ''));
    }
    return result;
  }
  const relationId = (node, name) => [...node.attributes].find(attr => attr.localName === name && attr.namespaceURI?.endsWith('/relationships'))?.value;
  const elements = (node, name) => [...node.getElementsByTagNameNS('*', name)];
  async function readSlides(bytes, name) {
    const archive = await unpack(bytes);
    const presentation = 'ppt/presentation.xml';
    const order = relationships(archive, presentation);
    const slides = elements(parseXml(archive[presentation]), 'sldId');
    if (!slides.length) throw Error('演示文稿没有幻灯片。');
    const parts = slides.map((item, index) => {
      const path = order.get(relationId(item, 'id'));
      const doc = parseXml(archive[path]);
      const links = relationships(archive, path);
      const blocks = [...doc.getElementsByTagName('*')].filter(node => node.localName === 'pic' || node.localName === 'p');
      let body = '';
      for (const block of blocks) {
        if (block.localName === 'p') {
          const lines = [...block.getElementsByTagName('*')].filter(node => ['t', 'br'].includes(node.localName));
          if (lines.length) body += '<p>' + lines.map(node => node.localName === 'br' ? '<br>' : esc(node.textContent)).join('') + '</p>';
        } else {
          const blip = elements(block, 'blip')[0];
          const image = blip && links.get(relationId(blip, 'embed'));
          const embedded = image && imageData(archive[image], image);
          if (embedded) body += '<p><img src="' + embedded + '" alt="幻灯片图片"></p>';
        }
      }
      return '<h2>第 ' + (index + 1) + ' 张幻灯片</h2>' + body;
    });
    return richNote(baseName(name), parts.join(''));
  }
  async function readPdf(bytes, name, progress) {
    const pdfjs = await import('./transfer-vendor/pdf.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = vendor + 'pdf.worker.mjs';
    const file = pdfjs.getDocument({
      data: bytes, isEvalSupported: false, cMapPacked: true,
      cMapUrl: new URL(vendor + 'cmaps/', location.href).href,
      standardFontDataUrl: new URL(vendor + 'standard_fonts/', location.href).href,
      maxImageSize: 32000000,
    });
    try {
      const pdf = await file.promise;
      if (pdf.numPages > 200) throw Error('PDF 超过 200 页，请分成多个文件导入。');
      const body = [];
      let characters = 0;
      const imageOps = new Set(Object.keys(pdfjs.OPS).filter(key => /paint.*Image/i.test(key)).map(key => pdfjs.OPS[key]));
      for (let index = 1; index <= pdf.numPages; index++) {
        const start = body.length;
        progress?.('正在读取 PDF 第 ' + index + ' / ' + pdf.numPages + ' 页…');
        const page = await pdf.getPage(index);
        const content = await page.getTextContent();
        const extracted = content.items.map(item => (item.str || '') + (item.hasEOL ? '\n' : '')).join('')
          .replace(/[\u2f00-\u2fd5]/g, character => character.normalize('NFKC')).trim();
        if (pdf.numPages > 1) body.push('<h2>第 ' + index + ' 页</h2>');
        if (extracted) body.push('<p>' + esc(extracted).replaceAll('\n', '<br>') + '</p>');
        const operators = await page.getOperatorList();
        if (!extracted || operators.fnArray.some(op => imageOps.has(op))) {
          const dimensions = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: Math.min(2, 1400 / Math.max(dimensions.width, dimensions.height)) });
          const canvas = document.createElement('canvas');
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          const canvasContext = canvas.getContext('2d', { alpha: false });
          await page.render({ canvasContext, viewport }).promise;
          body.push('<p><img src="' + canvas.toDataURL('image/jpeg', .88) + '" alt="PDF 第 ' + index + ' 页"></p>');
          canvas.width = canvas.height = 0;
        }
        characters += body.slice(start).reduce((count, fragment) => count + fragment.length, 0);
        if (characters > maxFileBytes) throw Error('PDF 导入内容超过 160 MB，请分段导入。');
        page.cleanup();
      }
      return richNote(baseName(name), body.join(''));
    } finally { await file.destroy(); }
  }
  async function readDocument(name, bytes, archive, progress) {
    switch (formatOf(name)) {
      case 'html': return htmlNote(text(bytes), name, archive);
      case 'md': {
        const contents = text(bytes);
        const result = htmlNote(marked.parse(contents, { breaks: true, gfm: true }), name, archive);
        return { ...result, originalSource: contents, originalFormat: 'md' };
      }
      case 'txt': return { title: baseName(name), mode: 'text', source: text(bytes) };
      case 'docx': {
        await unpack(bytes); // Check expanded size before the Office converter opens it.
        const mammoth = await library('mammoth.js', 'mammoth');
        const { value } = await mammoth.convertToHtml({ arrayBuffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
        return { ...htmlNote(value, name), title: baseName(name) };
      }
      case 'pptx': return readSlides(bytes, name);
      case 'pdf': return readPdf(bytes, name, progress);
      default: throw Error('无法识别文件格式。');
    }
  }
  function plainText(body) {
    const blocks = 'address,blockquote,div,figcaption,figure,h1,h2,h3,h4,h5,h6,li,ol,p,pre,table,tr,ul';
    function walk(node) {
      if (node.nodeType === Node.TEXT_NODE) return node.nodeValue;
      if (node.nodeType !== Node.ELEMENT_NODE || node.matches('img,hr')) return '';
      if (node.matches('br')) return '\n';
      const content = [...node.childNodes].map(walk).join('');
      if (node.matches('td,th')) return content.trim() + '\t';
      return content + (node.matches(blocks) ? '\n' : '');
    }
    return [...body.childNodes].map(walk).join('').replace(/\t\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  const noteBody = entry => new DOMParser().parseFromString(clean(derivedHtml(entry)), 'text/html').body;
  function documentBlocks(body) {
    const containers = 'blockquote,div,figure,ol,table,thead,tbody,tr,ul';
    const blocks = [];
    function scan(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        if (node.nodeValue.trim()) blocks.push(node);
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      if (node.matches(containers) && node.firstElementChild && !node.matches('blockquote')) [...node.childNodes].forEach(scan);
      else blocks.push(node);
    }
    [...body.childNodes].forEach(scan);
    return blocks;
  }
  async function pictureInfo(node) {
    if (!imageSrc(node.src)) return null;
    const image = new Image();
    image.src = node.src;
    await image.decode();
    let [mime, data] = node.src.split(',');
    let type = mime.slice(11, mime.indexOf(';'));
    if (type === 'webp') {
      const ratio = Math.min(1, 1800 / Math.max(image.width, image.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.width * ratio));
      canvas.height = Math.max(1, Math.round(image.height * ratio));
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      data = canvas.toDataURL('image/png').split(',')[1];
      type = 'png';
    }
    return { data, type: type === 'jpeg' ? 'jpg' : type, width: image.width, height: image.height };
  }
  function hexColor(value) {
    const parts = value.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/);
    return parts ? parts.slice(1).map(n => Number(n).toString(16).padStart(2, '0')).join('') : undefined;
  }
  async function writeWord(entry, body) {
    const word = await library('docx.js', 'docx');
    async function runs(node, format = {}) {
      if (node.nodeType === Node.TEXT_NODE) {
        return node.nodeValue.split('\n').map((value, index) => new word.TextRun({ ...format, text: value, break: index ? 1 : 0 }));
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return [];
      if (node.matches('br')) return [new word.TextRun({ break: 1 })];
      if (node.matches('img')) {
        const image = await pictureInfo(node);
        if (!image) return [];
        const scale = Math.min(1, 560 / image.width, 720 / image.height);
        return [new word.ImageRun({
          type: image.type, data: from64(image.data),
          transformation: { width: Math.max(1, Math.round(image.width * scale)), height: Math.max(1, Math.round(image.height * scale)) },
        })];
      }
      const next = { ...format };
      if (node.matches('b,strong')) next.bold = true;
      if (node.matches('i,em')) next.italics = true;
      if (node.matches('u')) next.underline = {};
      if (node.matches('s,del,strike')) next.strike = true;
      if (node.matches('code,pre')) next.font = 'Consolas';
      const color = hexColor(node.style.color);
      if (color) next.color = color;
      const children = [];
      for (const child of node.childNodes) children.push(...await runs(child, next));
      return children;
    }
    const Heading = word.HeadingLevel;
    const title = entry.title || '无标题日记';
    const children = [new word.Paragraph({ text: title, heading: Heading.TITLE })];
    for (const block of documentBlocks(body)) {
      const isElement = block.nodeType === Node.ELEMENT_NODE;
      const alignment = isElement && ['left', 'center', 'right', 'justify'].includes(block.style.textAlign)
        ? (block.style.textAlign === 'justify' ? 'both' : block.style.textAlign) : undefined;
      const heading = isElement && /^H[1-6]$/.test(block.tagName) ? Heading['HEADING_' + block.tagName.slice(1)] : undefined;
      const content = await runs(block);
      if (block.parentElement?.tagName === 'UL' && block.nodeName === 'LI') content.unshift(new word.TextRun('• '));
      if (block.parentElement?.tagName === 'OL' && block.nodeName === 'LI')
        content.unshift(new word.TextRun((block.parentElement.start + [...block.parentElement.children].indexOf(block)) + '. '));
      children.push(new word.Paragraph({ alignment, heading, children: content }));
    }
    const document = new word.Document({ title, sections: [{ children }] });
    return new Uint8Array(await (await word.Packer.toBlob(document)).arrayBuffer());
  }
  async function writeSlides(entry, body) {
    const Presentation = await library('pptxgen.js', 'PptxGenJS');
    const deck = new Presentation();
    deck.layout = 'LAYOUT_WIDE';
    deck.title = entry.title || '无标题日记';
    const fontFace = 'Microsoft YaHei';
    function newSlide() {
      const slide = deck.addSlide();
      slide.addText(deck.title, { x: .8, y: .42, w: 11.7, h: .78, fontFace, fontSize: 28, bold: true, color: '172B3E', fit: 'shrink' });
      return slide;
    }
    let lines = [];
    function flush() {
      if (!lines.length) return;
      newSlide().addText(lines.join('\n'), {
        x: .85, y: 1.37, w: 11.55, h: 5.45, fontFace, fontSize: 19, color: '161D23', valign: 'top', margin: 0, fit: 'shrink',
      });
      lines = [];
    }
    function paragraph(value) {
      function append(line) { lines.push(line); if (lines.length >= 11) flush(); }
      for (const paragraphLine of value.split('\n')) {
        let line = '', width = 0;
        for (const char of paragraphLine) {
          const advance = /[\u0020-\u007f]/.test(char) ? 1 : 2;
          if (width + advance > 76) { append(line); line = ''; width = 0; }
          line += char;
          width += advance;
        }
        append(line);
      }
    }
    for (const block of documentBlocks(body)) {
      const segment = document.createElement('div');
      segment.append(block.cloneNode(true));
      const value = plainText(segment);
      if (value) paragraph(value);
      for (const node of segment.querySelectorAll('img')) {
        const image = await pictureInfo(node);
        if (!image) continue;
        flush();
        const ratio = Math.min(11.7 / image.width, 5.40 / image.height);
        const w = image.width * ratio, h = image.height * ratio;
        newSlide().addImage({ data: 'image/' + (image.type === 'jpg' ? 'jpeg' : image.type) + ';base64,' + image.data, x: (13.33 - w) / 2, y: 1.42 + (5.4 - h) / 2, w, h });
      }
    }
    flush();
    if (!deck.slides.length) newSlide();
    return new Uint8Array(await deck.write({ outputType: 'arraybuffer' }));
  }
  async function writeDocument(entry, format) {
    if (format === 'html') return { text: exportedNoteHtml(entry) };
    const body = noteBody(entry);
    const title = entry.title || '无标题日记';
    switch (format) {
      case 'md': return { text: '# ' + title + '\n\n' + toMd(body.innerHTML) };
      case 'txt': return { text: title + '\r\n\r\n' + plainText(body).replace(/\r?\n/g, '\r\n') };
      case 'docx': return { data: to64(await writeWord(entry, body)) };
      case 'pptx': return { data: to64(await writeSlides(entry, body)) };
      default: throw Error('未选择可用的导出格式。');
    }
  }
  window.shiguangTransferFormats = { extensions, formatOf, baseName, text, encoder, maxFileBytes, from64, to64, unpack, pack, readDocument, writeDocument };
})();
