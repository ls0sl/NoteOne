package app.shiguang.journal;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import android.util.Base64;
import org.json.JSONArray;
import org.json.JSONObject;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

import static app.shiguang.journal.JournalActivity.object;

final class AiClient {
    private static final String KEY_ALIAS = "shiguang-ai-settings-v1";
    private static final Set<String> PROFILES = new HashSet<>(
        Arrays.asList("deepseek", "qwen", "glm", "kimi", "openai", "gemini", "claude", "ollama", "custom"));
    private final AtomicFile file;
    private final Consumer<JSONObject> reply;
    private final ExecutorService tasks = Executors.newSingleThreadExecutor();
    private Request active;
    private boolean closed;

    private static final class Request {
        final String action;
        volatile HttpURLConnection connection;
        volatile boolean cancelled;
        Request(String action) { this.action = action; }
        void cancel() {
            cancelled = true;
            HttpURLConnection open = connection;
            if (open != null) new Thread(open::disconnect, "Shiguang-AI-cancel").start();
        }
    }

    AiClient(File root, Consumer<JSONObject> reply) {
        file = new AtomicFile(new File(root, "ai-connections.json"));
        this.reply = reply;
    }

    synchronized void handle(String action, JSONObject message) {
        if (closed) return;
        if ("cancel".equals(action)) {
            if (active != null && ("chat".equals(active.action) || "test".equals(active.action))) active.cancel();
            return;
        }
        if (!Arrays.asList("read", "save", "test", "chat").contains(action)) return;
        if (active != null) { complete(action, null, false, "已有 AI 操作正在进行。"); return; }
        Request request = new Request(action);
        active = request;
        tasks.execute(() -> {
            Object answer = null;
            String error = null;
            try {
                switch (action) {
                    case "read": answer = describe(read()); break;
                    case "save": answer = save(message); break;
                    default: answer = chat(message, request, "test".equals(action)); break;
                }
            } catch (SocketTimeoutException e) { error = "等待模型回复超时，请重试。"; }
            catch (IOException e) { error = e.getMessage(); }
            catch (Exception e) { error = "AI 操作未完成，请检查连接设置后重试。"; }
            synchronized (AiClient.this) {
                active = null;
                if (!closed)
                    complete(action, answer, "save".equals(action) && message.optBoolean("test"),
                        request.cancelled ? "已停止等待回复。" : error);
            }
        });
    }

    private void complete(String action, Object result, boolean test, String error) {
        try { reply.accept(object("kind", "ai-result", "action", action, "ok", error == null, "result", result, "test", test, "error", error)); }
        catch (Exception ignored) {}
    }

    synchronized void close() {
        closed = true;
        if (active != null) active.cancel();
        tasks.shutdownNow();
    }

