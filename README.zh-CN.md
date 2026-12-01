# NoteOne

简体中文 · [English](README.md)

NoteOne 是面向 Windows 和安卓的本地优先日记与笔记应用。日记可在本机编辑和查阅，也可以通过自己的 GitHub 私有仓库在设备间同步。

![NoteOne Windows 预览版的日记本、时间列表和富文本编辑器](docs/screenshots/windows-journal.png)

![NoteOne Windows 预览版的三栏 Git 冲突编辑器](docs/screenshots/git-merge.png)

## 功能

- 日记本、分组、搜索和星标。正文支持富文本、截图、表格、批注、草稿和代码块。
- 支持 Day One 的 JSON 导出迁移。常用文档格式包括 Markdown、HTML、JSON、TXT、Word、PowerPoint 和 PDF。整本日记可按篇打包成 ZIP 或导出到文件夹。
- PDF 导入可提取文字，并保留扫描页或带图页面的图像。Windows 可直接导出 PDF。安卓单篇可通过系统打印生成 PDF，安卓批量 PDF 的页面以图像保存。
- 可选 Git SSH 同步和自定义 AI 服务。AI 服务收到的笔记正文由发送前选中的内容决定。
- 界面可在「配色 → 界面语言」切换中英文。两种语言下软件都叫 NoteOne。

## 安装和试用

- Windows x86-64 预览版为便携 EXE，需要 Microsoft Edge WebView2 Runtime。Git 同步需要 Git for Windows。
- 预览版默认使用独立的 `NoteOnePreview` 本地数据目录。试验旧数据迁移前，可关闭旧版并复制 `%LOCALAPPDATA%\ShiguangDesktop`，再通过 `--data-dir` 指向测试副本。
- 安卓 1.5.0 需要 Android 8.0 或更新版本。本次升级的验证范围以 Windows 为主。

## 构建和文档

在 Windows PowerShell 中运行以下命令构建预览版。

```powershell
python -m pip install Pillow==13.0.0
python work/desktop/prepare.py
.\work\desktop\build.ps1 -OutputDirectory .\outputs
```

构建安卓版本的说明见[英文 README](README.md#build-from-source)。也可查看 [Git 同步和恢复](docs/git-sync.md)、[工程架构](docs/architecture.md)和[优化报告](OPTIMIZATION_REPORT.md)。

[单篇历史版本截图](docs/screenshots/git-history.png)

NoteOne 项目许可证由所有者决定。第三方依赖沿用各自的许可证。
