using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;

sealed partial class GitSync
{
    bool Same(object a, object b) { return Fingerprint(a) == Fingerprint(b); }

    bool ChooseUnchanged(object basis, object local, object remote, out object result)
    {
        if (Same(local, remote) || Same(remote, basis)) { result = local; return true; }
        if (Same(local, basis)) { result = remote; return true; }
        result = null;
        return false;
    }

    static object Get(Dictionary<string, object> record, string field)
    {
        object value;
        return record != null && record.TryGetValue(field, out value) ? value : null;
    }

    static string Display(Dictionary<string, object> record, string field) { return Get(record, field) as string ?? ""; }

    sealed class TextChunk
    {
        public string kind { get; set; }
        public string text { get; set; }
        public string local { get; set; }
        public string remote { get; set; }
    }

    bool TryMergeText(string w, Dictionary<string, object> config, string basis, string local, string remote,
        out string text, out TextChunk[] chunks)
    {
        text = null; chunks = null;
        if (new[] { basis, local, remote }.Any(value => value.IndexOf('\0') >= 0 || value.Length > 1024 * 1024)) return false;
        string prefix = Path.Combine(w, "merge-" + Guid.NewGuid().ToString("N"));
        string[] paths = { prefix + "-local", prefix + "-base", prefix + "-remote" };
        try
        {
            File.WriteAllText(paths[0], local, new UTF8Encoding(false));
            File.WriteAllText(paths[1], basis, new UTF8Encoding(false));
            File.WriteAllText(paths[2], remote, new UTF8Encoding(false));
            string label = Guid.NewGuid().ToString("N");
            var args = new[] { "merge-file", "--stdout", "--diff3", "--marker-size=32",
                "-L", "local-" + label, "-L", "base-" + label, "-L", "remote-" + label };
            var result = Command(w, config, args.Concat(paths).ToArray(), fail: false);
            if (result.Code == 0) { text = result.Output; return true; }
            if (result.Code < 1 || result.Code > 127 || result.Error.Length != 0) return false;
            var pattern = "^" + new string('<', 32) + " local-" + label + @"\r?\n([\s\S]*?)^" +
                Regex.Escape(new string('|', 32)) + " base-" + label + @"\r?\n[\s\S]*?^" +
                new string('=', 32) + @"\r?\n([\s\S]*?)^" + new string('>', 32) + " remote-" + label + @"(?:\r?\n|$)";
            var parts = new List<TextChunk>();
            int offset = 0;
            foreach (Match match in Regex.Matches(result.Output, pattern, RegexOptions.Multiline))
            {
                if (offset < match.Index) parts.Add(new TextChunk { kind = "text", text = result.Output.Substring(offset, match.Index - offset) });
                parts.Add(new TextChunk { kind = "conflict", local = match.Groups[1].Value, remote = match.Groups[2].Value });
                offset = match.Index + match.Length;
            }
            if (offset == 0) return false;
            if (offset < result.Output.Length) parts.Add(new TextChunk { kind = "text", text = result.Output.Substring(offset) });
            chunks = parts.ToArray();
            return false;
        }
        finally { foreach (string path in paths) if (File.Exists(path)) File.Delete(path); }
    }

    static string PlainHtml(string source)
    {
        return "<div style=\"white-space:pre-wrap\">" + System.Net.WebUtility.HtmlEncode(source).Replace("\r\n", "\n").Replace("\r", "\n").Replace("\n", "<br>") + "</div>";
    }

    static string ParagraphLines(string source)
    {
        // Only complete, simple paragraphs can be moved as independent units.
        var blocks = Regex.Matches(source, @"<p>(?:[^<>\r\n]|<br\s*/?>)*</p>");
        if (blocks.Cast<Match>().Sum(block => block.Length) != source.Length) return null;
        return String.Concat(blocks.Cast<Match>().Select(block => block.Value + "\n"));
    }

