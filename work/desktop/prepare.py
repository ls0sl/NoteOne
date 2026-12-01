from pathlib import Path
from PIL import Image, ImageDraw
import shutil, zipfile, subprocess, os, sys, tempfile

root = Path(__file__).parent
web_only = len(sys.argv) == 3 and sys.argv[1] == '--web-assets'
build = None if web_only else tempfile.TemporaryDirectory(prefix='payload-build-', dir=root)
payload = None if web_only else Path(build.name)
dist = Path(sys.argv[2]) if web_only else payload / 'dist'
dist.mkdir(parents=True, exist_ok=True)
for p in (root.parent / 'source' / 'dist').rglob('*'):
    if p.is_file() and p.name != 'modes.js':
        destination = dist / p.relative_to(root.parent / 'source' / 'dist')
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(p, destination)
html = dist / 'index.html'
text = html.read_text(encoding='utf-8')
mode_start = text.index('<section class="mode-panel">')
text = text[:mode_start] + text[text.index('<div class="toolbar"', mode_start):]
source_start = text.index('<textarea id="sourceEditor"')
text = text[:source_start] + text[text.index('<article id="editor"', source_start):]
text = text.replace('</div>\n<input id="imageFiles"', '<button type="button" id="codeBlockOpen">代码块</button></div>\n<input id="imageFiles"', 1)
assert 'id="codeBlockOpen"' in text
text = text.replace('<script src="modes.js"></script>', '<script src="code-blocks.js"></script><script src="visual-editor.js"></script>')
text = text.replace('</body>', '<script src="marked.umd.js"></script><script src="desktop.js"></script><script src="features.js"></script><script src="appearance.js"></script><script src="context-actions.js"></script><script src="ai-chat.js"></script></body>')
text = text.replace('</head>', '<link rel="stylesheet" href="features.css"><link rel="stylesheet" href="appearance.css"><link rel="stylesheet" href="context-actions.css"><link rel="stylesheet" href="visual-editor.css"><link rel="stylesheet" href="ai-chat.css"></head>')
text = text.replace('</head>', '<link rel="stylesheet" href="editor-windows.css"><link rel="stylesheet" href="organizer-windows.css"><link rel="stylesheet" href="transfer-windows.css"><link rel="stylesheet" href="workspace-windows.css"></head>')
text = text.replace('</body>', '<script src="font-library.js"></script><script src="highlight-notes.js"></script><script src="drafts.js"></script><script src="note-groups.js"></script><script src="transfer-formats.js"></script><script src="transfer-windows.js"></script><script src="editor-windows.js"></script><script src="workspace-windows.js"></script></body>')
if not web_only:
    text = text.replace('</head>', '<link rel="stylesheet" href="git-workflow.css"></head>')
    text = text.replace('</body>', '<script src="git-workflow.js"></script></body>')
    for name in ('git-workflow.js', 'git-workflow.css'):
        shutil.copy2(root / name, dist / name)
text = text.replace('<meta charset="UTF-8">', '<meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data: blob:; connect-src \'none\'; object-src \'none\'; frame-src \'none\'; base-uri \'none\'; form-action \'none\'">')
text = text.replace("connect-src 'none'", "connect-src 'self'; worker-src 'self'")
html.write_text(text, encoding='utf-8')
shutil.copy2(root / 'desktop.js', dist / 'desktop.js')
for name in ['features.js', 'features.css', 'appearance.js', 'appearance.css', 'context-actions.js', 'context-actions.css', 'visual-editor.js', 'visual-editor.css', 'code-blocks.js', 'ai-chat.js', 'ai-chat.css', 'note-groups.js', 'organizer-windows.css', 'transfer-windows.js', 'transfer-formats.js', 'transfer-windows.css', 'workspace-windows.js', 'workspace-windows.css', 'editor-windows.js', 'editor-windows.css', 'font-library.js', 'highlight-notes.js', 'drafts.js']:
    shutil.copy2(root / name, dist / name)
shutil.copytree(root / 'vendor' / 'transfer', dist / 'transfer-vendor', dirs_exist_ok=True)
vendor = root / 'vendor'
for name in ('marked.umd.js', 'marked-LICENSE.md'):
    if not (vendor / name).is_file():
        raise FileNotFoundError(f'Missing vendored build input: {vendor / name}')
shutil.copy2(vendor / 'marked.umd.js', dist / 'marked.umd.js')
shutil.copy2(vendor / 'marked-LICENSE.md', dist / 'marked-LICENSE.md')
app = dist / 'app.js'
text = app.read_text(encoding='utf-8')
text = text.replace("if(id===selected){savedRange=range;", "if(id===selected&&document.body.dataset.writing!=='read'){savedRange=range;")
text = text.replace("e.source=(typeof e.source==='string'?e.source:e.html)+items.join('');e.html=clean(e.source);await persist();renderList()", "appendPictures(e, items.join(''));await persist();if(id===selected)load();else renderList()")
text = text.replace("ready=true;selected=state.entries[0]?.id;books();load();if(!saved)", "window.shiguangStorageHealthy=true;ready=true;selected=state.entries[0]?.id;books();load();if(!saved)")
text = text.replace("catch(e){ready=true;selected=state.entries[0]?.id", "catch(e){window.shiguangStorageHealthy=false;ready=true;selected=state.entries[0]?.id")
app.write_text(text, encoding='utf-8')
if web_only:
    sys.exit(0)
compiler = Path(os.environ['WINDIR']) / 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
subprocess.run([str(compiler), '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001', '/reference:System.Security.dll', '/out:' + str(payload / 'ShiguangSsh.exe'), str(root / 'SshProxy.cs'), str(root / 'SshAskPass.cs')], check=True)
sdk = root.parent / 'webview2'
for name in ['Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll']:
    shutil.copy2(sdk / 'lib' / 'net462' / name, payload / name)
shutil.copy2(sdk / 'runtimes' / 'win-x64' / 'native' / 'WebView2Loader.dll', payload / 'WebView2Loader.dll')
shutil.copy2(sdk / 'LICENSE.txt', payload / 'WebView2-LICENSE.txt')
with zipfile.ZipFile(root / 'payload.zip', 'w', zipfile.ZIP_DEFLATED) as archive:
    for p in sorted(payload.rglob('*')):
        if p.is_file() and p.name not in {'modes.js', 'plain-notes.js'}:
            info = zipfile.ZipInfo(p.relative_to(payload).as_posix(), date_time=(2026, 12, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            archive.writestr(info, p.read_bytes())
build.cleanup()
im = Image.new('RGBA', (256,256))
d = ImageDraw.Draw(im)
d.rounded_rectangle((10,10,246,246), radius=54, fill='#42b9ef')
d.ellipse((145,43,194,92),fill='#dfc58b')
d.rounded_rectangle((52,64,154,194),radius=12,fill='#fcfaf2')
d.rounded_rectangle((66,64,169,194),radius=12,fill='#f1f3e9')
d.line((78,67,78,190),fill='#b1c4af',width=4)
for y,x in [(104,145),(128,147),(152,131)]:
    d.rounded_rectangle((94,y,x,y+5),radius=2,fill='#819b86')
im.save(root / 'shiguang.ico',sizes=[(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])
print('Payload and icon prepared')
