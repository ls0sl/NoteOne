using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;

// Native Git is responsible for history and textual merging. The application verifies
// its journal records before publishing a candidate and never checks out remote files.
sealed partial class GitSync
{
    const string LocalRef = "refs/noteone/local";
    const string TrackingRef = "refs/noteone/remote";
    const string IntegratedRef = "refs/noteone/integrated";
    const long BlobLimit = 95L * 1024 * 1024;
    const long JournalLimit = 300L * 1024 * 1024;
    static readonly string[] JournalKeys = { "books", "bookTombstones", "entries", "tombstones", "noteGroups" };
    static readonly Dictionary<string, string> MetadataFiles = new Dictionary<string, string> {
        { "books", "shiguang/books.json" }, { "bookTombstones", "shiguang/book-tombstones.json" }, { "noteGroups", "shiguang/note-groups.json" }
    };
    static readonly Regex RecordPath = new Regex(@"\A(?:shiguang/(entries|tombstones)/)([a-f0-9]{64})\.json\z", RegexOptions.CultureInvariant);
    static readonly Regex ObjectId = new Regex(@"\A(?:[a-f0-9]{40}|[a-f0-9]{64})\z", RegexOptions.CultureInvariant);

    sealed class Stage
    {
        public string Token { get; set; }
        public string Time { get; set; }
        public string Phase { get; set; }
        public string Before { get; set; }
        public string OriginalBefore { get; set; }
        public string Remote { get; set; }
        public string Base { get; set; }
        public string Tree { get; set; }
        public string Candidate { get; set; }
        public string Error { get; set; }
        public string Relation { get; set; }
        public bool Upload { get; set; }
        public bool Manual { get; set; }
        public bool Initial { get; set; }
    }

    sealed class JournalBlob
    {
        public string Path, Oid;
        public int Size;
    }

    static string SessionPath(string workspace) { return Path.Combine(workspace, "noteone-stage.json"); }
    static string SnapshotRef(string token) { return "refs/noteone/checkpoints/" + token; }
    static string CandidateRef(string token) { return "refs/noteone/candidates/" + token; }
    Stage ReadSession(string workspace)
    {
        return File.Exists(SessionPath(workspace)) ? json.Deserialize<Stage>(File.ReadAllText(SessionPath(workspace), Encoding.UTF8)) : null;
    }
    static bool IsPending(Stage s) { return s != null && s.Phase != "completed" && s.Phase != "aborted"; }
    void SaveStage(string workspace, Stage s, string phase, string error = null)
    {
        s.Phase = phase;
        s.Error = error;
        Write(SessionPath(workspace), json.Serialize(s));
    }
    Stage RequireStage(string workspace, string token)
    {
        var session = ReadSession(workspace);
        if (session == null || session.Token != token) throw new IOException("此同步会话已结束，请刷新同步状态。");
        return session;
    }
    string ResolveRef(string w, Dictionary<string, object> c, string reference)
    {
        var r = Command(w, c, new[] { "rev-parse", "--verify", reference }, fail: false);
        return r.Code == 0 ? CheckedOid(r.Output.Trim()) : "";
    }
    static string CheckedOid(string oid)
    {
        if (!ObjectId.IsMatch(oid ?? "")) throw new IOException("无效的 Git 对象标识。");
        return oid;
    }
    string CommonAncestor(string w, Dictionary<string, object> c, string left, string right)
    {
        var r = Command(w, c, new[] { "merge-base", left, right }, fail: false);
        if (r.Code == 1) return "";
        if (r.Code != 0) throw new IOException("无法读取本地与远程的共同提交。\n" + r.Error.Trim());
        return CheckedOid(r.Output.Trim());
    }
    string FetchTip(string w, Dictionary<string, object> c)
    {
        // Fetch itself verifies SSH and reads the branch. A second network call is
        // unnecessary except when the server declares this branch does not exist.
        string target = "refs/heads/" + Branch(c);
        var result = Command(w, c, new[] { "fetch", "--no-tags", "origin", "+" + target + ":" + TrackingRef }, fail: false);
        if (result.Code == 0) return ResolveRef(w, c, TrackingRef);
        if (result.Error.Contains("couldn't find remote ref " + target)) return "";
        throw new IOException((RemoteError(result.Error, Endpoint(c), passphraseEnvelope != null) ?? "无法获取远程日记。") + "\n" + result.Error.Trim());
    }

