package app.shiguang.journal;

import android.app.AlertDialog;
import android.net.Uri;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.text.InputType;
import android.widget.EditText;
import org.json.JSONObject;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.KeyStore;
import java.util.Arrays;
import java.util.concurrent.Executor;
import java.util.function.Consumer;

final class AndroidGit {
    private static final int KEY_LIMIT = 128 * 1024;
    private static final String KEY_ALIAS = "JournalGitIdentity";
    private final JournalActivity activity;
    private final Executor files;
    private final Consumer<JSONObject> reply;
    private final Runnable selectKey;
    private final File directory;
    private volatile boolean busy;
    private volatile boolean closed;
    private byte[] password;
    private String unlocked = "";

    AndroidGit(JournalActivity activity, Executor files, Consumer<JSONObject> reply, Runnable selectKey) {
        this.activity = activity; this.files = files; this.reply = reply; this.selectKey = selectKey;
        directory = new File(activity.getNoBackupFilesDir(), "Git");
    }

    boolean isBusy() { return busy; }

    void close() {
        closed = true;
        clearPassword();
    }

    private synchronized void clearPassword() {
        if (password != null) Arrays.fill(password, (byte) 0);
        password = null;
        unlocked = "";
    }

    private synchronized byte[] passwordFor(String key) {
        return key.equals(unlocked) && password != null ? password.clone() : null;
    }

    private synchronized boolean isUnlocked(String key) { return key.equals(unlocked) && password != null; }

    private synchronized void storePassword(String key, byte[] bytes) {
        clearPassword();
        if (!closed) { unlocked = key; password = bytes.clone(); }
    }

    private void send(String kind, Object... fields) {
        try { reply.accept(JournalActivity.object(fields).put("kind", kind)); }
        catch (Exception ignored) {}
    }

    private interface Operation { void run() throws Exception; }

    private void background(Operation action) {
        if (busy) { error(new IOException("已有 Git 操作正在进行。")); return; }
        busy = true;
        files.execute(() -> {
            try { action.run(); }
            catch (Exception e) { error(e); }
            finally { busy = false; }
        });
    }

    private void error(Exception failure) {
        String text = failure.getMessage();
        if (text == null || text.isEmpty()) text = "Git 操作未完成，请重试。";
        if (text.matches("(?is).*(Auth fail|publickey|Authentication failed).*"))
            text = "GitHub 未接受此私钥。请确认对应公钥已添加到有仓库权限的 GitHub 账号。";
        else if (text.matches("(?is).*(timed out|timeout).*"))
            text = "SSH 连接或仓库读取超时。请检查网络和所选端口。";
        else if (text.matches("(?is).*(reject HostKey|HostKey has been changed|UnknownHostKey).*"))
            text = "SSH 主机身份校验失败，请检查连接地址。";
        send("git-error", "message", text);
    }

