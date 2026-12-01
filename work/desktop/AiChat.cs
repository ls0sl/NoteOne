using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

sealed class AiChat : IDisposable
{
    public sealed class Connection
    {
        public string protocol { get; set; }
        public string address { get; set; }
        public string model { get; set; }
        public string protectedKey { get; set; }
    }

    public sealed class Settings
    {
        public string active { get; set; }
        public Dictionary<string, Connection> connections { get; set; }
    }

    public sealed class Usage
    {
        public long? input { get; set; }
        public long? output { get; set; }
        public long? total { get; set; }
    }

    public sealed class Reply
    {
        public string text { get; set; }
        public Usage usage { get; set; }
    }

    static readonly byte[] KeyPurpose = Encoding.UTF8.GetBytes("ShiguangDesktop/AiChat/v1");
    static readonly Dictionary<string, string> ProviderHosts = new Dictionary<string, string> {
        { "api.deepseek.com", "deepseek" }, { "dashscope.aliyuncs.com", "qwen" },
        { "open.bigmodel.cn", "glm" }, { "api.moonshot.cn", "kimi" },
        { "api.openai.com", "openai" }, { "generativelanguage.googleapis.com", "gemini" },
        { "api.anthropic.com", "claude" }
    };
    static readonly HashSet<string> Profiles = new HashSet<string>(ProviderHosts.Values) { "ollama", "custom" };
    readonly string settingsPath = Path.Combine(Program.DataRoot, "AI", "connections.json");
    readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 2 * 1024 * 1024 };
    readonly HttpClient client = CreateClient(true);
    readonly HttpClient localClient = CreateClient(false);
    CancellationTokenSource request;

    static HttpClient CreateClient(bool useProxy)
    {
        return new HttpClient(new HttpClientHandler {
            AllowAutoRedirect = false, UseCookies = false, UseProxy = useProxy,
            AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate
        }) { Timeout = TimeSpan.FromMinutes(2), MaxResponseContentBufferSize = 2 * 1024 * 1024 };
    }
    public void Cancel() { if (request != null) request.Cancel(); }
    public void Dispose() { Cancel(); client.Dispose(); localClient.Dispose(); }

    Settings Read()
    {
        var empty = new Settings { active = "custom", connections = new Dictionary<string, Connection>() };
        if (File.Exists(settingsPath)) return json.Deserialize<Settings>(File.ReadAllText(settingsPath, Encoding.UTF8));

        // Version 1.3.9 stored a single connection. Its encrypted key can be used as-is.
        string previousPath = Path.Combine(Path.GetDirectoryName(settingsPath), "connection.json");
        if (!File.Exists(previousPath)) return empty;
        var previous = json.Deserialize<Connection>(File.ReadAllText(previousPath, Encoding.UTF8));
        Uri address;
        if (previous != null && !String.IsNullOrWhiteSpace(previous.model) && Uri.TryCreate(previous.address, UriKind.Absolute, out address))
        {
            string profile;
            if (!ProviderHosts.TryGetValue(address.Host, out profile))
                profile = address.IsLoopback && address.Port == 11434 ? "ollama" : "custom";
            empty.active = profile;
            empty.connections.Add(profile, previous);
        }
        return empty;
    }
    public object Describe() { return Describe(Read()); }
    static object Describe(Settings settings)
    {
        return new {
            settings.active,
            connections = settings.connections.ToDictionary(pair => pair.Key, pair => new {
                pair.Value.protocol, pair.Value.address, pair.Value.model, hasKey = !String.IsNullOrEmpty(pair.Value.protectedKey)
            })
        };
    }
    public object Save(string profile, string protocol, string address, string model, string key, bool removeKey)
    {
        if (request != null) throw new IOException("请先结束当前请求。");
        if (profile == null || !Profiles.Contains(profile)) throw new IOException("请选择有效的服务预设。");
        Uri endpoint = Endpoint(protocol, address);
        model = (model ?? "").Trim();
        if (model.Length == 0 || model.Length > 180 || model.Any(Char.IsControl))
            throw new IOException("请填写有效的模型 ID。");
        key = (key ?? "").Trim();
        if (key.Length > 4096 || key.Any(c => c < 33 || c > 126))
            throw new IOException("API Key 中含有空格或无效字符。");
        Settings settings = Read();
        Connection before;
        settings.connections.TryGetValue(profile, out before);
        bool sameEndpoint = before != null && before.protocol == protocol && before.address == endpoint.AbsoluteUri;
        var config = new Connection {
            protocol = protocol, address = endpoint.AbsoluteUri, model = model,
            protectedKey = !removeKey && sameEndpoint ? before.protectedKey : null
        };
        if (!removeKey && key.Length > 0) config.protectedKey = Protect(key);
        settings.active = profile;
        settings.connections[profile] = config;
        Directory.CreateDirectory(Path.GetDirectoryName(settingsPath));
        DiaryWindow.AtomicWrite(settingsPath, json.Serialize(settings));
        return Describe(settings);
    }

    static Uri Endpoint(string protocol, string address)
    {
        if (protocol != "openai" && protocol != "anthropic") throw new IOException("请选择支持的接口格式。");
        address = (address ?? "").Trim();
        Uri uri;
        if (address.Length > 1000 || !Uri.TryCreate(address, UriKind.Absolute, out uri) ||
            (uri.Scheme != "https" && !(uri.Scheme == "http" && uri.IsLoopback)) ||
            uri.UserInfo.Length > 0 || uri.Query.Length > 0 || uri.Fragment.Length > 0)
            throw new IOException("请填写 HTTPS 接口地址。本机 localhost 可用 HTTP。地址中请勿附带凭证或查询参数。");
        string url = uri.AbsoluteUri.TrimEnd('/');
        string suffix = protocol == "anthropic" ? "/messages" : "/chat/completions";
        if (protocol == "anthropic" && !url.EndsWith(suffix, StringComparison.OrdinalIgnoreCase) &&
            !url.EndsWith("/v1", StringComparison.OrdinalIgnoreCase)) url += "/v1";
        if (!url.EndsWith(suffix, StringComparison.OrdinalIgnoreCase)) url += suffix;
        return new Uri(url);
    }
    static string Protect(string key)
    {
        byte[] bytes = Encoding.UTF8.GetBytes(key);
        try { return Convert.ToBase64String(ProtectedData.Protect(bytes, KeyPurpose, DataProtectionScope.CurrentUser)); }
        finally { Array.Clear(bytes, 0, bytes.Length); }
    }
    static string ReadKey(Connection config)
    {
        if (String.IsNullOrEmpty(config.protectedKey)) return "";
        try
        {
            byte[] bytes = ProtectedData.Unprotect(Convert.FromBase64String(config.protectedKey), KeyPurpose, DataProtectionScope.CurrentUser);
            try { return Encoding.UTF8.GetString(bytes); }
            finally { Array.Clear(bytes, 0, bytes.Length); }
        }
        catch (CryptographicException) { throw new IOException("无法解密本机保存的 API Key，请重新输入。"); }
        catch (FormatException) { throw new IOException("本机 API Key 记录已损坏，请重新输入。"); }
    }

    static object ValidateMessages(object value)
    {
        var messages = value as IList;
        if (messages == null || messages.Count == 0 || messages.Count > 81 || messages.Count % 2 == 0)
            throw new IOException("对话已达到长度上限，请新建会话。");
        int length = 0;
        var normalized = new List<object>();
        foreach (var item in messages)
        {
            string role = normalized.Count % 2 == 0 ? "user" : "assistant";
            var message = item as IDictionary<string, object>;
            string body = Field(message, "content") as string;
            if ((Field(message, "role") as string) != role || String.IsNullOrWhiteSpace(body))
                throw new IOException("对话内容格式无效。");
            length += body.Length;
            if (length > 160000) throw new IOException("对话文字太长，请缩短正文或新建会话。");
            normalized.Add(new { role, content = body });
        }
        return normalized;
    }
    static object Field(IDictionary<string, object> data, string name)
    {
        object value;
        return data != null && data.TryGetValue(name, out value) ? value : null;
    }
    static long? TokenCount(IDictionary<string, object> usage, string name)
    {
        object value = Field(usage, name);
        if (value is int && (int)value >= 0) return (int)value;
        if (value is long && (long)value >= 0 && (long)value <= Int32.MaxValue) return (long)value;
        return null;
    }
    static Usage ReadUsage(IDictionary<string, object> response, bool anthropic)
    {
        var usage = Field(response, "usage") as IDictionary<string, object>;
        long? input = TokenCount(usage, anthropic ? "input_tokens" : "prompt_tokens");
        long? output = TokenCount(usage, anthropic ? "output_tokens" : "completion_tokens");
        if (anthropic)
        {
            // Anthropic reports cached input separately from input_tokens.
            input += (TokenCount(usage, "cache_creation_input_tokens") ?? 0) +
                (TokenCount(usage, "cache_read_input_tokens") ?? 0);
        }
        long? total = (anthropic ? null : TokenCount(usage, "total_tokens")) ?? (input + output);
        if (input == null && output == null && total == null) return null;
        return new Usage { input = input, output = output, total = total };
    }
    static Reply ParseReply(string payload, JavaScriptSerializer json, bool anthropic)
    {
        IDictionary<string, object> response;
        try { response = json.Deserialize<Dictionary<string, object>>(payload); }
        catch (ArgumentException) { throw new IOException("接口返回的内容不是有效 JSON，请检查接口地址和格式。"); }
        object content = Field(response, "content");
        if (!anthropic)
        {
            var choices = Field(response, "choices") as IList;
            var choice = choices != null && choices.Count > 0 ? choices[0] as IDictionary<string, object> : null;
            content = Field(Field(choice, "message") as IDictionary<string, object>, "content");
        }
        var blocks = content as IList;
        string result = content as string;
        if (blocks != null)
            result = String.Concat(blocks.OfType<IDictionary<string, object>>()
                .Where(block => (Field(block, "type") as string) == "text").Select(block => Field(block, "text") as string));
        if (String.IsNullOrWhiteSpace(result)) throw new IOException("接口没有返回可显示的文字，请检查模型 ID 或接口格式。");
        return new Reply { text = result, usage = ReadUsage(response, anthropic) };
    }
    static IOException ApiError(HttpStatusCode status)
    {
        int code = (int)status;
        string hint = "请检查服务商状态或稍后重试。";
        if (code == 401 || code == 403) hint = "请检查 API Key 和该模型的调用权限。";
        else if (code == 400 || code == 404 || code == 422) hint = "请检查接口地址、模型 ID 和接口格式。";
        else if (code == 402) hint = "请检查服务商账户余额。";
        else if (code == 429) hint = "请检查调用频率和账户额度。";
        else if (code >= 300 && code < 400) hint = "接口返回重定向，请填写实际接口地址。";
        return new IOException("模型接口返回 HTTP " + code + "。" + hint);
    }

    public async Task<Reply> Complete(object messageList, bool test, string profile = null, string expectedAddress = null,
        string expectedProtocol = null, string expectedModel = null)
    {
        if (request != null) throw new IOException("已有 AI 请求正在进行。");
        Settings settings = Read();
        Connection config;
        if (!settings.connections.TryGetValue(test ? settings.active : profile ?? "", out config) || String.IsNullOrWhiteSpace(config.model))
            throw new IOException("请先保存 AI 连接设置。");
        if (!test && (config.address != expectedAddress || config.protocol != expectedProtocol || config.model != expectedModel))
            throw new IOException("这条会话的连接已变更，请恢复原连接或新建会话。");
        Uri endpoint = Endpoint(config.protocol, config.address);
        bool anthropic = config.protocol == "anthropic";
        string key = ReadKey(config);
        if (key.Length == 0 && !endpoint.IsLoopback) throw new IOException("请先填写并保存服务商 API Key。");
        object messages = test ? new[] { new { role = "user", content = "请只回复 OK。" } } : ValidateMessages(messageList);
        var body = new Dictionary<string, object> { { "model", config.model }, { "messages", messages }, { "stream", false } };
        if (anthropic) body["max_tokens"] = test ? 64 : 4096;
        using (var cancellation = new CancellationTokenSource())
        using (var call = new HttpRequestMessage(HttpMethod.Post, endpoint))
        {
            request = cancellation;
            try
            {
                if (anthropic)
                {
                    if (key.Length > 0) call.Headers.Add("x-api-key", key);
                    call.Headers.Add("anthropic-version", "2023-06-01");
                }
                else if (key.Length > 0) call.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
                call.Content = new StringContent(json.Serialize(body), Encoding.UTF8, "application/json");
                using (var response = await (endpoint.IsLoopback ? localClient : client).SendAsync(call, cancellation.Token))
                {
                    if (!response.IsSuccessStatusCode) throw ApiError(response.StatusCode);
                    return ParseReply(await response.Content.ReadAsStringAsync(), json, anthropic);
                }
            }
            catch (OperationCanceledException) { throw new IOException(cancellation.IsCancellationRequested ? "已停止等待回复。" : "等待模型回复超时，请重试。"); }
            catch (HttpRequestException) { throw new IOException("连接模型接口失败，请检查地址、网络或系统代理。"); }
            finally { request = null; }
        }
    }
}
