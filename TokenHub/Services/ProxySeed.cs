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

        if (IsStub(settings.ProxyBase))
        {
            settings.ProxyBase = baseUrl;
            changed = true;
        }

        if (IsStub(settings.ProxySecret))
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
