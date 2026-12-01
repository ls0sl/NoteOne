using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;

sealed partial class GitSync
{
    static bool ManagedPath(string path) { return RecordPath.IsMatch(path) || MetadataFiles.ContainsValue(path); }
    List<JournalBlob> ListJournal(string w, Dictionary<string, object> c, string tree, string path = "shiguang/")
    {
        if (tree.Length == 0) return new List<JournalBlob>();
        var output = Command(w, c, new[] { "ls-tree", "-rzl", tree, "--", path }).Output;
        var blobs = new List<JournalBlob>();
        long total = 0;
        foreach (var row in output.Split(new[] { '\0' }, StringSplitOptions.RemoveEmptyEntries))
        {
            int tab = row.IndexOf('\t');
            if (tab < 0) throw new IOException("Git 目录记录不可读取。");
            string name = row.Substring(tab + 1);
            if (!ManagedPath(name)) continue;
            var columns = row.Substring(0, tab).Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries);
            int size;
            if (columns.Length != 4 || columns[0] != "100644" && columns[0] != "100755" || columns[1] != "blob" ||
                !Int32.TryParse(columns[3], NumberStyles.None, CultureInfo.InvariantCulture, out size) || size > BlobLimit)
                throw new IOException("Git 日记对象无效或超过单文件大小限制。");
            total += size;
            if (total > JournalLimit || blobs.Count >= 30000)
                throw new IOException("Git 日记超过总大小或文件数量限制。");
            blobs.Add(new JournalBlob { Path = name, Oid = CheckedOid(columns[2]), Size = size });
        }
        return blobs;
    }

    // The output protocol declares byte counts. Keep UTF-8 byte accounting even
    // though the command runner has converted stdout to a .NET string.
    IEnumerable<KeyValuePair<string, string>> ReadBlobs(string w, Dictionary<string, object> c, List<JournalBlob> files)
    {
        const int BatchSize = 256;
        for (int i = 0; i < files.Count;)
        {
            var batch = new List<JournalBlob>();
            long size = 0;
            do
            {
                batch.Add(files[i]);
                size += files[i].Size;
                i++;
            } while (i < files.Count && batch.Count < BatchSize && size + files[i].Size < 8L * 1024 * 1024);
            string input = String.Join("\n", batch.Select(x => x.Oid)) + "\n";
            string output = Command(w, c, new[] { "cat-file", "--batch" }, input: input).Output;
            int offset = 0;
            foreach (var file in batch)
            {
                string header = file.Oid + " blob " + file.Size.ToString(CultureInfo.InvariantCulture) + "\n";
                if (String.CompareOrdinal(output, offset, header, 0, header.Length) != 0)
                    throw new IOException("Git 返回了不可识别的日记内容。");
                offset += header.Length;
                int start = offset;
                int remaining = file.Size;
                while (remaining > 0 && offset < output.Length)
                {
                    char ch = output[offset++];
                    if (ch < 0x80) remaining -= 1;
                    else if (ch < 0x800) remaining -= 2;
                    else if (Char.IsHighSurrogate(ch) && offset < output.Length && Char.IsLowSurrogate(output[offset]))
                    {
                        remaining -= 4;
                        offset++;
                    }
                    else remaining -= 3;
                }
                if (remaining != 0 || offset >= output.Length || output[offset] != '\n')
                    throw new IOException("Git 日记文件未完整读取。");
                yield return new KeyValuePair<string, string>(file.Path, output.Substring(start, offset - start));
                offset++;
            }
            if (offset != output.Length) throw new IOException("Git 日记读取结果长度不一致。");
        }
    }

    Dictionary<string, object> ReadJournal(string w, Dictionary<string, object> c, string tree)
    {
        var data = Empty();
        var entries = new List<object>();
        var tombs = new List<object>();
        foreach (var item in ReadBlobs(w, c, ListJournal(w, c, tree)))
        {
            try
            {
                var path = RecordPath.Match(item.Key);
                if (!path.Success)
                {
                    string key = MetadataFiles.First(x => x.Value == item.Key).Key;
                    data[key] = json.DeserializeObject(item.Value);
                    continue;
                }
                var record = json.Deserialize<Dictionary<string, object>>(item.Value);
                if (record == null || path.Groups[2].Value != Hash(Field(record, "id")))
                    throw new IOException("记录 ID 与文件路径不匹配。");
                (path.Groups[1].Value == "entries" ? entries : tombs).Add(record);
            }
            catch (ArgumentException error) { throw new IOException("Git 日记 JSON 无效。", error); }
            catch (InvalidOperationException error) { throw new IOException("Git 日记 JSON 无效。", error); }
        }
        data["entries"] = entries;
        data["tombstones"] = tombs;
        return NormalizeJournal(data);
    }

    Dictionary<string, object> NormalizeJournal(Dictionary<string, object> state)
    {
        if (state == null) throw new IOException("日记快照为空。");
        var data = Empty();
        foreach (string key in JournalKeys)
        {
            object value;
            if (state.TryGetValue(key, out value) && !(value is IList))
                throw new IOException("日记快照的 " + key + " 列表无效。");
        }
        var books = new HashSet<string>(StringComparer.Ordinal);
        foreach (object value in ArrayOf(state, "books"))
        {
            string book = value as string;
            if (String.IsNullOrWhiteSpace(book) || !books.Add(book)) throw new IOException("日记本名称为空或重复。");
        }
        var entries = UniqueRecords(state, "entries", "id");
        var deleted = UniqueRecords(state, "tombstones", "id");
        var bookTombs = UniqueRecords(state, "bookTombstones", "name");
        var groups = UniqueRecords(state, "noteGroups", "id");
        foreach (var pair in entries)
        {
            if (deleted.ContainsKey(pair.Key)) throw new IOException("同一篇日记同时存在于有效和删除记录中。");
            ValidateEntry(pair.Value);
            books.Add(Field(pair.Value, "book"));
        }
        if (books.Any(bookTombs.ContainsKey)) throw new IOException("同一本日记本同时存在于有效和删除记录中。");
        data["books"] = books.OrderBy(x => x, StringComparer.Ordinal).ToArray();
        data["bookTombstones"] = bookTombs.Values.ToArray();
        data["entries"] = entries.Values.ToArray();
        data["tombstones"] = deleted.Values.ToArray();
        data["noteGroups"] = groups.Values.ToArray();
        if (entries.Count + deleted.Count > 29997) throw new IOException("Git 日记超过文件数量上限。");
        return data;
    }

    static SortedDictionary<string, Dictionary<string, object>> UniqueRecords(Dictionary<string, object> data, string key, string identity)
    {
        var result = new SortedDictionary<string, Dictionary<string, object>>(StringComparer.Ordinal);
        foreach (object value in ArrayOf(data, key))
        {
            var record = value as Dictionary<string, object>;
            object id;
            if (record == null || !record.TryGetValue(identity, out id) || !(id is string) ||
                String.IsNullOrWhiteSpace((string)id) || result.ContainsKey((string)id))
                throw new IOException("日记快照的 " + key + " 中存在无效或重复的 ID。");
            result.Add((string)id, record);
        }
        return result;
    }

    static void ValidateEntry(Dictionary<string, object> entry)
    {
        foreach (string key in new[] { "id", "title", "date", "book", "tags", "mood", "html" })
            if (!entry.ContainsKey(key) || !(entry[key] is string)) throw new IOException("日记记录缺少有效字段 " + key + "。");
        if (String.IsNullOrWhiteSpace(Field(entry, "book"))) throw new IOException("日记缺少所属日记本。");
        DateTime date;
        if (!DateTime.TryParseExact(Field(entry, "date"), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out date))
            throw new IOException("日记日期格式无效。");
        if (entry.ContainsKey("source") && !(entry["source"] is string)) throw new IOException("日记正文无效。");
        object attachments;
        if (entry.TryGetValue("plainAttachments", out attachments) && attachments != null)
        {
            var list = attachments as IList;
            if (list == null) throw new IOException("日记图片列表无效。");
            foreach (object value in list)
            {
                var attachment = value as Dictionary<string, object>;
                if (attachment == null || !Regex.IsMatch(Field(attachment, "src"), @"\Adata:image/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=\s]+\z", RegexOptions.IgnoreCase))
                    throw new IOException("日记有无效的嵌入图片。");
            }
        }
    }

    string EncodeRecord(object value)
    {
        var d = value as IDictionary<string, object>;
        if (d != null)
        {
            return "{\n" + String.Join(",\n", d.OrderBy(x => x.Key, StringComparer.Ordinal).Select(p =>
                "  " + json.Serialize(p.Key) + ": " + json.Serialize(Canonical(p.Value)))) + "\n}\n";
        }
        var list = value as IEnumerable;
        if (list != null && !(value is string))
            return "[\n" + String.Join(",\n", list.Cast<object>().Select(x => "  " + json.Serialize(Canonical(x)))) + "\n]\n";
        return json.Serialize(value);
    }

    string StoreJournalTree(string w, Dictionary<string, object> c, string seed, Dictionary<string, object> state)
    {
        var content = new SortedDictionary<string, object>(StringComparer.Ordinal);
        foreach (var p in MetadataFiles) content[p.Value] = state[p.Key];
        foreach (string key in new[] { "entries", "tombstones" })
            foreach (var pair in Records(state, key))
                content["shiguang/" + key + "/" + Hash(pair.Key) + ".json"] = pair.Value;

        var existing = ListJournal(w, c, seed);
        var rows = new StringBuilder();
        foreach (var old in ReadBlobs(w, c, existing))
        {
            object next;
            if (!content.TryGetValue(old.Key, out next))
            {
                var oid = existing.First().Oid;
                rows.Append("0 ").Append(new string('0', oid.Length)).Append('\t').Append(old.Key).Append('\n');
                continue;
            }
            bool same = false;
            try { same = Fingerprint(json.DeserializeObject(old.Value)) == Fingerprint(next); }
            catch (ArgumentException) { /* A native merge conflict blob is replaced below. */ }
            catch (InvalidOperationException) { /* Ditto for Git conflict markers in JSON. */ }
            if (same) content.Remove(old.Key);
        }
        string index = Path.Combine(w, "noteone-" + Guid.NewGuid().ToString("N") + ".index");
        string dir = Path.Combine(w, "noteone-blobs-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        var scratch = new List<string>();
        try
        {
            long total = 0;
            foreach (var item in content)
            {
                string path = Path.Combine(dir, scratch.Count.ToString(CultureInfo.InvariantCulture));
                string text = EncodeRecord(item.Value);
                int size = Encoding.UTF8.GetByteCount(text);
                total += size;
                if (size > BlobLimit || total > JournalLimit) throw new IOException("Git 快照超出大小限制。");
                File.WriteAllText(path, text, new UTF8Encoding(false));
                scratch.Add(path);
            }
            if (rows.Length == 0 && scratch.Count == 0) return seed;
            Command(w, c, seed.Length == 0 ? new[] { "read-tree", "--empty" } : new[] { "read-tree", seed }, index: index);
            if (scratch.Count > 0)
            {
                string paths = String.Join("\n", scratch.Select(x => x.Replace('\\', '/'))) + "\n";
                var hashes = Command(w, c, new[] { "hash-object", "-w", "--no-filters", "--stdin-paths" }, input: paths).Output.Split(new[] { '\n' }, StringSplitOptions.RemoveEmptyEntries);
                if (hashes.Length != scratch.Count) throw new IOException("Git 快照未完整写入。");
                int i = 0;
                foreach (string path in content.Keys)
                    rows.Append("100644 ").Append(CheckedOid(hashes[i++].Trim())).Append('\t').Append(path).Append('\n');
            }
            Command(w, c, new[] { "update-index", "--index-info" }, input: rows.ToString(), index: index);
            return CheckedOid(Command(w, c, new[] { "write-tree" }, index: index).Output.Trim());
        }
        finally
        {
            if (File.Exists(index)) File.Delete(index);
            if (File.Exists(index + ".lock")) File.Delete(index + ".lock");
            foreach (string file in scratch) File.Delete(file);
            Directory.Delete(dir);
        }
    }

    IEnumerable<object> Changes(Dictionary<string, object> from, Dictionary<string, object> to, string side = "result")
    {
        var before = Records(from, "entries");
        var after = Records(to, "entries");
        foreach (string id in before.Keys.Union(after.Keys).OrderBy(x => x, StringComparer.Ordinal))
        {
            Dictionary<string, object> left, right;
            before.TryGetValue(id, out left);
            after.TryGetValue(id, out right);
            if (Fingerprint(left) == Fingerprint(right)) continue;
            var entry = right ?? left;
            yield return new { id, title = Field(entry, "title"), book = Field(entry, "book"), side,
                type = left == null ? "added" : right == null ? "deleted" : "modified" };
        }
    }
}
