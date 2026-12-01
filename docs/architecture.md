# NoteOne architecture

## Components

```mermaid
flowchart LR
    UI["Shared JavaScript editor and timeline"] --> DB["IndexedDB journal"]
    UI --> Bridge["WebView2 JSON messages"]
    Bridge --> Host["C# WinForms host"]
    Host --> Backup["Local JSON backups and Git checkpoints"]
    Host --> Native["Git sync, merge and history"]
    Native --> Bare["Private local bare repository"]
    Bare <--> Remote["Configured GitHub SSH branch"]
    Host --> Files["File pickers, PDF and folder export"]
    Host --> AI["Configured AI endpoint"]
```

The Windows host serves embedded content from a fixed WebView origin. `work/desktop/prepare.py` stages the shared JavaScript and adds Windows-specific modules. `Program.cs` owns the native window and receives typed actions from the WebView. Native Git, AI requests, Day One extraction, PDF generation and folder export live in their own C# files. Android reuses the editor and has a separate Java host, bridge and Git transport.

## Local persistence and migration

The original version stores a complete journal value at `shiguang / data / journal` in IndexedDB. The preview initializes a second database with a manifest and records keyed by entry ID. The first load verifies the legacy journal, migrates in one transaction, reads the new store back and checks that the result matches. The original database remains available as the pre-migration backup. Changes saved in the preview are in the new database. To move newer changes back to the stable release, export and restore a JSON backup.

Editor changes update the affected record. Changes to order, notebooks, grouping or deletion update the manifest and entry records together. The save queue coalesces keystrokes and waits for a generation check and the transaction result. Manual save, normal close and synchronization can wait for a flush. Automatic daily backups and pre-sync or pre-recovery JSON checkpoints are independent copies.

The timeline renders a window of rows for large journals. The preview derives and caches excerpts and searchable text from each record on demand. Images remain embedded in the existing rich-text and backup representation. Visible thumbnails use lazy decoding and loading.

## Sync data model

The same existing `shiguang/` repository layout carries entries, notebook metadata, group metadata and tombstones. An entry filename is the SHA-256 hash of its stable ID. The preview writes touched JSON files with ordered properties and retains equivalent existing blobs. Files outside the managed paths remain Git objects and are never checked out by NoteOne.

The Windows native engine reads objects in batches and writes a candidate tree with a temporary index. It uses native Git branch analysis, `merge-tree` and `merge-file` for text resolution. `GitSyncJournal.cs` handles validation and repository serialization. `GitSyncMerge.cs` handles journal-level rules and conflict descriptions. `GitSyncStaged.cs` tracks the local checkpoint, fetched remote tip and candidate in private refs and records the current stage on disk. `GitSyncHistory.cs` reads commits and builds recovery previews. `git-workflow.js` renders the workflow and coordinates local persistence.

Only the synchronization projection enters the journal Git tree. Appearance settings, SSH credentials, AI configuration, and local-only drafts are outside that projection. The Android client understands the current entry files. Its legacy synchronization and conflict behavior requires its own upgrade and interoperability testing.
