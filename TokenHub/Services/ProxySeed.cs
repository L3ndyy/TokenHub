using System.Reflection;

namespace TokenHub.Services;

/// <summary>
/// The proxy this build ships with, baked into the assembly at build time from the
/// repository secret <c>TokenHubProxySeed</c> (format <c>base|secret|upstream</c>).
/// A fresh install can therefore reach Token Harbor from a blocked region without
/// anyone typing an address in — instead of carrying the <c>example.invalid</c> stub
/// that sits in the source tree.
/// </summary>
internal static class ProxySeed
{
    private const string MetadataKey = "TokenHubProxySeed";

    /// <summary>Marks the placeholder values the repository ships.</summary>
    public static bool IsStub(string? value) =>
        string.IsNullOrWhiteSpace(value)
        || value.Contains("example.invalid", StringComparison.OrdinalIgnoreCase)
        || value.Contains("replace-with-your-own", StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// Relays that no longer answer: the Vercel account behind them is blocked and every
    /// request comes back 402 DEPLOYMENT_DISABLED, and Cloudflare's <c>workers.dev</c> is
    /// blocked in whole regions. An install that still points there is dead until it is
    /// moved, so the shipped address replaces it along with the secret.
    /// </summary>
    public static bool IsRetired(string? value) =>
        !string.IsNullOrWhiteSpace(value)
        && (value.Contains(".vercel.app", StringComparison.OrdinalIgnoreCase)
            || value.Contains(".workers.dev", StringComparison.OrdinalIgnoreCase)
            || IsOldVercelHost(value));

    /// <summary>The old Vercel relay sat on the bare domain; the new one is relay.*.</summary>
    private static bool IsOldVercelHost(string value) =>
        value.Contains("postroenie.online", StringComparison.OrdinalIgnoreCase)
        && !value.Contains("relay.postroenie.online", StringComparison.OrdinalIgnoreCase);

    /// <summary>True when this build actually carries a proxy.</summary>
    public static bool Present => Parse() is not null;

    /// <summary>
    /// Fills the placeholders with the shipped proxy. Anything configured by hand is left
    /// alone, so an install with its own proxy is never rewritten.
    /// </summary>
    public static bool Apply(AppSettings settings)
    {
        var seed = Parse();
        if (seed is null)
        {
            return false;
        }

        var (baseUrl, secret, upstream) = seed.Value;
        bool changed = false;

        // A retired relay takes its secret with it: keeping the old secret next to the new
        // address would authenticate against nothing.
        bool retired = IsRetired(settings.ProxyBase);

        if (IsStub(settings.ProxyBase) || retired)
        {
            settings.ProxyBase = baseUrl;
            changed = true;
        }

        if (IsStub(settings.ProxySecret) || retired)
        {
            settings.ProxySecret = secret;
            changed = true;
        }

        if (upstream.Length > 0 && string.IsNullOrWhiteSpace(settings.Upstream))
        {
            settings.Upstream = upstream;
            changed = true;
        }

        return changed;
    }

    private static (string BaseUrl, string Secret, string Upstream)? Parse()
    {
        string baked = typeof(ProxySeed).Assembly
            .GetCustomAttributes<AssemblyMetadataAttribute>()
            .FirstOrDefault(attribute => attribute.Key == MetadataKey)?
            .Value ?? string.Empty;

        // The build stores the seed XOR-ed with a fixed key and base64-encoded behind a
        // marker, so a plain `strings` pass over the published exe does not spell the
        // address out. Older builds and hand-set metadata keep it raw.
        const string marker = "obf:v1:";
        if (baked.StartsWith(marker, StringComparison.Ordinal))
        {
            byte[] key = { 0x54, 0x6F, 0x6B, 0x65, 0x6E, 0x48, 0x75, 0x62, 0x2F, 0x31, 0x2E, 0x34 };
            try
            {
                byte[] bytes = Convert.FromBase64String(baked[marker.Length..]);
                for (int i = 0; i < bytes.Length; i++)
                {
                    bytes[i] ^= key[i % key.Length];
                }

                baked = System.Text.Encoding.UTF8.GetString(bytes);
            }
            catch
            {
                return null;
            }
        }

        string[] parts = baked.Split('|');
        if (parts.Length < 2)
        {
            return null;
        }

        string baseUrl = parts[0].Trim();
        string secret = parts[1].Trim();
        if (baseUrl.Length == 0 || secret.Length == 0)
        {
            return null;
        }

        return (baseUrl, secret, parts.Length > 2 ? parts[2].Trim() : string.Empty);
    }
}
