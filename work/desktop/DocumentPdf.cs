using System;
using System.Drawing;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

static class DocumentPdf
{
    const string Address = "https://shiguang-print.invalid/note";
    const string Headers = "Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\n" +
        "Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'\r\n";

    public static async Task<byte[]> Render(Control container, CoreWebView2Environment environment, string html)
    {
        using (var renderer = new WebView2 { Location = new Point(-10000, 0), Size = new Size(794, 1123) })
        {
            container.Controls.Add(renderer);
            await renderer.EnsureCoreWebView2Async(environment);
            var core = renderer.CoreWebView2;
            core.Settings.IsScriptEnabled = false;
            core.Settings.IsWebMessageEnabled = false;
            core.Settings.AreHostObjectsAllowed = false;
            core.NavigationStarting += (s, e) => { e.Cancel = e.Uri != Address; };
            core.NewWindowRequested += (s, e) => { e.Handled = true; };
            core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
            byte[] page = Encoding.UTF8.GetBytes(html);
            core.WebResourceRequested += (s, e) =>
            {
                if (e.Request.Uri == Address && e.ResourceContext == CoreWebView2WebResourceContext.Document)
                    e.Response = environment.CreateWebResourceResponse(new MemoryStream(page, false), 200, "OK", Headers);
                else if (!e.Request.Uri.StartsWith("data:", StringComparison.OrdinalIgnoreCase))
                    e.Response = environment.CreateWebResourceResponse(null, 403, "Offline export", "Content-Type: text/plain");
            };
            var navigation = new TaskCompletionSource<bool>();
            core.NavigationCompleted += (s, e) => navigation.TrySetResult(e.IsSuccess);
            core.Navigate(Address);
            if (await Task.WhenAny(navigation.Task, Task.Delay(25000)) != navigation.Task || !await navigation.Task)
                throw new IOException("PDF 排版未能完成。");
            var settings = environment.CreatePrintSettings();
            settings.ShouldPrintBackgrounds = true;
            settings.ShouldPrintHeaderAndFooter = false;
            settings.PageWidth = 8.27;
            settings.PageHeight = 11.69;
            using (var pdf = await core.PrintToPdfStreamAsync(settings))
            using (var buffer = new MemoryStream())
            {
                await pdf.CopyToAsync(buffer);
                return buffer.ToArray();
            }
        }
    }
}