    public object StartStaged(Dictionary<string, object> local, bool upload = true, bool manual = false)
    {
        var c = Configuration();
        Validate(c);
        string w = Workspace(c);
        var existing = ReadSession(w);
        if (IsPending(existing)) return Describe(w, c, existing);
        Prepare(w, c);
        if (existing != null)
        {
            string directory = Path.Combine(w, "noteone-history");
            Directory.CreateDirectory(directory);
            Write(Path.Combine(directory, existing.Token + ".json"), json.Serialize(existing));
        }
        var s = new Stage { Token = Guid.NewGuid().ToString("N"), Time = DateTime.UtcNow.ToString("o"), Upload = upload, Manual = manual };
        local = NormalizeJournal(local);
        string prior = ResolveRef(w, c, LocalRef);
        s.Initial = ResolveRef(w, c, IntegratedRef).Length == 0;
        string parent = prior;
        if (prior.Length == 0)
        {
            // A legacy acknowledged baseline may exactly match the historic fetched
            // tip. That proves ancestry without making a network call before snapshotting.
            string legacy = ResolveRef(w, c, "refs/remotes/origin/" + Branch(c));
            var legacyBase = LegacyBaseline(w);
            if (legacy.Length != 0 && legacyBase != null)
            {
                var acknowledged = NormalizeJournal(legacyBase);
                if (Fingerprint(acknowledged) == Fingerprint(ReadJournal(w, c, legacy))) parent = legacy;
            }
        }
        string parentTree = parent.Length == 0 ? "" : ResolveRef(w, c, parent + "^{tree}");
        string tree = StoreJournalTree(w, c, parentTree, local);
        s.Before = tree == parentTree ? parent : Commit(w, c, tree, new[] { parent }, "Save local NoteOne snapshot");
        s.OriginalBefore = s.Before;
        Command(w, c, new[] { "update-ref", SnapshotRef(s.Token), s.Before });
        UpdateLocalRef(w, c, s.Before, prior);
        SaveStage(w, s, "snapshot");
        return RunPlan(w, c, s);
    }

    Dictionary<string, object> LegacyBaseline(string w)
    {
        string file = Path.Combine(w, "sync-base.json");
        return File.Exists(file) ? json.Deserialize<Dictionary<string, object>>(File.ReadAllText(file, Encoding.UTF8)) : null;
    }
    void UpdateLocalRef(string w, Dictionary<string, object> c, string value, string expected)
    {
        Command(w, c, new[] { "update-ref", LocalRef, value, expected.Length == 0 ? new string('0', value.Length) : expected });
    }
    string Commit(string w, Dictionary<string, object> c, string tree, IEnumerable<string> parents, string message)
    {
        var args = new List<string> { "commit-tree", tree };
        foreach (string parent in parents.Where(x => !String.IsNullOrEmpty(x)).Distinct()) { args.Add("-p"); args.Add(parent); }
        args.Add("-m");
        args.Add(message);
        return CheckedOid(Command(w, c, args.ToArray()).Output.Trim());
    }

    object FetchAndPlan(string w, Dictionary<string, object> c, Stage s)
    {
        s.Remote = FetchTip(w, c);
        if (s.Remote.Length == 0 && !s.Upload) throw new IOException("远程分支尚不存在，没有日记可以导入。");
        s.Base = s.Remote.Length == 0 ? "" : CommonAncestor(w, c, s.Before, s.Remote);
        bool changedHistory = s.Remote.Length != 0 && s.Base.Length == 0 && !s.Initial;
        s.Relation = s.Remote.Length == 0 ? "missing" :
            s.Before == s.Remote ? "equal" : s.Base == s.Remote ? "ahead" : s.Base == s.Before ? "behind" :
            s.Base.Length != 0 ? "diverged" : "unrelated";
        if (changedHistory) throw new IOException("远程分支与本地历史没有共同提交。请核对仓库及分支。两边数据已保留。");
        if (s.Manual || s.Relation == "unrelated")
        {
            SaveStage(w, s, "confirm");
            return Describe(w, c, s);
        }
        return BuildCandidate(w, c, s, null);
    }

    object RunPlan(string w, Dictionary<string, object> c, Stage s)
    {
        try { return FetchAndPlan(w, c, s); }
        catch (IOException error)
        {
            SaveStage(w, s, "snapshot", error.Message);
            return Describe(w, c, s);
        }
    }

