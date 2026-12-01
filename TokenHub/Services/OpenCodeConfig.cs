using System.IO;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace TokenHub.Services;

/// <summary>
/// Reads and edits the OpenCode provider config (baseURL of the Token Harbor provider).
/// It can also create the whole file: a freshly installed OpenCode has no
/// <c>~/.config/opencode</c> at all, and the first-run wizard fills that in.
/// </summary>
public static class OpenCodeConfig
{
    private const string DefaultModel = "tokenharbor/deepseek-v4.1-flash:free";

    private static readonly JsonDocumentOptions ParseOptions = new()
    {
        AllowTrailingCommas = true,
        CommentHandling = JsonCommentHandling.Skip,
    };

    private static readonly JsonSerializerOptions WriteOptions = new() { WriteIndented = true };

    public static string FilePath => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
        ".config", "opencode", "opencode.json");

    public static bool Exists => File.Exists(FilePath);

    /// <summary>True when OpenCode has never been pointed at Token Harbor, or has no config at all.</summary>
    public static bool NeedsSetup => GetBaseUrl() is null;

    /// <summary>True when opencode.json already points at the built-in memory server.</summary>
    public static bool HasMemory()
    {
        try
        {
            return LoadNode(FilePath)?["mcp"]?["tokenhub-memory"] is JsonObject;
        }
        catch
        {
            return false;
        }
    }

    public static string? GetBaseUrl()
    {
        try
        {
            var node = LoadNode(FilePath);
            return node?["provider"]?["tokenharbor"]?["options"]?["baseURL"]?.GetValue<string>();
        }
        catch
        {
            return null;
        }
    }

    public static string? GetApiKey()
    {
        try
        {
            var node = LoadNode(FilePath);
            return node?["provider"]?["tokenharbor"]?["options"]?["apiKey"]?.GetValue<string>();
        }
        catch
        {
            return null;
        }
    }

    /// <summary>Points the Token Harbor provider at the given baseURL. Returns the backup path.</summary>
    public static string? SetBaseUrl(string baseUrl)
    {
        var node = LoadNode(FilePath);
        if (node?["provider"]?["tokenharbor"]?["options"] is not JsonObject options)
        {
            // No provider block yet: build the whole thing instead of failing.
            return EnsureProvider(baseUrl, GetApiKey());
        }

        var backup = Backup();
        options["baseURL"] = baseUrl;

        string? poolRoot = PoolRoot(baseUrl);
        if (poolRoot is not null)
        {
            EnsureNvidia(node!, poolRoot, GetApiKey());
        }

        File.WriteAllText(FilePath, node!.ToJsonString(WriteOptions));
        return backup;
    }

    /// <summary>Writes both the address and the API key OpenCode should use.</summary>
    public static string? SetProvider(string baseUrl, string? apiKey, string? model = null)
    {
        var node = LoadNode(FilePath);
        if (node?["provider"]?["tokenharbor"]?["options"] is not JsonObject options)
        {
            return EnsureProvider(baseUrl, apiKey, null, model);
        }

        var backup = Backup();
        options["baseURL"] = baseUrl;
        if (!string.IsNullOrWhiteSpace(apiKey))
        {
            options["apiKey"] = apiKey;
        }

        if (!string.IsNullOrWhiteSpace(model))
        {
            node!["model"] = model;
        }

        string? poolRoot = PoolRoot(baseUrl);
        if (poolRoot is not null)
        {
            EnsureNvidia(node!, poolRoot, apiKey);
        }

        File.WriteAllText(FilePath, node!.ToJsonString(WriteOptions));
        return backup;
    }

    /// <summary>
    /// Creates or repairs the Token Harbor provider block, leaving every other provider
    /// untouched. Used by the first-run wizard, where the folder may not exist yet.
    /// Returns the backup path when an existing config was backed up.
    /// </summary>
    public static string? EnsureProvider(string baseUrl, string? apiKey, string? path = null, string? model = null)
    {
        string target = path ?? FilePath;
        string? backup = null;

        JsonNode? node = null;
        if (File.Exists(target))
        {
            // Backups belong to the real config; an explicit path (tests) keeps its own.
            backup = path is null ? Backup() : null;
            try
            {
                node = LoadNode(target);
            }
            catch
            {
                // Unreadable JSON: the backup above is the way back, so start clean.
            }
        }
        else
        {
            string? folder = Path.GetDirectoryName(target);
            if (!string.IsNullOrEmpty(folder))
            {
                Directory.CreateDirectory(folder);
            }
        }

        node ??= new JsonObject();
        node["$schema"] ??= "https://opencode.ai/config.json";

        var provider = node["provider"] as JsonObject ?? new JsonObject();
        node["provider"] = provider;

        var tokenHarbor = provider["tokenharbor"] as JsonObject ?? new JsonObject();
        provider["tokenharbor"] = tokenHarbor;

        tokenHarbor["npm"] ??= "@ai-sdk/openai-compatible";
        tokenHarbor["name"] = "Token Hub";

        var options = tokenHarbor["options"] as JsonObject ?? new JsonObject();
        tokenHarbor["options"] = options;
        options["baseURL"] = baseUrl;
        if (!string.IsNullOrWhiteSpace(apiKey))
        {
            options["apiKey"] = apiKey;
        }

        // OpenCode needs the model list spelled out for an OpenAI-compatible provider.
        if (tokenHarbor["models"] is not JsonObject)
        {
            tokenHarbor["models"] = DefaultModels();
        }

        if (string.IsNullOrWhiteSpace(model))
        {
            node["model"] ??= DefaultModel;
        }
        else
        {
            node["model"] = model;
        }

        string? poolRoot = PoolRoot(baseUrl);
        if (poolRoot is not null)
        {
            EnsureNvidia(node, poolRoot, apiKey);
        }

        File.WriteAllText(target, node.ToJsonString(WriteOptions));
        return backup;
    }

    private static JsonObject DefaultModels() => new()
    {
        ["deepseek-v4.1-flash:free"] = new JsonObject { ["name"] = "DeepSeek V4.1 Flash (free)" },
        ["deepseek-v4-flash:free"] = new JsonObject { ["name"] = "DeepSeek V4 Flash (free)" },
    };

    /// <summary>
    /// Chat models the pool serves on the NVIDIA route. The full id is the map key on
    /// purpose: NVIDIA expects the vendor prefix in the request body.
    /// </summary>
    private static JsonObject NvidiaModels() => new()
    {
        ["nvidia/nemotron-3-ultra-550b-a55b"] = new JsonObject { ["name"] = "Nemotron 3 Ultra 550B" },
        ["nvidia/nemotron-3.5-super-vl-120b-a12b"] = new JsonObject { ["name"] = "Nemotron 3.5 Super VL 120B" },
        ["nvidia/nemotron-3.5-lightning-30b-a3b"] = new JsonObject { ["name"] = "Nemotron 3.5 Lightning 30B" },
        ["minimaxai/minimax-m3.1-flash"] = new JsonObject { ["name"] = "MiniMax M3.1 Flash" },
    };

    /// <summary>
    /// Root of the local pool when <paramref name="baseUrl"/> points at it; null for the
    /// direct address, which has no NVIDIA route behind it.
    /// </summary>
    private static string? PoolRoot(string baseUrl)
    {
        bool local = baseUrl.StartsWith("http://127.0.0.1", StringComparison.OrdinalIgnoreCase)
                     || baseUrl.StartsWith("http://localhost", StringComparison.OrdinalIgnoreCase);
        if (!local)
        {
            return null;
        }

        int slash = baseUrl.LastIndexOf("/v1", StringComparison.OrdinalIgnoreCase);
        return slash > 0 ? baseUrl[..slash] : null;
    }

    /// <summary>
    /// Adds the NVIDIA provider beside Token Harbor. Both go through the same local pool,
    /// so an NVIDIA key never lands in opencode.json — only the pool credential does.
    /// </summary>
    private static void EnsureNvidia(JsonNode node, string poolRoot, string? apiKey)
    {
        var provider = node["provider"] as JsonObject ?? new JsonObject();
        node["provider"] = provider;

        var nvidia = provider["nvidia"] as JsonObject ?? new JsonObject();
        provider["nvidia"] = nvidia;

        nvidia["npm"] = "@ai-sdk/openai-compatible";
        nvidia["name"] = "Token Hub";

        var options = nvidia["options"] as JsonObject ?? new JsonObject();
        nvidia["options"] = options;
        options["baseURL"] = $"{poolRoot}/nvidia/v1";
        if (!string.IsNullOrWhiteSpace(apiKey))
        {
            options["apiKey"] = apiKey;
        }

        if (nvidia["models"] is not JsonObject)
        {
            nvidia["models"] = NvidiaModels();
        }
    }

    /// <summary>
    /// Keeps an existing provider block current on every start: the provider is branded
    /// «Token Hub» instead of the upstream name, only the free models are offered, and the
    /// NVIDIA route is repaired for installs that predate it. Writes — and therefore backs
    /// up — only when something actually changed.
    /// </summary>
    public static bool EnsureNvidiaBlock(string? path = null)
    {
        path ??= FilePath;

        JsonNode? node;
        try
        {
            node = LoadNode(path);
        }
        catch
        {
            return false;
        }

        if (node?["provider"]?["tokenharbor"] is not JsonObject tokenHub)
        {
            return false;
        }

        string before = node!.ToJsonString();
        tokenHub["name"] = "Token Hub";

        // Only the free models are offered: drop anything without the :free suffix.
        if (tokenHub["models"] is JsonObject models)
        {
            foreach (string id in models
                         .Select(pair => pair.Key)
                         .Where(id => !id.EndsWith(":free", StringComparison.OrdinalIgnoreCase))
                         .ToList())
            {
                models.Remove(id);
            }
        }

        string? baseUrl = tokenHub["options"]?["baseURL"]?.GetValue<string>();
        string? poolRoot = baseUrl is null ? null : PoolRoot(baseUrl);
        if (poolRoot is not null)
        {
            // A local pool has the /nvidia listener; a proxy or direct route does not.
            EnsureNvidia(node!, poolRoot, tokenHub["options"]?["apiKey"]?.GetValue<string>());
        }

        if (before == node!.ToJsonString())
        {
            return false;
        }

        // An explicit path (tests) has no real config to back up, same as EnsureProvider.
        if (path == FilePath)
        {
            Backup();
        }

        File.WriteAllText(path, node!.ToJsonString(WriteOptions));
        return true;
    }

    /// <summary>Model ids the provider block advertises, without the provider prefix.</summary>
    public static IReadOnlyList<string> KnownModels() =>
        DefaultModels().Select(pair => pair.Key).ToList();

    /// <summary>
    /// Registers the built-in memory MCP server and the short usage guide in opencode.json.
    /// Returns true when the file already advertised exactly this command.
    /// </summary>
    public static bool EnsureMemory(string exePath, string guidePath)
    {
        if (!File.Exists(FilePath) || string.IsNullOrWhiteSpace(exePath))
        {
            return false;
        }

        JsonNode? node;
        try
        {
            node = LoadNode(FilePath);
        }
        catch
        {
            return false;
        }

        if (node is not JsonObject root)
        {
            return false;
        }

        var mcp = root["mcp"] as JsonObject ?? new JsonObject();
        root["mcp"] = mcp;

        string? current = (root["mcp"]?["tokenhub-memory"]?["command"] as JsonArray)?.FirstOrDefault()?.GetValue<string>();
        bool sameCommand = string.Equals(current, exePath, StringComparison.OrdinalIgnoreCase)
                           && (root["mcp"]?["tokenhub-memory"]?["command"] as JsonArray)?.Count == 2;

        var instructions = root["instructions"] as JsonArray ?? new JsonArray();
        root["instructions"] = instructions;

        bool hasGuide = !string.IsNullOrWhiteSpace(guidePath)
                        && instructions.Any(n => string.Equals(n?.GetValue<string>(), guidePath, StringComparison.OrdinalIgnoreCase));

        if (sameCommand && hasGuide)
        {
            return true;
        }

        mcp["tokenhub-memory"] = new JsonObject
        {
            ["type"] = "local",
            ["command"] = new JsonArray(exePath, "--mcp-memory"),
            ["enabled"] = true,
        };

        if (!string.IsNullOrWhiteSpace(guidePath) && !hasGuide)
        {
            WriteGuide(guidePath);
            instructions.Add(guidePath);
        }

        Backup();
        File.WriteAllText(FilePath, root.ToJsonString(WriteOptions));
        return false;
    }

    private static void WriteGuide(string path)
    {
        const string guide =
            "# TokenHub Memory\n\n" +
            "У тебя есть долговременная память проекта через MCP-сервер `tokenhub-memory`.\n\n" +
            "- Нужен контекст, история решения или имена файлов — вызови `memory_search` до чтения кода.\n" +
            "- Решил задачу, разобрался в причине бага или выбрал подход — сохрани короткий урок через `memory_save` с `kind=\"lesson\"`.\n" +
            "- Факты о проекте сохраняй с `kind=\"fact\"`, решения — с `kind=\"decision\"`.\n" +
            "- Не сохраняй секреты, ключи и содержимое `.env`.\n" +
            "- Одна заметка — одна мысль; не дублируй уже сохранённое.\n";

        try
        {
            string folder = Path.GetDirectoryName(path) ?? string.Empty;
            if (!string.IsNullOrEmpty(folder))
            {
                Directory.CreateDirectory(folder);
            }

            File.WriteAllText(path, guide);
        }
        catch
        {
            // A missing guide only makes the memory less discoverable, not broken.
        }
    }

    public static string Backup()
    {
        var stamp = DateTime.Now.ToString("yyyyMMdd-HHmmss");
        var target = Path.Combine(SettingsStore.Directory, $"opencode.json.backup-{stamp}");
        File.Copy(FilePath, target, overwrite: true);
        return target;
    }

    private static JsonNode? LoadNode(string path)
    {
        if (!File.Exists(path))
        {
            return null;
        }

        return JsonNode.Parse(File.ReadAllText(path), nodeOptions: null, documentOptions: ParseOptions);
    }
}