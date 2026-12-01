using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("NoteOne")]
[assembly: AssemblyDescription("NoteOne · Local-first journal and notes for Windows")]
[assembly: AssemblyProduct("NoteOne")]
[assembly: AssemblyVersion("1.6.0.0")]
[assembly: AssemblyFileVersion("1.6.0.0")]

static class Program
{
    public static string DataRoot, RuntimeRoot, QaScript;
    public static bool TestMode, TestHidden;
    static Mutex instanceMutex;
    public static EventWaitHandle ShowEvent;
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern bool SetDllDirectory(string path);

    [STAThread]
    static void Main(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try
        {
            DataRoot = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "NoteOnePreview");
            for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "--data-dir" && i + 1 < args.Length) DataRoot = Path.GetFullPath(args[++i]);
                if (args[i] == "--test-mode") TestMode = true;
                if (args[i] == "--test-hidden") TestHidden = true;
                if (args[i] == "--qa-script" && i + 1 < args.Length) QaScript = Path.GetFullPath(args[++i]);
            }
            string key;
            using (var hash = SHA256.Create()) key = BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(DataRoot.ToUpperInvariant()))).Replace("-", "").Substring(0, 24);
            bool first;
            instanceMutex = new Mutex(true, "Local\\ShiguangDesktop_" + key, out first);
            ShowEvent = new EventWaitHandle(false, EventResetMode.AutoReset, "Local\\ShiguangDesktopShow_" + key);
            if (!first) { ShowEvent.Set(); return; }
            Directory.CreateDirectory(DataRoot);
            RuntimeRoot = Path.Combine(DataRoot, "Runtime", "1.6.0");
            Directory.CreateDirectory(RuntimeRoot);
            using (var source = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"))
            using (var archive = new ZipArchive(source, ZipArchiveMode.Read))
            {
                foreach (var entry in archive.Entries)
                {
                    string destination = Path.GetFullPath(Path.Combine(RuntimeRoot, entry.FullName));
                    if (!destination.StartsWith(RuntimeRoot + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) throw new IOException("无效的应用资源");
                    if (String.IsNullOrEmpty(entry.Name)) { Directory.CreateDirectory(destination); continue; }
                    Directory.CreateDirectory(Path.GetDirectoryName(destination));
                    byte[] bytes;
                    using (var content = entry.Open()) using (var memory = new MemoryStream()) { content.CopyTo(memory); bytes = memory.ToArray(); }
                    if (!File.Exists(destination) || !File.ReadAllBytes(destination).SequenceEqual(bytes)) File.WriteAllBytes(destination, bytes);
                }
            }
            AppDomain.CurrentDomain.AssemblyResolve += (sender, e) =>
            {
                var name = new AssemblyName(e.Name).Name;
                if (name != "Microsoft.Web.WebView2.Core" && name != "Microsoft.Web.WebView2.WinForms") return null;
                return Assembly.LoadFrom(Path.Combine(RuntimeRoot, name + ".dll"));
            };
            SetDllDirectory(RuntimeRoot);
            Run();
        }
        catch (Exception error)
        {
            if (TestMode && QaScript != null && DataRoot != null) { Directory.CreateDirectory(DataRoot); File.WriteAllText(Path.Combine(DataRoot, "qa-host-error.txt"), error.Message); return; }
            MessageBox.Show("NoteOne无法启动。\n\n" + error.Message, "NoteOne", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        finally { GC.KeepAlive(instanceMutex); }
    }
    [MethodImpl(MethodImplOptions.NoInlining)]
    static void Run() { Application.Run(new DiaryWindow()); }
}

sealed class DiaryWindow : Form
{
    const string Home = "https://shiguang.local/index.html";
    readonly WebView2 web = new WebView2();
    readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 512 * 1024 * 1024, RecursionLimit = 128 };
    readonly Label loading = new Label { Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter, Text = "NoteOne\n\n正在打开你的日记…", ForeColor = Color.FromArgb(78, 116, 102), Font = new Font("Microsoft YaHei UI", 18) };
    bool pageReady, allowClose, closing, gitBusy, fileBusy, qaStarted;
    WebPreview previewWindow;
    readonly AiChat ai = new AiChat();
    string gitPassphraseEnvelope;
    string gitUnlockedKey;
    System.Threading.Timer showTimer;

    public DiaryWindow()
    {
        Text = "NoteOne";
        Size = new Size(1400, 920);
        MinimumSize = new Size(1000, 700);
        StartPosition = FormStartPosition.CenterScreen;
        WindowState = FormWindowState.Maximized;
        BackColor = Color.White;
        if (Program.TestMode && Program.TestHidden) { ShowInTaskbar = false; Opacity = 0; }
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        var menu = new MenuStrip { BackColor = Color.FromArgb(247, 248, 245), ForeColor = Color.FromArgb(61, 87, 73), Font = new Font("Microsoft YaHei UI", 9) };
        var file = new ToolStripMenuItem("文件(&F)");
        file.DropDownItems.Add("新建日记本", null, (s, e) => Script("document.querySelector('#addBook').click()"));
        file.DropDownItems.Add("新建日记  Ctrl+N", null, (s, e) => Script("document.querySelector('#new').click()"));
        var importMenu = new ToolStripMenuItem("导入");
        importMenu.DropDownItems.Add(FileTransferMenu("本地导入", "导入", "import"));
        importMenu.DropDownItems.Add("远程导入（Git）", null, (s, e) => Script("window.shiguangFeatures.openGit('import')"));
        var exportMenu = new ToolStripMenuItem("导出");
        exportMenu.DropDownItems.Add(SaveMenu("保存"));
        exportMenu.DropDownItems.Add(FileTransferMenu("导出文件", "导出", "export"));
        file.DropDownItems.AddRange(new ToolStripItem[] { importMenu, exportMenu });
        var data = new ToolStripMenuItem("数据(&D)");
        data.DropDownItems.Add("打开数据文件夹", null, (s, e) => Process.Start("explorer.exe", Quote(Program.DataRoot)));
        data.DropDownItems.Add("在数据目录打开终端", null, (s, e) =>
        {
            try { OpenTerminal(Program.DataRoot); }
            catch (Exception error) { MessageBox.Show(this, error.Message, "无法打开终端"); }
        });
        data.DropDownItems.Add("打开自动备份文件夹", null, (s, e) => { Directory.CreateDirectory(BackupDirectory); Process.Start("explorer.exe", Quote(BackupDirectory)); });
        data.DropDownItems.Add("恢复NoteOne JSON 备份", null, (s, e) => Script("document.querySelector('#restore').click()"));
        var viewMenu = new ToolStripMenuItem("查看(&V)");
        viewMenu.DropDownItems.Add("折叠 / 展开日记本", null, (s, e) => Script("window.shiguangFeatures.toggle('library')"));
        viewMenu.DropDownItems.Add("折叠 / 展开笔记列表", null, (s, e) => Script("window.shiguangFeatures.toggle('list')"));
        viewMenu.DropDownItems.Add("可视化排版", null, (s, e) => Script("window.shiguangFeatures.setMode('edit')"));
        viewMenu.DropDownItems.Add("只读阅读", null, (s, e) => Script("window.shiguangFeatures.setMode('read')"));
        viewMenu.DropDownItems.Add("恢复完整布局", null, (s, e) => Script("window.shiguangFeatures.resetLayout()"));
        viewMenu.DropDownItems.Add("界面语言", null, (s, e) => Script("document.querySelector('#workspaceColorsOpen').click(); document.querySelector('#interfaceLanguage').focus()"));
        viewMenu.DropDownItems.Add(new ToolStripSeparator());
        viewMenu.DropDownItems.Add("草稿", null, (s, e) => Script("window.shiguangDrafts.open()"));
        viewMenu.DropDownItems.Add("草稿本", null, (s, e) => Script("window.shiguangDrafts.openBook()"));
        var saveMenu = SaveMenu("保存(&S)");
        var aiMenu = new ToolStripMenuItem("AI(&A)");
        aiMenu.DropDownItems.Add("AI 聊天", null, (s, e) => Script("window.shiguangAiChat.open()"));
        aiMenu.DropDownItems.Add("连接设置", null, (s, e) => Script("window.shiguangAiChat.open(true)"));
        menu.Items.AddRange(new ToolStripItem[] { saveMenu, file, aiMenu, viewMenu, data });
        MainMenuStrip = menu;
        UpdateInterfaceLanguage(!System.Globalization.CultureInfo.CurrentUICulture.Name.StartsWith("zh", StringComparison.OrdinalIgnoreCase));
        var panel = new Panel { Dock = DockStyle.Fill };
        web.Dock = DockStyle.Fill;
        web.DefaultBackgroundColor = Color.White;
        panel.Controls.Add(web);
        panel.Controls.Add(loading);
        loading.BringToFront();
        Controls.Add(panel);
        Controls.Add(menu);
        Load += Initialize;
        FormClosing += OnClosing;
        FormClosed += (s, e) => { ForgetGitPassphrase(); ai.Dispose(); if (showTimer != null) showTimer.Dispose(); web.Dispose(); };
        showTimer = new System.Threading.Timer(s => {
            if (Program.ShowEvent.WaitOne(0) && IsHandleCreated && !IsDisposed)
                BeginInvoke((Action)(() => { if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal; Show(); Activate(); }));
        }, null, 300, 300);
    }

    ToolStripMenuItem FileTransferMenu(string title, string label, string direction)
    {
        var menu = new ToolStripMenuItem(title);
        menu.DropDownItems.Add(label + "日记本", null, (s, e) => Script("window.shiguangTransfer.open('" + direction + "','book')"));
        menu.DropDownItems.Add(label + "日记", null, (s, e) => Script("window.shiguangTransfer.open('" + direction + "','note')"));
        return menu;
    }

    ToolStripMenuItem SaveMenu(string title)
    {
        var menu = new ToolStripMenuItem(title);
        var local = new ToolStripMenuItem("本地保存");
        local.DropDownItems.Add("立即保存  Ctrl+S", null, (s, e) => Script("window.shiguangSaveLocal()"));
        local.DropDownItems.Add("备份全部记录  Ctrl+Shift+S", null, (s, e) => Script("document.querySelector('#backup').click()"));
        var remote = new ToolStripMenuItem("远程保存");
        remote.DropDownItems.Add("Git 导出 / 导入", null, (s, e) => Script("window.shiguangFeatures.openGit('export')"));
        menu.DropDownItems.AddRange(new ToolStripItem[] { local, remote });
        return menu;
    }

    static readonly Dictionary<string, string> EnglishMenus = new Dictionary<string, string>
    {
        {"保存(&S)", "&Save"}, {"文件(&F)", "&File"}, {"查看(&V)", "&View"}, {"数据(&D)", "&Data"}, {"AI(&A)", "&AI"},
        {"新建日记本", "New notebook"}, {"新建日记  Ctrl+N", "New entry  Ctrl+N"}, {"导入", "Import"},
        {"本地导入", "Import from files"}, {"导入日记本", "Import notebook"}, {"导入日记", "Import entry"},
        {"远程导入（Git）", "Remote import (Git)"}, {"导出", "Export"}, {"导出文件", "Export files"},
        {"导出日记本", "Export notebook"}, {"导出日记", "Export entry"}, {"保存", "Save"}, {"本地保存", "Save locally"},
        {"立即保存  Ctrl+S", "Save now  Ctrl+S"}, {"备份全部记录  Ctrl+Shift+S", "Back up all entries  Ctrl+Shift+S"},
        {"远程保存", "Remote save"}, {"Git 导出 / 导入", "Git export / import"},
        {"打开数据文件夹", "Open data folder"}, {"在数据目录打开终端", "Open data folder in Terminal"},
        {"打开自动备份文件夹", "Open automatic backup folder"}, {"恢复NoteOne JSON 备份", "Restore a NoteOne JSON backup"},
        {"折叠 / 展开日记本", "Toggle notebooks"}, {"折叠 / 展开笔记列表", "Toggle entry list"},
        {"可视化排版", "Edit"}, {"只读阅读", "Read only"}, {"恢复完整布局", "Reset layout"},
        {"界面语言", "Interface language"}, {"草稿", "Draft"}, {"草稿本", "Drafts"},
        {"AI 聊天", "AI chat"}, {"连接设置", "Connection settings"}
    };
    bool english;
    string UI(string chinese, string englishText) { return english ? englishText : chinese; }
    void UpdateInterfaceLanguage(bool useEnglish)
    {
        english = useEnglish;
        Action<ToolStripItemCollection> visit = null;
        visit = items =>
        {
            foreach (ToolStripMenuItem item in items.OfType<ToolStripMenuItem>())
            {
                var chinese = (string)item.Tag ?? item.Text;
                item.Tag = chinese;
                string translation;
                item.Text = english && EnglishMenus.TryGetValue(chinese, out translation) ? translation : chinese;
                visit(item.DropDownItems);
            }
        };
        visit(MainMenuStrip.Items);
        loading.Text = UI("NoteOne\n\n正在打开你的日记…", "NoteOne\n\nOpening your journal…");
    }

    void ApplyTheme(string theme)
    {
        Color background = Color.FromArgb(244, 250, 255), foreground = Color.FromArgb(73, 107, 128);
        if (theme == "mint") { background = Color.FromArgb(244, 251, 247); foreground = Color.FromArgb(76, 109, 98); }
        else if (theme == "lavender") { background = Color.FromArgb(250, 248, 255); foreground = Color.FromArgb(105, 97, 127); }
        else if (theme == "gray") { background = Color.FromArgb(248, 250, 251); foreground = Color.FromArgb(94, 111, 123); }
        MainMenuStrip.BackColor = background; MainMenuStrip.ForeColor = foreground;
        Action<ToolStripItemCollection> visit = null;
        visit = items => { foreach (ToolStripItem item in items) { item.BackColor = background; item.ForeColor = foreground; var menu = item as ToolStripMenuItem; if (menu != null) { menu.DropDown.BackColor = background; menu.DropDown.ForeColor = foreground; visit(menu.DropDownItems); } } };
        visit(MainMenuStrip.Items);
    }
    string BackupDirectory { get { return Path.Combine(Program.DataRoot, "Backups"); } }
    static string Quote(string path) { return "\"" + path + "\""; }
    static void OpenTerminal(string directory)
    {
        string shell = Path.Combine(Environment.SystemDirectory, "WindowsPowerShell", "v1.0", "powershell.exe");
        var start = new ProcessStartInfo(shell, "-NoLogo") { UseShellExecute = false, WorkingDirectory = directory };
        using (var terminal = Process.Start(start)) { }
    }
    async void Script(string code)
    {
        if (!pageReady || gitBusy) return;
        try { await web.ExecuteScriptAsync("if (!window.shiguangFeatures?.isBusy() && !window.shiguangDeletion?.dialogOpen && !window.shiguangAiChat?.dialogOpen && !window.shiguangDrafts?.dialogOpen && !window.shiguangNoteGroups?.dialogOpen && !window.shiguangTransfer?.dialogOpen && !window.shiguangWorkspace?.dialogOpen) {" + code + "}"); }
        catch (Exception e) { MessageBox.Show(this, e.Message, "操作未完成"); }
    }

    async void Initialize(object sender, EventArgs args)
    {
        try
        {
            QaLog("Initializing WebView2");
            // Only explicit test launches expose localhost CDP, with a separate test profile.
            string options = Program.TestMode ? "--remote-debugging-port=9337 --remote-debugging-address=127.0.0.1" : null;
            var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Program.DataRoot, "Profile"), new CoreWebView2EnvironmentOptions(options));
            QaLog("Environment created");
            await web.EnsureCoreWebView2Async(env);
            QaLog("WebView2 ready");
            var core = web.CoreWebView2;
            core.Settings.AreDevToolsEnabled = Program.TestMode;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = true;
            core.SetVirtualHostNameToFolderMapping("shiguang.local", Path.Combine(Program.RuntimeRoot, "dist"), CoreWebView2HostResourceAccessKind.DenyCors);
            core.WebMessageReceived += Receive;
            core.NewWindowRequested += (s, e) => { e.Handled = true; OpenExternal(e.Uri); };
            core.NavigationStarting += (s, e) => {
                Uri uri;
                if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out uri) || uri.Scheme != "https" || uri.Host != "shiguang.local") { e.Cancel = true; OpenExternal(e.Uri); }
            };
            core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
            core.WebResourceRequested += (s, e) => {
                Uri uri;
                if (Uri.TryCreate(e.Request.Uri, UriKind.Absolute, out uri) && (uri.Scheme == "http" || uri.Scheme == "https") && uri.Host != "shiguang.local")
                    e.Response = env.CreateWebResourceResponse(null, 403, "External content blocked", "Content-Type: text/plain");
            };
            core.NavigationCompleted += async (s, e) => {
                QaLog("Navigation completed: " + e.IsSuccess + " " + e.WebErrorStatus);
                loading.Visible = !e.IsSuccess;
                if (!e.IsSuccess) loading.Text = "页面未能打开\n请关闭后重试。\n" + e.WebErrorStatus;
                if (e.IsSuccess && Program.TestMode && Program.QaScript != null && !qaStarted)
                {
                    qaStarted = true;
                    try { await Task.Delay(200); await core.ExecuteScriptAsync(File.ReadAllText(Program.QaScript, Encoding.UTF8)); }
                    catch (Exception error) { File.WriteAllText(Path.Combine(Program.DataRoot, "qa-host-error.txt"), error.Message); allowClose = true; Close(); }
                }
            };
            core.ProcessFailed += (s, e) => { pageReady = false; MessageBox.Show(this, "日记窗口暂时停止响应，请关闭并重新打开NoteOne。\n已经保存的记录仍在数据目录中。", "NoteOne"); };
            QaLog("Navigating");
            if (Program.TestMode && Program.QaScript != null)
                await core.AddScriptToExecuteOnDocumentCreatedAsync("addEventListener('error', e => chrome.webview.postMessage({kind:'qa-progress',text:String(e.message)+' '+e.filename+':'+e.lineno}));");
            core.Navigate(Home);
        }
        catch (Exception e)
        {
            if (Program.TestMode && Program.QaScript != null) { QaLog("Initialization failed: " + e.Message); File.WriteAllText(Path.Combine(Program.DataRoot, "qa-host-error.txt"), e.Message); allowClose = true; Close(); return; }
            loading.Text = "NoteOne无法打开\n\n请确认已安装 Microsoft Edge WebView2 Runtime。";
            MessageBox.Show(this, "启动失败：" + e.Message + "\n\n需要 Microsoft Edge WebView2 Runtime。\n下载地址：https://developer.microsoft.com/microsoft-edge/webview2/", "NoteOne", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    void QaLog(string message) { if (Program.TestMode && Program.QaScript != null) File.AppendAllText(Path.Combine(Program.DataRoot, "qa-host-log.txt"), DateTime.UtcNow.ToString("o") + " " + message + "\n"); }

    void OpenExternal(string url)
    {
        Uri uri;
        if (Uri.TryCreate(url, UriKind.Absolute, out uri) && (uri.Scheme == "https" || uri.Scheme == "http" || uri.Scheme == "mailto"))
        {
            try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }
            catch (Exception e) { MessageBox.Show(this, e.Message, "无法打开链接"); }
        }
    }

    void Reply(object message) { web.CoreWebView2.PostWebMessageAsJson(json.Serialize(message)); }

    void ForgetGitPassphrase()
    {
        gitPassphraseEnvelope = null;
        gitUnlockedKey = null;
    }

    bool IsGitKeyUnlocked(string key) { return gitPassphraseEnvelope != null && String.Equals(gitUnlockedKey, key, StringComparison.OrdinalIgnoreCase); }

    char[] PromptGitPassphrase(string key)
    {
        using (var dialog = new Form {
            Text = UI("输入 SSH 私钥密码", "Enter SSH key passphrase"), FormBorderStyle = FormBorderStyle.FixedDialog,
            MaximizeBox = false, MinimizeBox = false, ShowInTaskbar = false,
            ClientSize = new Size(460, 154), AutoScaleMode = AutoScaleMode.Dpi, StartPosition = FormStartPosition.CenterParent
        })
        {
            if (Program.TestMode && Program.TestHidden) dialog.Opacity = 0;
            var label = new Label { Text = UI("输入生成「" + Path.GetFileName(key) + "」时设置的密码。", "Enter the passphrase for “" + Path.GetFileName(key) + "”."), Bounds = new Rectangle(18, 16, 424, 24), AutoEllipsis = true };
            var password = new TextBox { Bounds = new Rectangle(18, 46, 424, 26), UseSystemPasswordChar = true, AccessibleName = "SSH 私钥密码" };
            var hint = new Label { Text = UI("密码仅在本次打开 NoteOne 期间使用。", "The passphrase is kept for this session."), Bounds = new Rectangle(18, 78, 424, 24) };
            var confirm = new Button { Text = UI("解锁私钥", "Unlock"), DialogResult = DialogResult.OK, Bounds = new Rectangle(258, 111, 88, 28), Enabled = false };
            var cancel = new Button { Text = UI("取消", "Cancel"), DialogResult = DialogResult.Cancel, Bounds = new Rectangle(354, 111, 88, 28) };
            password.TextChanged += (s, e) => confirm.Enabled = password.TextLength > 0;
            dialog.Controls.AddRange(new Control[] { label, password, hint, confirm, cancel });
            dialog.AcceptButton = confirm;
            dialog.CancelButton = cancel;
            dialog.ActiveControl = password;
            var answer = dialog.ShowDialog(this) == DialogResult.OK ? password.Text.ToCharArray() : null;
            password.Clear();
            return answer;
        }
    }

    async void Receive(object sender, CoreWebView2WebMessageReceivedEventArgs args)
    {
        if (!String.Equals(args.Source, Home, StringComparison.Ordinal)) return;
        string kind = "";
        string requestId = null;
        try
        {
            var message = json.Deserialize<Dictionary<string, object>>(args.WebMessageAsJson);
            kind = message["kind"] as string;
            object id;
            if (message.TryGetValue("id", out id)) requestId = id as string;
            if (Program.TestMode && Program.QaScript != null && kind == "qa-progress") { File.AppendAllText(Path.Combine(Program.DataRoot, "qa-progress.txt"), (string)message["text"] + "\n", Encoding.UTF8); return; }
            if (Program.TestMode && Program.QaScript != null && kind == "qa-screenshot")
            {
                string name = Path.GetFileName((string)message["name"]);
                using (var stream = File.Create(Path.Combine(Program.DataRoot, name))) await web.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, stream);
                Reply(new { kind = "qa-ack", id = message["id"] }); return;
            }
            if (Program.TestMode && Program.QaScript != null && kind == "qa-finished")
            {
                File.WriteAllText(Path.Combine(Program.DataRoot, "qa-result.json"), json.Serialize(message["result"]), new UTF8Encoding(false));
                if (message.ContainsKey("text") && message["text"] is string) SaveSnapshot((string)message["text"]);
                allowClose = true; Close(); return;
            }
            if (kind == "ready") { pageReady = true; return; }
            if (kind == "ui-language") { UpdateInterfaceLanguage((string)message["language"] == "en"); return; }
            if (kind == "open-web-preview")
            {
                string language = message["language"] as string;
                string source = message["source"] as string;
                if ((language == "html" || language == "javascript") && source != null)
                {
                    if (previewWindow != null && !previewWindow.IsDisposed) previewWindow.Close();
                    previewWindow = new WebPreview(language, source);
                    if (Program.TestHidden) { previewWindow.ShowInTaskbar = false; previewWindow.Opacity = 0; }
                    previewWindow.Show(this);
                }
                return;
            }
            if (kind.StartsWith("ai-")) { await ReceiveAi(kind.Substring(3), message); return; }
            if (kind == "appearance-theme") { ApplyTheme(message["theme"] as string); return; }
            if (kind == "dayone-select")
            {
                using (var picker = new OpenFileDialog { Title = UI("选择日记 JSON 或 ZIP", "Choose a journal JSON or ZIP file"), Filter = UI("日记导出", "Journal exports") + " (*.json;*.zip)|*.json;*.zip", Multiselect = true, RestoreDirectory = true })
                {
                    if (picker.ShowDialog(this) != DialogResult.OK) { Reply(new { kind = "dayone-cancelled" }); return; }
                    string[] paths = picker.FileNames;
                    fileBusy = true;
                    try { var package = await Task.Run(() => DayOnePackage.Read(paths)); Reply(new { kind = "dayone-package", package = package }); }
                    finally { fileBusy = false; }
                }
                return;
            }
            if (kind == "git-key-select")
            {
                using (var picker = new OpenFileDialog { Title = UI("选择 SSH 私钥（不是 .pub 公钥）", "Choose an SSH private key"), Filter = UI("所有文件", "All files") + " (*.*)|*.*", RestoreDirectory = true })
                {
                    if (picker.ShowDialog(this) == DialogResult.OK)
                    {
                        if (!IsGitKeyUnlocked(picker.FileName)) ForgetGitPassphrase();
                        Reply(new { kind = "git-key-selected", path = picker.FileName, keyUnlocked = IsGitKeyUnlocked(picker.FileName) });
                    }
                }
                return;
            }
            if (kind == "git-key-clear") { if (!gitBusy) ForgetGitPassphrase(); return; }
            if (kind == "git-passphrase")
            {
                if (gitBusy) throw new IOException("已有 Git 操作正在进行。");
                string key = message["keyPath"] as string;
                if (String.IsNullOrWhiteSpace(key) || !Path.IsPathRooted(key) || !File.Exists(key) || key.EndsWith(".pub", StringComparison.OrdinalIgnoreCase))
                    throw new IOException("请先选择有效的 SSH 私钥文件。");
                gitBusy = true;
                char[] candidate = null;
                try
                {
                    candidate = PromptGitPassphrase(key);
                    if (candidate == null)
                    {
                        Reply(new { kind = "git-passphrase-result", message = "已取消。", keyUnlocked = IsGitKeyUnlocked(key) });
                        return;
                    }
                    string envelope = SshAskPass.Protect(candidate);
                    Array.Clear(candidate, 0, candidate.Length);
                    candidate = null;
                    var engine = new GitSync(Program.DataRoot);
                    bool encrypted = await Task.Run(() => engine.VerifyPassphrase(key, envelope));
                    ForgetGitPassphrase();
                    if (encrypted)
                    {
                        gitUnlockedKey = key;
                        gitPassphraseEnvelope = envelope;
                    }
                    Reply(new { kind = "git-passphrase-result", keyUnlocked = encrypted,
                        message = encrypted ? "私钥密码已验证。现在可以测试连接。" : "这把私钥可以直接使用。现在可以测试连接。" });
                }
                finally
                {
                    if (candidate != null) Array.Clear(candidate, 0, candidate.Length);
                    gitBusy = false;
                }
                return;
            }
            if (kind == "git-config" || kind == "git-save")
            {
                var engine = GitEngine();
                bool save = kind == "git-save";
                if (save && gitBusy) throw new IOException("已有 Git 操作正在进行。");
                var config = save ? engine.SaveConfiguration((Dictionary<string, object>)message["config"]) : engine.Configuration();
                object key;
                config.TryGetValue("keyPath", out key);
                Reply(new { kind = save ? "git-config-saved" : "git-config-result", config, stagedSync = true,
                    pendingStage = !gitBusy && engine.HasPendingStage(), keyUnlocked = IsGitKeyUnlocked(key as string) });
                return;
            }
            if (kind == "git-terminal")
            {
                if (gitBusy) throw new IOException("已有 Git 操作正在进行。");
                gitBusy = true;
                try
                {
                    var config = (Dictionary<string, object>)message["config"];
                    var engine = GitEngine();
                    string workspace = await Task.Run(() => engine.PrepareTerminalDirectory(config));
                    OpenTerminal(workspace);
                    Reply(new { kind = "git-terminal-result" });
                }
                finally { gitBusy = false; }
                return;
            }
            if (kind == "git-test")
            {
                if (gitBusy) throw new IOException("已有 Git 操作正在进行。");
                gitBusy = true;
                try
                {
                    var engine = GitEngine();
                    var config = (Dictionary<string, object>)message["config"];
                    string result = await Task.Run(() => engine.TestConnection(config));
                    Reply(new { kind = "git-test-result", message = result });
                }
                finally { gitBusy = false; }
                return;
            }
            if (kind.StartsWith("git-sync-", StringComparison.Ordinal) || kind == "git-history" ||
                kind == "git-history-version" || kind == "git-recovery-checkpoint")
            {
                await ReceiveGitWorkflow(kind, message);
                return;
            }
            if (kind == "transfer-pdf")
            {
                if (fileBusy) throw new IOException("另一个文件操作正在进行。");
                fileBusy = true;
                try
                {
                    var pdf = await DocumentPdf.Render(web.Parent, web.CoreWebView2.Environment, (string)message["html"]);
                    Reply(new { kind = "transfer-pdf-result", id = requestId, ok = true, data = Convert.ToBase64String(pdf) });
                }
                finally { fileBusy = false; }
                return;
            }
            if (kind == "export-folder")
            {
                if (fileBusy) throw new IOException("另一个文件操作正在进行。");
                fileBusy = true;
                try
                {
                    using (var picker = new FolderBrowserDialog {
                        Description = UI("选择保存日记本的位置。NoteOne 会在其中新建文件夹。", "Choose a location for the exported notebook folder."),
                        SelectedPath = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),
                    })
                    {
                        if (picker.ShowDialog(this) != DialogResult.OK) { Reply(new { kind = "export-folder-result", id = requestId, ok = false }); return; }
                        string parent = picker.SelectedPath;
                        var files = json.ConvertToType<Dictionary<string, object>[]>(message["files"]);
                        string folder = await Task.Run(() => NotebookFolderExport.Write(parent, (string)message["name"], files));
                        Reply(new { kind = "export-folder-result", id = requestId, ok = true, folder });
                    }
                }
                finally { fileBusy = false; }
                return;
            }
            if (kind == "export")
            {
                string name = Path.GetFileName((string)message["name"]);
                foreach (char c in Path.GetInvalidFileNameChars()) name = name.Replace(c, '_');
                using (var dialog = new SaveFileDialog { FileName = name, Filter = "导出文件 (*" + Path.GetExtension(name) + ")|*" + Path.GetExtension(name) + "|所有文件 (*.*)|*.*", InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), RestoreDirectory = true, OverwritePrompt = true })
                {
                    if (dialog.ShowDialog(this) != DialogResult.OK) { Reply(new { kind = "export-result", id = requestId, ok = false }); return; }
                    object binary;
                    if (message.TryGetValue("data", out binary)) AtomicWrite(dialog.FileName, Convert.FromBase64String((string)binary));
                    else AtomicWrite(dialog.FileName, (string)message["text"]);
                    Reply(new { kind = "export-result", id = requestId, ok = true });
                }
            }
            if (kind == "snapshot" || kind == "close-ready")
            {
                string text = message.ContainsKey("text") ? message["text"] as string : null;
                if (text != null) SaveSnapshot(text);
                if (kind == "close-ready") { allowClose = true; Close(); }
            }
            if (kind == "close-blocked") { closing = false; MessageBox.Show(this, (string)message["message"], "暂时不能关闭", MessageBoxButtons.OK, MessageBoxIcon.Information); }
        }
        catch (Exception e)
        {
            closing = false;
            if (kind.StartsWith("git-")) Reply(new { kind = "git-error", message = e.Message });
            else if (kind.StartsWith("dayone-")) Reply(new { kind = "dayone-error", message = e.Message });
            else if (kind == "export" || kind == "export-folder" || kind == "transfer-pdf") Reply(new { kind = kind + "-result", id = requestId, ok = false, error = e.Message });
            else if (kind == "close-ready") MessageBox.Show(this, "自动备份未完成：" + e.Message + "\n请先手动导出备份。", "NoteOne");
            else Reply(new { kind = "snapshot-error" });
        }
    }

    GitSync GitEngine()
    {
        return new GitSync(Program.DataRoot, testing: Program.TestMode && Program.QaScript != null,
            unlockedKey: gitUnlockedKey, passphraseEnvelope: gitPassphraseEnvelope);
    }

    async Task ReceiveGitWorkflow(string kind, Dictionary<string, object> message)
    {
        if (gitBusy) throw new IOException("已有 Git 操作正在进行。");
        gitBusy = true;
        try
        {
            var engine = GitEngine();
            string token = message.ContainsKey("token") ? message["token"] as string : null;
            bool stage = kind != "git-sync-history" && kind != "git-sync-undo-preview" && kind != "git-sync-undo" &&
                kind.StartsWith("git-sync-", StringComparison.Ordinal);
            if (kind == "git-sync-start") Reply(new { kind = "git-progress", phase = "snapshotting" });
            object result = await Task.Run(() =>
            {
                switch (kind)
                {
                    case "git-sync-status": return engine.StageStatus();
                    case "git-sync-start":
                        string snapshot = (string)message["text"];
                        var state = json.Deserialize<Dictionary<string, object>>(snapshot);
                        SaveRecoveryCheckpoint(snapshot);
                        return engine.StartStaged(state, (string)message["mode"] != "import", (bool)message["manual"]);
                    case "git-sync-continue": return engine.ContinueStage(token);
                    case "git-sync-resolve": return engine.ResolveStage(token, ((System.Collections.IEnumerable)message["resolutions"]).Cast<object>());
                    case "git-sync-cancel": return engine.CancelStage(token);
                    case "git-sync-apply": return engine.ApplyStage(token);
                    case "git-sync-retry": return engine.RetryStage(token);
                    case "git-history": return engine.EntryHistory((string)message["id"]);
                    case "git-history-version": return engine.EntryVersion((string)message["id"], (string)message["commit"]);
                    case "git-sync-history": return engine.SyncHistory();
                    case "git-sync-undo-preview": return engine.UndoPreview(token, json.Deserialize<Dictionary<string, object>>((string)message["text"]));
                    case "git-sync-undo":
                        var current = (string)message["text"];
                        var undo = engine.UndoSync(token, ((System.Collections.IEnumerable)message["ids"]).Cast<object>(), json.Deserialize<Dictionary<string, object>>(current));
                        SaveRecoveryCheckpoint(current);
                        return undo;
                    case "git-recovery-checkpoint":
                        SaveRecoveryCheckpoint((string)message["text"]);
                        return new { ok = true };
                    default: throw new IOException("未知的 Git 操作。");
                }
            });
            Reply(new { kind = stage ? "git-stage" : kind + "-result", result = result });
        }
        finally { gitBusy = false; }
    }

    void SaveRecoveryCheckpoint(string text)
    {
        string directory = Path.Combine(BackupDirectory, "GitCheckpoints");
        Directory.CreateDirectory(directory);
        string name = DateTime.UtcNow.ToString("yyyyMMdd-HHmmss-fff") + "-" + Guid.NewGuid().ToString("N") + ".json";
        AtomicWrite(Path.Combine(directory, name), text);
        foreach (FileInfo old in new DirectoryInfo(directory).EnumerateFiles("*.json").OrderByDescending(file => file.Name).Skip(12))
            old.Delete();
    }

    async Task ReceiveAi(string action, Dictionary<string, object> message)
    {
        try
        {
            object result;
            bool test = false;
            switch (action)
            {
                case "read": result = ai.Describe(); break;
                case "save":
                    test = Object.Equals(message["test"], true);
                    result = ai.Save(message["profile"] as string, message["protocol"] as string, message["address"] as string, message["model"] as string,
                        message["key"] as string, Object.Equals(message["removeKey"], true));
                    break;
                case "test": result = await ai.Complete(null, true); break;
                case "chat": result = await ai.Complete(message["messages"], false, message["profile"] as string,
                    message["address"] as string, message["protocol"] as string, message["model"] as string); break;
                case "cancel": ai.Cancel(); return;
                default: return;
            }
            if (!IsDisposed && !Disposing) Reply(new { kind = "ai-result", action, ok = true, result, test });
        }
        catch (Exception e)
        {
            if (!IsDisposed && !Disposing)
                Reply(new { kind = "ai-result", action, ok = false, error = e is IOException ? e.Message : "AI 操作未完成，请检查连接设置后重试。" });
        }
    }

    internal static void AtomicWrite(string path, string text) { AtomicWrite(path, new UTF8Encoding(false).GetBytes(text)); }
    static void AtomicWrite(string path, byte[] bytes)
    {
        string temporary = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            using (var stream = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                stream.Write(bytes, 0, bytes.Length);
                stream.Flush(true);
            }
            if (File.Exists(path)) File.Replace(temporary, path, null);
            else File.Move(temporary, path);
        }
        finally { if (File.Exists(temporary)) File.Delete(temporary); }
    }
    void SaveSnapshot(string text)
    {
        var data = json.Deserialize<Dictionary<string, object>>(text);
        if (!data.ContainsKey("version") || Convert.ToInt32(data["version"]) != 1 || !data.ContainsKey("books") || !data.ContainsKey("entries")) throw new IOException("备份内容不完整");
        Directory.CreateDirectory(BackupDirectory);
        AtomicWrite(Path.Combine(BackupDirectory, "NoteOne自动备份-" + DateTime.Now.ToString("yyyy-MM-dd") + ".json"), text);
        var folder = new DirectoryInfo(BackupDirectory);
        var backups = folder.EnumerateFiles("NoteOne自动备份-????-??-??.json")
            .Concat(folder.EnumerateFiles("时日记自动备份-????-??-??.json"))
            .Concat(folder.EnumerateFiles("拾光自动备份-????-??-??.json"));
        foreach (var file in backups.OrderByDescending(f => f.Name.Substring(f.Name.IndexOf('-') + 1), StringComparer.Ordinal).Skip(14))
            file.Delete();
    }

    async void OnClosing(object sender, FormClosingEventArgs e)
    {
        if (allowClose || !pageReady || e.CloseReason == CloseReason.WindowsShutDown || e.CloseReason == CloseReason.TaskManagerClosing) return;
        e.Cancel = true;
        if (gitBusy || fileBusy) { MessageBox.Show(this, "导入或 Git 同步正在进行，请等操作结束后再关闭。", "NoteOne"); return; }
        if (closing) return;
        closing = true;
        try { await web.ExecuteScriptAsync("window.shiguangDesktopClose()"); }
        catch { closing = false; MessageBox.Show(this, "保存状态无法确认。请先导出全部备份再关闭。", "NoteOne"); }
    }
}