    bool TryMergeEntry(string w, Dictionary<string, object> c, Dictionary<string, object> basis,
        Dictionary<string, object> local, Dictionary<string, object> remote, out Dictionary<string, object> result, out TextChunk[] chunks)
    {
        chunks = null; result = null;
        if (basis == null || local == null || remote == null) return false;
        var combined = new Dictionary<string, object>();
        bool plainText = new[] { basis, local, remote }.All(entry => Display(entry, "mode") == "text" && Get(entry, "source") is string);
        bool needsBodyMerge = false, otherConflict = false;
        foreach (string field in basis.Keys.Union(local.Keys).Union(remote.Keys))
        {
            object value;
            if (!ChooseUnchanged(Get(basis, field), Get(local, field), Get(remote, field), out value))
            {
                if (field == "modifiedAt") value = String.CompareOrdinal(Display(local, field), Display(remote, field)) >= 0 ? Get(local, field) : Get(remote, field);
                else if (field == "source" || field == "html") needsBodyMerge = true;
                else otherConflict = true;
            }
            if (value != null || local.ContainsKey(field) && remote.ContainsKey(field)) combined[field] = value;
        }
        if (otherConflict) return false;
        if (needsBodyMerge)
        {
            var versions = new[] { basis, local, remote };
            if (versions.Any(entry => ArrayOf(entry, "plainAttachments").Any())) return false;
            string[] text = versions.Select(entry => Display(entry, "source")).ToArray();
            if (!plainText)
            {
                if (versions.Any(entry => Display(entry, "mode") != "html" || Get(entry, "source") == null)) return false;
                text = text.Select(ParagraphLines).ToArray();
                if (text.Any(source => source == null)) return false;
            }
            string merged;
            if (!TryMergeText(w, c, text[0], text[1], text[2], out merged, out chunks))
                return false;
            combined["source"] = plainText ? merged : merged.Replace("\n", "");
            combined["html"] = plainText ? PlainHtml(merged) : combined["source"];
        }
        result = combined;
        return true;
    }

    bool SelectConflict(List<object> conflicts, Dictionary<string, Dictionary<string, object>> resolutions,
        string id, string type, string title, string book, object basis, object local, object remote, TextChunk[] chunks, out object selected, out bool keepBoth)
    {
        selected = null; keepBoth = false;
        if (resolutions == null)
        {
            conflicts.Add(new { id, type, title, book, @base = basis, local, remote, chunks });
            return false;
        }
        Dictionary<string, object> resolution;
        if (!resolutions.TryGetValue(id, out resolution)) throw new IOException("每一条冲突都需要处理。");
        switch (Field(resolution, "choice"))
        {
            case "local": selected = local; break;
            case "remote": selected = remote; break;
            case "both":
                if (id.StartsWith(":", StringComparison.Ordinal) || local == null || remote == null) throw new IOException("此冲突无法保留两份。");
                keepBoth = true; selected = local; break;
            case "edit":
                var edited = Get(resolution, "value") as Dictionary<string, object>;
                if (id.StartsWith(":", StringComparison.Ordinal) || edited == null || Field(edited, "id") != id)
                    throw new IOException("手动合并结果的日记 ID 无效。");
                ValidateEntry(edited);
                selected = edited; break;
            default: throw new IOException("未知的冲突处理方法。");
        }
        return true;
    }

