using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace TokenHub.Services;

/// <summary>A note an administrator published for this installation.</summary>
public sealed class PanelMessage
{
    public string Title { get; init; } = string.Empty;
    public string Body { get; init; } = string.Empty;
    public string Severity { get; init; } = "info";
}

/// <summary>A skill published from the panel, installable into the local skills folder.</summary>
public sealed class PanelSkill
{
    public string Slug { get; init; } = string.Empty;
    public string Title { get; init; } = string.Empty;
    public string Description { get; init; } = string.Empty;
    public string Body { get; init; } = string.Empty;
    public int Version { get; init; }
    public DateTime? CreatedAt { get; init; }
    public DateTime? UpdatedAt { get; init; }

    /// <summary>Published or changed within the last three days — shown in the "new" block.</summary>
    public bool IsNew => (UpdatedAt ?? CreatedAt) is DateTime at
        && DateTime.UtcNow - at.ToUniversalTime() < TimeSpan.FromDays(3);
}

/// <summary>A key the administrator handed to this installation: usable, but never shown.</summary>
public sealed class PanelKey
{
    public string Id { get; init; } = string.Empty;
    public string Provider { get; init; } = Providers.TokenHarbor;
    public string Key { get; init; } = string.Empty;
    public string Label { get; init; } = string.Empty;
    public int DailyLimit { get; init; }
    public string Models { get; init; } = string.Empty;
    public DateTime? ExpiresAt { get; init; }
}

/// <summary>How much a handed key was used, reported so the panel can show it.</summary>
public sealed record PanelUsage(string Id, int Requests, int Failures);

/// <summary>Everything one sync returned, kept so the UI can redraw without the network.</summary>
public sealed class PanelSnapshot
{
    public string Label { get; init; } = string.Empty;
    public IReadOnlyList<PanelMessage> Messages { get; init; } = Array.Empty<PanelMessage>();
    public IReadOnlyList<PanelSkill> Skills { get; init; } = Array.Empty<PanelSkill>();
    public IReadOnlyList<PanelKey> Handed { get; init; } = Array.Empty<PanelKey>();
    public IReadOnlyDictionary<string, bool> States { get; init; } =
        new Dictionary<string, bool>(StringComparer.Ordinal);

    /// <summary>A relay address the panel rotated to; empty when nothing changed.</summary>
    public string ProxyBase { get; init; } = string.Empty;
    public string ProxySecret { get; init; } = string.Empty;

    /// <summary>What the panel says about this installation's own subscription.</summary>
    public DateTime? PlanExpiresAt { get; init; }
    public DateTime? PlanCreatedAt { get; init; }

    /// <summary>Telegram bot username where a client renews; empty when the panel does not say.</summary>
    public string Bot { get; init; } = string.Empty;
}

/// <summary>
/// Talks to the Token Hub panel: proves the access key, hands over key fingerprints and
/// picks up messages, skills and per-key switches. Only fingerprints and labels leave
/// the machine — a provider key itself never does.
/// </summary>
public static class PanelClient
{
    /// <summary>The public panel host, used when no region proxy is configured.</summary>
    public const string DefaultBaseUrl = "https://tokenhub-panel.tgws-worker.workers.dev";

