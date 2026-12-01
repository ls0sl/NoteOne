package app.shiguang.journal;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

final class JournalMerge {
    static final String[] LISTS = {"books", "entries", "tombstones", "bookTombstones", "noteGroups"};

    static JSONObject empty() throws JSONException {
        JSONObject data = new JSONObject().put("version", 1);
        for (String key : LISTS) data.put(key, new JSONArray());
        return data;
    }

    static JSONArray list(JSONObject data, String key) throws JSONException {
        return data.has(key) ? data.getJSONArray(key) : new JSONArray();
    }

    static Map<String, JSONObject> records(JSONObject data, String key, String field) throws JSONException, IOException {
        Map<String, JSONObject> result = new LinkedHashMap<>();
        JSONArray values = list(data, key);
        for (int i = 0; i < values.length(); i++) {
            JSONObject item = values.getJSONObject(i);
            String id = item.optString(field);
            if (id.isEmpty()) throw new IOException("仓库中存在缺少标识的记录。");
            result.put(id, item);
        }
        return result;
    }

    static String hash(String text) {
        return hash(text.getBytes(StandardCharsets.UTF_8));
    }

    static String hash(byte[] input) {
        try {
            byte[] bytes = MessageDigest.getInstance("SHA-256").digest(input);
            StringBuilder result = new StringBuilder(64);
            for (byte value : bytes) {
                result.append(Character.forDigit((value & 255) >>> 4, 16));
                result.append(Character.forDigit(value & 15, 16));
            }
            return result.toString();
        } catch (NoSuchAlgorithmException e) { throw new AssertionError(e); }
    }

    private static void quote(StringBuilder result, String value) {
        result.append('"');
        for (int index = 0; index < value.length(); index++) {
            char ch = value.charAt(index);
            switch (ch) {
                case '"': result.append("\\\""); break;
                case '\\': result.append("\\\\"); break;
                case '\n': result.append("\\n"); break;
                case '\r': result.append("\\r"); break;
                case '\t': result.append("\\t"); break;
                case '\b': result.append("\\b"); break;
                case '\f': result.append("\\f"); break;
                default:
                    if (ch < 32 || ch == '\'' || ch == '<' || ch == '>' || ch == '&' ||
                        ch == 0x85 || ch == 0x2028 || ch == 0x2029) {
                        result.append("\\u");
                        for (int shift = 12; shift >= 0; shift -= 4)
                            result.append(Character.forDigit((ch >> shift) & 15, 16));
                    } else result.append(ch);
            }
        }
        result.append('"');
    }

    private static void canonical(StringBuilder result, Object value) throws JSONException {
        if (value instanceof JSONObject) {
            JSONObject node = (JSONObject) value;
            TreeSet<String> keys = new TreeSet<>();
            node.keys().forEachRemaining(keys::add);
            result.append('{');
            boolean separator = false;
            for (String key : keys) {
                if (separator) result.append(',');
                quote(result, key);
                result.append(':');
                canonical(result, node.get(key));
                separator = true;
            }
            result.append('}');
        } else if (value instanceof JSONArray) {
            JSONArray array = (JSONArray) value;
            result.append('[');
            for (int i = 0; i < array.length(); i++) {
                if (i != 0) result.append(',');
                canonical(result, array.get(i));
            }
            result.append(']');
        } else if (value instanceof String) quote(result, (String) value);
        else result.append(value);
    }

    private static String fingerprint(JSONObject object) throws JSONException {
        if (object == null) return "";
        StringBuilder content = new StringBuilder();
        canonical(content, object);
        return hash(content.toString());
    }

    private static JSONArray mergeGroups(JSONObject local, JSONObject remote, JSONObject baseline) throws Exception {
        Map<String, JSONObject> leftGroups = records(local, "noteGroups", "id");
        Map<String, JSONObject> rightGroups = records(remote, "noteGroups", "id");
        Map<String, JSONObject> earlier = records(baseline, "noteGroups", "id");
        Set<String> ids = new TreeSet<>(leftGroups.keySet());
        ids.addAll(rightGroups.keySet());
        JSONArray merged = new JSONArray();
        for (String id : ids) {
            JSONObject left = leftGroups.get(id), right = rightGroups.get(id);
            if (left == null || right == null) { merged.put(left == null ? right : left); continue; }
            String a = fingerprint(left), b = fingerprint(right), base = fingerprint(earlier.get(id));
            if (a.equals(b) || b.equals(base)) merged.put(left);
            else if (a.equals(base)) merged.put(right);
            else {
                int order = left.optString("modifiedAt").compareTo(right.optString("modifiedAt"));
                if (order == 0) order = Integer.compare(left.optString("deletedAt").length(), right.optString("deletedAt").length());
                if (order == 0) order = a.compareTo(b);
                merged.put(order >= 0 ? left : right);
            }
        }
        return merged;
    }

