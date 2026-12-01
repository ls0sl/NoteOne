(() => {
  const textSelect = $('#noteFontFamily'), codeSelect = $('#codeFontFamily');
  const codeDialog = codeSelect.closest('dialog');
  const loaded = new Set();
  let busy = false;

  function openLibrary() {
    return new Promise((resolve, reject) => {
      const opening = indexedDB.open('shiguang-local-fonts', 1);
      opening.onupgradeneeded = () => opening.result.createObjectStore('fonts', { keyPath: 'family' });
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = opening.onblocked = () => reject(new Error('无法打开本机字体库。'));
    });
  }
  function readFonts(db) {
    return new Promise((resolve, reject) => {
      const reading = db.transaction('fonts').objectStore('fonts').getAll();
      reading.onsuccess = () => resolve(reading.result);
      reading.onerror = () => reject(reading.error);
    });
  }
  function saveFont(db, record) {
    return new Promise((resolve, reject) => {
      const writing = db.transaction('fonts', 'readwrite', { durability: 'strict' });
      writing.oncomplete = resolve;
      writing.onabort = () => reject(writing.error);
      writing.objectStore('fonts').put(record);
    });
  }
  function install(record, face) {
    document.fonts.add(face);
    loaded.add(record.family);
    for (const select of [textSelect, codeSelect]) {
      const previous = select.value;
      let group = select.querySelector('optgroup[data-local-fonts]');
      if (!group) {
        group = document.createElement('optgroup');
        group.dataset.localFonts = '';
        group.label = '已导入字体';
        select.append(group);
      }
      [...select.options].find(option => option.value === record.family)?.remove();
      group.append(new Option(record.name, record.family));
      select.value = previous;
    }
  }
  const library = openLibrary().then(async db => {
    const fonts = await readFonts(db);
    await Promise.allSettled(fonts.map(async record => {
      const face = await new FontFace(record.family, record.data).load();
      install(record, face);
    }));
    return db;
  }).catch(() => null);

  async function importFont(file, db) {
    if (!/\.(ttf|otf|woff2?)$/i.test(file.name)) throw new Error('请选择 TTF、OTF、WOFF 或 WOFF2 字体文件。');
    if (file.size > 50 * 1024 * 1024) throw new Error('单个字体最大 50 MB。');
    const data = await file.arrayBuffer();
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
    const family = 'shiguang-font-' + [...digest].map(byte => byte.toString(16).padStart(2, '0')).join('');
    if (loaded.has(family)) return false;
    const name = file.name.replace(/\.[^.]+$/, '').trim().slice(0, 100) || '本地字体';
    const record = { family, name, data };
    let face;
    try { face = await new FontFace(family, data).load(); }
    catch { throw new Error('这个文件无法加载，请选择有效的字体文件。'); }
    await saveFont(db, record);
    install(record, face);
    return true;
  }

  const feedback = document.createElement('p');
  feedback.className = 'code-font-feedback';
  feedback.setAttribute('role', 'status');
  codeDialog.querySelector('.code-dialog-options').after(feedback);
  codeDialog.addEventListener('close', () => { feedback.textContent = ''; });
  const controls = [];
  for (const [id, anchor, container, report] of [
    ['noteFontImport', textSelect, document.body, toast],
    ['codeFontImport', codeSelect.closest('label'), codeDialog, message => { feedback.textContent = message; }],
  ]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = id;
    button.className = 'font-import-button';
    button.textContent = '导入字体';
    button.onmousedown = event => event.preventDefault();
    const input = document.createElement('input');
    input.id = id + 'File';
    input.type = 'file';
    input.hidden = true;
    input.multiple = true;
    input.accept = '.ttf,.otf,.woff,.woff2';
    input.onchange = async () => {
      const files = [...input.files];
      input.value = '';
      if (!files.length || busy) return;
      busy = true;
      for (const control of controls) control.disabled = true;
      try {
        const db = await library;
        if (!db) throw new Error('无法打开本机字体库。');
        let imported = 0, duplicates = 0;
        const failures = [];
        for (const file of files) {
          try { if (await importFont(file, db)) imported++; else duplicates++; }
          catch (error) { failures.push(file.name + '：' + (error instanceof Error && error.name !== 'QuotaExceededError' ? error.message : '无法在本机保存。')); }
        }
        report([
          imported ? '已导入 ' + imported + ' 款字体，可在字体菜单中选择。' : '',
          duplicates ? duplicates + ' 款字体已在字体库中。' : '',
          ...failures,
        ].filter(Boolean).join(' '));
      } catch (error) { report(error.message); }
      finally { busy = false; for (const control of controls) control.disabled = false; }
    };
    button.onclick = () => input.click();
    controls.push(button);
    container.append(input);
    anchor.after(button);
  }
})();
