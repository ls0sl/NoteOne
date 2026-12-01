using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Web.Script.Serialization;

static class DayOnePackage
{
    const long Limit = 300L * 1024 * 1024;
    public static object Read(string[] paths)
    {
        var serializer = new JavaScriptSerializer { MaxJsonLength = (int)Limit, RecursionLimit = 128 };
        var documents = new List<object>();
        var photos = new List<object>();
        var warnings = new List<string>();
        long total = 0;
        Action<string, byte[]> consume = (name, bytes) => {
            total += bytes.LongLength;
            if (total > Limit) throw new IOException("解压后的内容超过 300 MB，请分批导出后导入。");
            string ext = Path.GetExtension(name).ToLowerInvariant();
            if (ext == ".json")
            {
                string raw = Encoding.UTF8.GetString(bytes).TrimStart('\uFEFF');
                var data = serializer.Deserialize<Dictionary<string, object>>(raw);
                object entries;
                if (!data.TryGetValue("entries", out entries) || !(entries is IEnumerable) || entries is string)
                    throw new IOException(Path.GetFileName(name) + " 不符合日记导入格式（缺少 entries 数组）。");
                string journal = Path.GetFileNameWithoutExtension(name);
                object value;
                if (data.TryGetValue("journalName", out value) && value is string) journal = (string)value;
                documents.Add(new { name = Path.GetFileName(name), journal = journal, data = data });
            }
            else if (new[] { ".jpg", ".jpeg", ".png", ".webp", ".gif" }.Contains(ext))
            {
                if (bytes.LongLength > 20L * 1024 * 1024) { warnings.Add(Path.GetFileName(name) + " 超过 20 MB，未载入图片；原文件仍保留在导出包中。"); return; }
                string mime = ext == ".jpg" || ext == ".jpeg" ? "image/jpeg" : "image/" + ext.Substring(1);
                photos.Add(new { name = Path.GetFileName(name), stem = Path.GetFileNameWithoutExtension(name), src = "data:" + mime + ";base64," + Convert.ToBase64String(bytes) });
            }
            else if (!String.IsNullOrEmpty(ext)) warnings.Add(Path.GetFileName(name) + " 暂不支持展示，条目的原始附件元数据会保留。");
        };
        foreach (string file in paths)
        {
            if (new FileInfo(file).Length > Limit) throw new IOException("单个文件最大 300 MB。");
            if (String.Equals(Path.GetExtension(file), ".zip", StringComparison.OrdinalIgnoreCase))
            {
                using (var stream = File.OpenRead(file))
                using (var archive = new ZipArchive(stream, ZipArchiveMode.Read))
                {
                    if (archive.Entries.Count > 20000) throw new IOException("ZIP 内文件数量过多。");
                    foreach (var item in archive.Entries)
                    {
                        if (String.IsNullOrEmpty(item.Name) || item.FullName.StartsWith("__MACOSX/")) continue;
                        if (item.Length > Limit - total) throw new IOException("解压后的内容超过 300 MB，请分批导入。");
                        using (var source = item.Open()) using (var memory = new MemoryStream())
                        { source.CopyTo(memory); consume(item.FullName, memory.ToArray()); }
                    }
                }
            }
            else consume(Path.GetFileName(file), File.ReadAllBytes(file));
        }
        if (documents.Count == 0) throw new IOException("没有找到可导入的日记 JSON 文件。");
        return new { documents = documents, photos = photos, warnings = warnings.Distinct().ToArray() };
    }
}
