using System;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Text;

// Only a Windows DPAPI envelope is inherited by child processes. OpenSSH
// receives plaintext on the askpass helper's standard output, never as an argument.
static class SshAskPass
{
    const string EnvelopeVariable = "SHIGUANG_ASKPASS_ENVELOPE";
    public const string ModeVariable = "SHIGUANG_ASKPASS_MODE";
    public const string KeygenMode = "keygen";
    public const string SshMode = "ssh";
    static readonly byte[] Purpose = Encoding.ASCII.GetBytes("Shiguang OpenSSH passphrase");

    public static string Protect(char[] passphrase)
    {
        byte[] secret = Encoding.UTF8.GetBytes(passphrase);
        try { return Convert.ToBase64String(ProtectedData.Protect(secret, Purpose, DataProtectionScope.CurrentUser)); }
        finally { Array.Clear(secret, 0, secret.Length); }
    }

    public static void Bind(ProcessStartInfo start, string envelope)
    {
        start.EnvironmentVariables.Remove(ModeVariable);
        if (String.IsNullOrEmpty(envelope)) start.EnvironmentVariables.Remove(EnvelopeVariable);
        else start.EnvironmentVariables[EnvelopeVariable] = envelope;
    }

    public static bool IsBound { get { return !String.IsNullOrEmpty(Environment.GetEnvironmentVariable(EnvelopeVariable)); } }

    public static void ConfigurePrompt(ProcessStartInfo start, string helper, string mode)
    {
        start.EnvironmentVariables["SSH_ASKPASS"] = helper;
        start.EnvironmentVariables["SSH_ASKPASS_REQUIRE"] = "force";
        start.EnvironmentVariables["DISPLAY"] = "shiguang:0";
        start.EnvironmentVariables[ModeVariable] = mode;
    }

    public static int Answer(string mode, string[] args)
    {
        string prompt = args.Length == 1 ? args[0] : "";
        if (mode == KeygenMode ? prompt.TrimEnd() != "Enter passphrase:" :
            mode != SshMode || !prompt.StartsWith("Enter passphrase for key ", StringComparison.Ordinal)) return 1;
        string envelope = Environment.GetEnvironmentVariable(EnvelopeVariable);
        if (String.IsNullOrEmpty(envelope)) return 1;

        byte[] secret = null;
        try
        {
            secret = ProtectedData.Unprotect(Convert.FromBase64String(envelope), Purpose, DataProtectionScope.CurrentUser);
            using (var output = Console.OpenStandardOutput())
            {
                output.Write(secret, 0, secret.Length);
                output.WriteByte((byte)'\n');
            }
            return 0;
        }
        catch (CryptographicException) { return 1; }
        catch (FormatException) { return 1; }
        catch (IOException) { return 1; }
        finally { if (secret != null) Array.Clear(secret, 0, secret.Length); }
    }
}
