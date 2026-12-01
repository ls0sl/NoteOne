package app.shiguang.journal;

import com.jcraft.jsch.JSch;
import com.jcraft.jsch.JSchException;
import com.jcraft.jsch.KeyPair;
import com.jcraft.jsch.Session;
import org.eclipse.jgit.api.Git;
import org.eclipse.jgit.api.TransportConfigCallback;
import org.eclipse.jgit.dircache.DirCache;
import org.eclipse.jgit.dircache.DirCacheEditor;
import org.eclipse.jgit.dircache.DirCacheEntry;
import org.eclipse.jgit.lib.CommitBuilder;
import org.eclipse.jgit.lib.Constants;
import org.eclipse.jgit.lib.FileMode;
import org.eclipse.jgit.lib.ObjectId;
import org.eclipse.jgit.lib.ObjectInserter;
import org.eclipse.jgit.lib.ObjectLoader;
import org.eclipse.jgit.lib.ObjectReader;
import org.eclipse.jgit.lib.PersonIdent;
import org.eclipse.jgit.lib.Ref;
import org.eclipse.jgit.lib.Repository;
import org.eclipse.jgit.revwalk.RevWalk;
import org.eclipse.jgit.storage.file.FileRepositoryBuilder;
import org.eclipse.jgit.transport.JschConfigSessionFactory;
import org.eclipse.jgit.transport.OpenSshConfig;
import org.eclipse.jgit.transport.PushResult;
import org.eclipse.jgit.transport.RefLeaseSpec;
import org.eclipse.jgit.transport.RefSpec;
import org.eclipse.jgit.transport.RemoteRefUpdate;
import org.eclipse.jgit.transport.SshTransport;
import org.eclipse.jgit.treewalk.TreeWalk;
import org.eclipse.jgit.treewalk.filter.PathFilter;
import org.eclipse.jgit.util.FS;
import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.Arrays;
import java.util.Collection;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class JournalGit {
    static final String MAIN = "refs/heads/main";
    private static final String FETCHED = "refs/remotes/origin/main";
    private static final String ROOT = "shiguang/";
    private static final String HOST_KEY = " ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl\n";
    private static final Pattern REMOTE = Pattern.compile(
        "^(?:git@github\\.com:|ssh://git@github\\.com(?::22)?/|ssh://git@ssh\\.github\\.com:443/)([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)$");
    private static final Pattern NOTE = Pattern.compile("shiguang/entries/[a-f0-9]{64}\\.json");
    private static final Pattern TOMBSTONE = Pattern.compile("shiguang/tombstones/[a-f0-9]{64}\\.json");
    private static final int STATE_LIMIT = 55 * 1024 * 1024;
    private static final int TIMEOUT_SECONDS = 35;
    static {
        // Android packaging uses the base JSch classes. Keep its Ed25519 and X25519
        // implementation independent of the Java provider installed on the device.
        JSch.setConfig("ssh-ed25519", "com.jcraft.jsch.bc.SignatureEd25519");
        JSch.setConfig("keypairgen.eddsa", "com.jcraft.jsch.bc.KeyPairGenEdDSA");
        JSch.setConfig("keypairgen_fromprivate.eddsa", "com.jcraft.jsch.bc.KeyPairGenEdDSA");
        JSch.setConfig("xdh", "com.jcraft.jsch.bc.XDH");
    }
    private final File workspace;
    private final String remote;
    private final TransportConfigCallback transport;

    static JSONObject normalize(JSONObject input) throws Exception {
        String address = input.optString("remote").trim();
        Matcher match = REMOTE.matcher(address);
        if (!match.matches()) throw new IOException("请输入 GitHub SSH 仓库地址，例如 git@github.com:用户名/仓库.git。");
        String port = address.startsWith("ssh://git@ssh.github.com:443/") ? "443" : input.optString("sshPort", "22");
        if (!port.equals("22") && !port.equals("443")) throw new IOException("请选择 SSH 端口 22 或 443。");
        return new JSONObject().put("remote", "git@github.com:" + match.group(1)).put("sshPort", port)
            .put("keyPath", input.optString("keyPath")).put("branch", "main");
    }

    private static String configuredAddress(JSONObject config) {
        String path = config.optString("remote").substring("git@github.com:".length());
        return ("443".equals(config.optString("sshPort")) ? "ssh://git@ssh.github.com:443/" : "ssh://git@github.com:22/") + path;
    }

    static boolean verifyKey(byte[] key, byte[] password) throws Exception {
        KeyPair pair = KeyPair.load(new JSch(), key, null);
        try {
            boolean encrypted = pair.isEncrypted();
            if (encrypted && password == null) throw new IOException("此私钥已加密，请先输入私钥密码。");
            if (encrypted && !pair.decrypt(password)) throw new IOException("私钥密码不正确。");
            return encrypted;
        } finally { pair.dispose(); }
    }

    static void checkKey(byte[] key) throws JSchException {
        KeyPair pair = KeyPair.load(new JSch(), key, null);
        pair.dispose();
    }

    JournalGit(File workspace, JSONObject config, byte[] key, byte[] password) throws Exception {
        this(workspace, configuredAddress(config), sshConfiguration(key, password));
    }

    // The local Git protocol is used by the interoperability tests.
    JournalGit(File workspace, String remote, TransportConfigCallback transport) {
        this.workspace = workspace; this.remote = remote; this.transport = transport;
    }

    private static TransportConfigCallback sshConfiguration(byte[] key, byte[] password) throws Exception {
        return sshConfiguration(key, password, "github.com" + HOST_KEY + "[ssh.github.com]:443" + HOST_KEY);
    }

    static TransportConfigCallback sshConfiguration(byte[] key, byte[] password, String knownHosts) throws Exception {
        if (key == null) throw new IOException("请先选择 SSH 私钥文件。");
        verifyKey(key, password);
        JSch jsch = new JSch();
        jsch.setKnownHosts(new ByteArrayInputStream(knownHosts.getBytes(StandardCharsets.US_ASCII)));
        jsch.addIdentity("journal-key", key, null, password);
        JschConfigSessionFactory factory = new JschConfigSessionFactory() {
            @Override protected JSch getJSch(OpenSshConfig.Host host, FS fs) { return jsch; }
            @Override protected void configure(OpenSshConfig.Host host, Session session) {
                session.setConfig("StrictHostKeyChecking", "yes");
                session.setConfig("PreferredAuthentications", "publickey");
                session.setConfig("server_host_key", "ssh-ed25519");
                session.setConfig("kex", "curve25519-sha256,ecdh-sha2-nistp256,diffie-hellman-group14-sha256");
                session.setConfig("max_auth_tries", "1");
            }
        };
        return value -> ((SshTransport) value).setSshSessionFactory(factory);
    }

    private Repository open() throws IOException {
        ensureDirectory(workspace);
        Repository repository = new FileRepositoryBuilder().setGitDir(new File(workspace, "repository.git")).setBare().build();
        try {
            if (!repository.getObjectDatabase().exists()) repository.create(true);
            return repository;
        } catch (IOException e) { repository.close(); throw e; }
    }

    private ObjectId remoteTip() throws Exception {
        Collection<Ref> heads = Git.lsRemoteRepository().setRemote(remote).setHeads(true).setTimeout(TIMEOUT_SECONDS)
            .setTransportConfigCallback(transport).call();
        for (Ref ref : heads) if (MAIN.equals(ref.getName())) return ref.getObjectId();
        if (!heads.isEmpty()) throw new IOException("远程仓库已有分支，但没有 main 分支。");
        return null;
    }

    String test() throws Exception {
        return remoteTip() == null ? "SSH 连接成功。仓库目前为空，首次 Git 导出会创建 main 分支。"
            : "SSH 连接成功，已读取 main 分支。";
    }

    private static void ensureDirectory(File directory) throws IOException {
        if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("无法创建应用数据目录。");
    }

    static void write(File target, byte[] bytes) throws IOException {
        ensureDirectory(target.getParentFile());
        File temporary = File.createTempFile(".journal-", ".tmp", target.getParentFile());
        try {
            Files.write(temporary.toPath(), bytes);
            try {
                Files.move(temporary.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
            } catch (AtomicMoveNotSupportedException e) {
                Files.move(temporary.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING);
            }
        } finally { Files.deleteIfExists(temporary.toPath()); }
    }

    private static String read(File file) throws IOException {
        if (file.length() > STATE_LIMIT) throw new IOException("记录超过手机单次同步上限。");
        return new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
    }

    private static byte[] serialize(Object object) { return object.toString().getBytes(StandardCharsets.UTF_8); }

    private static String journalField(String path) {
        if ((ROOT + "books.json").equals(path)) return "books";
        if ((ROOT + "book-tombstones.json").equals(path)) return "bookTombstones";
        if ((ROOT + "note-groups.json").equals(path)) return "noteGroups";
        if (NOTE.matcher(path).matches()) return "entries";
        if (TOMBSTONE.matcher(path).matches()) return "tombstones";
        return null;
    }

    private static JSONObject readRemote(Repository repo, ObjectId tree, boolean requireJournal) throws Exception {
        JSONObject state = JournalMerge.empty();
        long total = 0;
        int count = 0;
        if (tree != null) try (TreeWalk walk = new TreeWalk(repo)) {
            walk.addTree(tree);
            walk.setRecursive(true);
            walk.setFilter(PathFilter.create("shiguang"));
            while (walk.next()) {
                String key = journalField(walk.getPathString());
                if (key == null) continue;
                if (++count > 30000) throw new IOException("仓库笔记数量过多，请分仓同步。");
                ObjectLoader blob = repo.open(walk.getObjectId(0), Constants.OBJ_BLOB);
                total += blob.getSize();
                if (total > STATE_LIMIT) throw new IOException("仓库日记超过手机单次同步体积上限。");
                String json = new String(blob.getBytes(STATE_LIMIT), StandardCharsets.UTF_8);
                if (key.equals("entries") || key.equals("tombstones")) {
                    JSONObject record = new JSONObject(json);
                    if (key.equals("entries")) {
                        for (String field : new String[]{"id", "title", "date", "book", "tags", "mood", "html"})
                            if (!(record.opt(field) instanceof String)) throw new IOException("仓库日记格式无效。");
                    }
                    state.getJSONArray(key).put(record);
                } else state.put(key, new JSONArray(json));
            }
        }
        if (requireJournal && count == 0) throw new IOException("远程 main 分支还没有可导入的NoteOne数据。");
        return state;
    }

    private static void setBlob(DirCacheEditor editor, ObjectInserter inserter, String path, Object content) throws IOException {
        ObjectId blob = inserter.insert(Constants.OBJ_BLOB, serialize(content));
        editor.add(new DirCacheEditor.PathEdit(path) {
            @Override public void apply(DirCacheEntry entry) { entry.setFileMode(FileMode.REGULAR_FILE); entry.setObjectId(blob); }
        });
    }

    private static ObjectId commit(Repository repo, ObjectId parent, ObjectId priorTree, JSONObject merged) throws Exception {
        try (ObjectReader reader = repo.newObjectReader(); ObjectInserter inserter = repo.newObjectInserter()) {
            DirCache index = priorTree == null ? DirCache.newInCore() : DirCache.read(reader, priorTree);
            DirCacheEditor editor = index.editor();
            setBlob(editor, inserter, ROOT + "books.json", merged.getJSONArray("books"));
            setBlob(editor, inserter, ROOT + "book-tombstones.json", merged.getJSONArray("bookTombstones"));
            if (merged.getJSONArray("noteGroups").length() > 0)
                setBlob(editor, inserter, ROOT + "note-groups.json", merged.getJSONArray("noteGroups"));
            for (String key : Arrays.asList("entries", "tombstones")) {
                String prefix = ROOT + key + "/";
                Map<String, JSONObject> entries = JournalMerge.records(merged, key, "id");
                java.util.Set<String> names = new java.util.HashSet<>();
                for (Map.Entry<String, JSONObject> record : entries.entrySet()) {
                    String path = prefix + JournalMerge.hash(record.getKey()) + ".json";
                    names.add(path);
                    setBlob(editor, inserter, path, record.getValue());
                }
                Pattern managed = key.equals("entries") ? NOTE : TOMBSTONE;
                for (DirCacheEntry entry : index.getEntriesWithin(prefix)) {
                    String path = entry.getPathString();
                    if (managed.matcher(path).matches() && !names.contains(path)) editor.add(new DirCacheEditor.DeletePath(path));
                }
            }
            editor.finish();
            ObjectId tree = index.writeTree(inserter);
            if (tree.equals(priorTree)) return parent;
            PersonIdent identity = new PersonIdent("NoteOne", "shiguang@local.invalid");
            CommitBuilder commit = new CommitBuilder();
            commit.setTreeId(tree);
            if (parent != null) commit.setParentId(parent);
            commit.setAuthor(identity);
            commit.setCommitter(identity);
            commit.setMessage("Sync Shiriji journals");
            ObjectId result = inserter.insert(commit);
            inserter.flush();
            return result;
        }
    }

    private boolean push(Git git, ObjectId commit, ObjectId parent) throws Exception {
        String expect = parent == null ? ObjectId.zeroId().name() : parent.name();
        Iterable<PushResult> results = git.push().setRemote(remote).setTimeout(TIMEOUT_SECONDS)
            .setTransportConfigCallback(transport).setRefSpecs(new RefSpec(commit.name() + ":" + MAIN))
            .setRefLeaseSpecs(new RefLeaseSpec(MAIN, expect)).call();
        for (PushResult result : results) {
            RemoteRefUpdate update = result.getRemoteUpdate(MAIN);
            if (update == null) continue;
            switch (update.getStatus()) {
                case OK: case UP_TO_DATE: return true;
                case REJECTED_NONFASTFORWARD: case REJECTED_REMOTE_CHANGED: return false;
                default: throw new IOException("推送未完成，请检查仓库写入权限。");
            }
        }
        throw new IOException("没有收到远程仓库的推送结果。");
    }

    JSONObject synchronize(JSONObject local, boolean upload) throws Exception {
        File baselinePath = new File(workspace, "sync-base.json");
        JSONObject baseline = baselinePath.isFile() ? new JSONObject(read(baselinePath)) : JournalMerge.empty();
        try (Repository repo = open(); Git git = new Git(repo)) {
            for (int attempt = 0; attempt < 3; attempt++) {
                ObjectId tip = remoteTip(), tree = null;
                if (tip != null) {
                    git.fetch().setRemote(remote).setTimeout(TIMEOUT_SECONDS).setTransportConfigCallback(transport)
                        .setRefSpecs(new RefSpec("+" + MAIN + ":" + FETCHED)).call();
                    tip = repo.resolve(FETCHED);
                    try (RevWalk walk = new RevWalk(repo)) { tree = walk.parseCommit(tip).getTree().copy(); }
                }
                JSONObject incoming = readRemote(repo, tree, !upload);
                JournalMerge.Result merged = JournalMerge.merge(local, incoming, baseline);
                if (serialize(merged.state).length > STATE_LIMIT) throw new IOException("合并结果超出手机单次同步体积上限。");
                if (upload) {
                    ObjectId next = commit(repo, tip, tree, merged.state);
                    if (!next.equals(tip) && !push(git, next, tip)) continue;
                }
                String token = UUID.randomUUID().toString().replace("-", "");
                write(new File(workspace, "pending-" + token + ".json"), serialize(upload ? merged.state : incoming));
                return new JSONObject().put("state", merged.state).put("conflicts", merged.conflicts)
                    .put("token", token).put("workspace", workspace.getName());
            }
        }
        throw new IOException("远程仓库持续变化，请稍后重试。");
    }

    static void acknowledge(File root, String workspace, String token) throws IOException {
        if (!workspace.matches("[a-f0-9]{24}") || !token.matches("[a-f0-9]{32}")) throw new IOException("同步标识无效。");
        File directory = new File(root, workspace);
        File pending = new File(directory, "pending-" + token + ".json");
        write(new File(directory, "sync-base.json"), read(pending).getBytes(StandardCharsets.UTF_8));
        Files.deleteIfExists(pending.toPath());
    }
}
