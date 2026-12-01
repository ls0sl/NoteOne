using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;

sealed partial class GitSync
{
    static string EntryPath(string id) { return "shiguang/entries/" + Hash(id) + ".json"; }

    string HistoryHead(string w, Dictionary<string, object> config)
    {
        if (!File.Exists(Path.Combine(w, "HEAD"))) return "";
        string head = ResolveRef(w, config, LocalRef);
        return head.Length != 0 ? head : ResolveRef(w, config, "refs/remotes/origin/" + Branch(config));
    }

    public object EntryHistory(string id)
    {
        if (String.IsNullOrEmpty(id)) throw new IOException("缺少日记标识。");
        var config = Configuration();
        string w = Workspace(config), head = HistoryHead(w, config);
        var versions = new List<object>();
        if (head.Length != 0)
        {
            string output = Command(w, config, new[] { "log", "-n", "100", "--full-history", "--format=%H%x09%aI%x09%s", head, "--", EntryPath(id) }).Output;
            foreach (string line in output.Split(new[] { '\n' }, StringSplitOptions.RemoveEmptyEntries))
            {
                var row = line.TrimEnd('\r').Split(new[] { '\t' }, 3);
                if (row.Length == 3) versions.Add(new { commit = CheckedOid(row[0]), time = row[1], message = row[2] });
            }
        }
        return new { id, versions };
    }

    public object EntryVersion(string id, string commit)
    {
        if (String.IsNullOrEmpty(id)) throw new IOException("缺少日记标识。");
        CheckedOid(commit);
        var config = Configuration();
        string w = Workspace(config), head = HistoryHead(w, config);
        if (head.Length == 0 || CommonAncestor(w, config, head, commit) != commit)
            throw new IOException("该提交不在此日记库的历史中。");
        var entry = ReadEntryAt(w, config, commit, id);
        return new { id, commit, entry };
    }

    Dictionary<string, object> ReadEntryAt(string w, Dictionary<string, object> config, string commit, string id)
    {
        string path = EntryPath(id);
        var blob = ListJournal(w, config, commit, path);
        var item = ReadBlobs(w, config, blob).SingleOrDefault();
        if (item.Key == null) return null;
        var entry = json.Deserialize<Dictionary<string, object>>(item.Value);
        if (entry == null || Field(entry, "id") != id) throw new IOException("历史日记标识无效。");
        ValidateEntry(entry);
        return entry;
    }

    Stage FindHistory(string w, string token)
    {
        if (!Regex.IsMatch(token ?? "", @"\A[a-f0-9]{32}\z")) throw new IOException("同步记录标识无效。");
        var latest = ReadSession(w);
        if (latest != null && latest.Token == token) return latest;
        string file = Path.Combine(w, "noteone-history", token + ".json");
        if (!File.Exists(file)) throw new IOException("找不到同步记录。");
        return json.Deserialize<Stage>(File.ReadAllText(file, Encoding.UTF8));
    }

    public object SyncHistory()
    {
        var config = Configuration();
        string w = Workspace(config), path = Path.Combine(w, "noteone-history");
        var history = Directory.Exists(path)
            ? Directory.EnumerateFiles(path, "*.json").OrderByDescending(File.GetLastWriteTimeUtc).Take(29)
                .Select(file => json.Deserialize<Stage>(File.ReadAllText(file, Encoding.UTF8))).ToList()
            : new List<Stage>();
        var latest = ReadSession(w);
        if (latest != null) history.Add(latest);
        var sessions = history.OrderByDescending(s => s.Time, StringComparer.Ordinal).Select(session =>
        {
            var record = StageHeader(session);
            if (Undoable(session))
                record["changes"] = Changes(ReadJournal(w, config, session.OriginalBefore), ReadJournal(w, config, session.Candidate)).ToArray();
            return record;
        }).ToArray();
        return new { sessions };
    }

