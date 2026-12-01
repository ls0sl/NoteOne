package app.shiguang.journal;

import android.app.Activity;
import android.app.Dialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.view.ViewGroup;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class JournalActivity extends Activity {
    private static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final String HOME = ORIGIN + "/assets/index.html";
    private static final int FILE_PICKER = 1, IMPORT = 2, EXPORT = 3, EXPORT_TREE = 4, GIT_KEY = 5;
    private static final int MAX_CHARS = 64 * 1024 * 1024;
    private final ExecutorService files = Executors.newSingleThreadExecutor();
    private final StringBuilder incoming = new StringBuilder();
    private WebView web;
    private WebMessagePort channel;
    private AiClient ai;
    private AndroidGit git;
    private JSONObject pendingExport;
    private WebView printView;
    private ValueCallback<Uri[]> pendingFilePicker;
    private boolean importOpen;
    private boolean gitKeyPickerOpen;
    private boolean english;

    @Override public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        english = !Locale.getDefault().getLanguage().equals("zh");
        ai = new AiClient(getFilesDir(), this::reply);
        git = new AndroidGit(this, files, this::reply, this::selectGitKey);
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0)
            WebView.setWebContentsDebuggingEnabled(true);
        web = new WebView(this);
        configure(web);
        web.getSettings().setDomStorageEnabled(true);
        // Android's file input reads content: URIs granted by the system picker.
        web.getSettings().setAllowContentAccess(true);
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String path = uri.getEncodedPath();
                if (!"https".equals(uri.getScheme()) || !"appassets.androidplatform.net".equals(uri.getHost()) ||
                    uri.getPort() != -1 || path == null ||
                    !path.matches("/assets/(?:transfer-vendor/(?:[a-zA-Z0-9_-]+/)?)?[a-zA-Z0-9_][a-zA-Z0-9_.-]*") ||
                    !"GET".equals(request.getMethod())) return blocked();
                String file = path.substring("/assets/".length());
                try {
                    String type = file.endsWith(".js") || file.endsWith(".mjs") ? "application/javascript" :
                        file.endsWith(".css") ? "text/css" : file.endsWith(".html") ? "text/html" : "application/octet-stream";
                    return new WebResourceResponse(type, "UTF-8", getAssets().open("journal/" + file));
                } catch (Exception e) { return blocked(); }
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame()) return true;
                Uri uri = request.getUrl();
                if (uri.toString().startsWith(HOME + "#")) return false;
                String scheme = uri.getScheme();
                if (!"appassets.androidplatform.net".equals(uri.getHost()) &&
                    ("https".equals(scheme) || "http".equals(scheme) || "mailto".equals(scheme))) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); }
                    catch (ActivityNotFoundException e) { toast("没有可打开这个链接的应用"); }
                }
                return true;
            }
            @Override public void onPageFinished(WebView view, String url) {
                if (!HOME.equals(url) || channel != null) return;
                WebMessagePort[] pair = view.createWebMessageChannel();
                channel = pair[0];
                channel.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
                    @Override public void onMessage(WebMessagePort port, WebMessage message) {
                        receive(message.getData());
                    }
                });
                view.postWebMessage(new WebMessage("shiguang-native-v1", new WebMessagePort[]{pair[1]}), Uri.parse(ORIGIN));
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> result, FileChooserParams params) {
                if (fileDialogOpen()) { result.onReceiveValue(null); return true; }
                boolean imageOnly = false;
                for (String accepted : params.getAcceptTypes()) {
                    if (accepted.toLowerCase(Locale.ROOT).startsWith("image/")) { imageOnly = true; break; }
                }
                Intent picker = openDocument(imageOnly ? "image/*" : "*/*", params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                pendingFilePicker = result;
                if (!launch(picker, FILE_PICKER)) { pendingFilePicker = null; result.onReceiveValue(null); }
                return true;
            }
        });
        setContentView(web);
        web.loadUrl(HOME);
    }

    private static void configure(WebView view) {
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    }

    private static WebResourceResponse blocked() {
        return new WebResourceResponse("text/plain", "UTF-8", 403, "Blocked",
            Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    private void receive(String raw) {
        try {
            JSONObject frame = new JSONObject(raw);
            String part = frame.getString("part");
            if (incoming.length() + part.length() > MAX_CHARS) {
                incoming.setLength(0);
                toast("内容太大，请分批导出。");
                return;
            }
            incoming.append(part);
            if (!frame.getBoolean("end")) return;
            String assembled = incoming.toString();
            incoming.setLength(0);
            if (incoming.capacity() > 1024 * 1024) incoming.trimToSize();
            handle(new JSONObject(assembled));
        } catch (Exception e) { incoming.setLength(0); toast("本机操作未完成，请重试。"); }
    }

    private void handle(JSONObject message) throws JSONException {
        String kind = message.getString("kind");
        if (kind.startsWith("ai-")) {
            ai.handle(kind.substring(3), message);
            return;
        }
        if (kind.startsWith("git-")) {
            git.handle(kind, message);
            return;
        }
        switch (kind) {
            case "ui-language":
                english = message.optString("language").equals("en");
                break;
            case "export":
                startExport(message, false);
                break;
            case "export-folder":
                startExport(message, true);
                break;
            case "print-note":
                printNote(message);
                break;
            case "snapshot":
                saveSnapshot(message.getString("text"));
                break;
            case "snapshot-list":
                listSnapshots();
                break;
            case "snapshot-read":
                readSnapshot(message.getString("name"));
                break;
            case "dayone-select":
                startImport();
                break;
            case "open-web-preview":
                showPreview(message.optString("language"), message.optString("source"));
                break;
            case "copy-text":
                ClipboardManager clipboard = getSystemService(ClipboardManager.class);
                clipboard.setPrimaryClip(ClipData.newPlainText("NoteOne", message.getString("text")));
                toast(ui("已复制回复", "Reply copied"));
                break;
        }
    }

    private boolean fileDialogOpen() { return pendingFilePicker != null || importOpen || pendingExport != null || printView != null || gitKeyPickerOpen; }
    private void selectGitKey() {
        if (fileDialogOpen() || git.isBusy()) return;
        gitKeyPickerOpen = true;
        if (!launch(openDocument("*/*", false), GIT_KEY)) gitKeyPickerOpen = false;
    }
    private File backupFolder() { return new File(getNoBackupFilesDir(), "Backups"); }
    private static boolean snapshotName(String name) { return name.matches("(?:NoteOne|时日记)自动备份-\\d{4}-\\d{2}-\\d{2}\\.json"); }
    private File[] snapshots() {
        File[] backups = backupFolder().listFiles((dir, name) -> snapshotName(name));
        if (backups == null) return new File[0];
        java.util.Arrays.sort(backups, java.util.Comparator.comparing(File::getName).reversed());
        return backups;
    }
    private void listSnapshots() {
        files.execute(() -> {
            JSONArray names = new JSONArray();
            for (File backup : snapshots()) names.put(backup.getName());
            try { reply(object("kind", "snapshot-list-result", "names", names)); }
            catch (JSONException ignored) {}
        });
    }
    private void readSnapshot(String name) {
        files.execute(() -> {
            try {
                if (!snapshotName(name)) throw new IOException();
                File backup = new File(backupFolder(), name);
                if (!backup.isFile() || backup.length() > MAX_CHARS) throw new IOException();
                String text = new String(java.nio.file.Files.readAllBytes(backup.toPath()), StandardCharsets.UTF_8);
                reply(object("kind", "snapshot-read-result", "name", name, "text", text));
            } catch (Exception e) { emit("snapshot-read-result", "无法读取所选自动备份。"); }
        });
    }
    private void saveSnapshot(String text) {
        files.execute(() -> {
            try {
                JSONObject data = new JSONObject(text);
                if (data.getInt("version") != 1 || data.getJSONArray("books").length() == 0) throw new IOException();
                data.getJSONArray("entries");
                JournalGit.write(new File(backupFolder(), "NoteOne自动备份-" + java.time.LocalDate.now() + ".json"),
                    text.getBytes(StandardCharsets.UTF_8));
                File[] backups = snapshots();
                for (int i = 14; i < backups.length; i++) java.nio.file.Files.deleteIfExists(backups[i].toPath());
            } catch (Exception e) { emit("snapshot-error", "自动备份未完成。"); }
        });
    }
    private static Intent openDocument(String mime, boolean multiple) {
        return new Intent(Intent.ACTION_OPEN_DOCUMENT).setType(mime).addCategory(Intent.CATEGORY_OPENABLE)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION).putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple);
    }
    private boolean launch(Intent intent, int request) {
        try { startActivityForResult(intent, request); return true; }
        catch (ActivityNotFoundException e) { toast(ui("找不到系统文件选择器", "System file picker is unavailable")); return false; }
    }
    private void startImport() throws JSONException {
        if (fileDialogOpen()) { reply(object("kind","dayone-error","message","请先关闭其他文件对话框。")); return; }
        importOpen = true;
        if (!launch(openDocument("*/*", true), IMPORT)) {
            importOpen = false;
            reply(object("kind","dayone-cancelled"));
        }
    }
    private static String safeName(String name) {
        String safe = name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
        return safe.isEmpty() || ".".equals(safe) || "..".equals(safe) ? "NoteOne" : safe;
    }
    private static String mimeType(String name) {
        int dot = name.lastIndexOf('.');
        switch (dot == -1 ? "" : name.substring(dot + 1).toLowerCase(Locale.ROOT)) {
            case "json": return "application/json";
            case "zip": return "application/zip";
            case "html": return "text/html";
            case "md": return "text/markdown";
            case "docx": return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
            case "pptx": return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
            default: return "text/plain";
        }
    }
    private void transferReply(JSONObject request, boolean ok, String error, String folder, boolean print) {
        try {
            reply(object("kind", request.getString("kind") + "-result", "id", request.optString("id"),
                "ok", ok, "error", error, "folder", folder, "print", print));
        } catch (JSONException ignored) {}
    }
    private void startExport(JSONObject request, boolean folder) throws JSONException {
        if (fileDialogOpen()) { transferReply(request, false, "请先关闭其他文件对话框。", null, false); return; }
        String name = safeName(request.getString("name"));
        Intent picker = folder ? new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
            : new Intent(Intent.ACTION_CREATE_DOCUMENT).setType(mimeType(name)).addCategory(Intent.CATEGORY_OPENABLE)
                .putExtra(Intent.EXTRA_TITLE, name);
        picker.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        pendingExport = request;
        if (!launch(picker, folder ? EXPORT_TREE : EXPORT)) {
            pendingExport = null;
            transferReply(request, false, "系统文件选择器不可用。", null, false);
        }
    }
    private void writeExport(Uri uri, JSONObject file) throws IOException, JSONException {
        byte[] bytes = file.has("data") ? Base64.decode(file.getString("data"), Base64.DEFAULT)
            : file.getString("text").getBytes(StandardCharsets.UTF_8);
        try (OutputStream output = getContentResolver().openOutputStream(uri, "wt")) {
            if (output == null) throw new IOException("无法打开所选文件。");
            output.write(bytes);
        }
    }
    private String writeNotebook(Uri tree, JSONObject request) throws IOException, JSONException {
        JSONArray entries = request.getJSONArray("files");
        if (entries.length() > 5000) throw new IOException("日记本文件数超过导出上限。");
        Uri parent = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
        Uri folder = DocumentsContract.createDocument(getContentResolver(), parent,
            DocumentsContract.Document.MIME_TYPE_DIR, safeName(request.getString("name")));
        if (folder == null) throw new IOException("无法创建日记本文件夹。");
        String folderName = displayName(folder);
        for (int index = 0; index < entries.length(); index++) {
            JSONObject entry = entries.getJSONObject(index);
            String name = safeName(entry.getString("name"));
            Uri file = DocumentsContract.createDocument(getContentResolver(), folder, mimeType(name), name);
            if (file == null) throw new IOException("无法创建文件 " + name + "。");
            writeExport(file, entry);
        }
        return folderName;
    }
    private void printNote(JSONObject request) throws JSONException {
        if (fileDialogOpen()) { transferReply(request, false, "请先关闭其他文件对话框。", null, false); return; }
        String html = request.getString("html");
        String name = safeName(request.getString("name")).replaceFirst("\\.pdf$", "");
        WebView page = new WebView(this);
        printView = page;
        configure(page);
        page.getSettings().setJavaScriptEnabled(false);
        page.getSettings().setBlockNetworkLoads(true);
        page.setWebViewClient(new WebViewClient() {
            private boolean started;
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest resource) { return true; }
            @Override public void onPageFinished(WebView view, String url) {
                if (started || isDestroyed()) return;
                started = true;
                try {
                    PrintDocumentAdapter adapter = page.createPrintDocumentAdapter(name);
                    getSystemService(PrintManager.class).print(name, new PrintDocumentAdapter() {
                        @Override public void onStart() { adapter.onStart(); }
                        @Override public void onLayout(PrintAttributes old, PrintAttributes next, CancellationSignal cancel,
                                                       LayoutResultCallback callback, Bundle extras) {
                            adapter.onLayout(old, next, cancel, callback, extras);
                        }
                        @Override public void onWrite(PageRange[] pages, ParcelFileDescriptor destination,
                                                      CancellationSignal cancel, WriteResultCallback callback) {
                            adapter.onWrite(pages, destination, cancel, callback);
                        }
                        @Override public void onFinish() {
                            try { adapter.onFinish(); } finally { disposePrint(page); }
                        }
                    }, new PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build());
                    transferReply(request, true, null, null, true);
                } catch (RuntimeException e) {
                    disposePrint(page);
                    transferReply(request, false, "无法打开系统打印界面。", null, false);
                }
            }
        });
        page.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null);
    }
    private void disposePrint(WebView page) {
        if (printView == page) {
            printView = null;
            page.destroy();
        }
    }
    private static List<Uri> dataUris(Intent data) {
        List<Uri> result = new ArrayList<>();
        if (data == null) return result;
        ClipData clip = data.getClipData();
        if (clip != null)
            for (int index = 0; index < clip.getItemCount(); index++) {
                Uri uri = clip.getItemAt(index).getUri();
                if (uri != null && "content".equals(uri.getScheme())) result.add(uri);
            }
        else if (data.getData() != null && "content".equals(data.getData().getScheme())) result.add(data.getData());
        return result;
    }
    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        List<Uri> uris = result == RESULT_OK ? dataUris(data) : Collections.emptyList();
        if (request == FILE_PICKER) {
            ValueCallback<Uri[]> callback = pendingFilePicker;
            pendingFilePicker = null;
            if (callback != null) callback.onReceiveValue(uris.isEmpty() ? null : uris.toArray(new Uri[0]));
        } else if (request == GIT_KEY) {
            gitKeyPickerOpen = false;
            if (!uris.isEmpty()) git.selected(uris.get(0), displayName(uris.get(0)));
        } else if (request == IMPORT) {
            importOpen = false;
            if (uris.isEmpty()) emit("dayone-cancelled", null);
            else files.execute(() -> {
                try {
                    DayOneImporter importer = new DayOneImporter();
                    for (Uri uri : uris) {
                        try (InputStream stream = getContentResolver().openInputStream(uri)) {
                            importer.add(displayName(uri), stream);
                        }
                    }
                    reply(object("kind","dayone-package","package",importer.finish()));
                } catch (Exception e) { emit("dayone-error", e.getMessage()); }
            });
        } else if (request == EXPORT || request == EXPORT_TREE) {
            JSONObject export = pendingExport;
            pendingExport = null;
            if (export == null) return;
            if (uris.isEmpty()) { transferReply(export, false, null, null, false); return; }
            files.execute(() -> {
                try {
                    String folder = null;
                    if (request == EXPORT_TREE) folder = writeNotebook(uris.get(0), export);
                    else writeExport(uris.get(0), export);
                    transferReply(export, true, null, folder, false);
                } catch (Exception e) {
                    transferReply(export, false, request == EXPORT_TREE ?
                        "文件夹导出未完成。请检查目标位置是否可写。" : "无法写入所选文件。", null, false);
                }
            });
        }
    }
    private String displayName(Uri uri) {
        try (Cursor cursor = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst() && !cursor.isNull(0)) return cursor.getString(0);
        } catch (RuntimeException ignored) {}
        return "日记.json";
    }

    private void showPreview(String language, String source) {
        if (!"html".equals(language) && !"javascript".equals(language)) return;
        if (source.length() > 1000000) { toast("代码太长，无法打开预览"); return; }
        Dialog dialog = new Dialog(this, android.R.style.Theme_Material_Light_NoActionBar);
        WebView preview = new WebView(this);
        configure(preview);
        preview.getSettings().setBlockNetworkLoads(true);
        preview.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) { return true; }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) { return blocked(); }
        });
        String viewport = "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">" +
            "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; " +
            "script-src 'unsafe-inline' 'unsafe-eval' blob:; style-src 'unsafe-inline'; img-src data: blob:; form-action 'none'\">";
        String html = source;
        if ("javascript".equals(language)) {
            String literal = JSONObject.quote(source).replace("<", "\\u003c");
            html = viewport + "<pre id=\"output\" style=\"white-space:pre-wrap\"></pre><script>" +
                "const out=document.getElementById('output');function line(...p){out.append(p.map(String).join(' ')+'\\n')} " +
                "console.log=console.warn=console.error=line;window.addEventListener('error',e=>line(e.message));" +
                "try{(0,eval)(" + literal + ")}catch(e){line(e.message)}</script>";
        } else {
            java.util.regex.Matcher head = java.util.regex.Pattern.compile("(?i)<head(?:\\s[^>]*)?>").matcher(source);
            java.util.regex.Matcher root = java.util.regex.Pattern.compile("(?i)<html(?:\\s[^>]*)?>").matcher(source);
            if (head.find()) html = source.substring(0, head.end()) + viewport + source.substring(head.end());
            else if (root.find()) html = source.substring(0, root.end()) + "<head>" + viewport + "</head>" + source.substring(root.end());
            else {
                java.util.regex.Matcher doctype = java.util.regex.Pattern.compile("(?i)^\\s*<!doctype[^>]*>").matcher(source);
                html = doctype.find() ? source.substring(0, doctype.end()) + viewport + source.substring(doctype.end()) : viewport + source;
            }
        }
        dialog.setContentView(preview, new ViewGroup.LayoutParams(-1, -1));
        dialog.setOnDismissListener(ignored -> preview.destroy());
        preview.loadDataWithBaseURL("https://shiguang-preview.invalid/", html, "text/html", "UTF-8", null);
        dialog.show();
    }

    static JSONObject object(Object... fields) throws JSONException {
        JSONObject result = new JSONObject();
        for (int index = 0; index < fields.length; index += 2)
            result.put((String) fields[index], fields[index + 1] == null ? JSONObject.NULL : fields[index + 1]);
        return result;
    }
    private void emit(String kind, String message) {
        try { reply(object("kind", kind, "message", message == null ? "无法读取这个文件。" : message)); }
        catch (JSONException ignored) {}
    }
    private void reply(JSONObject data) {
        String raw = data.toString();
        runOnUiThread(() -> {
            if (channel == null || isDestroyed()) return;
            try {
                for (int start = 0; start < raw.length();) {
                    int end = Math.min(start + 48000, raw.length());
                    if (end < raw.length() && Character.isHighSurrogate(raw.charAt(end - 1))) end--;
                    channel.postMessage(new WebMessage(object("part", raw.substring(start, end), "end", end == raw.length()).toString()));
                    start = end;
                }
            } catch (JSONException | IllegalStateException e) { toast("无法更新页面，请重新打开NoteOne。"); }
        });
    }
    private void toast(String message) {
        runOnUiThread(() -> { if (!isDestroyed()) Toast.makeText(this, message, Toast.LENGTH_SHORT).show(); });
    }

    String ui(String chinese, String translation) { return english ? translation : chinese; }

    @Override public void onBackPressed() {
        if (web == null || channel == null) { super.onBackPressed(); return; }
        web.evaluateJavascript("window.shiguangAndroidBack?.() === true", answer -> {
            if (!"true".equals(answer)) super.onBackPressed();
        });
    }
    @Override protected void onDestroy() {
        if (pendingFilePicker != null) pendingFilePicker.onReceiveValue(null);
        if (channel != null) channel.close();
        channel = null;
        if (ai != null) ai.close();
        if (git != null) git.close();
        if (printView != null) disposePrint(printView);
        files.shutdownNow();
        if (web != null) {
            ViewGroup parent = (ViewGroup) web.getParent();
            if (parent != null) parent.removeView(web);
            web.destroy();
        }
        super.onDestroy();
    }
}
