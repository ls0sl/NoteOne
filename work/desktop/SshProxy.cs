using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading.Tasks;

// Git invokes this executable directly through GIT_SSH, avoiding a shell and
// keeping key paths out of shell commands. Only the SSH client reads the key.
static class SshProxy
{
    static string Quote(string value)
    {
        var result = new StringBuilder("\""); int slash = 0;
        foreach (char c in value) { if(c=='\\'){slash++;continue;}result.Append('\\',c=='"'?slash*2+1:slash);result.Append(c);slash=0; }
        result.Append('\\',slash*2);return result.Append('"').ToString();
    }
    static async Task ForwardRequests(Stream source, Stream sshInput)
    {
        var buffer = new byte[16384];
        int count;
        while ((count = await source.ReadAsync(buffer, 0, buffer.Length).ConfigureAwait(false)) != 0)
        {
            await sshInput.WriteAsync(buffer, 0, count).ConfigureAwait(false);
            // Git keeps stdin open while waiting for the response to a small protocol request.
            sshInput.Flush();
        }
    }
    static int Main(string[] args)
    {
        try
        {
            string mode = Environment.GetEnvironmentVariable(SshAskPass.ModeVariable);
            if (mode != null) return SshAskPass.Answer(mode, args);
            string ssh=Environment.GetEnvironmentVariable("SHIGUANG_SSH_CLIENT");
            string known=Environment.GetEnvironmentVariable("SHIGUANG_KNOWN_HOSTS");
            string key=Environment.GetEnvironmentVariable("SHIGUANG_SSH_KEY")??"";
            if(String.IsNullOrWhiteSpace(ssh)||!File.Exists(ssh)||String.IsNullOrWhiteSpace(known)||!File.Exists(known))throw new IOException("SSH 配置不完整，请从时日记的 Git 同步界面重试。");
            bool usePassphrase = key.Length > 0 && SshAskPass.IsBound;
            string options="-F "+Quote(ssh.IndexOf("System32",StringComparison.OrdinalIgnoreCase)>=0?"NUL":"/dev/null")+" -o ConnectTimeout=15 -o ServerAliveInterval=10 -o ServerAliveCountMax=3 -o StrictHostKeyChecking=yes -o HostKeyAlgorithms=ssh-ed25519 -o "+Quote("UserKnownHostsFile=\""+known.Replace('\\','/')+"\"");
            if (Environment.GetEnvironmentVariable("SHIGUANG_SSH_VERBOSE") == "1") options += " -v";
            options += usePassphrase
                ? " -o BatchMode=no -o PreferredAuthentications=publickey -o PasswordAuthentication=no -o KbdInteractiveAuthentication=no -o NumberOfPasswordPrompts=1"
                : " -o BatchMode=yes";
            if(key.Length>0)options+=" -o IdentitiesOnly=yes -i "+Quote(key);
            foreach(string arg in args)options+=" "+Quote(arg);
            var start = new ProcessStartInfo(ssh, options){UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true};
            if (usePassphrase) SshAskPass.ConfigurePrompt(start, typeof(SshProxy).Assembly.Location, SshAskPass.SshMode);
            using(var child=Process.Start(start))
            {
                var input = Task.Run(async () =>
                {
                    try
                    {
                        await ForwardRequests(Console.OpenStandardInput(), child.StandardInput.BaseStream);
                        child.StandardInput.Close();
                    }
                    catch (IOException) { }
                    catch (ObjectDisposedException) { }
                });
                var output=child.StandardOutput.BaseStream.CopyToAsync(Console.OpenStandardOutput());
                var error=child.StandardError.BaseStream.CopyToAsync(Console.OpenStandardError());
                child.WaitForExit();Task.WaitAll(output,error);GC.KeepAlive(input);return child.ExitCode;
            }
        }
        catch(Exception error)
        {
            using(var writer=new StreamWriter(Console.OpenStandardError(),new UTF8Encoding(false))){writer.WriteLine(error.Message);}return 1;
        }
    }
}