    public object StageStatus()
    {
        var c = Configuration();
        string w = Workspace(c);
        return Describe(w, c, ReadSession(w));
    }
    public bool HasPendingStage()
    {
        var config = Configuration();
        return IsPending(ReadSession(Workspace(config)));
    }
    public object ContinueStage(string token)
    {
        var c = Configuration();
        string w = Workspace(c);
        var s = RequireStage(w, token);
        if (s.Phase != "confirm") return Describe(w, c, s);
        return BuildCandidate(w, c, s, null);
    }
    public object ResolveStage(string token, IEnumerable<object> choices)
    {
        var c = Configuration();
        string w = Workspace(c);
        var s = RequireStage(w, token);
        if (s.Phase != "conflict") return Describe(w, c, s);
        var byId = new Dictionary<string, Dictionary<string, object>>(StringComparer.Ordinal);
        foreach (var item in choices)
        {
            var entry = item as Dictionary<string, object>;
            string id = entry == null ? "" : Field(entry, "id");
            if (id.Length == 0 || byId.ContainsKey(id)) throw new IOException("冲突处理记录无效。");
            byId.Add(id, entry);
        }
        return BuildCandidate(w, c, s, byId);
    }
    public object CancelStage(string token)
    {
        var c = Configuration();
        string w = Workspace(c);
        var s = RequireStage(w, token);
        if (s.Phase == "apply" && ResolveRef(w, c, LocalRef) != s.Before ||
            s.Phase != "confirm" && s.Phase != "conflict" && s.Phase != "snapshot" && s.Phase != "apply")
            throw new IOException("本地 Git 合并已经提交，请从同步记录中恢复。");
        SaveStage(w, s, "aborted");
        return Describe(w, c, s);
    }

    object BuildCandidate(string w, Dictionary<string, object> c, Stage s, Dictionary<string, Dictionary<string, object>> resolutions)
    {
        string current = ResolveRef(w, c, LocalRef);
        if (current != s.Before) throw new IOException("本地 Git 提交在同步期间发生变化，请取消后重试。");
        var mine = ReadJournal(w, c, s.Before);
        var theirs = s.Remote.Length == 0 ? Empty() : ReadJournal(w, c, s.Remote);
        if (!s.Upload && !JournalKeys.Any(k => ArrayOf(theirs, k).Any()))
            throw new IOException("远程分支还没有可导入的 NoteOne 日记。");

        string commit = s.Before;
        if (s.Relation == "behind") commit = s.Remote;
        if (s.Relation == "diverged" || s.Relation == "unrelated")
        {
            var args = new List<string> { "merge-tree", "--write-tree", "--name-only", "--no-messages", "-z" };
            if (s.Relation == "unrelated") args.Add("--allow-unrelated-histories");
            args.Add(s.Before);
            args.Add(s.Remote);
            var native = Command(w, c, args.ToArray(), fail: false);
            if (native.Code != 0 && native.Code != 1)
                throw new IOException("Git 无法生成三方合并结果。请安装支持 merge-tree --write-tree 的 Git（2.38 或更新版本）。\n" + native.Error.Trim());
            string[] fields = native.Output.Split(new[] { '\0' }, StringSplitOptions.RemoveEmptyEntries);
            if (fields.Length == 0) throw new IOException("Git 没有返回合并树。");
            s.Tree = CheckedOid(fields[0].Trim());
            if (fields.Skip(1).Any(path => !ManagedPath(path)))
                throw new IOException("日记目录以外的 Git 文件存在冲突。请在外部仓库处理这些文件后重新同步。");

            var basis = s.Base.Length == 0 ? LegacyBaseline(w) ?? Empty() : ReadJournal(w, c, s.Base);
            var conflicts = new List<object>();
            var merged = MergeJournals(w, c, s, NormalizeJournal(basis), mine, theirs, resolutions, conflicts);
            if (conflicts.Count != 0 && resolutions == null)
            {
                SaveStage(w, s, "conflict");
                return Describe(w, c, s, conflicts);
            }
            var validated = NormalizeJournal(merged);
            string tree = StoreJournalTree(w, c, s.Tree, validated);
            // Storing validated records above replaces every conflicted journal
            // blob, while Git's own tree controls unmanaged paths.
            ReadJournal(w, c, tree);
            commit = resolutions == null && (s.Relation == "unrelated" || Same(mine, theirs)) && tree == ResolveRef(w, c, s.Remote + "^{tree}")
                ? s.Remote
                : Commit(w, c, tree, new[] { s.Before, s.Remote }, "Merge NoteOne journals");
        }
        s.Candidate = commit;
        Command(w, c, new[] { "update-ref", CandidateRef(s.Token), commit });
        SaveStage(w, s, "apply");
        return Describe(w, c, s);
    }

