(() => {
  const scripts = new Map();
  function loadScript(path, global) {
    if (!scripts.has(path)) {
      const loaded = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = path;
        script.onload = () => window[global] ? resolve(window[global]) : reject(Error('无法初始化 PDF 导出。'));
        script.onerror = () => reject(Error('无法加载 PDF 导出组件。'));
        document.head.append(script);
      });
      scripts.set(path, loaded);
      loaded.catch(() => scripts.delete(path));
    }
    return scripts.get(path);
  }

  async function render(html, spacing) {
    const [paint, { PDFDocument }] = await Promise.all([
      loadScript('html2canvas.js', 'html2canvas'), loadScript('pdf-lib.js', 'PDFLib'),
    ]);
    const source = new DOMParser().parseFromString(html, 'text/html');
    const stage = document.createElement('div');
    stage.className = 'android-pdf-stage';
    const article = source.querySelector('article');
    if (spacing.lineHeight !== null) article.style.lineHeight = spacing.lineHeight;
    if (spacing.paragraphGap !== null) {
      for (const paragraph of article.querySelectorAll('p')) paragraph.style.marginBlock = '0 ' + spacing.paragraphGap + 'px';
    }
    stage.append(source.querySelector('header'), article);
    document.body.append(stage);
    try {
      await document.fonts.ready;
      await Promise.all([...stage.querySelectorAll('img')].map(image => image.decode().catch(() => {})));
      const width = stage.offsetWidth;
      const pageWidth = 595.28, pageHeight = 841.89, margin = 32;
      const scale = (pageWidth - 2 * margin) / width;
      const pagePixels = Math.floor((pageHeight - 2 * margin) / scale);
      const fullHeight = stage.scrollHeight;
      const top = stage.getBoundingClientRect().top;
      const boundaries = [...stage.children, ...article.children]
        .map(element => Math.ceil(element.getBoundingClientRect().top - top)).sort((a, b) => b - a);
      const pdf = await PDFDocument.create();
      for (let y = 0; y < fullHeight;) {
        if (pdf.getPageCount() >= 200) throw Error('这篇日记超过 200 页，请分开导出。');
        const available = Math.min(pagePixels, fullHeight - y);
        const boundary = available === pagePixels ? boundaries.find(value => value > y + pagePixels * 0.65 && value <= y + pagePixels) : null;
        const height = boundary ? boundary - y : available;
        const canvas = await paint(stage, { width, height, x: 0, y, scale: 1.35, backgroundColor: '#ffffff', logging: false });
        const jpg = await pdf.embedJpg(canvas.toDataURL('image/jpeg', 0.9));
        const page = pdf.addPage([pageWidth, pageHeight]);
        page.drawImage(jpg, { x: margin, y: pageHeight - margin - height * scale, width: width * scale, height: height * scale });
        canvas.width = canvas.height = 0;
        y += height;
      }
      return pdf.saveAsBase64();
    } finally { stage.remove(); }
  }
  window.shiguangAndroidPdf = { render };
})();
