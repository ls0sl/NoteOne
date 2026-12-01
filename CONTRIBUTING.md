# Contributing to NoteOne

Build on Windows with the commands in [README.md](README.md). Use a separate profile directory and synthetic entries while developing. Describe user-visible changes in both Chinese and English when they introduce new controls.

For sync changes, run the local Git integration suite. Use a temporary bare remote and independent profiles. Include the entry contents, attachment references, and commit relationships in assertions. Keep destructive tests within those temporary repositories.

```powershell
.\tests\build-git-harness.ps1
python tests/test_git_sync.py
python tests/test_desktop_sync_ui.py
```

The Windows UI test exercises the preview executable and writes screenshots from generated diary entries. The Git suite can run separately from WebView2. Set `NOTEONE_TEST_GIT` to override the default Git for Windows executable path.

Document fixture sizes, the measured operation, and the test environment when reporting performance. Include the original data format and recovery steps with any migration change.
