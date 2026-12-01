using System;
using System.Collections.Generic;
using System.IO;
using System.Text;

static class NotebookFolderExport
{
    static string FileName(object value)
    {
        var name = value as string;
        if (String.IsNullOrWhiteSpace(name) || name.EndsWith(".", StringComparison.Ordinal) ||
            name.EndsWith(" ", StringComparison.Ordinal) || name.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ||
            Path.GetFileName(name) != name)
            throw new IOException("导出名称无效。");
        return name;
    }

    public static string Write(string parent, string notebook, Dictionary<string, object>[] files)
    {
        if (files == null || files.Length > 5000) throw new IOException("无法导出这个日记本的文件列表。");
        string name = FileName(notebook);
        string root = Path.GetFullPath(parent);
        string staging = Path.Combine(root, ".shiguang-export-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(staging);
        var utf8 = new UTF8Encoding(false);
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        long bytesWritten = 0;
        try
        {
            foreach (var file in files)
            {
                string filename = FileName(file["name"]);
                if (!names.Add(filename)) throw new IOException("导出的日记文件重名。");
                object data;
                var bytes = file.TryGetValue("data", out data)
                    ? Convert.FromBase64String((string)data)
                    : utf8.GetBytes((string)file["text"]);
                bytesWritten += bytes.Length;
                if (bytesWritten > 160L * 1024 * 1024) throw new IOException("导出内容超过 160 MB。");
                using (var stream = new FileStream(Path.Combine(staging, filename), FileMode.CreateNew, FileAccess.Write, FileShare.None))
                    stream.Write(bytes, 0, bytes.Length);
            }
            for (int index = 1; index <= 10000; index++)
            {
                string folder = index == 1 ? name : name + " (" + index + ")";
                string destination = Path.Combine(root, folder);
                if (Directory.Exists(destination) || File.Exists(destination)) continue;
                try { Directory.Move(staging, destination); return folder; }
                catch (IOException)
                {
                    if (!Directory.Exists(destination) && !File.Exists(destination)) throw;
                }
            }
            throw new IOException("同名导出文件夹过多，无法生成新名称。");
        }
        finally
        {
            try
            {
                if (Directory.Exists(staging) && (File.GetAttributes(staging) & FileAttributes.ReparsePoint) == 0)
                {
                    foreach (var filename in names) File.Delete(Path.Combine(staging, filename));
                    Directory.Delete(staging);
                }
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
    }
}
