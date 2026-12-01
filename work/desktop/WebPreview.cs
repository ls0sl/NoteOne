using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

sealed class WebPreview : Form
{
    const string Address = "https://shiguang-preview.invalid/index.html";
    const string PreviewHeaders = "Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\n" +
        "X-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\n" +
        "Content-Security-Policy: sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' data: blob:; " +
        "style-src 'unsafe-inline' data: blob:; img-src data: blob:; font-src data: blob:; media-src data: blob:; " +
        "base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

    readonly WebView2 web = new WebView2 { Dock = DockStyle.Fill };
    readonly Button reload = new Button { Text = "重新运行", AutoSize = true, Enabled = false };
    readonly Label status = new Label { Text = "正在准备预览…", AutoSize = true, Margin = new Padding(12, 8, 8, 0) };
    readonly TextBox console = new TextBox {
        Dock = DockStyle.Bottom, Height = 124, Multiline = true, ReadOnly = true,
        ScrollBars = ScrollBars.Vertical, Visible = false, Font = new Font("Consolas", 10)
    };
    readonly JavaScriptSerializer json = new JavaScriptSerializer();
    readonly byte[] page;
    bool navigationPending;

    public WebPreview(string language, string source)
    {
        Text = (language == "html" ? "HTML" : "JavaScript") + " 网页预览 · NoteOne";
        ClientSize = new Size(1050, 740);
        MinimumSize = new Size(520, 400);
        StartPosition = FormStartPosition.CenterParent;
        BackColor = Color.White;
        page = Encoding.UTF8.GetBytes(BuildDocument(language, source));

        var bar = new FlowLayoutPanel { Dock = DockStyle.Top, Height = 40, Padding = new Padding(8, 5, 8, 3) };
        bar.Controls.Add(reload);
        bar.Controls.Add(status);
        Controls.Add(web);
        Controls.Add(console);
        Controls.Add(bar);
        reload.Click += (s, e) => Run();
        Shown += Initialize;
        FormClosed += (s, e) => web.Dispose();
    }