    Dictionary<string, object> MergeJournals(string w, Dictionary<string, object> c, Stage stage, Dictionary<string, object> basis,
        Dictionary<string, object> local, Dictionary<string, object> remote, Dictionary<string, Dictionary<string, object>> resolutions,
        List<object> conflicts)
    {
        var result = Empty();
        var baseEntries = Records(basis, "entries");
        var localEntries = Records(local, "entries");
        var remoteEntries = Records(remote, "entries");
        var dead = Records(basis, "tombstones");
        foreach (var item in Records(local, "tombstones").Concat(Records(remote, "tombstones")))
        {
            Dictionary<string, object> existing;
            if (!dead.TryGetValue(item.Key, out existing) || String.CompareOrdinal(Field(item.Value, "deletedAt"), Field(existing, "deletedAt")) > 0)
                dead[item.Key] = item.Value;
        }
        var entries = new Dictionary<string, object>(StringComparer.Ordinal);
        foreach (string id in baseEntries.Keys.Union(localEntries.Keys).Union(remoteEntries.Keys))
        {
            Dictionary<string, object> b, l, r, merged;
            baseEntries.TryGetValue(id, out b);
            localEntries.TryGetValue(id, out l);
            remoteEntries.TryGetValue(id, out r);
            object selected;
            if (!ChooseUnchanged(b, l, r, out selected))
            {
                TextChunk[] chunks;
                if (TryMergeEntry(w, c, b, l, r, out merged, out chunks)) selected = merged;
                else
                {
                    bool both;
                    var display = l ?? r ?? b;
                    string type = l == null ? "delete/modify" : r == null ? "modify/delete" : b == null ? "add/add" : "modify/modify";
                    if (!SelectConflict(conflicts, resolutions, id, type, Field(display, "title"), Field(display, "book"), b, l, r, chunks, out selected, out both)) continue;
                    if (both)
                    {
                        string copyId = Guid.NewGuid().ToString();
                        var copy = new Dictionary<string, object>(r);
                        copy["id"] = copyId;
                        copy["conflictOf"] = id;
                        entries.Add(copyId, copy);
                    }
                }
            }
            if (selected != null) { entries.Add(id, selected); dead.Remove(id); }
            else if (!dead.ContainsKey(id)) dead[id] = new Dictionary<string, object> { { "id", id }, { "deletedAt", stage.Time } };
        }
        result["entries"] = entries.Values.ToArray();
        result["tombstones"] = dead.Values.ToArray();

        var books = new[] { basis, local, remote }.Select(value => new HashSet<string>(ArrayOf(value, "books").Cast<string>(), StringComparer.Ordinal)).ToArray();
        var liveBooks = new HashSet<string>(books.SelectMany(set => set).Where(name =>
        {
            bool b = books[0].Contains(name), l = books[1].Contains(name), r = books[2].Contains(name);
            return l == r ? l : l == b ? r : l;
        }).Concat(entries.Values.Cast<Dictionary<string, object>>().Select(entry => Field(entry, "book"))), StringComparer.Ordinal);
        var removedBooks = new[] { basis, local, remote }.SelectMany(value => UniqueRecords(value, "bookTombstones", "name").Values)
            .Where(record => !liveBooks.Contains(Field(record, "name"))).GroupBy(record => Field(record, "name"), StringComparer.Ordinal)
            .Select(group => group.OrderByDescending(record => Field(record, "deletedAt"), StringComparer.Ordinal).First()).ToArray();
        if (liveBooks.Count == 0)
        {
            string fallback = "未分类";
            var deletedNames = new HashSet<string>(removedBooks.Select(x => Field(x, "name")));
            while (deletedNames.Contains(fallback)) fallback += "_";
            liveBooks.Add(fallback);
        }
        result["books"] = liveBooks.ToArray();
        result["bookTombstones"] = removedBooks;

        var groups = new[] { basis, local, remote }.Select(value => Records(value, "noteGroups")).ToArray();
        var mergedGroups = new List<object>();
        foreach (string id in groups[0].Keys.Union(groups[1].Keys).Union(groups[2].Keys))
        {
            Dictionary<string, object> b, l, r;
            groups[0].TryGetValue(id, out b);
            groups[1].TryGetValue(id, out l);
            groups[2].TryGetValue(id, out r);
            object selected;
            if (!ChooseUnchanged(b, l, r, out selected))
            {
                bool ignored;
                var display = l ?? r ?? b;
                if (!SelectConflict(conflicts, resolutions, ":group:" + id, "metadata", Field(display, "name"), Field(display, "book"), b, l, r, null, out selected, out ignored)) continue;
            }
            if (selected != null) mergedGroups.Add(selected);
        }
        result["noteGroups"] = mergedGroups;
        return result;
    }
}
