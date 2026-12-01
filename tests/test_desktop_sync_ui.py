"""Drive the Windows WebView2 preview and capture real merge/history screenshots."""

import json
import shutil
import subprocess

from test_git_sync import ROOT, GitSyncTests, journal, note


def launch():
    fixture = GitSyncTests()
    try:
        fixture.setUp()
        original = journal(note("example", "起始版本。阅读并记录想法。", "读书笔记", rich=True))
        fixture.seed(original)
        remote = journal(note("example", "设备 B 的修改。尝试把关键概念整理到一段。", "读书笔记", rich=True))
        fixture.complete(fixture.a, fixture.start(fixture.a, remote))
        local = journal(note("example", "桌面端补充。先记录读完这一章后的三个问题。", "读书笔记", rich=True))
        script = fixture.root / "exercise-ui.js"
        source = (ROOT / "tests/desktop-sync-ui.js").read_text(encoding="utf-8")
        script.write_text("window.noteOneUiFixture = " + json.dumps(local) + ";\n" + source, encoding="utf-8")
        binary = ROOT / "outputs/NoteOne-1.6.0-preview.1-windows-x86_64.exe"
        try:
            subprocess.run([str(binary), "--test-mode", "--test-hidden", "--data-dir", str(fixture.b),
                            "--qa-script", str(script)], timeout=180, check=True)
            result = json.loads((fixture.b / "qa-result.json").read_text(encoding="utf-8"))
            if not result["ok"]:
                raise AssertionError(result["error"])
            checkpoints = fixture.b / "Backups/GitCheckpoints"
            if len(list(checkpoints.glob("*.json"))) < 2:
                raise AssertionError("Expected independent checkpoints before sync and history recovery")
            screenshots = ROOT / "docs/screenshots"
            screenshots.mkdir(parents=True, exist_ok=True)
            for name in ("git-merge.png", "git-history.png"):
                shutil.copy2(fixture.b / name, screenshots / name)
            print(json.dumps(result))
        except (FileNotFoundError, subprocess.TimeoutExpired):
            for name in ("qa-host-error.txt", "qa-host-log.txt"):
                log = fixture.b / name
                if log.exists():
                    print(log.read_text(encoding="utf-8"))
            raise
    finally:
        fixture.doCleanups()


if __name__ == "__main__":
    launch()