    public object ApplyStage(string token)
    {
        var c = Configuration();
        string w = Workspace(c);
        var s = RequireStage(w, token);
        if (s.Phase != "apply") return Describe(w, c, s);
        string local = ResolveRef(w, c, LocalRef);
        if (local != s.Candidate)
        {
            if (local != s.Before) throw new IOException("本机日记已保存，但外部操作改变了 Git 提交。请核对同步记录。");
            UpdateLocalRef(w, c, s.Candidate, s.Before);
        }
        Command(w, c, new[] { "update-ref", IntegratedRef, s.Candidate });
        if (!s.Upload)
        {
            SaveStage(w, s, "completed");
            return Describe(w, c, s);
        }
        SaveStage(w, s, "pushing");
        return Publish(w, c, s);
    }

    object Publish(string w, Dictionary<string, object> c, Stage s)
    {
        try
        {
            string target = "refs/heads/" + Branch(c);
            var result = Command(w, c, new[] { "push", "origin", s.Candidate + ":" + target }, fail: false);
            if (result.Code != 0)
                throw new IOException((RemoteError(result.Error, Endpoint(c), passphraseEnvelope != null) ?? "远程保存未完成。本机日记和 Git 提交已保存，可以重试。") + "\n" + result.Error.Trim());
        }
        catch (IOException error)
        {
            SaveStage(w, s, "pushFailed", error.Message);
            return Describe(w, c, s);
        }
        SaveStage(w, s, "completed");
        return Describe(w, c, s);
    }

    public object RetryStage(string token)
    {
        var c = Configuration();
        string w = Workspace(c);
        var s = RequireStage(w, token);
        if (s.Phase == "snapshot") return RunPlan(w, c, s);
        if (s.Phase != "pushing" && s.Phase != "pushFailed") return Describe(w, c, s);
        if (ResolveRef(w, c, LocalRef) != s.Candidate) throw new IOException("外部操作改变了本地 Git 提交，暂停重试。");
        string fetched;
        try { fetched = FetchTip(w, c); }
        catch (IOException error)
        {
            SaveStage(w, s, "pushFailed", error.Message);
            return Describe(w, c, s);
        }
        if (fetched == s.Candidate)
        {
            SaveStage(w, s, "completed");
            return Describe(w, c, s);
        }
        if (fetched.Length == 0 || CommonAncestor(w, c, s.Candidate, fetched) == fetched)
        {
            SaveStage(w, s, "pushing");
            return Publish(w, c, s);
        }
        s.Before = s.Candidate;
        s.Initial = false;
        SaveStage(w, s, "snapshot");
        return RunPlan(w, c, s);
    }

    object Describe(string w, Dictionary<string, object> c, Stage s, List<object> conflicts = null)
    {
        if (s == null) return new { phase = "idle" };
        var reply = StageHeader(s);
        reply["branch"] = Branch(c);
        reply["status"] = s.Relation;
        reply["log"] = commandLog.ToArray();
        if (s.Phase == "apply")
        {
            reply["state"] = ReadJournal(w, c, s.Candidate);
            reply["beforeState"] = ReadJournal(w, c, s.Before);
        }
        if (s.Phase == "confirm" || s.Phase == "conflict")
        {
            var mine = ReadJournal(w, c, s.Before);
            var theirs = String.IsNullOrEmpty(s.Remote) ? Empty() : ReadJournal(w, c, s.Remote);
            var basis = NormalizeJournal(String.IsNullOrEmpty(s.Base) ? LegacyBaseline(w) ?? Empty() : ReadJournal(w, c, s.Base));
            reply["changes"] = Changes(basis, mine, "local").Concat(Changes(basis, theirs, "remote")).ToArray();
            if (s.Phase == "conflict")
            {
                if (conflicts == null)
                {
                    conflicts = new List<object>();
                    MergeJournals(w, c, s, basis, mine, theirs, null, conflicts);
                }
                reply["conflicts"] = conflicts;
            }
        }
        if ((s.Phase == "apply" || s.Phase == "completed") && s.OriginalBefore != s.Candidate)
            reply["changes"] = Changes(ReadJournal(w, c, s.OriginalBefore), ReadJournal(w, c, s.Candidate)).ToArray();
        return reply;
    }
    static Dictionary<string, object> StageHeader(Stage s)
    {
        return new Dictionary<string, object> {
            { "phase", s.Phase }, { "token", s.Token }, { "time", s.Time }, { "before", s.OriginalBefore },
            { "remote", s.Remote }, { "commit", s.Candidate }, { "error", s.Error }, { "relation", s.Relation }, { "mode", s.Upload ? "export" : "import" }
        };
    }
}
