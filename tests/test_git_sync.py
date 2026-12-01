"""End-to-end tests for the native sync engine using generated notes and bare local Git remotes."""

import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]
GIT = Path(os.environ.get("NOTEONE_TEST_GIT", "C:/Program Files/Git/cmd/git.exe"))
HARNESS = Path(os.environ.get("NOTEONE_TEST_HARNESS", ROOT / "outputs/GitSyncHarness.exe"))
STAMP = "2026-12-01T00:00:00.000Z"
IMAGE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jLsQAAAAASUVORK5CYII="
BRANCH = "journals"
TIP = "refs/heads/" + BRANCH


def run(command, *, cwd=None, data=None, expect_error=False):
    result = subprocess.run(command, cwd=cwd, input=data, text=True,
                            encoding="utf-8", capture_output=True, timeout=120)
    if expect_error:
        if result.returncode == 0:
            raise AssertionError(f"Unexpected success: {result.stdout}")
        return result.stderr
    if result.returncode:
        raise AssertionError(f"Command failed ({result.returncode}): {command[-1]}\n{result.stderr}")
    return result.stdout.strip()


def note(identity, text, title="Same title", *, picture=False, rich=False):
    if rich:
        source = "<p>" + text + "</p>" + (f'<p><img src="{IMAGE}"></p>' if picture else "")
    else:
        source = text
    html = source if rich else '<div style="white-space:pre-wrap">' + source.replace("\n", "<br>") + "</div>"
    return {"id": identity, "title": title, "date": "2026-12-01", "mood": "",
            "book": "Fixture", "tags": "release, test", "mode": "html" if rich else "text",
            "source": source, "html": html, "modifiedAt": STAMP}


def journal(*entries, deleted=()):
    return {"version": 1, "books": ["Fixture"], "entries": list(entries),
            "tombstones": [{"id": identity, "deletedAt": STAMP} for identity in deleted],
            "bookTombstones": [], "noteGroups": []}


