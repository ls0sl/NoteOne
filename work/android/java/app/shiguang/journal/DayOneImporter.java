package app.shiguang.journal;

import android.util.Base64;
import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

import static app.shiguang.journal.JournalActivity.object;

final class DayOneImporter {
    private static final int LIMIT = 36 * 1024 * 1024;
    private final JSONArray documents = new JSONArray(), photos = new JSONArray(), warnings = new JSONArray();
    private int total, members;

    void add(String name, InputStream input) throws Exception {
        if (input == null) throw new IOException("无法打开选中的文件。");
        BufferedInputStream buffered = new BufferedInputStream(input);
        buffered.mark(4);
        int first = buffered.read(), second = buffered.read();
        buffered.reset();
        if (name.toLowerCase(Locale.ROOT).endsWith(".zip") || (first == 'P' && second == 'K')) {
            try (ZipInputStream zip = new ZipInputStream(buffered)) {
                ZipEntry item;
                while ((item = zip.getNextEntry()) != null) {
                    if (++members > 20000) throw new IOException("ZIP 内文件数量过多。");
                    if (item.isDirectory()) continue;
                    String path = item.getName();
                    consume(path, zip, path.startsWith("__MACOSX/"));
                }
            }
        } else consume(name, buffered, false);
    }

    private void consume(String path, InputStream stream, boolean skip) throws Exception {
        String name = path.replace('\\', '/');
        name = name.substring(name.lastIndexOf('/') + 1);
        int dot = name.lastIndexOf('.');
        String format = dot >= 0 ? name.substring(dot + 1).toLowerCase(Locale.ROOT) : "";
        boolean isJson = "json".equals(format);
        boolean isPicture = format.matches("jpg|jpeg|png|webp|gif");
        boolean known = !skip && (isJson || isPicture);
        ByteArrayOutputStream data = known ? new ByteArrayOutputStream() : null;
        byte[] buffer = new byte[16384];
        for (int count; (count = stream.read(buffer)) != -1;) {
            total += count;
            if (total > LIMIT) throw new IOException("导入内容超过 36 MB，请分批导出后再导入。");
            if (data != null) data.write(buffer, 0, count);
        }
        if (!known) {
            if (!skip && !format.isEmpty()) warnings.put(name + " 暂不支持展示，条目的附件元数据会保留。");
            return;
        }
        String stem = name.substring(0, dot);
        if (isJson) {
            try {
                String raw = new String(data.toByteArray(), StandardCharsets.UTF_8).replaceFirst("^\uFEFF", "");
                JSONObject entry = new JSONObject(raw);
                if (entry.optJSONArray("entries") == null) throw new IllegalArgumentException();
                documents.put(object("name", name, "journal", entry.optString("journalName", stem), "data", entry));
            } catch (Exception e) { throw new IOException(name + " 不符合日记导入格式（缺少 entries 数组或 JSON 无效）。"); }
        } else if (data.size() <= 20 * 1024 * 1024) {
            String mime = "jpg".equals(format) ? "jpeg" : format;
            photos.put(object("name", name, "stem", stem, "src",
                "data:image/" + mime + ";base64," + Base64.encodeToString(data.toByteArray(), Base64.NO_WRAP)));
        } else warnings.put(name + " 超过 20 MB，未导入这张图片。");
    }
    JSONObject finish() throws Exception {
        if (documents.length() == 0) throw new IOException("没有找到可导入的日记 JSON 文件。");
        return object("documents", documents, "photos", photos, "warnings", warnings);
    }

    static byte[] readLimited(InputStream input, int limit) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        for (int count; (count = input.read(buffer)) != -1;) {
            if (bytes.size() + count > limit) throw new IOException("接口返回的内容超过容量限制。");
            bytes.write(buffer, 0, count);
        }
        return bytes.toByteArray();
    }
}
