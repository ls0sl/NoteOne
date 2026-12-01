# NoteOne

English · [简体中文](README.zh-CN.md)

NoteOne is a local-first journal and notebook app for Windows and Android. It brings together rich-text writing, notebook organization, document transfer, and optional Git sync.

![Notebook sidebar, timeline, and rich-text editor in NoteOne for Windows](docs/screenshots/windows-journal.png)

![Three-pane Git merge editor in the NoteOne Windows preview](docs/screenshots/git-merge.png)

## Features

- **Write and organize** — Create notebooks and groups. Add tags, favorites, images, tables, drafts, and syntax-highlighted code blocks.
- **Import and export** — Move entries between supported text and document formats, including Markdown, HTML, TXT, JSON, DOCX, PPTX, and PDF. Export a notebook to a ZIP or to a folder with one file per entry. JSON backups can be restored on another installation.
- **PDF transfers** — Import selectable PDF text and retain page images for scanned pages or pages with pictures. Windows can export entries directly to PDF. On Android, single-entry export uses the system print dialog. Batch PDF export on Android renders pages as images.
- **Git sync** — Use your own private GitHub repository and an SSH key. Git import pulls and merges locally. Git export merges and pushes. Windows and Android can share the same journal repository.
- **Reading comfort** — Choose a writing background texture and set a break timer. Wide Android screens use a three-column layout, and narrow screens use a single-column layout.
- **Optional AI chat** — Connect a compatible AI provider with your own API key and choose which entries or excerpts to attach.
- **Languages** — The interface defaults to the system language and can be switched between English and Simplified Chinese in **Appearance → Interface language**. The app is named NoteOne in both languages.

## Releases

| Platform | Artifact | Requirements |
| --- | --- | --- |
| Windows x86-64 preview | `NoteOne-1.6.0-preview.1-windows-x86_64.exe` | 64-bit Windows and Microsoft Edge WebView2 Runtime |
| Android 1.5.0 | `NoteOne-1.5.0-android.apk` | Android 8.0 (API 26) or newer |

Windows releases are portable executables. The Windows preview starts with a separate local profile. For migration testing, close the stable app, make a copy of its data directory, and use the preview's `--data-dir` argument to select that copy. On Android, install the APK or update an existing installation signed with the same key.

See [the Windows Git and recovery guide](docs/git-sync.md) for setup and the [engineering report](OPTIMIZATION_REPORT.md) for validation results.

[Entry history screenshot](docs/screenshots/git-history.png)

## Build from source

Run the following from the repository root in PowerShell on Windows.

```powershell
python -m pip install Pillow==13.0.0
python work/desktop/prepare.py
.\work\desktop\build.ps1 -OutputDirectory .\outputs
```

For Android, install a JDK, Android SDK Platform 35, and Android SDK Build Tools 35. Ensure `java`, `keytool`, and `python` are available on PATH.

```powershell
.\work\android\build.ps1 -SdkRoot "$env:LOCALAPPDATA\Android\Sdk" -OutputDirectory .\outputs
```

The Android script creates a local signing key on its first clean build. Keep the same key for future updates to your distribution. Signing keys and passwords are excluded from the source package.

## Project information

- [Architecture](docs/architecture.md)
- [Contributing](CONTRIBUTING.md) and [security reporting](SECURITY.md)
- [Changelog](CHANGELOG.md) and [bundled dependencies](docs/third-party.md)

The project owner is still choosing a license for the NoteOne source. Bundled dependencies retain their respective licenses.