    static bool Undoable(Stage s) { return s.Phase == "completed" && !String.IsNullOrEmpty(s.Candidate) && s.Candidate != s.OriginalBefore; }
    bool SameEntry(Dictionary<string, object> old, Dictionary<string, object> latest)
    {
        if (old == null || latest == null || !(Get(old, "source") is string) || !(Get(latest, "source") is string)) return Same(old, latest);
        // The WebView can regenerate display HTML from an unchanged authoritative source.
        var left = new Dictionary<string, object>(old);
        var right = new Dictionary<string, object>(latest);
        left.Remove("html");
        right.Remove("html");
        return Same(left, right);
    }

    public object UndoPreview(string token, Dictionary<string, object> current = null)
    {
        var config = Configuration();
        string w = Workspace(config);
        var session = FindHistory(w, token);
        if (!Undoable(session)) throw new IOException("此同步没有可恢复的已应用改动。");
        var before = Records(ReadJournal(w, config, session.OriginalBefore), "entries");
        var after = Records(ReadJournal(w, config, session.Candidate), "entries");
        var present = current == null ? after : Records(NormalizeJournal(current), "entries");
        var changes = before.Keys.Union(after.Keys).OrderBy(id => id, StringComparer.Ordinal).Select(id =>
        {
            Dictionary<string, object> old, next, now;
            before.TryGetValue(id, out old); after.TryGetValue(id, out next); present.TryGetValue(id, out now);
            if (SameEntry(old, next)) return null;
            var entry = old ?? next;
            return new { id, title = Field(entry, "title"), book = Field(entry, "book"),
                type = next == null ? "added" : old == null ? "deleted" : "modified", blocked = !SameEntry(next, now) };
        }).Where(item => item != null).ToArray();
        return new { token, changes };
    }

    public object UndoSync(string token, IEnumerable<object> ids, Dictionary<string, object> state)
    {
        var config = Configuration();
        string w = Workspace(config);
        if (IsPending(ReadSession(w))) throw new IOException("请先处理正在进行的同步。");
        var session = FindHistory(w, token);
        if (!Undoable(session)) throw new IOException("此同步没有可恢复的已应用改动。");
        var current = NormalizeJournal(state);
        var before = Records(ReadJournal(w, config, session.OriginalBefore), "entries");
        var after = Records(ReadJournal(w, config, session.Candidate), "entries");
        var entries = Records(current, "entries");
        var tombs = Records(current, "tombstones");
        var restoredBooks = new HashSet<string>(StringComparer.Ordinal);
        string[] requested = ids.OfType<string>().Distinct(StringComparer.Ordinal).ToArray();
        if (requested.Length == 0) throw new IOException("请选择至少一篇日记。");
        foreach (string id in requested)
        {
            Dictionary<string, object> old, next, now;
            before.TryGetValue(id, out old); after.TryGetValue(id, out next); entries.TryGetValue(id, out now);
            if (SameEntry(old, next) || !SameEntry(next, now)) throw new IOException("同步后有新修改，请在预览中跳过已修改的日记。");
            if (old != null)
            {
                entries[id] = old;
                restoredBooks.Add(Field(old, "book"));
                tombs.Remove(id);
            }
            else
            {
                entries.Remove(id);
                tombs[id] = new Dictionary<string, object> { { "id", id }, { "deletedAt", DateTime.UtcNow.ToString("o") } };
            }
        }
        var recovered = new Dictionary<string, object>(current);
        recovered["entries"] = entries.Values.ToArray();
        recovered["tombstones"] = tombs.Values.ToArray();
        recovered["books"] = ArrayOf(current, "books").Cast<string>().Union(restoredBooks).ToArray();
        recovered["bookTombstones"] = ArrayOf(current, "bookTombstones").OfType<Dictionary<string, object>>()
            .Where(record => !restoredBooks.Contains(Field(record, "name"))).ToArray();
        return new { beforeState = current, state = NormalizeJournal(recovered) };
    }
}
