import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

const assets = resolve(process.argv[2]);
const scratch = resolve(process.argv[3]);
await mkdir(scratch, { recursive: true });
const server = createServer(async (request, reply) => {
  const file = request.url === '/' ? 'index.html' : request.url.slice(1);
  if (!/^(?:transfer-vendor\/(?:[\w-]+\/)?)?[\w][\w.-]*$/.test(file)) { reply.writeHead(404).end(); return; }
  try {
    const type = /\.m?js$/.test(file) ? 'application/javascript' : file.endsWith('.css') ? 'text/css' :
      file.endsWith('.html') ? 'text/html' : 'application/octet-stream';
    const content = await readFile(join(assets, file));
    reply.writeHead(200, { 'content-type': type + '; charset=utf-8' }).end(content);
  } catch { reply.writeHead(404).end(); }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = join(scratch, 'profile');
const browser = spawn(edge, ['--headless=new', '--no-first-run', '--remote-debugging-port=0', '--disable-gpu',
  '--window-size=800,900', '--disable-background-networking', '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true, stdio: 'ignore' });

let socket;
try {
  let port;
  for (let i = 0; !port && i < 100; i++) {
    try { port = Number((await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/)[0]); }
    catch { await delay(100); }
  }
  assert(port, 'Edge did not start');
  const list = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  socket = new WebSocket(list.find(target => target.type === 'page').webSocketDebuggerUrl);
  await once(socket, 'open');
  let sequence = 0;
  const outstanding = new Map();
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    const settle = outstanding.get(message.id);
    if (!settle) return;
    outstanding.delete(message.id);
    if (message.error) settle.reject(Error(message.error.message));
    else settle.resolve(message.result);
  });
  function call(method, params = {}) {
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      outstanding.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, timeout: 15000 });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  await call('Page.addScriptToEvaluateOnNewDocument', { source: "if (!localStorage.getItem('noteone-interface-language')) localStorage.setItem('noteone-interface-language', 'zh-CN');" });
  await call('Emulation.setDeviceMetricsOverride', { width: 393, height: 820, deviceScaleFactor: 1, mobile: true });
  await call('Page.navigate', { url });
  for (let i = 0; i < 50; i++) {
    if (await evaluate("Boolean(window.shiguangAndroidBack && window.shiguangStorageHealthy)")) break;
    await delay(100);
  }
  const connect = function () {
    const channel = new MessageChannel();
    let incoming = '', settings = { active: 'custom', connections: {} };
    window.qaNative = { messages: [], connect: true };
    function reply(data) {
      const raw = JSON.stringify(data), mid = Math.floor(raw.length / 2);
      channel.port1.postMessage(JSON.stringify({ part: raw.slice(0, mid), end: false }));
      channel.port1.postMessage(JSON.stringify({ part: raw.slice(mid), end: true }));
    }
    channel.port1.onmessage = event => {
      const frame = JSON.parse(event.data);
      incoming += frame.part;
      if (!frame.end) return;
      const msg = JSON.parse(incoming);
      incoming = '';
      window.qaNative.messages.push(msg);
      if (msg.kind.startsWith('ai-')) {
        const action = msg.kind.slice(3);
        let result = settings;
        if (action === 'save') settings = result = { active: msg.profile, connections: {
          [msg.profile]: { protocol: msg.protocol, address: msg.address, model: msg.model, hasKey: !!msg.key }
        } };
        if (action === 'chat' || action === 'test') result = { text: '测试结果', usage: { input: 15, output: 6, total: 21 } };
        reply({ kind: 'ai-result', action, ok: true, test: msg.test, result });
      }
      if (msg.kind === 'dayone-select') reply({ kind: 'dayone-package', package: {
        documents: [{ journal: '安卓导入', data: { entries: [{ uuid: '22222222222222222222222222222222',
          text: '安卓导入标题\n\n这是导入内容', creationDate: '2026-11-22T07:00:00.000Z' }] } }], photos: []
      } });
      if (['export', 'export-folder', 'print-note'].includes(msg.kind))
        reply({ kind: msg.kind + '-result', id: msg.id, ok: true, print: msg.kind === 'print-note' });
      if (msg.kind === 'git-config') reply({ kind: 'git-config-result', config: {remote:'git@github.com:example/journal.git', sshPort:'443', keyPath:'test-key'} });
      if (msg.kind === 'git-import' || msg.kind === 'git-sync')
        reply({ kind: 'git-sync-result', mode: msg.kind === 'git-import' ? 'import' : 'export', result: {
          state: JSON.parse(msg.text), workspace: 'test', token: 'test', conflicts: 0,
        } });
      if (msg.kind === 'git-ack') reply({ kind: 'git-ack-result' });
      if (msg.kind === 'snapshot-list') reply({ kind: 'snapshot-list-result', names: ['时日记自动备份-2026-11-23.json'] });
      if (msg.kind === 'snapshot-read') reply({kind: 'snapshot-read-result', name: msg.name, text: JSON.stringify({
        version: 1, books: ['自动备份'], entries: [{ id: 'snapshot', title:'自动备份记录', book: '自动备份',
          html: '<p>自动备份恢复正文</p>', date: '2026-11-23', tags: '', mood: '', mode: 'html' }]
      })});
    };
    window.dispatchEvent(new MessageEvent('message', { data: 'shiguang-native-v1', ports: [channel.port2] }));
  };
  await evaluate('(' + connect.toString() + ')()');
  const work = function () {
    const must = (value, label) => { if (!value) throw Error(label); };
    const wait = async (predicate, label) => {
      for (let i = 0; i < 100; i++) { if (predicate()) return; await new Promise(res => setTimeout(res, 25)); }
      throw Error(label + ': ' + ($('#aiStatus')?.textContent || ''));
    };
    const pane = () => document.body.dataset.androidPane;
    const singleColumn = selector => {
      const rect = $(selector).getBoundingClientRect();
      const top = $('#androidBar').getBoundingClientRect();
      return rect.width === innerWidth && top.width === innerWidth && rect.left === 0 && rect.top === top.bottom;
    };
    return (async () => {
      must(pane() === 'library' && getComputedStyle($('.sidebar')).display === 'flex', '手机入口不是日记本');
      must($('#androidPageTitle').textContent === 'NoteOne', 'Android 应用内名称未更新');
      must(singleColumn('.sidebar'), '日记本未占满手机屏幕');
      must(getComputedStyle($('#gitOpen')).display === 'none', '安卓版 Git 入口可见');
      must($('#androidBar').getBoundingClientRect().width <= 393, '手机顶栏溢出');
      const previous = state.entries.length;
      $('#new').click();
      await wait(() => pane() === 'entry', '新建笔记打开编辑页');
      must(state.entries.length === previous + 1, '新建失败');
      $('#title').value = '安卓测试笔记';
      $('#title').dispatchEvent(new Event('input', { bubbles: true }));
      const imageData = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1u0AAAAASUVORK5CYII=';
      $('#editor').innerHTML = '<p>安卓笔记正文</p><p><img src="' + imageData + '" style="width:50%"></p>';
      $('#editor').dispatchEvent(new Event('input', { bubbles: true }));
      const image = $('#editor img');
      image.click();
      const slider = $('#imageWidth');
      must(slider.type === 'range' && slider.value === '50' && !$('#imageTools').hidden, '选图没有显示宽度滑杆');
      slider.value = '37';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      must(image.style.width === '37%', '滑动没有更新图片宽度');
      slider.dispatchEvent(new Event('change', { bubbles: true }));
      $('#formatDrag').click();
      must(slider.closest('#editorFormatPanel').classList.contains('floating'), '滑杆没有跟随工具栏');
      $('#formatDock').click();
      await queue;
      shiguangFeatures.setMode('read');
      must($('#readingContent img').style.width === '37%', '阅读丢失图片宽度');
      shiguangFeatures.setMode('edit');
      must($('#noteFontImport') && $('#draftOpen') && $('[data-cmd="justifyCenter"]'), '电脑排版入口没有移植到手机版');
      $('#draftOpen').click();
      await wait(() => !$('#draftPad').hidden, '手机草稿');
      $('#draftText').value = '移动端草稿正文';
      $('#draftText').dispatchEvent(new Event('input', { bubbles: true }));
      must(await shiguangDrafts.flush(), '草稿保存失败');
      $('#draftClose').click();
      must(window.shiguangAndroidBack() && pane() === 'notes', '安卓返回未回到列表');
      must(window.shiguangAndroidBack() && pane() === 'library', '安卓返回未回到日记本');
      const route = caption => {
        const button = $$('.transfer-route-actions button').find(item => item.firstChild.textContent === caption);
        must(button, '缺少入口：' + caption);
        button.click();
      };
      const select = (id, value) => {
        $(id).value = value;
        $(id).dispatchEvent(new Event('change'));
      };
      const exportFile = () => { $('#transferExportOpen').click(); route('导出文件'); };
      const importFile = () => { $('#transferImportOpen').click(); route('本地导入'); };
      const dialog = () => $('#transferTitle').closest('dialog');
      const inputFile = (selector, file) => {
        const data = new DataTransfer();
        data.items.add(file);
        $(selector).files = data.files;
        $(selector).dispatchEvent(new Event('change'));
      };
      const outgoing = kind => qaNative.messages.filter(message => message.kind === kind);
      must(!$('#transferExportOpen').hidden && !$('#transferImportOpen').hidden && $('#dayOneOpen').hidden &&
        $('#backup').hidden && $('#restore').hidden, '底部入口仍保留旧布局');
      $('#workspaceColorsOpen').click();
      must($('#workspaceColors').open && $('#workspacePreset').options.length >= 4, '底部配色没有打开预设');
      select('#interfaceLanguage', 'en');
      must(document.documentElement.lang === 'en' && $('#workspaceColorsTitle').textContent === 'Appearance' &&
        $('#workspaceReadingTitle').textContent === 'Reading comfort' && $('#androidPageTitle').textContent === 'NoteOne', '英文界面未应用');
      const pdfStage = document.createElement('div');
      pdfStage.className = 'android-pdf-stage';
      pdfStage.textContent = '保存';
      document.body.append(pdfStage);
      await Promise.resolve();
      must(pdfStage.textContent === '保存', 'PDF 正文被界面语言改写');
      pdfStage.remove();
      select('#interfaceLanguage', 'zh-CN');
      must($('#workspaceColorsTitle').textContent === '配色' && $('#androidPageTitle').textContent === 'NoteOne', '中文界面未恢复');
      $('#workspaceTextures [data-texture="dotted"]').click();
      must($('#document').dataset.texture === 'dotted' &&
        getComputedStyle($('#editor')).backgroundImage.includes('radial-gradient') &&
        getComputedStyle($('#readingContent')).backgroundImage.includes('radial-gradient') &&
        getComputedStyle($('.sidebar')).backgroundImage === 'none' &&
        getComputedStyle($('.timeline')).backgroundImage === 'none', '点阵纸套用区域不正确');
      $('#workspaceRestTimer').click();
      const timer = $('#restTimer'), interval = $('#restInterval'), action = $('#restMainAction'), banner = $('.rest-banner');
      must(timer.open && !$('#workspaceColors').open, '配色未打开休息计时器');
      interval.value = '0';
      action.click();
      must(action.textContent === '开始计时', '计时器接受了无效间隔');
      interval.value = '3';
      const realNow = Date.now;
      try {
        let time = realNow();
        Date.now = () => time;
        action.click();
        must($('#restCountdown').textContent === '03:00' && action.textContent === '暂停', '自定义计时未开始');
        time += 60_000;
        action.click();
        must(action.textContent === '继续计时' && $('#restCountdown').textContent === '02:00', '暂停时间不正确');
        time += 200_000;
        window.dispatchEvent(new Event('focus'));
        must($('#restCountdown').textContent === '02:00', '后台时间错误地扣除了暂停时间');
        action.click();
        time += 120_000;
        window.dispatchEvent(new Event('focus'));
        must(action.textContent === '开始下一轮' && $('#restCountdown').hidden, '到期未进入提醒状态');
        timer.close();
        await wait(() => !banner.hidden, '到期的休息提醒');
        time += 500_000;
        window.dispatchEvent(new Event('focus'));
        must(!banner.hidden && $('#restTimerOpen').textContent === '时间到', '到期后擅自开始了下一轮');
        $('#restNext').click();
        must(banner.hidden && $('#restTimerOpen').textContent === '计时 03:00', '下一轮未使用原间隔');
        $('#restTimerOpen').click();
        $('#restStop').click();
        timer.close();
      } finally { Date.now = realNow; }
      const gitDialog = $('#gitDialog');
      $('#transferImportOpen').click();
      route('远程导入（Git）');
      await wait(() => gitDialog.open && $('#gitSshPort').value === '443', 'Git 导入入口和 443 绑定');
      must(document.activeElement.id === 'gitImport', '远程导入未突出导入按钮');
      $('#gitImport').click();
      await wait(() => $('#gitStatus').textContent.startsWith('Git 导入完成'), 'Git 导入回执');
      gitDialog.close();
      $('#transferExportOpen').click();
      route('保存');
      route('远程保存（Git）');
      must(gitDialog.open && document.activeElement.id === 'gitSync', '远程保存未打开同一个 Git 面板');
      await wait(() => $('#gitStatus').textContent === '已绑定仓库。', 'Git 导出绑定');
      $('#gitSync').click();
      await wait(() => $('#gitStatus').textContent.startsWith('Git 导出完成'), 'Git 导出回执');
      gitDialog.close();
      must($('#exportOpen').textContent === '导出此日记', '正文的导出入口没有更新');
      exportFile();
      select('#transferFormat', 'md');
      $('#transferRun').click();
      await wait(() => !dialog().open, 'ZIP 导出');
      const zip = outgoing('export').find(message => message.name.endsWith('.zip'));
      must(zip?.data, '日记本没有生成 ZIP');
      const formats = window.shiguangTransferFormats;
      const archive = await formats.unpack(formats.from64(zip.data));
      must(Object.keys(archive).some(path => path.endsWith('.md')) && archive['shiguang-notebook.json'], 'ZIP 缺少所选格式或日记本清单');
      exportFile();
      select('#transferPackage', 'folder');
      select('#transferFormat', 'docx');
      $('#transferRun').click();
      await wait(() => !dialog().open, 'Word 文件夹导出');
      const folder = outgoing('export-folder').at(-1);
      must(folder?.files.some(file => file.name.endsWith('.docx') && file.data.startsWith('UEsDB')), '文件夹未向系统交付 Word 文件');
      exportFile();
      select('#transferPackage', 'folder');
      select('#transferFormat', 'pdf');
      $('#transferRun').click();
      await wait(() => !dialog().open, '整本日记本批量 PDF');
      const pdfFile = outgoing('export-folder').at(-1).files.find(file => file.name.endsWith('.pdf'));
      const pdf = await PDFLib.PDFDocument.load(formats.from64(pdfFile.data));
      must(pdf.getPageCount() >= 1 && pdfFile.data.startsWith('JVBERi0'), '批量 PDF 文件无效');
      const renderedPdf = await formats.readDocument('批量.pdf', formats.from64(pdfFile.data));
      const renderedPage = document.createElement('div');
      renderedPage.innerHTML = renderedPdf.source;
      const renderedImage = renderedPage.querySelector('img');
      await renderedImage.decode();
      const sample = document.createElement('canvas');
      sample.width = renderedImage.naturalWidth;
      sample.height = renderedImage.naturalHeight;
      const pixels = sample.getContext('2d');
      pixels.drawImage(renderedImage, 0, 0);
      must(pixels.getImageData(0, 0, sample.width, sample.height).data.some((value, at) => at % 4 !== 3 && value < 100), '批量 PDF 页面没有绘制文字或图像');
      exportFile();
      $('#transferScope button[data-scope="note"]').click();
      select('#transferFormat', 'pdf');
      $('#transferRun').click();
      await wait(() => !dialog().open, '单篇 PDF 进入系统打印');
      must(outgoing('print-note').at(-1)?.html.includes('安卓笔记正文'), 'PDF 没有交付日记内容');
      importFile();
      inputFile('#transferFiles', new File([formats.from64(zip.data)], '回导.zip'));
      await wait(() => !$('#transferRun').disabled, '导入 ZIP 预览');
      $('#transferName').value = '回导日记本';
      $('#transferRun').click();
      await wait(() => !dialog().open && pane() === 'notes', '导入 ZIP 后打开日记列表');
      must(state.entries.some(entry => entry.book === '回导日记本' && entry.html.includes('width: 37%')), 'ZIP 恢复丢失图片规格');
      window.shiguangAndroidBack();
      importFile();
      $('#transferScope button[data-scope="note"]').click();
      inputFile('#transferFiles', new File(['手机文件导入'], '单篇.txt'));
      await wait(() => !$('#transferRun').disabled, '导入 TXT 预览');
      $('#transferRun').click();
      await wait(() => !dialog().open && state.entries.some(entry => entry.title === '单篇'), '导入 TXT');
      window.shiguangAndroidBack();
      importFile();
      $('#transferLegacy').click();
      $('#chooseDayOne').click();
      await wait(() => !$('#confirmDayOne').disabled, '收到 JSON 导入预览');
      $('#confirmDayOne').click();
      await wait(() => !$('#dayOneDialog').open && state.entries.some(e => e.title === '安卓导入标题'), '导入记录');
      $('#transferExportOpen').click();
      route('保存');
      route('备份全部记录');
      await wait(() => outgoing('export').some(message => message.name.endsWith('.json')), '调用安卓备份');
      const backup = JSON.parse(outgoing('export').find(message => message.name.endsWith('.json')).text);
      must(backup.entries.some(entry => entry.title === '安卓测试笔记'), '导出的备份少了新笔记');
      $('#transferImportOpen').click();
      route('恢复全部备份');
      const restore = new DataTransfer();
      restore.items.add(new File([JSON.stringify({
        version: 1, books: ['电脑备份'], entries: [{ id: 'pc-entry', title: '电脑备份记录', book: '电脑备份', date: '2026-11-23',
          tags: '', mood: '', html: '<p>桌面记录正文</p>', mode: 'html' }]
      })], '拾光备份.json', { type: 'application/json' }));
      $('#restoreFile').files = restore.files;
      $('#restoreFile').dispatchEvent(new Event('change'));
      await wait(() => lastSaved === revision && state.entries.some(entry => entry.title === '电脑备份记录'), '恢复桌面备份');
      $('#transferImportOpen').click();
      route('本机自动备份');
      await wait(() => [...document.querySelectorAll('dialog[open] .transfer-route-actions button')]
        .some(button => button.textContent.startsWith('时日记自动备份-')), '自动备份列表');
      [...document.querySelectorAll('dialog[open] .transfer-route-actions button')].find(button => button.textContent.startsWith('时日记自动备份-')).click();
      await wait(() => lastSaved === revision && state.entries.some(entry => entry.title === '自动备份记录'), '恢复手机自动备份');
      document.querySelector('[data-android-target="ai-history"]').click();
      await wait(() => pane() === 'ai-history' && !$('#aiNew').disabled, '打开聊天记录');
      must(singleColumn('#aiHistory'), '聊天记录未占满手机屏幕');
      $('#aiNew').click();
      await wait(() => pane() === 'ai-chat', '打开聊天页');
      must(singleColumn('#aiWorkspace'), '聊天页未占满手机屏幕');
      $('#aiSettings').click();
      $('#aiPreset').value = 'glm';
      $('#aiPreset').dispatchEvent(new Event('change'));
      $('#aiKey').value = 'dummy-key';
      $('#aiTest').click();
      await wait(() => $('#aiStatus').textContent.includes('连接成功'), '模拟连接');
      $('#aiBack').click();
      $('#aiAttachNote').click();
      must($('.ai-note-picker').open, '笔记选择器没有打开');
      const pick = (where, title) => [...document.querySelectorAll(where + ' button')].find(button => button.textContent.includes(title)).click();
      pick('#aiPickerBooks', '安卓导入');
      pick('#aiPickerNotes', '安卓导入标题');
      $('#aiPickerAdd').click();
      must($('#aiAttachmentText').textContent.includes('这是导入内容'), '选择器没有附加导入的笔记');
      $('#aiPrompt').value = '解释这段笔记';
      $('#aiSend').click();
      await wait(() => $('#aiUsage').textContent === 'Token 21', '收到回复和 Token');
      must(qaNative.messages.find(message => message.kind === 'ai-chat').messages[0].content.includes('这是导入内容'), '没发送所选笔记');
      must(document.body.scrollWidth <= 393, '手机版有横向溢出');
      const remainingModal = document.querySelector('dialog[open]')?.id;
      must(window.shiguangAndroidBack() && pane() === 'ai-history', '从聊天页返回会话列表失败，打开的弹窗：' + remainingModal);
      return { ok: true, pane: pane(), viewport: innerWidth };
    })();
  };
  const result = await evaluate('(' + work.toString() + ')()');
  assert.equal(result.ok, true);
  const capture = await call('Page.captureScreenshot', { format: 'png' });
  await writeFile(join(scratch, 'history.png'), Buffer.from(capture.data, 'base64'));
  await call('Page.reload');
  for (let i = 0; i < 80; i++) {
    if (await evaluate("Boolean(window.shiguangAndroidBack && window.shiguangStorageHealthy)")) break;
    await delay(75);
  }
  await evaluate('(' + connect.toString() + ')()');
  assert(await evaluate("state.entries.some(entry => entry.title === '安卓测试笔记' && entry.html.includes('width: 37%'))"), 'Android UI did not restore the chosen image width');
  assert(await evaluate("$('#document').dataset.texture === 'dotted' && $('#restInterval').value === '3'"), 'Background texture or reminder interval did not persist');
  const persisted = await evaluate("(async()=>{ $('[data-android-target=\"ai-history\"]').click(); for(let i=0;i<70;i++){if($('#aiUsage').textContent==='Token 21')return true; await new Promise(r=>setTimeout(r,30));}return false; })()");
  assert(persisted, 'Android UI did not restore saved token count');
  await call('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: true });
  await delay(100);
  const tablet = await evaluate("['.sidebar','#aiHistory','#aiWorkspace'].map(s=>$(s).getBoundingClientRect().left)");
  assert(tablet[0] === 0 && tablet[1] > 0 && tablet[2] > tablet[1], 'Tablet columns are not arranged side by side');
  const notebooks = await evaluate("shiguangAiChat.leave(); ['.sidebar','.timeline','main'].map(s=>$(s).getBoundingClientRect().left)");
  assert(notebooks[0] === 0 && notebooks[1] > 0 && notebooks[2] > notebooks[1], 'Journal tablet columns are not arranged side by side');
  async function press(key, windowsVirtualKeyCode, modifiers = 0) {
    for (const type of ['rawKeyDown', 'keyUp'])
      await call('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode, modifiers });
  }
  await evaluate(`(async () => {
    shiguangFeatures.setMode('edit');
    await create();
    const editor = $('#editor');
    const clipboard = new DataTransfer();
    clipboard.setData('text/html', '<table><tbody><tr><td><strong>First cell</strong></td><td>Second cell</td></tr></tbody></table>');
    editor.focus();
    getSelection().collapse(editor, 0);
    editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: clipboard, bubbles: true, cancelable: true }));
    if (!editor.querySelector('table') || !editor.querySelector('[data-table-exit]')) throw Error('Pasted table missing trailing paragraph');
    const text = editor.querySelector('td strong').firstChild;
    getSelection().collapse(text, text.length);
  })()`);
  await press('Enter', 13);
  const cellBreak = await evaluate(`(() => {
    const anchor = getSelection().anchorNode;
    const cell = selectionElement(anchor)?.closest('td');
    return { stillInCell: Boolean(cell), hasBreak: Boolean($('#editor td').querySelector('p,div,br')), html: $('#editor td').innerHTML };
  })()`);
  assert(cellBreak.stillInCell && cellBreak.hasBreak, 'Enter did not break a line inside the cell: ' + JSON.stringify(cellBreak));
  await press('Enter', 13, 2);
  const exitPosition = await evaluate("selectionElement(getSelection().anchorNode)?.outerHTML");
  await call('Input.insertText', { text: 'Text after the table' });
  const tableExit = await evaluate("({ok: $('#editor').textContent.includes('Text after the table') && !$('#editor table').textContent.includes('Text after'), html: $('#editor').innerHTML})");
  assert(tableExit.ok, 'Ctrl+Enter did not move writing below the table: ' + JSON.stringify({ exitPosition, tableExit }));
  for (const [key, code] of [['Backspace', 8], ['Delete', 46]]) {
    await evaluate(`(() => {
      $('#editor').innerHTML = '<pre><code>keep this block</code></pre><pre><code>delete only this block</code></pre>';
      save({ target: $('#editor') });
      $('#editor').focus();
      getSelection().collapse($('#editor [data-code-exit]'), 0);
    })()`);
    await press(key, code);
    assert(await evaluate("$('#editor').querySelectorAll('pre').length === 1 && $('#editor pre').textContent === 'keep this block' && !current().source.includes('delete only this block')"), key + ' did not delete exactly the preceding code block');
    assert(await evaluate("$('#editor').focus(), document.execCommand('undo') && $('#editor').querySelectorAll('pre').length === 2"), key + ' removal could not be undone');
    assert(await evaluate("document.execCommand('redo') && $('#editor').querySelectorAll('pre').length === 1 && !current().source.includes('\\u200B')"), key + ' removal could not be redone');
  }
  console.log('Passed APK browser assets at ' + result.viewport + 'px: language switch, table editing, single-block deletion and undo, rest timer, Git, draft, PDF transfers, backups, AI, and tablet columns.');
} finally {
  socket?.close();
  browser.kill();
  server.close();
}

