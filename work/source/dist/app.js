const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const plain=s=>new DOMParser().parseFromString(s,'text/html').body.textContent||'';
const today=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`};
const uid=()=>crypto.randomUUID();
const imageSrc=s=>/^data:image\/(png|jpeg|webp|gif);base64,[a-z\d+/=\s]+$/i.test(s||'');
const noteTags = new Set('P DIV SPAN BR B STRONG I EM U S STRIKE DEL H1 H2 H3 H4 H5 H6 BLOCKQUOTE PRE CODE UL OL LI HR A TABLE THEAD TBODY TR TH TD MARK FONT SMALL BIG SUB SUP IMG FIGURE FIGCAPTION'.split(' '));
const noteStyles = ['color', 'background-color', 'font-size', 'font-family', 'font-weight', 'font-style', 'text-decoration', 'text-align', 'text-indent', 'line-height', 'white-space'];
const noteLineHeights = [0.6, 0.8, 1, 1.2, 1.5, 1.8, 2, 2.4];
const noteParagraphGaps = [0, 4, 6, 8, 16, 24, 32];
const validNoteLineHeight = value => Number.isFinite(value) && value > 0;
const validNoteParagraphGap = value => Number.isFinite(value) && value >= 0;

function noteSpacing(entry) {
  const { lineHeight, paragraphGap } = entry?.spacing || {};
  return {
    lineHeight: validNoteLineHeight(lineHeight) ? lineHeight : null,
    paragraphGap: validNoteParagraphGap(paragraphGap) ? paragraphGap : null,
  };
}
function validImageWidth(width) { return /^(?:[1-9][0-9]?|100)%$/.test(width); }
function clean(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script,style,iframe,object,embed,svg,math,form,input,button,textarea,link,meta,base').forEach(node => node.remove());
  for (const node of doc.body.querySelectorAll('*')) {
    if (!noteTags.has(node.tagName)) {
      node.replaceWith(...node.childNodes);
      continue;
    }
    const href = node.getAttribute('href');
    const src = node.getAttribute('src');
    const alt = node.getAttribute('alt') || '';
    const width = node.style.width;
    const codeLanguage = node.getAttribute('data-language') || (node.tagName === 'CODE' ? node.className.match(/(?:^|\s)language-([\w-]+)(?:\s|$)/i)?.[1] : '');
    const codeBackground = node.getAttribute('data-background');
    const highlightNote = node.getAttribute('data-highlight-note')?.trim();
    const listNumber = node.getAttribute(node.tagName === 'OL' ? 'start' : 'value');
    const legacyAlignment = node.getAttribute('align')?.trim().toLowerCase();
    const styles = noteStyles.map(prop => [prop, node.style.getPropertyValue(prop)]);
    const legacyFont = node.tagName === 'FONT' ? { color: node.getAttribute('color'), face: node.getAttribute('face'), size: node.getAttribute('size') } : null;
    for (const attr of [...node.attributes]) node.removeAttribute(attr.name);

    if (node.tagName === 'IMG') {
      if (!imageSrc(src)) {
        node.replaceWith(doc.createTextNode('[图片未嵌入，请用图片按钮添加本地原图]'));
        continue;
      }
      node.src = src;
      node.alt = alt;
      if (validImageWidth(width)) node.style.width = width;
    }
    if (node.tagName === 'A' && href && /^(https?:|mailto:)/i.test(href)) {
      node.setAttribute('href', href);
      node.setAttribute('rel', 'noopener noreferrer');
      node.setAttribute('target', '_blank');
    }
    if (legacyFont) {
      if (legacyFont.color) node.style.color = legacyFont.color;
      if (legacyFont.face) node.style.fontFamily = legacyFont.face;
      if (/^[+-]?[1-7]$/.test(legacyFont.size || '')) node.setAttribute('size', legacyFont.size);
    }
    if (['PRE', 'CODE'].includes(node.tagName) && /^(html|markup|xml|javascript|js|mjs|cjs|c|java|text)$/i.test(codeLanguage || '')) {
      node.dataset.language = codeLanguage.toLowerCase();
    }
    if (node.tagName === 'PRE' && /^#[0-9a-f]{6}$/i.test(codeBackground || '')) node.dataset.background = codeBackground;
    if (/^-?\d{1,10}$/.test(listNumber || '') && Math.abs(Number(listNumber)) <= 2147483647) {
      if (node.tagName === 'OL') node.setAttribute('start', listNumber);
      if (node.tagName === 'LI') node.setAttribute('value', listNumber);
    }
    if (['left', 'center', 'right', 'justify'].includes(legacyAlignment)) node.style.textAlign = legacyAlignment;
    for (const [prop, value] of styles) if (value) node.style.setProperty(prop, value);
    if (highlightNote && !node.closest('pre') && (node.tagName === 'MARK' || node.style.backgroundColor)) {
      node.dataset.highlightNote = highlightNote;
    }
  }
  return doc.body.innerHTML;
}
function inline(s){const code=[];s=esc(s).replace(/`([^`]+)`/g,(_,v)=>`\u0000${code.push('<code>'+v+'</code>')-1}\u0000`);return s.replace(/!\[([^\]]*)\]\((data:image\/(?:png|jpeg|webp|gif);base64,[a-z\d+/=]+)\)/gi,'<img alt="$1" src="$2">').replace(/!\[([^\]]*)\]\([^)]*\)/g,'[图片：$1，请添加本地原图]').replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,'<a href="$2">$1</a>').replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>').replace(/__(.+?)__/g,'<strong>$1</strong>').replace(/~~(.+?)~~/g,'<del>$1</del>').replace(/\*([^*]+)\*/g,'<em>$1</em>').replace(/\u0000(\d+)\u0000/g,(_,i)=>code[i])}
function markdown(src){let out='',p=[],list=null,code=null;const flush=()=>{if(p.length){out+='<p>'+p.map(inline).join('<br>')+'</p>';p=[]}if(list){out+=`</${list}>`;list=null}};const lines=src.replace(/\r/g,'').split('\n');for(let i=0;i<lines.length;i++){let l=lines[i],m;if(/^\s*```/.test(l)){flush();if(code===null)code=[];else{out+='<pre><code>'+esc(code.join('\n'))+'</code></pre>';code=null}continue}if(code!==null){code.push(l);continue}if(!l.trim()){flush();continue}if((m=l.match(/^(#{1,6})\s+(.+)$/))){flush();out+=`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`}else if(/^\s*([-*_])\1\1+\s*$/.test(l)){flush();out+='<hr>'}else if((m=l.match(/^>\s?(.*)$/))){flush();out+='<blockquote>'+inline(m[1])+'</blockquote>'}else if((m=l.match(/^\s*(?:([-+*])|\d+[.)])\s+(.+)$/))){if(p.length){out+='<p>'+p.map(inline).join('<br>')+'</p>';p=[]}const type=m[1]?'ul':'ol';if(type!==list){if(list)out+=`</${list}>`;out+=`<${type}>`;list=type}out+='<li>'+inline(m[2].replace(/^\[ \] /,'☐ ').replace(/^\[x\] /i,'☑ '))+'</li>'}else if(l.includes('|')&&i+1<lines.length&&/^\s*\|?\s*:?-{3,}/.test(lines[i+1])){flush();const cells=x=>x.trim().replace(/^\||\|$/g,'').split('|');out+='<table><thead><tr>'+cells(l).map(c=>'<th>'+inline(c.trim())+'</th>').join('')+'</tr></thead><tbody>';i++;while(i+1<lines.length&&lines[i+1].includes('|'))out+='<tr>'+cells(lines[++i]).map(c=>'<td>'+inline(c.trim())+'</td>').join('')+'</tr>';out+='</tbody></table>'}else{if(list){out+=`</${list}>`;list=null}p.push(l)}}flush();if(code!==null)out+='<pre>'+esc(code.join('\n'))+'</pre>';return clean(out)}
const seed={books:['日常生活','学习笔记','灵感碎片'],entries:[{id:'welcome',title:'在平凡的日子里，收集一点光',date:today(),book:'日常生活',mood:'☀ 心情不错',tags:'生活, 小确幸',star:true,html:'<p>有时候，值得记录的并不是什么大事。</p><p>是清晨穿过窗帘的阳光，是翻开一本书时的期待，也是忙碌了一天之后，终于可以安静下来的一刻。</p><h2>把今天，留给自己</h2><p>不必写得完美，也不必每一次都想清楚。记下一个念头、一段对话，或者一个让你微笑的瞬间，就已经很好。</p><blockquote>日子慢慢走过，文字替我们记得。</blockquote><p>点击工具栏的图片按钮，把今天的风景也放进日记。照片可以上传、粘贴或拖拽插入。</p>'},{id:'learn',title:'学习笔记，也可以井井有条',date:'2026-11-16',book:'学习笔记',mood:'✦ 充满期待',tags:'学习, 方法',star:false,html:'<h2>让记录成为思考的一部分</h2><p>先用一句话写下核心结论，再补充例子。</p><ul><li><strong>标题：</strong>划分知识层次</li><li><strong>引用：</strong>收集值得反复阅读的句子</li><li><strong>列表：</strong>拆解下一步行动</li></ul><p>选中文字后，可以使用上方工具栏更改格式。也可以通过左下角「导入笔记」，搬入 HTML 或 Markdown 文件。</p>'},{id:'idea',title:'留一点时间，做喜欢的事情',date:'2026-11-15',book:'灵感碎片',mood:'☁ 平平淡淡',tags:'灵感',star:false,html:'<p>一个还不成熟的想法，也值得被保存。</p><p>周末去散步，听一张完整的专辑，或者开始一个小小的项目。</p>'}]};
const englishSeed = {
  books: ['Daily life', 'Study notes', 'Ideas'],
  entries: [
    { ...seed.entries[0], title: 'A little light in an ordinary day', book: 'Daily life', tags: 'life', html: '<h2>Make room for today</h2><p>Save a thought, a conversation, or a small moment you want to remember. Use the toolbar to format text or add a photo.</p>' },
    { ...seed.entries[1], title: 'Make your study notes easy to revisit', book: 'Study notes', tags: 'study', html: '<h2>Keep the main idea first</h2><p>Write a short summary, then add examples, a table, or a code block.</p>' },
    { ...seed.entries[2], title: 'Leave a little time for ideas', book: 'Ideas', tags: 'ideas', html: '<p>Write down an idea while it is still fresh.</p>' },
  ],
};
let state=structuredClone(window.noteOneLanguage?.language === 'en' ? englishSeed : seed),selected,view='all',ascending=false,format='md',pending=[],savedRange=null,db,queue=Promise.resolve(),ready=false,revision=0,lastSaved=0,chosenImage=null,imageBusy=false;
function toast(t){$('#toast').textContent=t;$('#toast').classList.add('show');clearTimeout(toast.timer);toast.timer=setTimeout(()=>$('#toast').classList.remove('show'),3500)}
function validState(v){return v&&Array.isArray(v.books)&&v.books.length&&v.books.every(b=>typeof b==='string')&&Array.isArray(v.entries)&&v.entries.every(e=>e&&['id','title','html','date','book','tags','mood'].every(k=>typeof e[k]==='string')&&/^\d{4}-\d{2}-\d{2}$/.test(e.date))}
const journalStores = ['manifest', 'entries'];
const journalSchema = 2;
const saveDelay = 120, saveCeiling = 900;
let storageGeneration, committedEntries = new Map(), committedManifest;
let pendingWrite, activeWrite, saveTimer, retryAll = false;

function openJournalDatabase(name, createStores) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => createStores(request.result);
    request.onsuccess = () => {
      const connection = request.result;
      connection.onversionchange = () => connection.close();
      resolve(connection);
    };
    request.onblocked = () => reject(Error('数据库正在被其他窗口使用'));
    request.onerror = () => reject(request.error);
  });
}

async function readLegacyJournal() {
  const legacy = await openJournalDatabase('shiguang', connection => connection.createObjectStore('data'));
  try {
    const journal = await new Promise((resolve, reject) => {
      const request = legacy.transaction('data').objectStore('data').get('journal');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    if (journal !== undefined) return journal;
    const olderJournal = localStorage.getItem('shiguang-v1');
    return olderJournal === null ? undefined : JSON.parse(olderJournal);
  } finally {
    legacy.close();
  }
}

function readStoredJournal() {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(journalStores);
    const manifestStore = transaction.objectStore('manifest');
    const manifest = manifestStore.get('journal');
    const generation = manifestStore.get('generation');
    const entries = transaction.objectStore('entries').getAll();
    transaction.onabort = () => reject(transaction.error);
    transaction.oncomplete = () => {
      const record = manifest.result;
      if (record === undefined && generation.result === undefined && !entries.result.length) {
        resolve(null);
        return;
      }
      const entriesById = new Map(entries.result.map(entry => [entry.id, entry]));
      if (typeof generation.result !== 'string' || record?.schema !== journalSchema || !Array.isArray(record.order) ||
          entriesById.size !== record.order.length || new Set(record.order).size !== record.order.length ||
          record.order.some(id => !entriesById.has(id))) {
        reject(Error('本地记录索引与日记不一致'));
        return;
      }
      resolve({ journal: { ...record.values, entries: record.order.map(id => entriesById.get(id)) }, generation: generation.result });
    };
  });
}

// Snapshot JSON-like records while retaining immutable strings, including inline image data.
function copyRecord(value) {
  if (Array.isArray(value)) return value.map(copyRecord);
  if (value && typeof value === 'object') {
    if (Object.getPrototypeOf(value) !== Object.prototype) return structuredClone(value);
    return Object.fromEntries(Object.entries(value).map(([key, member]) => [key, copyRecord(member)]));
  }
  return value;
}

function sameRecord(left, right) {
  if (Object.is(left, right)) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object' ||
      Object.getPrototypeOf(left) !== Object.getPrototypeOf(right) ||
      ![Array.prototype, Object.prototype].includes(Object.getPrototypeOf(left))) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every(key => Object.hasOwn(right, key) && sameRecord(left[key], right[key]));
}

function verifyJournal(journal) {
  if (!validState(journal) || new Set(journal.entries.map(entry => entry.id)).size !== journal.entries.length)
    throw Error('本地记录格式异常或存在重复日记标识');
}

function rememberJournal(journal) {
  const { entries, ...values } = journal;
  committedManifest = { schema: journalSchema, order: entries.map(entry => entry.id), values: copyRecord(values) };
  committedEntries = new Map(entries.map(entry => [entry.id, copyRecord(entry)]));
}

async function writeJournal(useAll, changed) {
  const { entries, ...values } = state;
  const rows = useAll ? entries : [...changed.values()];
  const deletions = [];
  let manifest;
  if (useAll) {
    const order = entries.map(entry => entry.id);
    const ids = new Set(order);
    if (ids.size !== order.length) throw Error('日记标识重复');
    for (const id of committedEntries.keys()) if (!ids.has(id)) deletions.push(id);
    const candidate = { schema: journalSchema, order, values };
    if (!sameRecord(candidate, committedManifest)) manifest = copyRecord(candidate);
  }
  const updates = rows.filter(entry => !sameRecord(entry, committedEntries.get(entry.id))).map(copyRecord);
  if (!manifest && !updates.length && !deletions.length) return;
  const generation = uid();
  await new Promise((resolve, reject) => {
    const transaction = db.transaction(journalStores, 'readwrite', { durability: 'strict' });
    const manifestStore = transaction.objectStore('manifest');
    const entryStore = transaction.objectStore('entries');
    const expected = manifestStore.get('generation');
    let failure;
    expected.onsuccess = () => {
      if (expected.result !== storageGeneration) {
        failure = Error('本机数据已被另一个窗口修改，请备份后重新打开');
        transaction.abort();
        return;
      }
      try {
        if (manifest) manifestStore.put(manifest, 'journal');
        manifestStore.put(generation, 'generation');
        for (const id of deletions) entryStore.delete(id);
        for (const entry of updates) entryStore.put(entry);
      } catch (error) {
        failure = error;
        transaction.abort();
      }
    };
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(failure || transaction.error || Error('保存事务中断'));
  });
  storageGeneration = generation;
  if (manifest) committedManifest = manifest;
  for (const id of deletions) committedEntries.delete(id);
  for (const entry of updates) committedEntries.set(entry.id, entry);
}

function scheduleJournalWrite() {
  clearTimeout(saveTimer);
  const elapsed = performance.now() - pendingWrite.started;
  saveTimer = setTimeout(startJournalWrite, Math.max(0, Math.min(saveDelay, saveCeiling - elapsed)));
}

function startJournalWrite() {
  if (activeWrite || !pendingWrite) return;
  clearTimeout(saveTimer);
  const batch = pendingWrite;
  pendingWrite = null;
  const targetRevision = revision;
  activeWrite = writeJournal(retryAll || batch.all, batch.entries).then(() => {
    retryAll = false;
    lastSaved = targetRevision;
    if (lastSaved === revision) $('#saveState').textContent = '✓ 已保存到本机';
    return true;
  }, error => {
    retryAll = true;
    console.error('NoteOne local save failed', error);
    $('#saveState').textContent = '保存失败，请备份';
    toast(error.message || '本地保存失败，请导出全部备份，避免丢失');
    return false;
  }).then(ok => {
    activeWrite = null;
    batch.complete(ok);
    if (pendingWrite) scheduleJournalWrite();
    return ok;
  });
}

function persist(change) {
  if (!db || !window.shiguangStorageHealthy) return Promise.resolve(false);
  revision++;
  $('#saveState').textContent = '正在保存…';
  if (!pendingWrite) {
    pendingWrite = { all: false, entries: new Map(), started: performance.now() };
    const batch = pendingWrite;
    queue = new Promise(resolve => { batch.complete = resolve; });
  }
  if (change?.entry) pendingWrite.entries.set(change.entry.id, change.entry);
  else pendingWrite.all = true;
  scheduleJournalWrite();
  return queue;
}

async function flushJournal() {
  if (!ready || !db || !window.shiguangStorageHealthy || imageBusy) return false;
  let retried = false;
  while (pendingWrite || activeWrite || lastSaved < revision) {
    if (!pendingWrite && !activeWrite) {
      if (retried) return false;
      retried = true;
      persist();
    }
    startJournalWrite();
    await activeWrite;
  }
  return true;
}

window.noteOneStorage = { flush: flushJournal };
const current=()=>state.entries.find(e=>e.id===selected);
let listRenderFrame;
function queueNoteListRender() {
  if (listRenderFrame) return;
  listRenderFrame = requestAnimationFrame(() => { listRenderFrame = null; renderList(); });
}
function books(){for(const id of ['book','importBook'])$('#'+id).innerHTML=state.books.map(b=>`<option>${esc(b)}</option>`).join('');$('#books').innerHTML=state.books.map(b=>`<button data-book="${esc(b)}" class="${view===b?'active':''}"><span class="dot"></span>${esc(b)}</button>`).join('');$$('#books button').forEach(b=>b.onclick=()=>setView(b.dataset.book))}
function renderList(){const q=$('#search').value.toLowerCase();const list=state.entries.filter(e=>(view==='all'||view==='today'&&e.date===today()||view==='star'&&e.star||e.book===view)&&(!q||`${e.title} ${e.source||''} ${plain(e.html)} ${e.tags}`.toLowerCase().includes(q))).sort((a,b)=>(ascending?1:-1)*a.date.localeCompare(b.date));$('#total').textContent=state.entries.length;$('#summary').textContent=`${list.length} 篇记录 · 让每一天值得回望`;$('#entries').innerHTML=list.map(e=>`<button class="entry ${e.id===selected?'selected':''}" data-id="${esc(e.id)}"><div class="entry-date"><span>${esc(e.date.replaceAll('-',' / '))}</span><span>${e.star?'★':''}</span></div><h3>${esc(e.title||'无标题日记')}</h3><p>${esc(plain(e.html))||'还没有写下正文…'}</p><span class="badge">${esc(e.book)}</span>${e.html.includes('<img')?' <span class="badge">▧ 图片</span>':''}</button>`).join('')||'<div class="no-results">这里还没有记录<br><br>试着写一篇，或换一个搜索词。</div>';$$('.entry').forEach(b=>b.onclick=()=>{selected=b.dataset.id;load();document.body.classList.remove('mobile-list')})}
function setView(v){view=v;$('#viewTitle').toggleAttribute('data-user-content',state.books.includes(v));$('#viewTitle').textContent=({all:'全部记录',today:'今天',star:'星标收藏'})[v]||v;$$('nav button').forEach(b=>b.classList.toggle('active',b.dataset.view===v));books();if(current())$('#book').value=current().book;renderList()}
function count(){$('#wordCount').textContent=`${($('#editor').textContent||'').replace(/\s/g,'').length} 字 · ${$('#editor').querySelectorAll('img').length} 张图片`}
function load(){chosenImage=null;$('#imageTools').hidden=true;savedRange=null;const e=current();$('#document').hidden=!e;$('#empty').hidden=!!e;for(const id of ['star','delete','exportOpen'])$('#'+id).disabled=!e;if(e){$('#title').value=e.title;$('#date').value=e.date;$('#mood').value=e.mood;$('#book').value=e.book;$('#tags').value=e.tags;$('#editor').innerHTML=clean(e.html);$('#crumb').textContent=e.book;$('#star').textContent=e.star?'★':'☆';count()}renderList()}
function save(){const e=current();if(!e)return;Object.assign(e,{title:$('#title').value,date:$('#date').value||today(),mood:$('#mood').value,book:$('#book').value,tags:$('#tags').value,html:$('#editor').innerHTML});$('#crumb').textContent=e.book;count();queueNoteListRender();return persist({entry:e})}
function create(targetBook) {
  if (!ready) return;
  const explicitBook = typeof targetBook === 'string' && state.books.includes(targetBook);
  const notebookView = !['all', 'today', 'star'].includes(view) && state.books.includes(view);
  const book = explicitBook ? targetBook : notebookView ? view : state.books[0];
  const entry = { id: uid(), title: '', date: today(), mood: '☀ 心情不错', book, tags: '', html: '', source: '', mode: 'text', star: false };
  const groupId = window.shiguangNoteGroups?.groupForNewNote(book);
  if (groupId) entry.groupId = groupId;
  state.entries.unshift(entry);
  selected = entry.id;
  if (explicitBook || notebookView) $('#search').value = '';
  setView(explicitBook || notebookView ? book : 'all');
  persist();
  load();
  document.body.classList.remove('mobile-list');
  $('#title').focus();
}
$('#new').onclick=$('#emptyNew').onclick=create;$$('nav button').forEach(b=>b.onclick=()=>setView(b.dataset.view));$('#search').oninput=renderList;$('#sort').onclick=()=>{ascending=!ascending;$('#sort').textContent=ascending?'最早优先 ↑':'最新优先 ↓';renderList()};
for(const id of ['title','tags','editor'])$('#'+id).addEventListener('input',event=>save(event));for(const id of ['date','mood','book'])$('#'+id).addEventListener('change',event=>save(event));
$('#star').onclick=()=>{current().star=!current().star;persist();load()};$('#delete').onclick=()=>{if(!confirm('删除这篇记录及其中图片？此操作无法撤销。'))return;state.entries=state.entries.filter(e=>e.id!==selected);selected=state.entries[0]?.id;persist();load();toast('记录已删除')};
$('#addBook').onclick=()=>{const b=prompt('给新的日记本起个名字');if(!b?.trim())return;if(state.books.includes(b.trim()))return toast('已存在同名日记本');state.books.push(b.trim().slice(0,30));persist();books();if(current())$('#book').value=current().book};
document.addEventListener('selectionchange',()=>{const s=getSelection();if(s.rangeCount&&$('#editor').contains(s.anchorNode))savedRange=s.getRangeAt(0).cloneRange()});
function caret(){const ed=$('#editor');ed.focus();const s=getSelection();s.removeAllRanges();if(savedRange&&ed.contains(savedRange.commonAncestorContainer))s.addRange(savedRange);else{const r=document.createRange();r.selectNodeContents(ed);r.collapse(false);s.addRange(r)}}
function cmd(command,value){caret();document.execCommand(command,false,value);return save({target:$('#editor')})}
$$('[data-cmd]').forEach(b=>{b.onmousedown=e=>e.preventDefault();b.onclick=()=>cmd(b.dataset.cmd,b.dataset.value)});$('#block').onchange=e=>cmd('formatBlock',e.target.value);$('#color').oninput=e=>cmd('foreColor',e.target.value);$('#link').onclick=()=>{const u=prompt('输入链接地址（https://…）');if(!u)return;if(!/^https?:\/\//i.test(u))return toast('请输入 http:// 或 https:// 链接');cmd('createLink',u)};
function toData(file){return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.readAsDataURL(file)})}
async function prepareImage(file){if(!['image/jpeg','image/png','image/webp','image/gif'].includes(file.type))throw Error('支持 JPG、PNG、WebP 和 GIF 图片');if(file.size>20*1024*1024)throw Error('单张图片最大 20 MB');const src=await toData(file);const img=await new Promise((resolve,reject)=>{const i=new Image();i.onload=()=>resolve(i);i.onerror=()=>reject(Error('图片无法解码'));i.src=src});if(img.naturalWidth*img.naturalHeight>60000000)throw Error('图片像素过大，请先缩小');if(file.type==='image/gif')return src;const ratio=Math.min(1,2000/Math.max(img.naturalWidth,img.naturalHeight));const c=document.createElement('canvas');c.width=Math.max(1,Math.round(img.naturalWidth*ratio));c.height=Math.max(1,Math.round(img.naturalHeight*ratio));c.getContext('2d').drawImage(img,0,0,c.width,c.height);return c.toDataURL(file.type==='image/png'?'image/png':'image/jpeg',.86)}
async function addImages(files){if(imageBusy||!current())return;imageBusy=true;const id=selected,range=savedRange?.cloneRange();const items=[],errors=[];toast('正在处理图片…');for(const f of [...files]){try{const src=await prepareImage(f);items.push(`<p><img src="${src}" alt="${esc(f.name||'粘贴的图片')}" style="width:100%"></p><p><br></p>`)}catch(e){errors.push(`${f.name||'图片'}：${e.message}`)}}if(items.length){if(id===selected){savedRange=range;await cmd('insertHTML',items.join(''))}else{const e=state.entries.find(e=>e.id===id);if(e){e.source=(typeof e.source==='string'?e.source:e.html)+items.join('');e.html=clean(e.source);await persist();renderList()}else errors.push('原日记已删除，未插入图片')}}imageBusy=false;toast(errors.join('；')||`已插入 ${items.length} 张图片`)}
$('#imageInsert').onmousedown=e=>e.preventDefault();$('#imageInsert').onclick=()=>$('#imageFiles').click();$('#imageFiles').onchange=e=>{addImages(e.target.files);e.target.value=''};
$('#editor').addEventListener('paste',e=>{e.preventDefault();const files=[...e.clipboardData.files].filter(f=>f.type.startsWith('image/'));if(files.length){addImages(files);return}const h=e.clipboardData.getData('text/html');cmd('insertHTML',h?clean(h):esc(e.clipboardData.getData('text/plain')).replace(/\n/g,'<br>'))});
$('#editor').ondragover=e=>{e.preventDefault();e.dataTransfer.dropEffect='copy'};$('#editor').ondrop=e=>{e.preventDefault();const r=document.caretRangeFromPoint?.(e.clientX,e.clientY);if(r&&$('#editor').contains(r.startContainer))savedRange=r;addImages([...e.dataTransfer.files])};
$('#editor').onclick=e=>{chosenImage=e.target.tagName==='IMG'?e.target:null;$('#imageTools').hidden=!chosenImage;if(chosenImage)$('#imageWidth').value=chosenImage.style.width||'100%'};$('#imageWidth').onchange=e=>{if(chosenImage){chosenImage.style.width=e.target.value;save({target:$('#editor')})}};$('#imageRemove').onclick=()=>{if(chosenImage){chosenImage.remove();chosenImage=null;$('#imageTools').hidden=true;save({target:$('#editor')})}};$('#imageView').onclick=()=>{if(chosenImage){$('#fullImage').src=chosenImage.src;$('#imageDialog').showModal()}};
$('#focus').onclick=()=>{document.body.classList.toggle('focus');$('#focus').textContent=document.body.classList.contains('focus')?'⛶ 退出专注':'⛶ 专注书写'};$('#mobileMenu').onclick=()=>document.body.classList.toggle('mobile-list');document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key==='k'){e.preventDefault();document.body.classList.remove('focus');document.body.classList.add('mobile-list');$('#search').focus()}if(e.key==='Escape')document.body.classList.remove('focus')});
$('#importOpen').onclick=()=>{$('#importBook').value=state.books.includes(view)?view:state.books[0];$('#importDialog').showModal()};$$('[data-format]').forEach(b=>b.onclick=()=>{format=b.dataset.format;$$('[data-format]').forEach(t=>t.classList.toggle('active',t===b));$('#files').accept=format==='md'?'.md,.markdown':'.html,.htm';pending=[];$('#files').value='';$('#importPreview').textContent='选择文件后，这里会显示内容预览。';$('#importStatus').textContent='';$('#confirmImport').disabled=true});
async function readFiles(files){const chosenFormat=format,result=[],errors=[];$('#confirmImport').disabled=true;for(const f of files){if(!(chosenFormat==='md'?/\.(md|markdown)$/i:/\.(html|htm)$/i).test(f.name)){errors.push(f.name+'：格式不匹配');continue}if(f.size>50*1024*1024){errors.push(f.name+'：超过 50 MB');continue}try{const src=await f.text(),d=new DOMParser().parseFromString(src,'text/html');const title=(chosenFormat==='html'?d.querySelector('title,h1')?.textContent:src.match(/^#\s+(.+)$/m)?.[1])||f.name.replace(/\.[^.]+$/,'');result.push({title,html:chosenFormat==='md'?markdown(src):clean(src),source:chosenFormat==='html'?src:markdown(src),mode:'html',htmlView:'source',originalSource:src,originalFormat:chosenFormat,name:f.name})}catch{errors.push(f.name+'：无法读取')}}if(chosenFormat!==format)return;pending=result;$('#confirmImport').disabled=!result.length;$('#confirmImport').textContent=`导入 ${result.length||''} 篇笔记`;$('#importStatus').textContent=errors.join('；')||'支持常用排版和内嵌图片；外链图片需另行添加本地原图。';$('#importPreview').innerHTML=result.length?result.map(r=>`<h3>${esc(r.name)}</h3>${r.html}`).join('<hr>'):'没有可导入的文件。'}
$('#files').onchange=e=>readFiles(e.target.files);$('#drop').ondragover=e=>e.preventDefault();$('#drop').ondrop=e=>{e.preventDefault();readFiles(e.dataTransfer.files)};$('#confirmImport').onclick=async()=>{const added=pending.map(p=>({id:uid(),title:p.title,html:p.html,source:p.source,mode:p.mode,htmlView:p.htmlView,originalSource:p.originalSource,originalFormat:p.originalFormat,date:today(),book:$('#importBook').value,mood:'☁ 平平淡淡',tags:'导入',star:false}));if(!added.length)return;$('#confirmImport').disabled=true;state.entries.unshift(...added);selected=added[0].id;const ok=await persist();setView('all');load();$('#importDialog').close();toast(ok?`已导入 ${added.length} 篇笔记`:'已导入内存，但保存失败，请立即备份');pending=[];$('#files').value='';$('#importPreview').textContent='选择文件后，这里会显示内容预览。';document.body.classList.remove('mobile-list')};
function download(name,text,type){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([text],{type}));a.download=name.replace(/[<>:"/\\|?*]/g,'_');a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}
function toMd(html){const d=new DOMParser().parseFromString(html,'text/html');const walk=n=>{if(n.nodeType===3)return n.textContent;if(n.nodeType!==1)return '';const t=n.tagName,c=[...n.childNodes].map(walk).join('');if(/^H[1-6]$/.test(t))return '\n'+'#'.repeat(+t[1])+' '+c+'\n\n';if(['B','STRONG'].includes(t))return '**'+c+'**';if(['I','EM'].includes(t))return '*'+c+'*';if(['S','DEL','STRIKE'].includes(t))return '~~'+c+'~~';if(t==='BR')return '\n';if(t==='IMG')return '\n!['+(n.alt||'图片').replace(/[\[\]\n]/g,'')+']('+n.src+')\n';if(t==='PRE')return '\n```\n'+n.textContent+'\n```\n\n';if(t==='CODE')return '`'+c+'`';if(t==='BLOCKQUOTE')return '\n'+c.trim().split('\n').map(l=>'> '+l).join('\n')+'\n\n';if(t==='LI')return (n.parentElement.tagName==='OL'?([...n.parentElement.children].indexOf(n)+1)+'. ':'- ')+c.trim()+'\n';if(t==='A')return n.getAttribute('href')?'['+c+']('+n.getAttribute('href')+')':c;if(t==='HR')return '\n---\n';if(t==='TABLE')return '\n'+[...n.rows].map((r,i)=>'| '+[...r.cells].map(c=>c.textContent.replaceAll('|','\\|')).join(' | ')+' |'+(i===0?'\n| '+[...r.cells].map(()=> '---').join(' | ')+' |':'')).join('\n')+'\n\n';return c+(['P','DIV','UL','OL'].includes(t)?'\n\n':'')};return [...d.body.childNodes].map(walk).join('').replace(/\n{3,}/g,'\n\n').trim()}
$('#exportOpen').onclick = () => $('#exportDialog').showModal();
function exportedNoteHtml(e) {
  const { lineHeight, paragraphGap } = noteSpacing(e);
  const lineRule = lineHeight === null ? '' : 'article{line-height:' + lineHeight + '}';
  const paragraphRule = paragraphGap === null ? '' : 'article p{margin-block:0 ' + paragraphGap + 'px}';
  const baseStyles = 'body{max-width:800px;margin:40px auto;padding:20px;font:16px/1.9 sans-serif;color:#33483d}img{max-width:100%;height:auto}blockquote{border-left:3px solid #bccbb0;padding:15px}pre{white-space:pre-wrap;background:#f5f5f5;padding:15px}';
  const content = document.createElement('article');
  content.innerHTML = clean(e.html);
  for (const highlight of content.querySelectorAll('[data-highlight-note]')) highlight.title = highlight.dataset.highlightNote;
  if (typeof renderCodeBlocks === 'function') renderCodeBlocks(content);
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(e.title) + '</title><style>' + baseStyles + lineRule + paragraphRule + '</style><body><header data-shiguang-note><h1>' + esc(e.title || '无标题日记') + '</h1><p>' + esc(e.date + ' · ' + e.book + (e.tags ? ' · ' + e.tags : '')) + '</p></header>' + content.outerHTML + '</body></html>';
}
$('#exportHtml').onclick = () => {
  const e = current();
  download((e.title || '日记') + '.html', exportedNoteHtml(e), 'text/html;charset=utf-8');
  $('#exportDialog').close();
};
$('#exportMd').onclick=()=>{const e=current();download((e.title||'日记')+'.md','# '+e.title+'\n\n'+e.date+' · '+e.book+'\n\n'+toMd(e.html),'text/markdown;charset=utf-8');$('#exportDialog').close()};
$('#backup').onclick=()=>download('NoteOne备份-'+today()+'.json',JSON.stringify({version:1,...state}),'application/json');$('#restore').onclick=()=>$('#restoreFile').click();$('#restoreFile').onchange=async e=>{try{const file=e.target.files[0];if(!file)return;if(file.size>200*1024*1024)throw Error();const data=JSON.parse(await file.text());if(data.version!==1||!validState(data))throw Error();const restored=data.entries.map(e=>({...e,id:uid(),source:typeof e.source==='string'?e.source:e.html,mode:e.mode==='text'?'text':'html',html:clean(e.html),star:!!e.star}));state.books=[...new Set([...state.books,...data.books,...restored.map(e=>e.book)])];state.entries.push(...restored);window.shiguangNoteGroups?.restore(data);const ok=await persist();books();setView('all');load();toast(ok?`已合并恢复 ${restored.length} 篇记录（含图片）`:'恢复后保存失败，请重新导出备份')}catch{toast('无法读取备份，请选择有效的NoteOne JSON 备份文件（最大 200 MB）')}finally{e.target.value=''}};
window.addEventListener('beforeunload',e=>{if(lastSaved<revision||imageBusy){e.preventDefault();e.returnValue='仍有内容未保存'}});
async function init() {
  try {
    db = await openJournalDatabase('noteone-records', connection => {
      connection.createObjectStore('manifest');
      connection.createObjectStore('entries', { keyPath: 'id' });
    });
    let saved = await readStoredJournal();
    if (!saved) {
      const legacy = await readLegacyJournal();
      if (legacy !== undefined) {
        verifyJournal(legacy);
        state = legacy;
      }
      // Keep the original database intact as the pre-migration backup.
      await writeJournal(true, new Map());
      saved = await readStoredJournal();
      if (!saved || !sameRecord(saved.journal, state)) throw Error('本地记录迁移核验失败');
    }
    verifyJournal(saved.journal);
    state = saved.journal;
    storageGeneration = saved.generation;
    rememberJournal(state);
    window.shiguangStorageHealthy = true;
    ready = true;
    selected = state.entries[0]?.id;
    books();
    load();
    $('#saveState').textContent = '✓ 已保存到本机';
  } catch (error) {
    console.error('NoteOne local storage initialization failed', error);
    db?.close();
    db = undefined;
    window.shiguangStorageHealthy = false;
    ready = false;
    state = { books: state.books, entries: [] };
    selected = undefined;
    books();
    load();
    $('#saveState').textContent = '存储不可用，请备份';
    toast('本地数据库无法读取，请勿清理浏览器数据；可导出备份后再尝试');
  }
}
