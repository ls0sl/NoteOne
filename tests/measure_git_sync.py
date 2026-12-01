"""Measure preview Git steps with generated journals and a local bare remote."""

import json
from subprocess import TimeoutExpired
from time import perf_counter

from test_git_sync import ROOT, GitSyncTests, journal, note


def measure(count, pictures):
    fixture = GitSyncTests()
    try:
        fixture.setUp()
        sample = journal(*(note(str(i), f"Sample note {i} 日记", picture=i < pictures, rich=True) for i in range(count)))
        started = perf_counter()
        first = fixture.start(fixture.a, sample)
        snapshot_seconds = perf_counter() - started
        started = perf_counter()
        fixture.complete(fixture.a, first)
        push_seconds = perf_counter() - started
        started = perf_counter()
        pair = fixture.start(fixture.b, journal(), upload=False)
        merged = fixture.go(fixture.b, "continue", pair)
        copy = fixture.complete(fixture.b, merged)
        pull_seconds = perf_counter() - started
        if len(copy["entries"]) != count:
            raise AssertionError("Imported journal count differs")
        return {"notes": count, "withPictures": pictures, "snapshotAndPlanSec": round(snapshot_seconds, 2),
                "applyAndPushSec": round(push_seconds, 2), "pairAndPullSec": round(pull_seconds, 2)}
    finally:
        fixture.doCleanups()


if __name__ == "__main__":
    results = []
    output = ROOT / "outputs/NoteOne-git-measurements.json"
    for size, photos in [(100, 0), (1000, 20), (10000, 100)]:
        try:
            result = measure(size, photos)
        except TimeoutExpired as error:
            results.append({"notes": size, "withPictures": photos, "status": "timeout", "seconds": error.timeout})
            output.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")
            raise
        results.append(result)
        print(json.dumps(result), flush=True)
        output.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")
