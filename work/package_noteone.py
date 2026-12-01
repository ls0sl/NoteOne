"""Create a checkout-ready source ZIP from the release inputs."""

from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

root = Path(__file__).resolve().parent.parent
work = root / "work"
desktop = work / "desktop"
android = work / "android"

files = [root / name for name in (
    "README.md", "README.zh-CN.md", "description.txt", "CONTRIBUTING.md",
    "SECURITY.md", "CHANGELOG.md", "OPTIMIZATION_REPORT.md", ".gitignore",
) if (root / name).is_file()]
files.append(Path(__file__).resolve())
files.extend(desktop.glob("*.cs"))
files.extend(desktop.glob("*.js"))
files.extend(desktop.glob("*.css"))
files.extend(desktop / name for name in ("app.manifest", "prepare.py", "build.ps1", "shiguang.ico"))
files.extend(android / name for name in (
    "AndroidManifest.xml", "build.ps1", "package_apk.py", "mobile-bridge.js",
    "mobile-ui.js", "mobile-pdf.js", "mobile.css", "qa.mjs",
))
for directory in (
    work / "source" / "dist", desktop / "vendor", android / "java", android / "res",
    android / "vendor" / "web", android / "vendor" / "licenses",
):
    files.extend(path for path in directory.rglob("*") if path.is_file())
files.extend(android / "vendor" / (name + ".jar") for name in (
    "jgit", "jgit-ssh", "jsch", "javaewah", "slf4j", "bcprov",
))
files.extend(work / "webview2" / path for path in (
    "LICENSE.txt", "NOTICE.txt", "lib/net462/Microsoft.Web.WebView2.Core.dll",
    "lib/net462/Microsoft.Web.WebView2.WinForms.dll", "runtimes/win-x64/native/WebView2Loader.dll",
))
for directory in (root / ".github", root / "docs", root / "tests"):
    files.extend(
        path for path in directory.rglob("*")
        if path.is_file() and path.suffix.lower() in {".md", ".yaml", ".yml", ".py", ".ps1", ".js", ".mjs", ".cs", ".png"}
        and "__pycache__" not in path.parts
    )

release = root / "outputs" / "NoteOne-1.6.0-preview.1-source.zip"
release.parent.mkdir(exist_ok=True)
with ZipFile(release, "w", ZIP_DEFLATED) as archive:
    for file in sorted(set(files)):
        info = ZipInfo("NoteOne/" + file.relative_to(root).as_posix(), date_time=(2026, 12, 1, 0, 0, 0))
        info.compress_type = ZIP_DEFLATED
        info.external_attr = 0o100644 << 16
        archive.writestr(info, file.read_bytes())
print(release)
