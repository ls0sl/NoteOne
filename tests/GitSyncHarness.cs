using System;
using System.Collections.Generic;
using System.Linq;
using System.Web.Script.Serialization;

static class Program
{
    public static string RuntimeRoot = AppDomain.CurrentDomain.BaseDirectory;
}

static class GitSyncHarness
{
    static string Text(Dictionary<string, object> request, string key)
    {
        object value;
        return request.TryGetValue(key, out value) ? value as string : null;
    }

    static int Main(string[] args)
    {
        var json = new JavaScriptSerializer { MaxJsonLength = Int32.MaxValue, RecursionLimit = 256 };
        try
        {
            Console.InputEncoding = new System.Text.UTF8Encoding(false);
            Console.OutputEncoding = new System.Text.UTF8Encoding(false);
            var request = json.Deserialize<Dictionary<string, object>>(Console.In.ReadToEnd());
            var git = new GitSync(args[0], testing: true, testExecutable: args[1]);
            string token = Text(request, "token");
            object result;
            switch (args[2])
            {
                case "configure": result = git.SaveConfiguration(request); break;
                case "start": result = git.StartStaged((Dictionary<string, object>)request["state"], (bool)request["upload"], (bool)request["manual"]); break;
                case "status": result = git.StageStatus(); break;
                case "continue": result = git.ContinueStage(token); break;
                case "resolve": result = git.ResolveStage(token, ((System.Collections.IList)request["choices"]).Cast<object>()); break;
                case "apply": result = git.ApplyStage(token); break;
                case "retry": result = git.RetryStage(token); break;
                case "cancel": result = git.CancelStage(token); break;
                case "entry-history": result = git.EntryHistory(Text(request, "id")); break;
                case "entry-version": result = git.EntryVersion(Text(request, "id"), Text(request, "commit")); break;
                case "history": result = git.SyncHistory(); break;
                case "undo-preview": result = git.UndoPreview(token, request.ContainsKey("state") ? (Dictionary<string, object>)request["state"] : null); break;
                case "undo": result = git.UndoSync(token, ((System.Collections.IList)request["ids"]).Cast<object>(), (Dictionary<string, object>)request["state"]); break;
                default: throw new ArgumentException("Unknown test operation");
            }
            Console.Write(json.Serialize(result));
            return 0;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error);
            return 1;
        }
    }
}
