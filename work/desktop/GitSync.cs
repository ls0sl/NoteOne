using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

// A bare Git repository avoids checking out or executing remote files and hooks.
// Only the shiguang/ subtree is changed; every other remote file stays in the tree.
sealed partial class GitSync
{
    static readonly Regex GitHubRemote = new Regex(@"\A(?:git@github\.com:|ssh://git@github\.com(?::22)?/|(?<port443>ssh://git@ssh\.github\.com:443/))(?<repo>[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)\z", RegexOptions.CultureInvariant);
    const string MainBranch = "main";
    const string GitHubKey = " ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl\n";
    readonly string root, git;
    readonly bool testing;
    readonly List<string> commandLog = new List<string>();
    readonly string unlockedKey;
    readonly string passphraseEnvelope;
    readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 512 * 1024 * 1024, RecursionLimit = 128 };
    public GitSync(string root, bool testing = false, string testExecutable = null, string unlockedKey = null, string passphraseEnvelope = null)
    {
        this.root = Path.Combine(root, "Git"); this.testing = testing;
        this.unlockedKey = unlockedKey;
        this.passphraseEnvelope = passphraseEnvelope;
        Directory.CreateDirectory(this.root);
        git = testing && testExecutable != null ? testExecutable : FindGit();
    }
    public static string FindGit()
    {
        var candidates = new List<string> {
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Git", "cmd", "git.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "Git", "cmd", "git.exe")
        };
        foreach (var folder in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(Path.PathSeparator))
            if (!String.IsNullOrWhiteSpace(folder)) candidates.Add(Path.Combine(folder.Trim('"'), "git.exe"));
        string result = candidates.FirstOrDefault(File.Exists);
        if (result == null) throw new IOException("未找到 Git for Windows。请先安装 Git：https://git-scm.com/download/win");
        return result;
    }
    public Dictionary<string, object> Configuration()
    {
        string file = Path.Combine(root, "connection.json");
        var config = File.Exists(file) ? json.Deserialize<Dictionary<string, object>>(File.ReadAllText(file, Encoding.UTF8)) : new Dictionary<string, object> { { "remote", "" }, { "keyPath", "" }, { "sshPort", "22" } };
        config["branch"] = Branch(config);
        return config;
    }
    static string Field(Dictionary<string, object> d, string key) { object v; return d.TryGetValue(key, out v) && v != null ? Convert.ToString(v) : ""; }
    static string Branch(Dictionary<string, object> config)
    {
        string branch = Field(config, "branch");
        if (branch.Length == 0) return MainBranch;
        if (!Regex.IsMatch(branch, @"\A[A-Za-z0-9][A-Za-z0-9._/-]{0,127}\z") || branch.Contains("..") ||
            branch.Split('/').Any(part => part.Length == 0 || part.StartsWith(".", StringComparison.Ordinal) || part.EndsWith(".lock", StringComparison.OrdinalIgnoreCase)) || branch.EndsWith(".", StringComparison.Ordinal))
            throw new IOException("Git 分支名称无效。");
        return branch;
    }

    static string EffectiveRemote(Dictionary<string, object> config)
    {
        string remote = Field(config, "remote");
        var match = GitHubRemote.Match(remote);
        if (match.Success && Field(config, "sshPort") == "443")
            return "ssh://git@ssh.github.com:443/" + match.Groups["repo"].Value;
        return remote;
    }

    void Validate(Dictionary<string, object> config)
    {
        Branch(config);
        string remote = Field(config, "remote"), key = Field(config, "keyPath");
        if (!(GitHubRemote.IsMatch(remote) || testing && (Path.IsPathRooted(remote) && Directory.Exists(remote) || Regex.IsMatch(remote, @"^git://127\.0\.0\.1:[0-9]+/[A-Za-z0-9_.-]+\.git$")))) throw new IOException("请输入 GitHub SSH 地址，例如 git@github.com:用户名/仓库.git。");
        string port = Field(config, "sshPort");
        if (port != "" && port != "22" && port != "443") throw new IOException("GitHub SSH 连接端口必须为 22 或 443。");
        if (key.Length > 0 && (!File.Exists(key) || !Path.IsPathRooted(key))) throw new IOException("SSH 私钥文件不存在，请重新选择。");
        if (key.EndsWith(".pub", StringComparison.OrdinalIgnoreCase)) throw new IOException("请选择私钥文件；.pub 是上传到 GitHub 的公钥。");
    }
    public Dictionary<string, object> SaveConfiguration(Dictionary<string, object> config)
    {
        Validate(config);
        string remote = Field(config, "remote");
        string port = Field(config, "sshPort") == "443" ? "443" : "22";
        var address = GitHubRemote.Match(remote);
        if (address.Groups["port443"].Success)
        {
            string repository = address.Groups["repo"].Value;
            string existing = Field(Configuration(), "remote");
            var prior = GitHubRemote.Match(existing);
            // Keep the original address (and merge history) when only the endpoint changes.
            remote = prior.Success && !prior.Groups["port443"].Success && prior.Groups["repo"].Value == repository
                ? existing : "git@github.com:" + repository;
            port = "443";
        }
        var clean = new Dictionary<string, object> { { "remote", remote }, { "branch", Branch(config) }, { "keyPath", Field(config, "keyPath") }, { "sshPort", port } };
        var current = Configuration();
        if (Workspace(current) != Workspace(clean))
        {
            var pending = ReadSession(Workspace(current));
            if (IsPending(pending)) throw new IOException("请先处理尚未完成的同步，再更换仓库或分支。");
        }
        Write(Path.Combine(root, "connection.json"), json.Serialize(clean));
        return clean;
    }
    string Workspace(Dictionary<string, object> config) { return Path.Combine(root, Hash(Field(config, "remote") + "\n" + Branch(config)).Substring(0, 24)); }
    static string Hash(string text) { using (var h = SHA256.Create()) return BitConverter.ToString(h.ComputeHash(Encoding.UTF8.GetBytes(text))).Replace("-", "").ToLowerInvariant(); }
    static string Arg(string s)
    {
        var b = new StringBuilder("\""); int slashes = 0;
        foreach (char c in s) { if (c == '\\') { slashes++; continue; } if (c == '"') { b.Append('\\', slashes * 2 + 1); b.Append(c); } else { b.Append('\\', slashes); b.Append(c); } slashes = 0; }
        b.Append('\\', slashes * 2); return b.Append('"').ToString();
    }

    string FindSshTool(string executable)
    {
        string windows = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "System32", "OpenSSH", executable);
        return File.Exists(windows) ? windows : Path.Combine(Path.GetDirectoryName(Path.GetDirectoryName(git)), "usr", "bin", executable);
    }

    public bool VerifyPassphrase(string key, string envelope)
    {
        if (String.IsNullOrWhiteSpace(key) || !Path.IsPathRooted(key) || !File.Exists(key) || key.EndsWith(".pub", StringComparison.OrdinalIgnoreCase))
            throw new IOException("请先选择有效的 SSH 私钥文件。");

        var plain = ReadPublicKey(key, null);
        if (plain.Code == 0) return false;
        if (plain.Error.IndexOf("incorrect passphrase", StringComparison.OrdinalIgnoreCase) >= 0)
        {
            var decrypted = ReadPublicKey(key, envelope);
            if (decrypted.Code == 0) return true;
            if (decrypted.Error.IndexOf("incorrect passphrase", StringComparison.OrdinalIgnoreCase) >= 0)
                throw new IOException("私钥密码不正确，请重新输入生成私钥时设置的密码。");
            plain = decrypted;
        }
        throw new IOException("OpenSSH 无法读取私钥，请检查文件格式和读取权限。\n" + plain.Error.Trim());
    }

    Result ReadPublicKey(string key, string envelope)
    {
        string arguments = "-y -f " + Arg(key);
        if (envelope == null) arguments += " -P \"\"";
        var start = new ProcessStartInfo(FindSshTool("ssh-keygen.exe"), arguments) {
            UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true,
            RedirectStandardError = true, RedirectStandardInput = true
        };
        SshAskPass.Bind(start, envelope);
        if (envelope != null) SshAskPass.ConfigurePrompt(start, Path.Combine(Program.RuntimeRoot, "ShiguangSsh.exe"), SshAskPass.KeygenMode);
        using (var child = Process.Start(start))
        {
            var output = child.StandardOutput.BaseStream.CopyToAsync(Stream.Null);
            var error = child.StandardError.ReadToEndAsync();
            child.StandardInput.Close();
            if (!child.WaitForExit(20000)) { child.Kill(); throw new IOException("验证私钥密码超时，请重试。"); }
            if (!Task.WaitAll(new Task[] { output, error }, 5000)) throw new IOException("未收到私钥验证结果，请重试。");
            return new Result { Code = child.ExitCode, Error = error.Result };
        }
    }

    sealed class Result { public int Code; public string Output, Error; }
    Result Command(string workspace, Dictionary<string, object> config, string[] args, string input = null, bool fail = true, string index = null)
    {
        Directory.CreateDirectory(workspace);
        string empty = Path.Combine(root, "empty-config"); if (!File.Exists(empty)) File.WriteAllText(empty, "");
        string hooks = Path.Combine(root, "no-hooks"); Directory.CreateDirectory(hooks);
        string known = Path.Combine(root, "github_known_hosts");
        // Pinned GitHub Ed25519 key from the official GitHub fingerprint documentation.
        string pinnedHosts = "github.com" + GitHubKey + "[ssh.github.com]:443" + GitHubKey;
        if (!File.Exists(known) || File.ReadAllText(known, Encoding.UTF8) != pinnedHosts) Write(known, pinnedHosts);
        var prefix = new[] { "-c", "core.hooksPath=" + hooks, "-c", "commit.gpgsign=false", "-c", "protocol.file.allow=" + (testing ? "always" : "never"), "-c", "core.quotepath=false" };
        var start = new ProcessStartInfo(git, String.Join(" ", prefix.Concat(args).Select(Arg))) { WorkingDirectory = workspace, UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true, RedirectStandardInput = true, StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8 };
        string gitRoot = Path.GetDirectoryName(Path.GetDirectoryName(git));
        string gitBin = Directory.Exists(Path.Combine(gitRoot, "mingw64", "bin")) ? "mingw64" : "ucrt64";
        start.EnvironmentVariables["PATH"] = Path.Combine(gitRoot, gitBin, "bin") + Path.PathSeparator + Path.Combine(gitRoot, "cmd") + Path.PathSeparator + Path.Combine(gitRoot, "usr", "bin") + Path.PathSeparator + (Environment.GetEnvironmentVariable("PATH") ?? "");
        start.EnvironmentVariables["GIT_EXEC_PATH"] = Path.Combine(gitRoot, gitBin, "libexec", "git-core");
        foreach (string name in new[] { "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_CONFIG_COUNT", "GIT_CONFIG_PARAMETERS", "GIT_SSH", "GIT_SSH_COMMAND", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES" }) start.EnvironmentVariables.Remove(name);
        start.EnvironmentVariables["GIT_CONFIG_NOSYSTEM"] = "1";
        start.EnvironmentVariables["GIT_CONFIG_GLOBAL"] = empty;
        start.EnvironmentVariables["GIT_TERMINAL_PROMPT"] = "0";
        start.EnvironmentVariables["GCM_INTERACTIVE"] = "Never";
        if (testing) start.EnvironmentVariables["GIT_TRACE"] = Path.Combine(root, "trace.log");
        start.EnvironmentVariables["GIT_AUTHOR_NAME"] = "NoteOne";
        start.EnvironmentVariables["GIT_AUTHOR_EMAIL"] = "noteone@local.invalid";
        start.EnvironmentVariables["GIT_COMMITTER_NAME"] = "NoteOne";
        start.EnvironmentVariables["GIT_COMMITTER_EMAIL"] = "noteone@local.invalid";
        start.EnvironmentVariables["LC_ALL"] = "C";
        if (index != null) start.EnvironmentVariables["GIT_INDEX_FILE"] = index;
        string key = Field(config, "keyPath");
        if (!testing)
        {
            start.EnvironmentVariables["GIT_SSH"] = Path.Combine(Program.RuntimeRoot, "ShiguangSsh.exe");
            start.EnvironmentVariables["GIT_SSH_VARIANT"] = "ssh";
            start.EnvironmentVariables["SHIGUANG_SSH_CLIENT"] = FindSshTool("ssh.exe");
            start.EnvironmentVariables["SHIGUANG_KNOWN_HOSTS"] = known;
            start.EnvironmentVariables["SHIGUANG_SSH_KEY"] = key;
            start.EnvironmentVariables.Remove("SHIGUANG_SSH_VERBOSE");
            if (args[0] == "ls-remote") start.EnvironmentVariables["SHIGUANG_SSH_VERBOSE"] = "1";
        }
        bool usePassphrase = !testing && passphraseEnvelope != null && key.Length > 0 && String.Equals(key, unlockedKey, StringComparison.OrdinalIgnoreCase) &&
            (args[0] == "ls-remote" || args[0] == "fetch" || args[0] == "push");
        SshAskPass.Bind(start, usePassphrase ? passphraseEnvelope : null);
        try
        {
            var result = RunCommand(start, config, args[0], input, fail, usePassphrase);
            if (commandLog.Count < 100) commandLog.Add("git " + args[0] + " · exit " + result.Code);
            return result;
        }
        catch
        {
            if (commandLog.Count < 100) commandLog.Add("git " + args[0] + " · failed");
            throw;
        }
    }

    static string Endpoint(Dictionary<string, object> config)
    {
        var match = GitHubRemote.Match(EffectiveRemote(config));
        if (!match.Success) return "Git 远程仓库";
        return match.Groups["port443"].Success ? "ssh.github.com:443" : "github.com:22";
    }
    static string RemoteError(string error, string endpoint, bool usePassphrase)
    {
        if (Regex.IsMatch(error, "timed? out|timeout", RegexOptions.IgnoreCase))
            return "与 " + endpoint + " 的 SSH 连接超时。请确认当前 VPN 或代理允许该地址的 SSH 流量，443 端口也需要传递 SSH。";
        if (error.IndexOf("Could not resolve hostname", StringComparison.OrdinalIgnoreCase) >= 0)
            return "无法解析 " + endpoint + " 的主机名，请检查 DNS 或 VPN。";
        if (error.IndexOf("Permission denied (publickey)", StringComparison.OrdinalIgnoreCase) >= 0)
            return "GitHub 未接受当前 SSH 公钥。请确认公钥已添加到有仓库权限的 GitHub 账号。" +
                (usePassphrase ? "" : " 若私钥加密，请先点击「输入私钥密码」。");
        if (error.IndexOf("Repository not found", StringComparison.OrdinalIgnoreCase) >= 0)
            return "GitHub 无法读取该仓库，请核对仓库地址和当前 SSH 账号的访问权限。";
        return null;
    }
    static string SshStage(string trace)
    {
        if (trace.Contains("Authenticated to ") || trace.Contains("Authentication succeeded"))
            return "SSH 已完成认证，正在读取远程仓库分支。";
        if (trace.Contains("Server accepts key"))
            return "GitHub 已识别公钥，仍在等待私钥签名或认证结果。";
        if (trace.Contains("Authentications that can continue") || trace.Contains("Offering public key"))
            return "SSH 握手已完成，正在尝试公钥认证。";
        if (trace.Contains("Remote protocol version"))
            return "已收到 SSH 服务端响应，正在协商连接。";
        if (trace.Contains("Connection established"))
            return "已建立 TCP 连接，正在等待 SSH 握手。";
        if (trace.Contains("Connecting to "))
            return "正在建立网络连接。";
        return "SSH 尚未返回连接进度。";
    }
    static async Task ReadError(StreamReader reader, StringBuilder trace)
    {
        string line;
        while ((line = await reader.ReadLineAsync().ConfigureAwait(false)) != null)
        {
            lock (trace) trace.AppendLine(line);
        }
    }
    static void StopGit(Process process)
    {
        if (process.HasExited) return;
        string killer = Path.Combine(Environment.SystemDirectory, "taskkill.exe");
        try
        {
            var start = new ProcessStartInfo(killer, "/PID " + process.Id + " /T /F") {
                UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true,
            };
            using (var task = Process.Start(start)) task.WaitForExit(2500);
        }
        catch (System.ComponentModel.Win32Exception) { }
        try { if (!process.HasExited) process.Kill(); } catch (InvalidOperationException) { }
    }
    Result RunCommand(ProcessStartInfo start, Dictionary<string, object> config, string command, string input, bool fail, bool usePassphrase)
    {
        using (var p = Process.Start(start))
        {
            var trace = new StringBuilder();
            Task<string> output = p.StandardOutput.ReadToEndAsync();
            Task error = ReadError(p.StandardError, trace);
            if (input != null) { byte[] bytes = new UTF8Encoding(false).GetBytes(input); p.StandardInput.BaseStream.Write(bytes, 0, bytes.Length); }
            p.StandardInput.Close();
            if (!p.WaitForExit(testing ? 20000 : command == "ls-remote" ? 45000 : 120000))
            {
                StopGit(p);
                if (command == "ls-remote")
                {
                    string steps;
                    lock (trace) steps = SshStage(trace.ToString());
                    throw new IOException("读取 " + Endpoint(config) + " 的远程分支超时（ls-remote）。\n本地 Git 目录已准备完成。SSH 进度：" + steps);
                }
                throw new IOException("Git 操作超时（" + command + "），请检查网络后重试。");
            }
            if (!Task.WaitAll(new Task[] { output, error }, 10000)) throw new IOException("Git 子进程输出未结束，请稍后重试。");
            var stderr = trace.ToString();
            var r = new Result { Code = p.ExitCode, Output = output.Result,
                Error = command == "ls-remote" ? Regex.Replace(stderr, @"(?m)^debug[123]:[^\r\n]*(?:\r?\n|$)", "") : stderr };
            if (fail && r.Code != 0)
            {
                string help = RemoteError(r.Error, Endpoint(config), usePassphrase) ?? "Git 操作失败（" + command + "）。";
                throw new IOException(help + "\n" + r.Error.Trim());
            }
            return r;
        }
    }
    void Prepare(string workspace, Dictionary<string, object> config)
    {
        if (!File.Exists(Path.Combine(workspace, "HEAD"))) Command(workspace, config, new[] { "init", "--bare" });
        var exists = Command(workspace, config, new[] { "remote", "get-url", "origin" }, fail:false);
        Command(workspace, config, new[] { "remote", exists.Code == 0 ? "set-url" : "add", "origin", EffectiveRemote(config) });
    }
    public string PrepareTerminalDirectory(Dictionary<string, object> config)
    {
        Validate(config);
        string workspace = Workspace(config);
        if (IsPending(ReadSession(workspace))) throw new IOException("请先完成或取消同步，再在终端打开 Git 目录。");
        Prepare(workspace, config);
        return workspace;
    }
    public string TestConnection(Dictionary<string, object> config)
    {
        Validate(config);
        string workspace = Path.Combine(root, "connection-test");
        Prepare(workspace, config);
        string branch = Branch(config);
        return Command(workspace, config, new[] { "ls-remote", "--heads", "origin", "refs/heads/" + branch }).Output.Trim().Length != 0
            ? "SSH 认证成功，已读取 " + branch + " 分支。推送权限将在合并同步时检查。"
            : "SSH 认证成功。远程仓库尚无 " + branch + " 分支。";
    }
    Dictionary<string, object> Empty() { return new Dictionary<string, object> { { "version", 1 }, { "books", new object[0] }, { "entries", new object[0] }, { "tombstones", new object[0] }, { "bookTombstones", new object[0] } }; }
    static IEnumerable<object> ArrayOf(Dictionary<string, object> d, string key) { object v; var a = d.TryGetValue(key, out v) ? v as IEnumerable : null; return a == null || v is string ? new object[0] : a.Cast<object>(); }
    static Dictionary<string, Dictionary<string, object>> Records(Dictionary<string, object> d, string key)
    {
        var result = new Dictionary<string, Dictionary<string, object>>();
        foreach (var value in ArrayOf(d, key)) { var record = value as Dictionary<string, object>; if (record == null || Field(record, "id").Length == 0) throw new IOException("仓库中有无效记录。"); result[Field(record, "id")] = record; }
        return result;
    }
    object Canonical(object value)
    {
        var dict = value as IDictionary<string, object>;
        if (dict != null) { var ordered = new SortedDictionary<string, object>(StringComparer.Ordinal); foreach (var item in dict) ordered[item.Key] = Canonical(item.Value); return ordered; }
        if (value is IEnumerable && !(value is string)) return ((IEnumerable)value).Cast<object>().Select(Canonical).ToArray();
        return value;
    }
    string Fingerprint(object value) { return value == null ? "" : Hash(json.Serialize(Canonical(value))); }
    static void Write(string path,string text)
    {
        string tmp=path+"."+Guid.NewGuid().ToString("N")+".tmp";
        try
        {
            using (var stream = new FileStream(tmp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                using (var writer = new StreamWriter(stream, new UTF8Encoding(false), 8192, true)) writer.Write(text);
                stream.Flush(true);
            }
            if(File.Exists(path))File.Replace(tmp,path,null);else File.Move(tmp,path);
        }
        finally { if(File.Exists(tmp))File.Delete(tmp); }
    }
}