class GitSyncTests(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory(prefix="NoteOne Git Test ")
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        self.remote = self.root / "remote.git"
        self.git("init", "--bare", "--initial-branch=" + BRANCH, self.remote)
        self.a, self.b = (self.root / f"device-{name}" for name in ("a", "b"))
        for profile in (self.a, self.b):
            self.call(profile, "configure", {"remote": str(self.remote), "branch": BRANCH})

    def git(self, *args, cwd=None, expect_error=False):
        return run([str(GIT), *map(str, args)], cwd=cwd, expect_error=expect_error)

    def call(self, profile, operation, payload=None, *, expect_error=False):
        result = run([str(HARNESS), str(profile), str(GIT), operation],
                     data=json.dumps(payload or {}, ensure_ascii=False), expect_error=expect_error)
        return result if expect_error else json.loads(result)

    def start(self, profile, state, *, upload=True, manual=False):
        result = self.call(profile, "start", {"state": state, "upload": upload, "manual": manual})
        self.assertIn("token", result)
        return result

    def go(self, profile, operation, stage, **payload):
        return self.call(profile, operation, {"token": stage["token"], **payload})

    def complete(self, profile, stage):
        self.assertEqual(stage["phase"], "apply", stage.get("error", stage["phase"]))
        done = self.go(profile, "apply", stage)
        self.assertEqual(done["phase"], "completed", done.get("error", done["phase"]))
        return stage["state"]

    def seed(self, state):
        first = self.start(self.a, state)
        self.complete(self.a, first)
        # A newly paired client has its own checkpoint before remote data is read.
        pairing = self.start(self.b, journal(), upload=False)
        self.assertEqual(pairing["phase"], "confirm", pairing)
        self.complete(self.b, self.go(self.b, "continue", pairing))
        return first

    def tip(self):
        return self.git("--git-dir", self.remote, "rev-parse", "--verify", TIP)

    def entries(self, result):
        return {entry["id"]: entry for entry in result["entries"]}

    def test_independent_notes_same_title_and_manual_review(self):
        self.seed(journal(note("seed", "body")))
        before = self.tip()
        a = self.start(self.a, journal(note("seed", "body"), note("left", "左侧 🧪")))
        self.assertEqual(self.tip(), before)
        self.complete(self.a, a)
        review = self.start(self.b, journal(note("seed", "body"), note("right", "remote")), manual=True)
        self.assertEqual(review["phase"], "confirm")
        self.assertEqual({(x["side"], x["id"]) for x in review["changes"]}, {("local", "right"), ("remote", "left")})
        merged = self.go(self.b, "continue", review)
        self.assertEqual(set(self.entries(self.complete(self.b, merged))), {"seed", "left", "right"})
        self.assertEqual(self.entries(merged["state"])["left"]["source"], "左侧 🧪")
        self.assertEqual(len(self.git("--git-dir", self.remote, "show", "-s", "--format=%P", self.tip()).split()), 2)

    def test_distinct_text_and_entry_edits(self):
        self.seed(journal(note("shared", "one\nmiddle\nthree\n"), note("a", "a"), note("b", "b")))
        self.complete(self.a, self.start(self.a, journal(note("shared", "changed A\nmiddle\nthree\n"), note("a", "aa"), note("b", "b"))))
        result = self.start(self.b, journal(note("shared", "one\nmiddle\nchanged B\n"), note("a", "a"), note("b", "bb")))
        final = self.entries(self.complete(self.b, result))
        self.assertEqual(final["shared"]["source"], "changed A\nmiddle\nchanged B\n")
        self.assertEqual((final["a"]["source"], final["b"]["source"]), ("aa", "bb"))

    def test_conflict_both_and_history_keeps_attachment(self):
        self.seed(journal(note("x", "original", picture=True, rich=True)))
        self.complete(self.a, self.start(self.a, journal(note("x", "remote edited", picture=True, rich=True))))
        state = journal(note("x", "local edited", rich=True))
        result = self.start(self.b, state)
        self.assertEqual(result["phase"], "conflict")
        self.assertEqual(result["conflicts"][0]["type"], "modify/modify")
        self.assertIn(IMAGE, result["conflicts"][0]["base"]["html"])
        self.assertEqual(self.call(self.b, "status")["token"], result["token"])
        resolved = self.go(self.b, "resolve", result, choices=[{"id": "x", "choice": "both"}])
        final = self.entries(self.complete(self.b, resolved))
        clone = next(record for identity, record in final.items() if identity != "x")
        self.assertEqual(clone["conflictOf"], "x")
        self.assertIn(IMAGE, clone["html"])
        self.assertEqual(clone["tags"], "release, test")
        versions = self.call(self.b, "entry-history", {"id": "x"})["versions"]
        self.assertGreaterEqual(len(versions), 2)
        older = self.call(self.b, "entry-version", {"id": "x", "commit": versions[-1]["commit"]})
        self.assertIn(IMAGE, older["entry"]["html"])

    def test_delete_unedited_entry_and_undo(self):
        original = note("x", "deleted 🧪", picture=True, rich=True)
        self.seed(journal(original))
        self.complete(self.a, self.start(self.a, journal(deleted=["x"])))
        result = self.start(self.b, journal(original))
        applied = self.complete(self.b, result)
        self.assertEqual(result["relation"], "behind")
        self.assertFalse(applied["entries"])
        self.assertEqual(applied["tombstones"][0]["id"], "x")
        preview = self.go(self.b, "undo-preview", result, state=applied)
        self.assertEqual(preview["changes"][0]["type"], "added")
        changed = self.go(self.b, "undo", result, ids=["x"], state=applied)
        self.assertIn(IMAGE, changed["state"]["entries"][0]["html"])
        self.assertEqual(self.tip(), result["commit"])
        restored = self.start(self.b, changed["state"])
        self.complete(self.b, restored)
        self.assertNotEqual(self.tip(), result["commit"])
        self.assertEqual(self.git("--git-dir", self.remote, "merge-base", result["commit"], self.tip()), result["commit"])

    def test_delete_vs_modify_cancel_then_choose_remote(self):
        base = note("x", "original")
        self.seed(journal(base))
        self.complete(self.a, self.start(self.a, journal(note("x", "edited remotely"))))
        remote = self.tip()
        state = journal(deleted=["x"])
        conflict = self.start(self.b, state)
        self.assertEqual(conflict["conflicts"][0]["type"], "delete/modify")
        self.assertEqual(self.go(self.b, "cancel", conflict)["phase"], "aborted")
        self.assertEqual(self.tip(), remote)
        again = self.start(self.b, state)
        result = self.go(self.b, "resolve", again, choices=[{"id": "x", "choice": "remote"}])
        self.assertEqual(self.entries(self.complete(self.b, result))["x"]["source"], "edited remotely")
        undo = self.go(self.b, "undo-preview", result, state=journal(note("x", "after syncing")))
        self.assertTrue(undo["changes"][0]["blocked"])
        self.call(self.b, "undo", {"token": result["token"], "ids": ["x"], "state": journal(note("x", "after syncing"))}, expect_error=True)

    def test_plain_conflict_chunks_and_manual_result(self):
        self.seed(journal(note("x", "first\ncenter\nlast\n")))
        self.complete(self.a, self.start(self.a, journal(note("x", "first\nA\nlast\n"))))
        conflict = self.start(self.b, journal(note("x", "first\nB\nlast\n")))
        self.assertEqual(conflict["phase"], "conflict")
        chunk = next(c for c in conflict["conflicts"][0]["chunks"] if c["kind"] == "conflict")
        self.assertEqual((chunk["local"], chunk["remote"]), ("B\n", "A\n"))
        edited = note("x", "first\nB\nA\nlast\n")
        stage = self.go(self.b, "resolve", conflict, choices=[{"id": "x", "choice": "edit", "value": edited}])
        self.assertEqual(self.entries(self.complete(self.b, stage))["x"]["source"], edited["source"])

    def test_stale_push_requires_fetch_and_new_candidate(self):
        base = note("seed", "body")
        self.seed(journal(base))
        stale = self.start(self.a, journal(base, note("left", "left")))
        newer = self.start(self.b, journal(base, note("right", "right")))
        self.complete(self.b, newer)
        failed = self.go(self.a, "apply", stale)
        self.assertEqual(failed["phase"], "pushFailed", failed)
        self.assertEqual(self.call(self.a, "status")["phase"], "pushFailed")
        self.assertEqual(self.tip(), newer["commit"])
        retry = self.go(self.a, "retry", failed)
        self.assertEqual(set(self.entries(self.complete(self.a, retry))), {"seed", "left", "right"})

    def test_invalid_remote_json_never_applies(self):
        state = journal(note("x", "original"))
        self.seed(state)
        external = self.root / "external"
        self.git("clone", "--branch", BRANCH, self.remote, external)
        target = external / "shiguang" / "entries" / (hashlib.sha256(b"x").hexdigest() + ".json")
        target.write_text('{"id": ', encoding="utf-8")
        self.git("add", "--", target, cwd=external)
        self.git("-c", "user.name=Fixture", "-c", "user.email=fixture@local.invalid", "commit", "-m", "Invalid fixture", cwd=external)
        self.git("push", cwd=external)
        bad_tip = self.tip()
        failure = self.start(self.b, state)
        self.assertEqual(failure["phase"], "snapshot")
        self.assertTrue(failure["error"])
        self.assertEqual(self.go(self.b, "cancel", failure)["phase"], "aborted")
        self.assertEqual(self.tip(), bad_tip)

    def test_legacy_layout_and_unmanaged_file(self):
        external = self.root / "external"
        self.git("clone", "--branch", BRANCH, self.remote, external, expect_error=True)
        self.git("init", "--initial-branch=" + BRANCH, external)
        folder = external / "shiguang/entries"
        folder.mkdir(parents=True)
        entry = note("pre-preview", "旧记录", picture=True, rich=True)
        filename = hashlib.sha256(b"pre-preview").hexdigest() + ".json"
        (folder / filename).write_text(json.dumps(entry, ensure_ascii=False), encoding="utf-8")
        (folder.parent / "books.json").write_text('["Fixture"]', encoding="utf-8")
        (external / "readme.txt").write_text("Unmanaged fixture", encoding="utf-8")
        self.git("add", "--", "shiguang", "readme.txt", cwd=external)
        self.git("-c", "user.name=Legacy", "-c", "user.email=legacy@local.invalid", "commit", "-m", "Legacy journal", cwd=external)
        self.git("push", self.remote, "HEAD:" + TIP, cwd=external)
        compare = self.start(self.a, journal(note("new", "new")), manual=True)
        self.assertEqual(compare["relation"], "unrelated")
        merged = self.go(self.a, "continue", compare)
        entries = self.entries(self.complete(self.a, merged))
        self.assertEqual(entries["pre-preview"]["source"], entry["source"])
        self.assertEqual(self.git("--git-dir", self.remote, "show", self.tip() + ":readme.txt"), "Unmanaged fixture")

    def test_unavailable_remote_can_resume_saved_snapshot(self):
        self.seed(journal(note("x", "initial")))
        inaccessible = self.root / "unavailable-remote.git"
        self.remote.rename(inaccessible)
        self.remote.mkdir()
        try:
            staged = self.start(self.a, journal(note("x", "edited while offline")))
            self.assertEqual(staged["phase"], "snapshot")
            self.assertTrue(staged["error"])
            self.assertEqual(self.call(self.a, "status")["before"], staged["before"])
        finally:
            self.remote.rmdir()
            inaccessible.rename(self.remote)
        result = self.go(self.a, "retry", staged)
        self.assertEqual(self.entries(self.complete(self.a, result))["x"]["source"], "edited while offline")

    def test_simple_rich_text_paragraphs_auto_merge(self):
        def paragraph_note(first, last):
            return note("paragraphs", first + "</p><p>Middle</p><p>" + last, rich=True)
        self.seed(journal(paragraph_note("Original", "Conclusion")))
        self.complete(self.a, self.start(self.a, journal(paragraph_note("A starts", "Conclusion"))))
        result = self.start(self.b, journal(paragraph_note("Original", "B ends")))
        self.assertEqual(self.entries(self.complete(self.b, result))["paragraphs"]["source"],
                         "<p>A starts</p><p>Middle</p><p>B ends</p>")


if __name__ == "__main__":
    unittest.main(verbosity=2)
