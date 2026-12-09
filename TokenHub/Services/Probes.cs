using System.Net.Http;
using System.Net.Http.Headers;

namespace TokenHub.Services;

/// <summary>
/// Outcome of a network check. <paramref name="Network"/> tells "the route is down" apart
/// from "the server answered and said no", which are very different things to a user
/// whose key is perfectly fine but whose region is blocked.
/// </summary>
public sealed record ProbeResult(bool Ok, string Summary, string Detail, bool Network = false);

/// <summary>Network checks: the proxy itself, the upstream, and the local key pool.</summary>
public static class Probes
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(40) };

    public static async Task<ProbeResult> ProxyHealthAsync(AppSettings settings)
    {
        var result = await RelayHealthAsync(settings.ProxyBase, settings.ProxySecret);
        if (!result.Ok)
        {
            // The configured address may be a blocked workers.dev host while the same
            // relay answers on the project's own domain; report what actually works.
            var alt = await RelayHealthAsync(LocalProxy.RelayAlt, settings.ProxySecret);
            if (alt.Ok)
            {
                return new ProbeResult(true, "Защищённый маршрут: работает (свой домен)", alt.Detail);
            }
        }

        return result;
    }

    private static Task<ProbeResult> RelayHealthAsync(string expectedBase, string? secret)
    {
        if (string.IsNullOrWhiteSpace(expectedBase))
        {
            return Task.FromResult(new ProbeResult(false, "Защищённый маршрут не задан", "", true));
        }

        var url = $"{expectedBase.TrimEnd('/')}/{secret}/health";
        // Twelve seconds, not forty: a blocked relay drops the connection without a word,
        // and waiting that out teaches the person nothing.
        return SendAsync(HttpMethod.Get, url, null, "Защищённый маршрут", timeout: TimeSpan.FromSeconds(12));
    }

    public static async Task<ProbeResult> ProxyModelsAsync(AppSettings settings, string? apiKey)
    {
        var url = $"{settings.ProxyBase.TrimEnd('/')}/{settings.ProxySecret}/v1/models";
        return await SendAsync(HttpMethod.Get, url, apiKey, "Модели через прокси");
    }

    public static async Task<ProbeResult> DirectUpstreamAsync(AppSettings settings, string? apiKey)
    {
        var url = $"{settings.Upstream.TrimEnd('/')}/v1/models";
        return await SendAsync(HttpMethod.Get, url, apiKey, "Напрямую (без прокси)");
    }

    /// <summary>Models served by the local key-pool proxy; the proxy injects a working key.</summary>
    public static async Task<ProbeResult> PoolModelsAsync(AppSettings settings)
    {
        var url = $"http://127.0.0.1:{settings.LocalPort}/v1/models";
        return await SendAsync(HttpMethod.Get, url, null, "Модели через пул ключей");
    }

    /// <summary>
    /// Checks one key against <c>/v1/models</c> through the same route the app uses.
    /// Only HTTP 200 counts: a 401 here means the key itself was rejected.
    /// </summary>
    public static async Task<ProbeResult> KeyAsync(AppSettings settings, string apiKey)
    {
        string root = string.IsNullOrWhiteSpace(settings.ProxyBase) || string.IsNullOrWhiteSpace(settings.ProxySecret)
            ? settings.Upstream
            : $"{settings.ProxyBase.TrimEnd('/')}/{settings.ProxySecret}";

        return await SendAsync(HttpMethod.Get, $"{root.TrimEnd('/')}/v1/models", apiKey, "Ключ", requireOk: true);
    }

    private static async Task<ProbeResult> SendAsync(
        HttpMethod method,
        string url,
        string? apiKey,
        string label,
        bool requireOk = false,
        TimeSpan? timeout = null)
    {
        try
        {
            using var cancel = timeout is null ? null : new CancellationTokenSource(timeout.Value);
            using var request = new HttpRequestMessage(method, url);
            if (!string.IsNullOrWhiteSpace(apiKey))
            {
                request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", apiKey);
            }

            using var response = await Http.SendAsync(request, cancel?.Token ?? CancellationToken.None);
            int code = (int)response.StatusCode;
            string body = await response.Content.ReadAsStringAsync();

            string detail = code == 404
                ? "Адрес устарел — нажмите «Обновить»"
                : code >= 500
                    ? "Сервер временно недоступен"
                    : code == 401 || code == 403
                        ? RegionHint(body) ?? "Сервер отклонил запрос"
                        : Trim(body);

            bool ok = requireOk ? code == 200 : IsHealthy(code);
            return new ProbeResult(ok, $"{label}: HTTP {code}", detail);
        }
        catch (Exception)
        {
            return new ProbeResult(
                false,
                $"{label}: ошибка сети",
                "Сеть не пропускает адрес. Включите VPN или попробуйте позже.",
                Network: true);
        }
    }

    private static bool IsHealthy(int code)
    {
        // Token Harbor also answers 401 without an API key: the endpoint is reachable.
        return code is 200 or 401;
    }

    private static string? RegionHint(string body)
    {
        if (body.Contains("region_blocked", StringComparison.OrdinalIgnoreCase)
            || body.Contains("your region", StringComparison.OrdinalIgnoreCase)
            || body.Contains("region is not available", StringComparison.OrdinalIgnoreCase))
        {
            return "регион заблокирован (region_blocked)";
        }

        return null;
    }

    private static string Trim(string value)
    {
        var compact = value.Replace("\r", " ").Replace("\n", " ").Trim();
        return compact.Length <= 160 ? compact : compact[..160] + "…";
    }

}