    /// <summary>
    /// Where the panel is reachable. Providers in Russia cut *.vercel.app at TLS, so a
    /// build that carries the region proxy sends panel calls through it under the same
    /// secret: <c>{ProxyBase}/{secret}/panel</c>. Without a proxy the direct host is used.
    /// </summary>
    public static string BaseUrl(AppSettings settings) =>
        !string.IsNullOrWhiteSpace(settings.ProxyBase)
        && !string.IsNullOrWhiteSpace(settings.ProxySecret)
        && !ProxySeed.IsStub(settings.ProxyBase)
            ? $"{settings.ProxyBase.TrimEnd('/')}/{settings.ProxySecret}/panel"
            : DefaultBaseUrl;

    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(15) };

    /// <summary>Everything the panel said last time a sync succeeded.</summary>
    public static PanelSnapshot? Latest { get; private set; }

    /// <summary>True once the panel refused the access key, so the app can lock itself.</summary>
    public static bool Denied { get; private set; }

    /// <summary>
    /// True when the panel says the key itself is unknown (deleted or never valid). Only
    /// then does the app ask for a key again; a disabled key keeps working state and waits.
    /// </summary>
    public static bool KeyUnknown { get; private set; }

    public static string? LastError { get; private set; }

    /// <summary>
    /// True when the panel itself answered with a server-side error (402/5xx), which is
    /// our problem, not the person's internet. The window uses it to avoid telling
    /// someone to check their connection when the server is down.
    /// </summary>
    public static bool ServerUnavailable { get; private set; }

    /// <summary>When the panel last answered, so the window can say how fresh it is.</summary>
    public static DateTime? LastSyncUtc { get; private set; }

    /// <summary>Raised after a sync or a failed sync so the window can redraw.</summary>
    public static event Action? Changed;

    /// <summary>The key never leaves this machine in the clear, so it is identified by a hash.</summary>
    public static string Fingerprint(string key) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(key))).ToLowerInvariant();

    /// <summary>
    /// Checks an access key against the panel. Returns the label the panel knows it by so
    /// the window can greet the owner by name.
    /// </summary>
    public static async Task<(bool Ok, string Label, string Error)> ActivateAsync(string key, AppSettings settings)
    {
        try
        {
            using var response = await PostAsync(key, Array.Empty<ApiKeyEntry>(), string.Empty, BaseUrl(settings), null);
            string text = await response.Content.ReadAsStringAsync();

            if (response.IsSuccessStatusCode)
            {
                ServerUnavailable = false;
                using var document = JsonDocument.Parse(text);
                string label = document.RootElement.TryGetProperty("label", out var value)
                    ? value.GetString() ?? string.Empty
                    : string.Empty;
                return (true, label, string.Empty);
            }

            int code = (int)response.StatusCode;
            ServerUnavailable = code == 402 || code >= 500;
            return (false, string.Empty, response.StatusCode switch
            {
                System.Net.HttpStatusCode.Unauthorized => "Ключ не подходит: проверьте, что он скопирован целиком.",
                System.Net.HttpStatusCode.Forbidden => "Ключ выключен: попросите администратора включить его.",
                _ when ServerUnavailable => "Сервер панели временно недоступен. Попробуйте позже.",
                _ => $"Панель ответила ошибкой {code}.",
            });
        }
        catch (Exception ex)
        {
            LastError = ex.Message;
            return (false, string.Empty, "Нет связи с панелью. Проверьте интернет и повторите.");
        }
    }

    /// <summary>
    /// Sends the current key list and stores what comes back. Never throws: a panel that
    /// is down must not take the app with it.
    /// </summary>
    public static async Task<PanelSnapshot?> SyncAsync(
        AppSettings settings,
        string version,
        IReadOnlyList<PanelUsage>? usage = null)
    {
        string key = settings.AccessKey.Trim();
        if (key.Length == 0)
        {
            return null;
        }

        try
        {
            using var response = await PostAsync(key, settings.Keys, version, BaseUrl(settings), usage);
            string text = await response.Content.ReadAsStringAsync();

            if (response.StatusCode is System.Net.HttpStatusCode.Unauthorized
                or System.Net.HttpStatusCode.Forbidden)
            {
                Denied = true;
                KeyUnknown = response.StatusCode == System.Net.HttpStatusCode.Unauthorized;
                settings.PanelBlocked = true;
                ServerUnavailable = false;
                LastError = KeyUnknown ? "Ключ удалён" : "Доступ отключён";
                Changed?.Invoke();
                return null;
            }

            if (!response.IsSuccessStatusCode)
            {
                int code = (int)response.StatusCode;
                ServerUnavailable = code == 402 || code >= 500;
                LastError = ServerUnavailable
                    ? $"Сервер панели временно недоступен (код {code})."
                    : $"Панель ответила ошибкой {code}.";
                Changed?.Invoke();
                return null;
            }

            Denied = false;
            KeyUnknown = false;
            settings.PanelBlocked = false;
            ServerUnavailable = false;
            LastError = null;
            LastSyncUtc = DateTime.UtcNow;
            Latest = Parse(text);
            ApplyStates(settings, Latest.States);
            ApplyHanded(settings, Latest.Handed);
            ApplyPlan(settings, Latest);
            ApplyProxy(settings, Latest);
            Changed?.Invoke();
            return Latest;
        }
        catch (Exception ex)
        {
            // Offline is normal: the app keeps working on the last known snapshot.
            ServerUnavailable = false;
            LastError = ex.Message;
            Changed?.Invoke();
            return null;
        }
    }

    /// <summary>
    /// A cheap presence ping: the panel touches one row and parses nothing, so its "online"
    /// counter stays honest without the app ever polling the full state again.
    /// </summary>
    public static async Task HeartbeatAsync(AppSettings settings, string version)
    {
        string key = settings.AccessKey.Trim();
        if (key.Length == 0)
        {
            return;
        }

        try
        {
            var payload = new Dictionary<string, object?>
            {
                ["version"] = version,
                ["heartbeat"] = true,
            };

            var request = new HttpRequestMessage(HttpMethod.Post, $"{BaseUrl(settings)}/api/app")
            {
                Content = new StringContent(
                    JsonSerializer.Serialize(payload),
                    Encoding.UTF8,
                    "application/json"),
            };
            request.Headers.Add("x-tokenhub-key", key);

            using var response = await Http.SendAsync(request);
            // A missed ping only means "online" lags; the next full sync reports the truth.
        }
        catch
        {
            // Offline is normal and must not disturb the app.
        }
    }

    /// <summary>Forgets the access key, so the next launch asks for one again.</summary>
    public static void Forget(AppSettings settings)
    {
        settings.AccessKey = string.Empty;
        settings.AccessLabel = string.Empty;
        Latest = null;
        Denied = false;
        KeyUnknown = false;
        LastError = null;
        ServerUnavailable = false;
    }

    private static Task<HttpResponseMessage> PostAsync(
        string key,
        IEnumerable<ApiKeyEntry> keys,
        string version,
        string baseUrl,
        IReadOnlyList<PanelUsage>? usage)
    {
        var payload = new Dictionary<string, object?>();
        var list = new List<Dictionary<string, string>>();

        foreach (var entry in keys ?? Enumerable.Empty<ApiKeyEntry>())
        {
            // Keys the panel handed out stay the panel's business: it already knows them,
            // and reporting them here would list them as if this person had added them.
            if (entry.Managed || string.IsNullOrWhiteSpace(entry.Key))
            {
                continue;
            }

            list.Add(new Dictionary<string, string>
            {
                ["fingerprint"] = Fingerprint(entry.Key),
                ["provider"] = entry.Provider ?? Providers.TokenHarbor,
                ["label"] = entry.Label ?? string.Empty,
            });
        }

        payload["version"] = version;
        payload["keys"] = list;

        if (usage is { Count: > 0 })
        {
            payload["usage"] = usage
                .Select(u => new Dictionary<string, object>
                {
                    ["id"] = u.Id,
                    ["requests"] = u.Requests,
                    ["failures"] = u.Failures,
                })
                .ToList();
        }

        var request = new HttpRequestMessage(HttpMethod.Post, $"{baseUrl}/api/app")
        {
            Content = new StringContent(JsonSerializer.Serialize(payload), Encoding.UTF8, "application/json"),
        };
        request.Headers.Add("x-tokenhub-key", key);
        return Http.SendAsync(request);
    }

    private static PanelSnapshot Parse(string text)
    {
        using var document = JsonDocument.Parse(text);
        var root = document.RootElement;

        var messages = new List<PanelMessage>();
        if (root.TryGetProperty("messages", out var messageList) && messageList.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in messageList.EnumerateArray())
            {
                messages.Add(new PanelMessage
                {
                    Title = Text(item, "title"),
                    Body = Text(item, "body"),
                    Severity = Text(item, "severity"),
                });
            }
        }

        var skills = new List<PanelSkill>();
        if (root.TryGetProperty("skills", out var skillList) && skillList.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in skillList.EnumerateArray())
            {
                skills.Add(new PanelSkill
                {
                    Slug = Text(item, "slug"),
                    Title = Text(item, "title"),
                    Description = Text(item, "description"),
                    Body = Text(item, "body"),
                    Version = item.TryGetProperty("version", out var version) && version.TryGetInt32(out int number)
                        ? number
                        : 1,
                    CreatedAt = Date(item, "createdAt"),
                    UpdatedAt = Date(item, "updatedAt"),
                });
            }
        }

        var states = new Dictionary<string, bool>(StringComparer.Ordinal);
        if (root.TryGetProperty("states", out var stateMap) && stateMap.ValueKind == JsonValueKind.Object)
        {
            foreach (var property in stateMap.EnumerateObject())
            {
                states[property.Name] = property.Value.ValueKind != JsonValueKind.False;
            }
        }

        var handed = new List<PanelKey>();
        if (root.TryGetProperty("handed", out var handedList) && handedList.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in handedList.EnumerateArray())
            {
                handed.Add(new PanelKey
                {
                    Id = Text(item, "id"),
                    Provider = Text(item, "provider"),
                    Key = Text(item, "key"),
                    Label = Text(item, "label"),
                    DailyLimit =
                        item.TryGetProperty("dailyLimit", out var limit) && limit.TryGetInt32(out int number)
                            ? number
                            : 0,
                    Models = Text(item, "models"),
                    ExpiresAt =
                        item.TryGetProperty("expiresAt", out var expires)
                        && expires.ValueKind == JsonValueKind.String
                        && expires.TryGetDateTime(out var when)
                            ? when
                            : null,
                });
            }
        }

        string proxyBase = string.Empty;
        string proxySecret = string.Empty;
        if (root.TryGetProperty("proxy", out var relay) && relay.ValueKind == JsonValueKind.Object)
        {
            proxyBase = Text(relay, "base").Trim();
            proxySecret = Text(relay, "secret").Trim();
        }

        DateTime? planExpiresAt = null;
        DateTime? planCreatedAt = null;
        if (root.TryGetProperty("plan", out var plan) && plan.ValueKind == JsonValueKind.Object)
        {
            planExpiresAt = Date(plan, "expiresAt");
            planCreatedAt = Date(plan, "createdAt");
        }

        return new PanelSnapshot
        {
            Label = Text(root, "label"),
            Messages = messages,
            Skills = skills,
            Handed = handed,
            States = states,
            ProxyBase = proxyBase,
            ProxySecret = proxySecret,
            PlanExpiresAt = planExpiresAt,
            PlanCreatedAt = planCreatedAt,
            Bot = Text(root, "bot").Trim(),
        };
    }

    /// <summary>
    /// Remembers when the current paid period began. A later expiry than we last saw means
    /// the subscription was renewed, so the progress bar starts over instead of looking
    /// almost finished for a long-time client.
    /// </summary>
    private static void ApplyPlan(AppSettings settings, PanelSnapshot snapshot)
    {
        if (snapshot.PlanExpiresAt is not DateTime until)
        {
            settings.AccessSince = null;
            settings.AccessSeenUntil = null;
            return;
        }

        bool renewed = settings.AccessSeenUntil is DateTime seen && until > seen + TimeSpan.FromMinutes(1);
        if (settings.AccessSince is null || renewed)
        {
            settings.AccessSince = DateTime.UtcNow;
        }

        settings.AccessSeenUntil = until;
    }

    /// <summary>
    /// Takes the relay the panel currently points at. Rotation then needs no reinstall:
    /// the app switches on the next sync, and the proxy accepts both secrets meanwhile.
    /// </summary>
    private static void ApplyProxy(AppSettings settings, PanelSnapshot snapshot)
    {
        if (string.IsNullOrWhiteSpace(snapshot.ProxyBase) || string.IsNullOrWhiteSpace(snapshot.ProxySecret))
        {
            return;
        }

        if (!Uri.TryCreate(snapshot.ProxyBase, UriKind.Absolute, out var relay)
            || (relay.Scheme != Uri.UriSchemeHttps && relay.Scheme != Uri.UriSchemeHttp))
        {
            return;
        }

        settings.ProxyBase = snapshot.ProxyBase.TrimEnd('/');
        settings.ProxySecret = snapshot.ProxySecret.Trim();
    }

    /// <summary>A key switched off in the panel stops working here on the next sync.</summary>
    private static void ApplyStates(AppSettings settings, IReadOnlyDictionary<string, bool> states)    {
        if (states.Count == 0)
        {
            return;
        }

        foreach (var entry in settings.Keys)
        {
            if (string.IsNullOrWhiteSpace(entry.Key))
            {
                continue;
            }

            if (states.TryGetValue(Fingerprint(entry.Key), out bool enabled) && !enabled && entry.Enabled)
            {
                entry.Enabled = false;
                entry.LastStatus = "Выключен в панели";
            }
        }
    }

    /// <summary>
    /// Reconciles the keys the panel handed to this installation. Newly assigned keys
    /// appear, changed ones update, and a key whose assignment was removed disappears.
    /// These entries are marked so the UI never offers to show, copy or export them.
    /// </summary>
    private static void ApplyHanded(AppSettings settings, IReadOnlyList<PanelKey> handed)
    {
        var delivered = handed
            .Where(k => !string.IsNullOrWhiteSpace(k.Id) && !string.IsNullOrWhiteSpace(k.Key))
            .ToList();

        settings.Keys.RemoveAll(k =>
            k.Managed && delivered.All(d => d.Id != k.PanelId));

        foreach (var key in delivered)
        {
            var entry = settings.Keys.FirstOrDefault(k => k.PanelId == key.Id);
            if (entry is null)
            {
                settings.Keys.Add(new ApiKeyEntry
                {
                    PanelId = key.Id,
                    Key = key.Key,
                    Provider = Providers.Normalize(key.Provider, key.Key),
                    Label = string.IsNullOrWhiteSpace(key.Label) ? "Ключ от панели" : key.Label,
                    PanelDailyLimit = key.DailyLimit,
                    PanelModels = key.Models,
                    PanelExpiresAt = key.ExpiresAt,
                    Enabled = true,
                });
                continue;
            }

            entry.Key = key.Key;
            entry.Provider = Providers.Normalize(key.Provider, key.Key);
            entry.Enabled = true;
            entry.PanelDailyLimit = key.DailyLimit;
            entry.PanelModels = key.Models;
            entry.PanelExpiresAt = key.ExpiresAt;
            if (!string.IsNullOrWhiteSpace(key.Label))
            {
                entry.Label = key.Label;
            }
        }
    }

    private static string Text(JsonElement element, string name) =>
        element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString() ?? string.Empty
            : string.Empty;

    private static DateTime? Date(JsonElement element, string name) =>
        element.TryGetProperty(name, out var value)
        && value.ValueKind == JsonValueKind.String
        && value.TryGetDateTime(out var when)
            ? when
            : null;
}