    static string BuildDocument(string language, string source)
    {
        if (language == "javascript")
        {
            string script = Convert.ToBase64String(Encoding.UTF8.GetBytes(source));
            return "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\">" +
                "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>JavaScript 预览</title></head>" +
                "<body><div id=\"app\"></div><script src=\"data:text/javascript;charset=utf-8;base64," + script +
                "\"></script></body></html>";
        }

        // The HTML parser creates omitted html, head and body elements while preserving any supplied markup.
        source = source.TrimStart('\uFEFF');
        int start = 0;
        while (start < source.Length)
        {
            if (char.IsWhiteSpace(source[start])) { start++; continue; }
            if (source.IndexOf("<!--", start, StringComparison.Ordinal) != start) break;
            int end = source.IndexOf("-->", start + 4, StringComparison.Ordinal);
            if (end < 0) break;
            start = end + 3;
        }
        var firstTag = new Regex(@"\G<(?<name>!?[a-z]+)(?=[\s/>])", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        string tag = firstTag.Match(source, start).Groups["name"].Value.ToLowerInvariant();
        if (tag == "!doctype") return source;
        if (tag == "td" || tag == "th") source = "<table><tbody><tr>" + source + "</tr></tbody></table>";
        else if (tag == "tr") source = "<table><tbody>" + source + "</tbody></table>";
        else if (tag == "thead" || tag == "tbody" || tag == "tfoot" || tag == "caption" || tag == "colgroup")
            source = "<table>" + source + "</table>";
        return "<!doctype html>\n" + source;
    }

    async void Initialize(object sender, EventArgs args)
    {
        try
        {
            var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Program.DataRoot, "PreviewProfile"));
            if (IsDisposed) return;
            status.Text = "正在启动预览浏览器…";
            await web.EnsureCoreWebView2Async(env);
            if (IsDisposed) return;
            status.Text = "正在初始化预览…";
            var core = web.CoreWebView2;
            core.Settings.AreHostObjectsAllowed = false;
            core.Settings.IsWebMessageEnabled = false;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreDefaultScriptDialogsEnabled = false;
            core.NavigationStarting += (s, e) =>
            {
                e.Cancel = !navigationPending || e.Uri != Address;
                if (!e.Cancel) navigationPending = false;
            };
            core.FrameNavigationStarting += (s, e) => e.Cancel = true;
            core.NewWindowRequested += (s, e) => e.Handled = true;
            core.DownloadStarting += (s, e) => e.Cancel = true;
            core.LaunchingExternalUriScheme += (s, e) => e.Cancel = true;
            core.PermissionRequested += (s, e) => { e.SavesInProfile = false; e.State = CoreWebView2PermissionState.Deny; };
            core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
            core.WebResourceRequested += (s, e) =>
            {
                if (e.Request.Uri == Address && e.ResourceContext == CoreWebView2WebResourceContext.Document)
                    e.Response = env.CreateWebResourceResponse(new MemoryStream(page, false), 200, "OK", PreviewHeaders);
                else if (!e.Request.Uri.StartsWith("data:", StringComparison.OrdinalIgnoreCase) &&
                         !e.Request.Uri.StartsWith("blob:", StringComparison.OrdinalIgnoreCase))
                    e.Response = env.CreateWebResourceResponse(null, 403, "Offline preview", "Content-Type: text/plain");
            };
            core.NavigationCompleted += (s, e) =>
            {
                if (e.IsSuccess) status.Text = "离线预览 · 外部资源不可用";
                else if (e.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled)
                    status.Text = "网页未能加载：" + e.WebErrorStatus;
            };
            core.GetDevToolsProtocolEventReceiver("Runtime.consoleAPICalled").DevToolsProtocolEventReceived += ConsoleMessage;
            core.GetDevToolsProtocolEventReceiver("Runtime.exceptionThrown").DevToolsProtocolEventReceived += ScriptError;
            await core.CallDevToolsProtocolMethodAsync("Runtime.enable", "{}");
            if (IsDisposed) return;
            reload.Enabled = true;
            Run();
        }
        catch (Exception error)
        {
            if (!IsDisposed) status.Text = "无法打开预览：" + error.Message;
        }
    }

    void Run()
    {
        console.Clear();
        console.Visible = false;
        status.Text = "正在运行…";
        navigationPending = true;
        web.CoreWebView2.Navigate(Address);
    }

    static object Field(object value, string key)
    {
        object result;
        var map = value as Dictionary<string, object>;
        return map != null && map.TryGetValue(key, out result) ? result : null;
    }

    void ConsoleMessage(object sender, CoreWebView2DevToolsProtocolEventReceivedEventArgs args)
    {
        var message = ReadConsoleEvent(args);
        var values = Field(message, "args") as object[];
        if (values == null) return;
        var parts = new List<string>();
        foreach (var value in values)
            parts.Add(Convert.ToString(Field(value, "value") ?? Field(value, "description") ?? Field(value, "type")));
        AppendConsole("[" + Field(message, "type") + "] " + string.Join(" ", parts));
    }

    void ScriptError(object sender, CoreWebView2DevToolsProtocolEventReceivedEventArgs args)
    {
        var details = Field(ReadConsoleEvent(args), "exceptionDetails");
        var error = Field(Field(details, "exception"), "description") ?? Field(details, "text");
        if (error != null) AppendConsole("[错误] " + error);
    }

    object ReadConsoleEvent(CoreWebView2DevToolsProtocolEventReceivedEventArgs args)
    {
        if (console.TextLength >= 32000) return null;
        string raw = args.ParameterObjectAsJson;
        if (raw.Length > json.MaxJsonLength) { AppendConsole("[输出过长]"); return null; }
        return json.DeserializeObject(raw);
    }

    void AppendConsole(string text)
    {
        const int outputLimit = 32000;
        if (console.TextLength >= outputLimit) return;
        console.Visible = true;
        console.AppendText(text.Substring(0, Math.Min(text.Length, outputLimit - console.TextLength)) + Environment.NewLine);
    }
}