    private JSONObject read() throws Exception {
        if (!file.getBaseFile().exists()) return object("active", "custom", "connections", new JSONObject());
        return new JSONObject(new String(file.readFully(), StandardCharsets.UTF_8));
    }
    private static JSONObject describe(JSONObject settings) throws Exception {
        JSONObject saved = settings.getJSONObject("connections");
        JSONObject descriptions = new JSONObject();
        Iterator<String> keys = saved.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            JSONObject connection = saved.getJSONObject(key);
            descriptions.put(key, object("protocol", connection.getString("protocol"), "address", connection.getString("address"),
                "model", connection.getString("model"), "hasKey", !connection.optString("encryptedKey").isEmpty()));
        }
        return object("active", settings.getString("active"), "connections", descriptions);
    }

    private JSONObject save(JSONObject message) throws Exception {
        String profile = message.optString("profile");
        if (!PROFILES.contains(profile)) throw new IOException("请选择有效的服务预设。");
        String protocol = message.optString("protocol");
        String address = endpoint(protocol, message.optString("address")).toASCIIString();
        String model = message.optString("model").trim();
        if (model.length() == 0 || model.length() > 180 || model.matches("(?s).*[\\p{Cntrl}].*"))
            throw new IOException("请填写有效的模型 ID。");
        String key = message.optString("key").trim();
        if (key.length() > 4096 || (!key.isEmpty() && !key.matches("[!-~]+")))
            throw new IOException("API Key 中含有空格或无效字符。");
        JSONObject settings = read();
        JSONObject connections = settings.getJSONObject("connections");
        JSONObject previous = connections.optJSONObject(profile);
        String encrypted = "";
        if (!message.optBoolean("removeKey")) {
            if (!key.isEmpty()) encrypted = encrypt(key, profile, address);
            else if (previous != null && address.equals(previous.getString("address")) && protocol.equals(previous.getString("protocol")))
                encrypted = previous.optString("encryptedKey");
        }
        settings.put("active", profile);
        connections.put(profile, object("protocol", protocol, "address", address, "model", model, "encryptedKey", encrypted));
        FileOutputStream stream = file.startWrite();
        try {
            stream.write(settings.toString().getBytes(StandardCharsets.UTF_8));
            file.finishWrite(stream);
        } catch (Exception e) {
            file.failWrite(stream);
            throw e;
        }
        return describe(settings);
    }

    private static SecretKey storageKey(boolean create) throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        SecretKey existing = (SecretKey) store.getKey(KEY_ALIAS, null);
        if (existing != null) return existing;
        if (!create) throw new IOException("无法解密 API Key，请重新输入。");
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build());
        return generator.generateKey();
    }
    private static byte[] identity(String profile, String address) { return (profile + "\n" + address).getBytes(StandardCharsets.UTF_8); }
    private static String encrypt(String key, String profile, String address) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, storageKey(true));
        cipher.updateAAD(identity(profile, address));
        byte[] plain = key.getBytes(StandardCharsets.UTF_8);
        try {
            return Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP) + "." + Base64.encodeToString(cipher.doFinal(plain), Base64.NO_WRAP);
        } finally { Arrays.fill(plain, (byte)0); }
    }
    private static String decrypt(String envelope, String profile, String address) throws IOException {
        if (envelope.isEmpty()) return "";
        try {
            String[] parts = envelope.split("\\.", 2);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, storageKey(false), new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
            cipher.updateAAD(identity(profile, address));
            byte[] plain = cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP));
            try { return new String(plain, StandardCharsets.UTF_8); }
            finally { Arrays.fill(plain, (byte)0); }
        } catch (Exception e) { throw new IOException("无法解密本机保存的 API Key，请重新输入。"); }
    }

    private static boolean loopback(String host) {
        return "localhost".equalsIgnoreCase(host) || "127.0.0.1".equals(host) || "[::1]".equals(host);
    }
    private static URI endpoint(String protocol, String address) throws IOException {
        if (!"openai".equals(protocol) && !"anthropic".equals(protocol)) throw new IOException("请选择支持的接口格式。");
        try {
            address = address.trim();
            URI uri = new URI(address);
            if (address.length() > 1000 || uri.getHost() == null || uri.getUserInfo() != null || uri.getQuery() != null || uri.getFragment() != null ||
                !("https".equalsIgnoreCase(uri.getScheme()) || ("http".equalsIgnoreCase(uri.getScheme()) && loopback(uri.getHost()))))
                throw new IllegalArgumentException();
            String url = address.replaceFirst("/+$", "");
            String suffix = "anthropic".equals(protocol) ? "/messages" : "/chat/completions";
            if (!url.endsWith(suffix)) {
                if ("anthropic".equals(protocol) && !url.endsWith("/v1")) url += "/v1";
                url += suffix;
            }
            return new URI(url);
        } catch (Exception e) { throw new IOException("请填写有效的 HTTPS 接口地址。本机 localhost 可用 HTTP。"); }
    }

    private static JSONArray validateMessages(JSONArray messages) throws Exception {
        if (messages == null || messages.length() == 0 || messages.length() > 81 || messages.length() % 2 == 0)
            throw new IOException("对话已达到长度上限，请新建会话。");
        int length = 0;
        JSONArray result = new JSONArray();
        for (int index = 0; index < messages.length(); index++) {
            JSONObject item = messages.getJSONObject(index);
            String role = index % 2 == 0 ? "user" : "assistant";
            String content = item.getString("content");
            if (!role.equals(item.optString("role")) || content.trim().isEmpty()) throw new IOException("对话内容格式无效。");
            length += content.length();
            if (length > 160000) throw new IOException("对话文字太长，请缩短正文或新建会话。");
            result.put(object("role", role, "content", content));
        }
        return result;
    }

    private JSONObject chat(JSONObject message, Request request, boolean test) throws Exception {
        JSONObject settings = read();
        String profile = test ? settings.getString("active") : message.optString("profile");
        JSONObject config = settings.getJSONObject("connections").optJSONObject(profile);
        if (config == null) throw new IOException("请先保存 AI 连接设置。");
        String address = config.getString("address"), protocol = config.getString("protocol"), model = config.getString("model");
        if (!test && (!address.equals(message.optString("address")) || !protocol.equals(message.optString("protocol")) || !model.equals(message.optString("model"))))
            throw new IOException("这条会话的连接已变更，请恢复原连接或新建会话。");
        URI endpoint = endpoint(protocol, address);
        String key = decrypt(config.optString("encryptedKey"), profile, address);
        if (key.isEmpty() && !loopback(endpoint.getHost())) throw new IOException("请先填写并保存服务商 API Key。");
        boolean anthropic = "anthropic".equals(protocol);
        JSONArray messages = test ? new JSONArray().put(object("role", "user", "content", "请只回复 OK。")) :
            validateMessages(message.optJSONArray("messages"));
        JSONObject payload = object("model", model, "messages", messages, "stream", false);
        if (anthropic) payload.put("max_tokens", test ? 64 : 4096);
        HttpURLConnection call = (HttpURLConnection) endpoint.toURL().openConnection();
        request.connection = call;
        try {
            if (request.cancelled) throw new IOException("已停止等待回复。");
            call.setConnectTimeout(20000);
            call.setReadTimeout(120000);
            call.setInstanceFollowRedirects(false);
            call.setRequestMethod("POST");
            call.setDoOutput(true);
            call.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            if (anthropic) {
                if (!key.isEmpty()) call.setRequestProperty("x-api-key", key);
                call.setRequestProperty("anthropic-version", "2023-06-01");
            } else if (!key.isEmpty()) call.setRequestProperty("Authorization", "Bearer " + key);
            try (OutputStream stream = call.getOutputStream()) {
                stream.write(payload.toString().getBytes(StandardCharsets.UTF_8));
            }
            int code = call.getResponseCode();
            if (code < 200 || code >= 300) throw new IOException(apiError(code));
            try (InputStream stream = call.getInputStream()) {
                return parse(new JSONObject(new String(DayOneImporter.readLimited(stream, 2 * 1024 * 1024), StandardCharsets.UTF_8)), anthropic);
            }
        } catch (java.net.UnknownHostException | java.net.ConnectException | javax.net.ssl.SSLException e) {
            throw new IOException("无法连接模型服务，请检查网址、网络或 VPN。");
        } finally {
            request.connection = null;
            call.disconnect();
        }
    }

    private static String apiError(int code) {
        String details = "请检查服务商状态或稍后重试。";
        if (code == 401 || code == 403) details = "请检查 API Key 和模型调用权限。";
        else if (code == 400 || code == 404 || code == 422) details = "请检查接口地址、模型 ID 和接口格式。";
        else if (code == 429 || code == 402) details = "请检查调用频率、余额和账户额度。";
        else if (code >= 300 && code < 400) details = "接口返回重定向，请填写实际接口地址。";
        return "模型接口返回 HTTP " + code + "。" + details;
    }
    private static Long token(JSONObject usage, String field) {
        Object value = usage == null ? null : usage.opt(field);
        if (value instanceof Integer || value instanceof Long) {
            long count = ((Number) value).longValue();
            if (count >= 0 && count <= Integer.MAX_VALUE) return count;
        }
        return null;
    }
    private static long zero(Long value) { return value == null ? 0L : value; }
    private static JSONObject parse(JSONObject response, boolean anthropic) throws Exception {
        Object content = response.opt("content");
        if (!anthropic) {
            JSONArray choices = response.optJSONArray("choices");
            JSONObject choice = choices == null ? null : choices.optJSONObject(0);
            JSONObject message = choice == null ? null : choice.optJSONObject("message");
            content = message == null ? null : message.opt("content");
        }
        String text = content instanceof String ? (String) content : "";
        if (content instanceof JSONArray) {
            JSONArray blocks = (JSONArray) content;
            StringBuilder buffer = new StringBuilder();
            for (int index = 0; index < blocks.length(); index++) {
                JSONObject block = blocks.optJSONObject(index);
                if (block != null && "text".equals(block.optString("type"))) buffer.append(block.optString("text"));
            }
            text = buffer.toString();
        }
        if (text.trim().isEmpty()) throw new IOException("接口没有返回可显示的文字，请检查模型 ID 或接口格式。");
        JSONObject usage = response.optJSONObject("usage");
        Long input = token(usage, anthropic ? "input_tokens" : "prompt_tokens");
        Long output = token(usage, anthropic ? "output_tokens" : "completion_tokens");
        if (anthropic && input != null)
            input += zero(token(usage, "cache_creation_input_tokens")) + zero(token(usage, "cache_read_input_tokens"));
        Long total = anthropic ? null : token(usage, "total_tokens");
        if (total == null && input != null && output != null) total = input + output;
        return object("text", text, "usage", object("input", input, "output", output, "total", total));
    }
}