    private JSONObject configuration() throws Exception {
        File file = new File(directory, "connection.json");
        if (!file.isFile()) return JournalActivity.object("remote", "", "sshPort", "22", "keyPath", "", "branch", "main");
        return new JSONObject(new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8));
    }

    private static String keyId(String path) throws IOException {
        int at = path.lastIndexOf(" · ");
        if (at < 0 || !path.substring(at + 3).matches("[a-f0-9]{32}")) throw new IOException("请先选择 SSH 私钥文件。");
        return path.substring(at + 3);
    }

    private File keyFile(String key) throws IOException { return new File(new File(directory, "keys"), keyId(key) + ".key"); }

    private static SecretKey identityEncryptionKey() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(KEY_ALIAS)) return (SecretKey) store.getKey(KEY_ALIAS, null);
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }

    private byte[] readKey(String id) throws Exception {
        File file = keyFile(id);
        if (!file.isFile()) throw new IOException("找不到已选 SSH 私钥，请重新选择。");
        byte[] encrypted = Files.readAllBytes(file.toPath());
        if (encrypted.length < 29 || encrypted.length > KEY_LIMIT + 28) throw new IOException("私钥文件数据无效。");
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, identityEncryptionKey(), new GCMParameterSpec(128, encrypted, 0, 12));
        return cipher.doFinal(encrypted, 12, encrypted.length - 12);
    }

    void selected(Uri uri, String displayName) {
        if (uri == null) return;
        background(() -> {
            if (displayName.toLowerCase(java.util.Locale.ROOT).endsWith(".pub")) throw new IOException("请选择私钥文件，.pub 是公钥。");
            byte[] bytes;
            try (InputStream input = activity.getContentResolver().openInputStream(uri);
                 ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                if (input == null) throw new IOException("无法读取私钥。");
                byte[] buffer = new byte[4096];
                int count;
                while ((count = input.read(buffer)) != -1) {
                    if (out.size() + count > KEY_LIMIT) throw new IOException("私钥文件过大。");
                    out.write(buffer, 0, count);
                }
                bytes = out.toByteArray();
                Arrays.fill(buffer, (byte) 0);
            }
            String filename = displayName.replaceAll("\\p{Cntrl}", "_");
            String path = filename.substring(0, Math.min(80, filename.length())) + " · " + JournalMerge.hash(bytes).substring(0, 32);
            try {
                JournalGit.checkKey(bytes);
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.ENCRYPT_MODE, identityEncryptionKey());
                byte[] ciphertext = cipher.doFinal(bytes);
                byte[] data = new byte[12 + ciphertext.length];
                System.arraycopy(cipher.getIV(), 0, data, 0, 12);
                System.arraycopy(ciphertext, 0, data, 12, ciphertext.length);
                JournalGit.write(keyFile(path), data);
            } finally { Arrays.fill(bytes, (byte) 0); }
            clearPassword();
            send("git-key-selected", "path", path, "keyUnlocked", false);
        });
    }

    private JournalGit engine(JSONObject config) throws Exception {
        String id = config.getString("keyPath");
        byte[] key = readKey(id), secret = passwordFor(id);
        try { return new JournalGit(new File(directory, JournalMerge.hash(config.getString("remote") + "\nmain").substring(0, 24)),
            config, key, secret); }
        finally {
            Arrays.fill(key, (byte) 0);
            if (secret != null) Arrays.fill(secret, (byte) 0);
        }
    }

    private void askPassword(String key) {
        EditText field = new EditText(activity);
        field.setSingleLine(true);
        field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        field.setHint(activity.ui("SSH 私钥密码", "SSH key passphrase"));
        AlertDialog prompt = new AlertDialog.Builder(activity).setTitle(activity.ui("解锁 SSH 私钥", "Unlock SSH private key")).setView(field)
            .setPositiveButton(activity.ui("解锁", "Unlock"), (dialog, choice) -> {
                ByteBuffer encoded = StandardCharsets.UTF_8.encode(CharBuffer.wrap(field.getText()));
                byte[] pass = new byte[encoded.remaining()];
                encoded.get(pass);
                if (encoded.hasArray()) Arrays.fill(encoded.array(), (byte) 0);
                field.getText().clear();
                background(() -> {
                    byte[] keyBytes = null;
                    try {
                        keyBytes = readKey(key);
                        boolean encrypted = JournalGit.verifyKey(keyBytes, pass);
                        if (encrypted) storePassword(key, pass);
                        send("git-passphrase-result", "keyUnlocked", encrypted,
                            "message", encrypted ? "私钥密码已验证，本次运行有效。" : "这把私钥可直接使用。");
                    } finally {
                        if (keyBytes != null) Arrays.fill(keyBytes, (byte) 0);
                        Arrays.fill(pass, (byte) 0);
                    }
                });
            })
            .setNegativeButton(activity.ui("取消", "Cancel"), (dialog, choice) ->
                send("git-passphrase-result", "keyUnlocked", isUnlocked(key), "message", "已取消。"))
            .create();
        prompt.setOnCancelListener(dialog -> send("git-passphrase-result", "keyUnlocked", isUnlocked(key), "message", "已取消。"));
        prompt.show();
    }

    void handle(String kind, JSONObject request) {
        if (kind.equals("git-key-select")) { selectKey.run(); return; }
        if (kind.equals("git-key-clear")) { clearPassword(); return; }
        if (kind.equals("git-passphrase")) { askPassword(request.optString("keyPath")); return; }
        if (kind.equals("git-ack")) {
            files.execute(() -> {
                try {
                    JournalGit.acknowledge(directory, request.getString("workspace"), request.getString("token"));
                    send("git-ack-result");
                } catch (Exception e) { error(e); }
            });
            return;
        }
        background(() -> {
            switch (kind) {
                case "git-config": {
                    JSONObject config = configuration();
                    send("git-config-result", "config", config, "keyUnlocked", isUnlocked(config.getString("keyPath")));
                    break;
                }
                case "git-save": {
                    JSONObject config = JournalGit.normalize(request.getJSONObject("config"));
                    String key = config.getString("keyPath");
                    if (!key.isEmpty() && !keyFile(key).isFile()) throw new IOException("找不到已选 SSH 私钥，请重新选择。");
                    JournalGit.write(new File(directory, "connection.json"), config.toString().getBytes(StandardCharsets.UTF_8));
                    send("git-config-saved", "config", config, "keyUnlocked", isUnlocked(config.getString("keyPath")));
                    break;
                }
                case "git-test":
                    send("git-test-result", "message", engine(JournalGit.normalize(request.getJSONObject("config"))).test());
                    break;
                case "git-import":
                case "git-sync": {
                    String text = request.getString("text");
                    JSONObject local = new JSONObject(text);
                    JournalGit.write(new File(directory, "同步前备份.json"), text.getBytes(StandardCharsets.UTF_8));
                    boolean upload = kind.equals("git-sync");
                    JSONObject result = engine(JournalGit.normalize(configuration())).synchronize(local, upload);
                    send("git-sync-result", "mode", upload ? "export" : "import", "result", result);
                    break;
                }
                default: throw new IOException("不支持此 Git 操作。");
            }
        });
    }
}