    static final class Result {
        final JSONObject state;
        final int conflicts;
        Result(JSONObject state, int conflicts) { this.state = state; this.conflicts = conflicts; }
    }

    static Result merge(JSONObject local, JSONObject remote, JSONObject baseline) throws Exception {
        Map<String, JSONObject> left = records(local, "entries", "id"), right = records(remote, "entries", "id");
        Map<String, JSONObject> base = records(baseline, "entries", "id");
        Map<String, JSONObject> lt = records(local, "tombstones", "id"), rt = records(remote, "tombstones", "id");
        Map<String, JSONObject> merged = new LinkedHashMap<>(), deleted = new LinkedHashMap<>(rt);
        deleted.putAll(lt);
        Set<String> ids = new TreeSet<>();
        for (Map<String, JSONObject> map : java.util.Arrays.asList(left, right, base, lt, rt)) ids.addAll(map.keySet());
        int conflicts = 0;
        for (String id : ids) {
            JSONObject a = lt.containsKey(id) ? null : left.get(id);
            JSONObject b = rt.containsKey(id) ? null : right.get(id);
            JSONObject earlier = base.get(id);
            String af = fingerprint(a), bf = fingerprint(b), ef = fingerprint(earlier);
            JSONObject chosen;
            if (af.equals(bf) || bf.equals(ef)) chosen = a;
            else if (af.equals(ef)) chosen = b;
            else if (a == null && !lt.containsKey(id) && earlier == null) chosen = b;
            else if (b == null && !rt.containsKey(id) && earlier == null) chosen = a;
            else {
                conflicts++;
                JSONObject other = b == null ? a : b;
                JSONObject copy = new JSONObject(other.toString());
                String copyId = "conflict-" + hash(id + fingerprint(other)).substring(0, 32);
                copy.put("id", copyId).put("title", other.optString("title") + "（合并冲突副本）")
                    .put("conflictOf", id).put("tags", other.optString("tags") + ", 合并冲突");
                merged.put(copyId, copy);
                chosen = a == null || b == null ? null : a;
            }
            if (chosen != null) {
                merged.put(id, chosen);
                deleted.remove(id);
            } else if (earlier != null || deleted.containsKey(id)) {
                if (!deleted.containsKey(id)) deleted.put(id, new JSONObject().put("id", id).put("deletedAt", Instant.now().toString()));
            }
        }

        Map<String, JSONObject> localBooks = records(local, "bookTombstones", "name");
        Map<String, JSONObject> remoteBooks = records(remote, "bookTombstones", "name");
        Map<String, JSONObject> deletedBooks = new LinkedHashMap<>(remoteBooks);
        deletedBooks.putAll(localBooks);
        Map<String, JSONObject> priorBooks = records(baseline, "bookTombstones", "name");
        Set<String> liveBooks = new LinkedHashSet<>();
        for (JSONObject side : new JSONObject[] {local, remote}) {
            JSONArray names = list(side, "books");
            Map<String, JSONObject> sideTombs = side == local ? localBooks : remoteBooks;
            for (int i = 0; i < names.length(); i++) {
                String name = names.getString(i);
                liveBooks.add(name);
                if (!sideTombs.containsKey(name) && priorBooks.containsKey(name) && deletedBooks.containsKey(name) &&
                    fingerprint(priorBooks.get(name)).equals(fingerprint(deletedBooks.get(name)))) deletedBooks.remove(name);
            }
        }
        for (JSONObject entry : merged.values()) {
            String book = entry.optString("book");
            liveBooks.add(book);
            deletedBooks.remove(book);
        }
        liveBooks.remove("");
        liveBooks.removeAll(deletedBooks.keySet());
        if (liveBooks.isEmpty()) {
            String fallback = "未分类";
            while (deletedBooks.containsKey(fallback)) fallback += "_";
            liveBooks.add(fallback);
        }
        JSONObject state = empty().put("books", new JSONArray(liveBooks)).put("entries", new JSONArray(merged.values()))
            .put("tombstones", new JSONArray(deleted.values())).put("bookTombstones", new JSONArray(deletedBooks.values()))
            .put("noteGroups", mergeGroups(local, remote, baseline));
        return new Result(state, conflicts);
    }
}
