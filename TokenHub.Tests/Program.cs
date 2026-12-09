using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Text;
using TokenHub.Services;

namespace TokenHub.Tests;

/// <summary>
/// Dependency-free test runner for the failover policy (item T7). It deliberately has
/// no NuGet packages so it builds and runs offline: <c>dotnet run --project TokenHub.Tests</c>.
/// Exit code 0 means every check passed.
/// </summary>
internal static class Program
{
    private static int _passed;
    private static int _failed;

    private static int Main()
    {
        ClassifyTests();
        CooldownTests();
        RankTests();
        SortTests();
        ProbeTests();
        PreserveHealthTests();
        UsageScannerTests();
        UsageStoreTests();
        MemoryStoreTests();
        FormatTests();
        ContrastTests();
        SkillsTests();
        OpenCodeConfigTests();
        DpapiTests();
        PanelTests();
        UpdaterTests();
        SettingsRoundTripTests();
        ProxySeedTests();
        StatsPersistenceTests();
        LocalProxyTests();
        ProviderTests();

        Console.WriteLine();
        Console.WriteLine($"Пройдено: {_passed}, провалено: {_failed}");
        return _failed == 0 ? 0 : 1;
    }

    private static void ClassifyTests()
    {
        Check("401 — неверный ключ", KeyFault.Invalid,
            PoolPolicy.Classify(401, "{\"error\":{\"code\":\"invalid_api_key\"}}"));

        Check("402 balance_zero для модели — не исчерпан ключ", KeyFault.ModelBlocked,
            PoolPolicy.Classify(402,
                "{\"error\":{\"code\":\"balance_zero\",\"message\":\"Your plan does not cover this model\"}}"));

        Check("402 model-only — блокировка модели", KeyFault.ModelBlocked,
            PoolPolicy.Classify(402, "This plan does not cover this model"));

        Check("402 без модели — исчерпан", KeyFault.Exhausted,
            PoolPolicy.Classify(402, "{\"error\":{\"code\":\"balance_zero\"}}"));

        Check("429 — исчерпан", KeyFault.Exhausted,
            PoolPolicy.Classify(429, "Too many requests"));

        Check("region_blocked — переключение не поможет", KeyFault.None,
            PoolPolicy.Classify(403, "{\"error\":{\"code\":\"region_blocked\"}}"));

        Check("403 quota — исчерпан", KeyFault.Exhausted,
            PoolPolicy.Classify(403, "quota exceeded"));

        Check("403 обычный — не переключаем", KeyFault.None,
            PoolPolicy.Classify(403, "Forbidden"));
    }

    private static void CooldownTests()
    {
        CheckMinutes("Retry-After в секундах", 2,
            PoolPolicy.Cooldown("120", 30));

        CheckMinutes("Retry-After некорректен — берём настройку", 30,
            PoolPolicy.Cooldown("nonsense", 30));

        CheckMinutes("Нет заголовка — берём настройку", 15,
            PoolPolicy.Cooldown(null, 15));

        var future = DateTimeOffset.UtcNow.AddSeconds(90).ToString("R");
        double seconds = PoolPolicy.Cooldown(future, 30).TotalSeconds;
        Check("Retry-After как дата", seconds is > 60 and < 120, seconds);
    }

    private static void RankTests()
    {
        var a = new ApiKeyEntry { Id = "a", Label = "A" };
        var b = new ApiKeyEntry { Id = "b", Label = "B" };
        var c = new ApiKeyEntry { Id = "c", Label = "C" };
        var keys = new List<ApiKeyEntry> { a, b, c };

        var ordered = PoolPolicy.Rank(keys, "b", "ordered", _ => 0, 0);
        Check("ordered ставит активный ключ первым", ordered[0].Id == "b",
            string.Join(",", ordered.Select(k => k.Id)));

        var round = PoolPolicy.Rank(keys, "a", "roundRobin", _ => 0, 1);
        Check("roundRobin начинает со второй позиции", round[0].Id == "b",
            string.Join(",", round.Select(k => k.Id)));

        var usage = new Dictionary<string, int> { ["a"] = 10, ["b"] = 2, ["c"] = 5 };
        var least = PoolPolicy.Rank(keys, "a", "leastUsed", id => usage[id], 0);
        Check("leastUsed ставит реже использованный первым", least[0].Id == "b",
            string.Join(",", least.Select(k => k.Id)));
    }

    private static void SortTests()
    {
        var ok = new ApiKeyEntry { Id = "ok", Label = "Б" };
        var bad = new ApiKeyEntry { Id = "bad", Label = "А", Invalid = true };
        var paused = new ApiKeyEntry { Id = "paused", Label = "В", ExhaustedUntilUtc = DateTime.UtcNow.AddMinutes(10) };

        var sorted = PoolPolicy.SortForDisplay(new[] { ok, bad, paused }, "status");
        Check("sort=status: ошибки сверху, потом пауза", sorted[0].Id == "bad" && sorted[1].Id == "paused",
            string.Join(",", sorted.Select(k => k.Id)));

        var byName = PoolPolicy.SortForDisplay(new[] { ok, bad }, "name");
        Check("sort=name: по названию", byName[0].Id == "bad",
            string.Join(",", byName.Select(k => k.Id)));
    }

    private static void ProbeTests()
    {
        var soon = new ApiKeyEntry { Id = "soon", Label = "Скоро", ExhaustedUntilUtc = DateTime.UtcNow.AddMinutes(1) };
        var later = new ApiKeyEntry { Id = "later", Label = "Позже", ExhaustedUntilUtc = DateTime.UtcNow.AddMinutes(20) };
        var flagged = new ApiKeyEntry { Id = "flagged", Label = "Сломан", Invalid = true };

        var order = PoolPolicy.ProbeOrder(new[] { later, flagged, soon });

        Check("проба: первым — кто раньше освободится", order[0].Id == "soon",
            string.Join(",", order.Select(k => k.Id)));
        Check("проба: недействительный ключ — в самом конце", order[^1].Id == "flagged",
            string.Join(",", order.Select(k => k.Id)));
    }

    private static void PreserveHealthTests()
    {
        var known = new ApiKeyEntry
        {
            Id = "k1",
            ExhaustedUntilUtc = DateTime.UtcNow.AddMinutes(20),
            LastStatus = "исчерпан (HTTP 429)",
        };
        known.BlockedModels.Add("gpt-x");

        // What the app writes: the same key, looking perfectly healthy.
        var fresh = new ApiKeyEntry { Id = "k1", LastStatus = "работает" };
        var added = new ApiKeyEntry { Id = "k2", LastStatus = "работает" };

        PoolPolicy.PreserveHealth(new[] { fresh, added }, new[] { known });

        Check("сохранение состояния: пауза не теряется при сохранении настроек",
            fresh.ExhaustedUntilUtc == known.ExhaustedUntilUtc
            && fresh.BlockedModels.Contains("gpt-x")
            && fresh.LastStatus == "исчерпан (HTTP 429)",
            $"{fresh.ExhaustedUntilUtc} / {string.Join(",", fresh.BlockedModels)} / {fresh.LastStatus}");
        Check("сохранение состояния: новый ключ остаётся как загружен",
            added.ExhaustedUntilUtc is null && added.LastStatus == "работает",
            added.LastStatus);
    }

    /// <summary>
    /// The panel identifies a provider key by a hash, so the hash has to be stable and
    /// must not carry the key itself.
    /// </summary>
    private static void PanelTests()
    {
        const string key = "thub_test_fingerprint_key";
        string hash = PanelClient.Fingerprint(key);
        string expected = Convert.ToHexString(
                System.Security.Cryptography.SHA256.HashData(Encoding.UTF8.GetBytes(key)))
            .ToLowerInvariant();

        Check("панель: отпечаток ключа — это sha256 в нижнем регистре", hash == expected, hash);
        Check("панель: отпечаток не содержит сам ключ",
            hash.Length == 64 && !hash.Contains(key, StringComparison.Ordinal), $"{hash.Length} символов");
        Check("панель: разные ключи дают разные отпечатки",
            PanelClient.Fingerprint("thub_a") != PanelClient.Fingerprint("thub_b"), "-");

        var withProxy = new AppSettings
        {
            ProxyBase = "https://th.postroenie.online/api/proxy",
            ProxySecret = "sec",
        };
        Check("панель: с прокси синк идёт через релей",
            PanelClient.BaseUrl(withProxy) == "https://th.postroenie.online/api/proxy/sec/panel",
            PanelClient.BaseUrl(withProxy));

        var noProxy = new AppSettings { ProxyBase = "https://example.invalid/api/proxy", ProxySecret = "x" };
        Check("панель: без прокси — прямой адрес",
            PanelClient.BaseUrl(noProxy) == PanelClient.DefaultBaseUrl, PanelClient.BaseUrl(noProxy));
    }

    /// <summary>
    /// A release carries two files: the setup executable and a zip with the bare app.
    /// The updater has to tell them apart so the lean self-update is possible.
    /// </summary>
    private static void UpdaterTests()
    {
        var assets = new List<(string Name, string Url, long Size)>
        {
            ("TokenHub-Setup-1.6.1.exe", "https://x/setup.exe", 113_000_000),
            ("TokenHub-1.6.1.zip", "https://x/app.zip", 72_000_000),
            ("notes.txt", "https://x/notes.txt", 10),
        };

        var (installer, installerSize, self, selfSize) = Updater.PickAssets(assets);
        Check("обновление: найден установщик", installer == "https://x/setup.exe", installer ?? "null");
        Check("обновление: прочитан размер установщика", installerSize == 113_000_000, installerSize.ToString());
        Check("обновление: найден архив самообновления", self == "https://x/app.zip", self ?? "null");
        Check("обновление: прочитан размер архива", selfSize == 72_000_000, selfSize.ToString());

        var bare = new List<(string Name, string Url, long Size)>
        {
            ("TokenHub-1.6.0.exe", "https://x/raw.exe", 72_000_000),
        };
        var (bareInstaller, _, bareSelf, _) = Updater.PickAssets(bare);
        Check("обновление: сырой exe без Setup не принимается за установщик",
            bareInstaller is null, bareInstaller ?? "null");
        Check("обновление: без zip самообновление недоступно", bareSelf is null, bareSelf ?? "null");
    }

    private static void DpapiTests()
    {
        const string secret = "thk_live_test_abcdefghijklmnop";
        string protectedValue = Dpapi.TryProtect(secret) ?? string.Empty;

        Check("T1: ключ шифруется префиксом enc:v1", protectedValue.StartsWith("enc:v1:", StringComparison.Ordinal),
            protectedValue[..Math.Min(12, protectedValue.Length)]);
        Check("T1: расшифровка возвращает исходный ключ", Dpapi.TryUnprotect(protectedValue) == secret,
            Dpapi.TryUnprotect(protectedValue));
        string masked = Dpapi.Mask(secret);
        Check("T1: маска скрывает середину ключа",
            masked.Length < secret.Length && masked.StartsWith("thk_live", StringComparison.Ordinal)
            && masked.EndsWith("mnop", StringComparison.Ordinal),
            $"{masked} (len {masked.Length}, ожидалось {secret.Length})");
        Check("T1: открытый текст проходит без изменений", Dpapi.TryUnprotect("plain") == "plain", "plain");
    }

    private static void SettingsRoundTripTests()
    {
        const string secret = "thk_live_roundtrip_abcdefghijklmnop";
        string path = Path.Combine(Path.GetTempPath(), $"th-test-{Guid.NewGuid():N}.json");

        try
        {
            var settings = new AppSettings();
            settings.Keys.Add(new ApiKeyEntry { Key = secret, Label = "Тест" });
            settings.AccessKey = "thub_roundtrip_access_key";

            try
            {
                string direct = System.Text.Json.JsonSerializer.Serialize(
                    settings, new System.Text.Json.JsonSerializerOptions { WriteIndented = true });
                Check("T1: прямая сериализация не падает", direct.Contains("enc:v1:", StringComparison.Ordinal),
                    direct[..Math.Min(80, direct.Length)]);
            }
            catch (Exception ex)
            {
                Check("T1: прямая сериализация не падает", false, ex.ToString());
                return;
            }

            SettingsStore.SaveTo(path, settings);

            string text = File.ReadAllText(path);
            Check("T1: settings.json на диске содержит enc:v1", text.Contains("enc:v1:", StringComparison.Ordinal),
                text.Length + " байт");
            Check("T1: открытого ключа в файле нет", !text.Contains(secret, StringComparison.Ordinal), "ok");

            var back = SettingsStore.LoadFrom(path);
            Check("T1: ключ читается обратно", back.Keys.Count == 1 && back.Keys[0].Key == secret,
                back.Keys.Count == 1 ? back.Keys[0].Key : "нет ключей");
            Check("T1: ключ доступа шифруется и читается обратно",
                back.AccessKey == "thub_roundtrip_access_key"
                && !text.Contains("thub_roundtrip_access_key", StringComparison.Ordinal),
                back.AccessKey);

            // Ciphertext from another PC (or from a build without DPAPI) does not decrypt.
            // It must never end up in a URL, so it is dropped instead of passed through.
            File.WriteAllText(path,
                "{\"ProxyBase\":\"enc:v1:broken\",\"ProxySecret\":\"enc:v1:broken\"}");
            var broken = SettingsStore.LoadFrom(path);
            Check("T1: нечитаемый шифротекст прокси отбрасывается",
                broken.ProxyBase.Length == 0 && broken.ProxySecret.Length == 0,
                $"{broken.ProxyBase} / {broken.ProxySecret}");
        }
        catch (Exception ex)
        {
            Check("T1: сохранение и чтение настроек", false, ex.Message);
        }
        finally
        {
            try
            {
                File.Delete(path);
            }
            catch
            {
                // Temp file is harmless.
            }
        }
    }

    // ------------------------------------------------------------------ helpers

    /// <summary>
    /// A fresh install must reach Token Harbor, but a proxy somebody configured by hand
    /// must never be overwritten. These checks pin the stub detection that decides both.
    /// </summary>
    private static void ProxySeedTests()
    {
        Check("прокси: заглушка example.invalid распознаётся", ProxySeed.IsStub("https://example.invalid/api/proxy"), "ок");
        Check("прокси: заглушка секрета распознаётся", ProxySeed.IsStub("replace-with-your-own-proxy-secret"), "ок");
        Check("прокси: пустая строка — заглушка", ProxySeed.IsStub(""), "ок");
        Check("прокси: рабочий адрес не считается заглушкой",
            !ProxySeed.IsStub("https://th.example.com/api/proxy"), "ок");

        // The Vercel account behind the old relay is blocked; such an address must be
        // replaced on upgrade, otherwise the app keeps calling a deployment that 402s.
        Check("прокси: старый Vercel-релей считается отключённым",
            ProxySeed.IsRetired("https://th.postroenie.online/api/proxy"), "ок");
        Check("прокси: *.vercel.app считается отключённым",
            ProxySeed.IsRetired("https://tokenharbor-proxy.vercel.app/api/proxy"), "ок");
        // Cloudflare's workers.dev is blocked in whole regions now, so an install still on
        // it moves to the project domain; the new address itself must stay as it is.
        Check("прокси: workers.dev считается отключённым",
            ProxySeed.IsRetired("https://tokenhub-relay.tgws-worker.workers.dev"), "ок");
        Check("прокси: relay.postroenie.online не считается отключённым",
            !ProxySeed.IsRetired("https://relay.postroenie.online"), "ок");

        // A plain test build carries no metadata, so it must leave settings untouched.
        var settings = new AppSettings();
        string baseUrl = settings.ProxyBase;
        Check("прокси: без вшитого адреса настройки не меняются", !ProxySeed.Apply(settings), "ок");
        Check("прокси: без вшитого адреса заглушка на месте", settings.ProxyBase == baseUrl, settings.ProxyBase);
    }

    /// <summary>
    /// OpenCode always streams, and Token Harbor reports tokens in the last SSE chunk.
    /// These checks pin that behaviour down, including chunks split mid-line.
    /// </summary>
    private static void UsageScannerTests()
    {
        long prompt = 0;
        long completion = 0;
        var scanner = new UsageScanner((p, c) => { prompt += p; completion += c; });

        scanner.Scan("data: {\"choices\":[{\"delta\":{\"content\":\"Hi\"}}]}\n\n");
        Check("счётчик токенов: обычные чанки без usage ничего не дают", prompt == 0 && completion == 0,
            $"вход {prompt}, выход {completion}");

        scanner.Scan("data: {\"choices\":[],\"usage\":{\"prompt_tokens\":6,\"completion_tokens\":12}}\n\ndata: [DONE]\n\n");
        Check("счётчик токенов: usage из SSE считает вход и выход", prompt == 6 && completion == 12,
            $"вход {prompt}, выход {completion}");

        prompt = 0;
        completion = 0;
        scanner = new UsageScanner((p, c) => { prompt += p; completion += c; });
        scanner.Scan("data: {\"choices\":[],\"usa");
        scanner.Scan("ge\":{\"prompt_tokens\":100,");
        scanner.Scan(" \"completion_tokens\":250}}\n\n");
        Check("счётчик токенов: чанк, разрезанный посередине", prompt == 100 && completion == 250,
            $"вход {prompt}, выход {completion}");

        prompt = 0;
        completion = 0;
        scanner = new UsageScanner((p, c) => { prompt += p; completion += c; });
        scanner.ScanJson("{\"usage\":{\"input_tokens\":7,\"output_tokens\":9}}");
        Check("счётчик токенов: нестримовый JSON (input_tokens/output_tokens)",
            prompt == 7 && completion == 9, $"вход {prompt}, выход {completion}");

        prompt = 0;
        completion = 0;
        scanner = new UsageScanner((p, c) => { prompt += p; completion += c; });
        scanner.ScanJson("{\"id\":\"chatcmpl-1\",\"choices\":[]}");
        Check("счётчик токенов: ответ без usage не считается", prompt == 0 && completion == 0,
            $"вход {prompt}, выход {completion}");

        prompt = 0;
        completion = 0;
        scanner = new UsageScanner((p, c) => { prompt += p; completion += c; });
        scanner.Scan("data: {\"choices\":[],\"usage\":null}\n\n");
        Check("счётчик токенов: usage:null пропускается", prompt == 0 && completion == 0,
            $"вход {prompt}, выход {completion}");
    }

    /// <summary>
    /// "Today" must survive a restart but must not carry yesterday's numbers forward.
    /// </summary>
    private static void UsageStoreTests()
    {
        string folder = Path.Combine(Path.GetTempPath(), "th-usage-" + Guid.NewGuid().ToString("N"));

        try
        {
            UsageStore.Configure(Path.Combine(folder, "settings.json"));
            UsageStore.Reset();

            Check("токены за сегодня: пустой день", UsageStore.Today == (0L, 0L, 0),
                UsageStore.Today);

            UsageStore.Add(120, 30);
            UsageStore.Add(5, 7);

            Check("токены за сегодня: ответы складываются", UsageStore.Today == (125L, 37L, 2),
                UsageStore.Today);

            // A file left over from another day starts from zero instead of adding up.
            File.WriteAllText(
                UsageStore.FilePath,
                "{\"Date\":\"1999-01-01\",\"PromptTokens\":999,\"CompletionTokens\":999,\"Responses\":9}");
            Check("токены за сегодня: вчерашний день не прибавляется", UsageStore.Today == (0L, 0L, 0),
                UsageStore.Today);

            UsageStore.Reset();
            Check("токены за сегодня: сброс обнуляет", UsageStore.Today == (0L, 0L, 0),
                UsageStore.Today);
        }
        catch (Exception ex)
        {
            Check("токены за сегодня: файл счётчика", false, ex.Message);
        }
        finally
        {
            UsageStore.Configure(SettingsStore.FilePath);
            try
            {
                Directory.Delete(folder, recursive: true);
            }
            catch
            {
                // Temp folder is harmless.
            }
        }
    }

    /// <summary>Memory keeps facts, deduplicates them and finds them by word.</summary>
    private static void MemoryStoreTests()
    {
        string folder = Path.Combine(Path.GetTempPath(), "th-memory-" + Guid.NewGuid().ToString("N"));

        try
        {
            MemoryStore.Configure(Path.Combine(folder, "settings.json"));
            MemoryStore.Clear();

            var first = MemoryStore.Add("Прокси держит порт 8477", "fact", "/tmp/project", new[] { "proxy" });
            MemoryStore.Add("Сборка падает на кириллице в консоли", "lesson", "/tmp/project", new[] { "build" });

            Check("память: заметка сохраняется", MemoryStore.Count == 2, MemoryStore.Count);
            Check(
                "память: поиск по слову",
                MemoryStore.Search("порт", 5, "/tmp/project").Any(e => e.Id == first.Id),
                MemoryStore.Search("порт", 5, "/tmp/project").Count);

            var duplicate = MemoryStore.Add("Прокси держит порт 8477", "fact", "/tmp/project");
            Check("память: дубликат не плодит записи", MemoryStore.Count == 2 && duplicate.Id == first.Id,
                MemoryStore.Count);

            Check(
                "память: поиск без совпадений пуст",
                MemoryStore.Search("облако", 5, "/tmp/project").Count == 0,
                MemoryStore.Search("облако", 5, "/tmp/project").Count);

            Check("память: удаление по id", MemoryStore.Remove(first.Id) && MemoryStore.Count == 1,
                MemoryStore.Count);

            MemoryStore.Clear();
            Check("память: очистка", MemoryStore.Count == 0, MemoryStore.Count);
        }
        catch (Exception ex)
        {
            Check("память: файл заметок", false, ex.Message);
        }
        finally
        {
            MemoryStore.Configure(SettingsStore.FilePath);
            try
            {
                Directory.Delete(folder, recursive: true);
            }
            catch
            {
                // Temp folder is harmless.
            }
        }
    }

    /// <summary>
    /// The first-run wizard must be able to create opencode.json from nothing, and a
    /// second run must not throw away providers the user already had.
    /// </summary>
    private static void OpenCodeConfigTests()
    {
        string folder = Path.Combine(Path.GetTempPath(), "th-oc-" + Guid.NewGuid().ToString("N"));
        string path = Path.Combine(folder, "opencode.json");

        try
        {
            OpenCodeConfig.EnsureProvider("http://127.0.0.1:8477/v1", "thk_test", path);

            var node = System.Text.Json.Nodes.JsonNode.Parse(File.ReadAllText(path))!;
            string? url = node["provider"]?["tokenharbor"]?["options"]?["baseURL"]?.GetValue<string>();
            string? model = node["model"]?.GetValue<string>();
            int models = (node["provider"]?["tokenharbor"]?["models"] as System.Text.Json.Nodes.JsonObject)?.Count ?? 0;

            Check("мастер: создаёт opencode.json с провайдером", url == "http://127.0.0.1:8477/v1", url);
            Check("мастер: прописывает модель и список моделей",
                model == "tokenharbor/deepseek-v4.1-flash:free" && models == 2, $"{model} / {models}");

            // A pool address also opens the NVIDIA route, with the pool credential — an
            // NVIDIA key itself never lands in opencode.json.
            string? nvidiaUrl = node["provider"]?["nvidia"]?["options"]?["baseURL"]?.GetValue<string>();
            string? nvidiaKey = node["provider"]?["nvidia"]?["options"]?["apiKey"]?.GetValue<string>();
            int nvidiaModels = (node["provider"]?["nvidia"]?["models"] as System.Text.Json.Nodes.JsonObject)?.Count ?? 0;
            Check("мастер: рядом появляется провайдер NVIDIA",
                nvidiaUrl == "http://127.0.0.1:8477/nvidia/v1" && nvidiaModels == 4,
                $"{nvidiaUrl} / {nvidiaModels}");
            Check("мастер: провайдер NVIDIA получает ключ пула, а не ключ NVIDIA",
                nvidiaKey == "thk_test", nvidiaKey);

            // Pretend the user already had another provider and an MCP server.
            node["mcp"] = new System.Text.Json.Nodes.JsonObject
            {
                ["Roblox_Studio"] = new System.Text.Json.Nodes.JsonObject(),
            };
            node["provider"]!["ollama"] = new System.Text.Json.Nodes.JsonObject { ["name"] = "Ollama" };
            File.WriteAllText(path, node.ToJsonString());

            OpenCodeConfig.EnsureProvider("http://127.0.0.1:8490/v1", "thk_other", path);

            var again = System.Text.Json.Nodes.JsonNode.Parse(File.ReadAllText(path))!;
            string? newUrl = again["provider"]?["tokenharbor"]?["options"]?["baseURL"]?.GetValue<string>();
            string? ollama = again["provider"]?["ollama"]?["name"]?.GetValue<string>();

            Check("мастер: второй запуск сохраняет чужие провайдеры и mcp",
                newUrl == "http://127.0.0.1:8490/v1" && ollama == "Ollama" && again["mcp"] is not null,
                $"{newUrl} / {ollama} / mcp={(again["mcp"] is not null)}");

            // An install that predates NVIDIA support carries only the pool route. The
            // start-up repair adds the block once and then leaves the file alone.
            File.WriteAllText(path, """
                {
                  "provider": {
                    "tokenharbor": {
                      "options": { "baseURL": "http://127.0.0.1:8477/v1", "apiKey": "thk_pool" }
                    }
                  }
                }
                """);

            bool added = OpenCodeConfig.EnsureNvidiaBlock(path);
            var repaired = System.Text.Json.Nodes.JsonNode.Parse(File.ReadAllText(path))!;
            string? repairedUrl = repaired["provider"]?["nvidia"]?["options"]?["baseURL"]?.GetValue<string>();
            string? repairedKey = repaired["provider"]?["nvidia"]?["options"]?["apiKey"]?.GetValue<string>();
            bool rewritten = OpenCodeConfig.EnsureNvidiaBlock(path);

            Check("старый конфиг: провайдер NVIDIA добавляется на старте",
                added && repairedUrl == "http://127.0.0.1:8477/nvidia/v1" && repairedKey == "thk_pool",
                $"{added} / {repairedUrl} / {repairedKey}");
            Check("старый конфиг: повторный запуск ничего не переписывает", !rewritten, rewritten.ToString());
        }
        catch (Exception ex)
        {
            Check("мастер: создание конфига OpenCode", false, ex.Message);
        }
        finally
        {
            try
            {
                Directory.Delete(folder, recursive: true);
            }
            catch
            {
                // Temp folder is harmless.
            }
        }
    }

    /// <summary>
    /// The pool serves two APIs that share the OpenAI shape but not their accounts. The
    /// provider tag keeps them apart, and the /nvidia path prefix is what selects it.
    /// </summary>
    private static void ProviderTests()
    {
        Console.WriteLine("Провайдеры ключей");

        Check("ключ nvapi- распознан как NVIDIA",
            Providers.OfKey("nvapi-abc") == Providers.Nvidia, Providers.OfKey("nvapi-abc"));
        Check("ключ thk_ распознан как Token Harbor",
            Providers.OfKey("thk_live_abc") == Providers.TokenHarbor, Providers.OfKey("thk_live_abc"));

        Check("старые настройки без провайдера — Token Harbor",
            Providers.Normalize(null, "нечто-иное") == Providers.TokenHarbor,
            Providers.Normalize(null, "нечто-иное"));
        Check("запись о провайдере важнее вида ключа",
            Providers.Normalize("nvidia", "thk_live_x") == Providers.Nvidia,
            Providers.Normalize("nvidia", "thk_live_x"));

        Check("маршрут /nvidia/v1/models — NVIDIA",
            LocalProxy.Route("/nvidia/v1/models") == (Providers.Nvidia, "/v1/models"),
            LocalProxy.Route("/nvidia/v1/models"));
        Check("маршрут /v1/models остаётся Token Harbor",
            LocalProxy.Route("/v1/models") == (Providers.TokenHarbor, "/v1/models"),
            LocalProxy.Route("/v1/models"));

        var direct = new AppSettings { ProxyBase = string.Empty, ProxySecret = string.Empty };
        Check("без прокси NVIDIA идёт напрямую",
            direct.DirectBaseUrlFor(Providers.Nvidia) == "https://integrate.api.nvidia.com/v1",
            direct.DirectBaseUrlFor(Providers.Nvidia));

        var proxied = new AppSettings { ProxyBase = "https://p.example/api/proxy", ProxySecret = "sec" };
        Check("с прокси NVIDIA идёт через тот же секрет",
            proxied.DirectBaseUrlFor(Providers.Nvidia) == "https://p.example/api/proxy/sec/nvidia/v1",
            proxied.DirectBaseUrlFor(Providers.Nvidia));
        Check("ключ Token Harbor через прокси без /nvidia",
            proxied.DirectBaseUrlFor(Providers.TokenHarbor) == "https://p.example/api/proxy/sec/v1",
            proxied.DirectBaseUrlFor(Providers.TokenHarbor));
    }

    // ---------------------------------------------------------------- skills import

    private static void SkillsTests()
    {
        string temp = Path.Combine(Path.GetTempPath(), "tokenhub-skills-" + Guid.NewGuid().ToString("n"));
        string target = Path.Combine(temp, "target");
        Directory.CreateDirectory(target);

        try
        {
            // A folder straight from a GitHub download.
            string source = Path.Combine(temp, "my-skill");
            Directory.CreateDirectory(Path.Combine(source, "scripts"));
            File.WriteAllText(Path.Combine(source, "SKILL.md"), "---\nname: my-skill\ndescription: test\n---\n");
            File.WriteAllText(Path.Combine(source, "scripts", "run.ps1"), "Write-Host 1");

            Check("импорт скилла из папки", Skills.ImportFolder(source, target) == 1,
                "скопировано не 1");
            Check("импорт папки: вложенный файл на месте",
                File.Exists(Path.Combine(target, "my-skill", "scripts", "run.ps1")),
                "scripts/run.ps1 отсутствует");
            Check("импорт папки без SKILL.md отклонён",
                Skills.ImportFolder(Path.Combine(temp, "nope"), target) == 0, "принял не скилл");

            // A downloaded collection: a parent folder with several skills inside.
            string pack = Path.Combine(temp, "pack");
            Directory.CreateDirectory(Path.Combine(pack, "one"));
            Directory.CreateDirectory(Path.Combine(pack, "two"));
            File.WriteAllText(Path.Combine(pack, "one", "SKILL.md"), "---\nname: one\n---\n");
            File.WriteAllText(Path.Combine(pack, "two", "SKILL.md"), "---\nname: two\n---\n");
            Check("импорт папки-набора: обе вложенные папки",
                Skills.ImportFolder(pack, target) == 2, "скопировано не 2");

            // An archive with a wrapping skills/ folder and a second one at the root.
            string zip = Path.Combine(temp, "pack.zip");
            using (var archive = ZipFile.Open(zip, ZipArchiveMode.Create))
            {
                AddEntry(archive, "skills/from-zip/SKILL.md", "---\nname: from-zip\n---\n");
                AddEntry(archive, "skills/from-zip/scripts/a.sh", "echo a");
                AddEntry(archive, "flat/SKILL.md", "---\nname: flat\n---\n");
                AddEntry(archive, "readme.txt", "not a skill");
            }

            int copied = Skills.ImportZip(zip, target);
            Check("импорт архива: обе папки со SKILL.md", copied == 2, copied);
            Check("импорт архива: файлы рядом с манифестом",
                File.Exists(Path.Combine(target, "from-zip", "scripts", "a.sh")),
                "scripts/a.sh отсутствует");
            Check("импорт архива: корневой скилл", File.Exists(Path.Combine(target, "flat", "SKILL.md")),
                "flat/SKILL.md отсутствует");
            Check("импорт архива: чужие файлы не копируются",
                !File.Exists(Path.Combine(target, "readme.txt")), "скопировал лишнее");
        }
        finally
        {
            try
            {
                Directory.Delete(temp, recursive: true);
            }
            catch
            {
                // A leftover temp folder must not fail the suite.
            }
        }
    }

    private static void FormatTests()
    {
        Console.WriteLine("Format");
        Check("неделя выросла: +22 %", Format.WeekDelta(1220, 1000) == "+22 % к прошлой неделе", Format.WeekDelta(1220, 1000));
        Check("неделя упала: -38 %", Format.WeekDelta(620, 1000) == "-38 % к прошлой неделе", Format.WeekDelta(620, 1000));
        Check("ровно столько же: 0 %", Format.WeekDelta(1000, 1000) == "0 % к прошлой неделе", Format.WeekDelta(1000, 1000));
        Check("не с чем сравнить — null", Format.WeekDelta(500, 0) is null, Format.WeekDelta(500, 0));
        Check("нет данных за неделю — null", Format.WeekDelta(0, 500) is null, Format.WeekDelta(0, 500));
    }

    private static void AddEntry(ZipArchive archive, string name, string text)
    {
        var entry = archive.CreateEntry(name);
        using var writer = new StreamWriter(entry.Open(), new UTF8Encoding(false));
        writer.Write(text);
    }

    private static void Check(string name, KeyFault expected, KeyFault actual) =>
        Check(name, expected == actual, $"{actual} (ожидалось {expected})");

    private static void CheckMinutes(string name, int minutes, TimeSpan actual)
    {
        var expected = TimeSpan.FromMinutes(minutes);
        Check(name, Math.Abs((actual - expected).TotalSeconds) < 1, $"{actual.TotalSeconds:0} c");
    }

    private static void Check(string name, bool ok, object? actual)
    {
        if (ok)
        {
            _passed++;
            Console.WriteLine($"  ok   {name}");
        }
        else
        {
            _failed++;
            Console.WriteLine($"  FAIL {name} — получено: {actual}");
        }
    }

    // ---------------------------------------------------------------- palette contrast

    /// <summary>
    /// WCAG AA wants 4.5:1 for normal-size text, and the palette is translucent, so the
    /// text colour is composited over the surface it is actually drawn on before the
    /// ratio is measured. The light secondary grey used to sit at 2.4:1 on a white card,
    /// which is exactly the kind of thing that only a number catches.
    /// </summary>
    private static void ContrastTests()
    {
        Console.WriteLine("Контраст текста (WCAG AA)");

        var light = Palette.For(dark: false, "#FF0067C0").ToDictionary(p => p.Key, p => p.Hex);
        var dark = Palette.For(dark: true, "#FF4CC2FF").ToDictionary(p => p.Key, p => p.Hex);

        // Worst-case surfaces: the lightest background a light-theme window can show and the
        // lightest (most washed-out) one the dark theme can show.
        foreach (string background in new[] { "#FFFFFFFF", "#FFF2F4F8" })
        {
            CheckContrast("светлая тема: основной текст", light["Br.Text"], background);
            CheckContrast("светлая тема: вторичный текст", light["Br.TextSecondary"], background);
            CheckContrast("светлая тема: приглушённый текст", light["Br.Muted"], background);
        }

        foreach (string background in new[] { "#FF1B1B1F", "#FF38383D" })
        {
            CheckContrast("тёмная тема: основной текст", dark["Br.Text"], background);
            CheckContrast("тёмная тема: вторичный текст", dark["Br.TextSecondary"], background);
            CheckContrast("тёмная тема: приглушённый текст", dark["Br.Muted"], background);
        }
    }

    private static void CheckContrast(string name, string textHex, string backgroundHex)
    {
        var (_, br, bg, bb) = Rgba(backgroundHex);
        double ratio = Contrast(Composite(textHex, backgroundHex), (br, bg, bb));
        Check($"{name} на {backgroundHex}: {ratio:0.00}:1", ratio >= 4.5, $"{ratio:0.00}:1");
    }

    private static (double R, double G, double B) Composite(string hex, string backgroundHex)
    {
        var (a, r, g, b) = Rgba(hex);
        var (_, br, bg, bb) = Rgba(backgroundHex);
        double f = a / 255.0;
        return (f * r + (1 - f) * br, f * g + (1 - f) * bg, f * b + (1 - f) * bb);
    }

    /// <summary>Relative luminance as defined by WCAG 2.x.</summary>
    private static double Contrast((double R, double G, double B) a, (double R, double G, double B) b)
    {
        double la = Luminance(a);
        double lb = Luminance(b);
        return (Math.Max(la, lb) + 0.05) / (Math.Min(la, lb) + 0.05);
    }

    private static double Luminance((double R, double G, double B) c) =>
        0.2126 * Linear(c.R) + 0.7152 * Linear(c.G) + 0.0722 * Linear(c.B);

    private static double Linear(double channel)
    {
        double v = channel / 255.0;
        return v <= 0.03928 ? v / 12.92 : Math.Pow((v + 0.055) / 1.055, 2.4);
    }

    private static (int A, int R, int G, int B) Rgba(string hex)
    {
        string h = hex.TrimStart('#');
        uint value = Convert.ToUInt32(h, 16);
        return h.Length <= 6
            ? (255, (int)((value >> 16) & 0xFF), (int)((value >> 8) & 0xFF), (int)(value & 0xFF))
            : ((int)((value >> 24) & 0xFF), (int)((value >> 16) & 0xFF), (int)((value >> 8) & 0xFF), (int)(value & 0xFF));
    }

    // ---------------------------------------------------------------- local proxy (integration)

    /// <summary>
    /// The pool counters must outlive a restart: an app update used to bring the
    /// dashboard back with "requests: 0", as if the pool had never worked.
    /// </summary>
    private static void StatsPersistenceTests()
    {
        Console.WriteLine("Счётчики пула");
        string folder = Path.Combine(Path.GetTempPath(), "th-stats-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(folder);
        var proxy = LocalProxy.Instance;

        try
        {
            StatsStore.Configure(Path.Combine(folder, "settings.json"));
            StatsStore.Save(new Dictionary<string, StatsStore.Entry>(StringComparer.Ordinal)
            {
                [StatsStore.TotalsKey] = new StatsStore.Entry { Requests = 41, Failures = 7 },
                ["key-1"] = new StatsStore.Entry { Requests = 5, Failures = 1, TotalMs = 250 },
            });

            proxy.Configure(() => new AppSettings(), _ => { });
            Check("запросы пула пережили перезапуск", proxy.Requests == 41, proxy.Requests);
            Check("переключения пула пережили перезапуск", proxy.Failovers == 7, proxy.Failovers);
            Check("покалючевые счётчики на месте", proxy.StatOf("key-1")?.Requests == 5, proxy.StatOf("key-1")?.Requests);

            proxy.ResetStats();
            Check("сброс обнуляет и память, и файл",
                proxy.Requests == 0 && !File.Exists(StatsStore.FilePath),
                $"{proxy.Requests}, файл={File.Exists(StatsStore.FilePath)}");
        }
        finally
        {
            proxy.ResetStats();
            try
            {
                Directory.Delete(folder, recursive: true);
            }
            catch
            {
                // A leftover temp folder must not fail the suite.
            }
        }
    }

    /// <summary>
    /// Starts the real proxy against a hand-written stub upstream and checks the things
    /// that are easy to break: loopback/Host/Origin guard, the pool credential, and the
    /// free-only rule. No packages, no network.
    /// </summary>
    private static void LocalProxyTests()
    {
        string folder = Path.Combine(Path.GetTempPath(), "th-proxy-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(folder);
        var upstream = new StubUpstream();
        var proxy = LocalProxy.Instance;

        try
        {
            StatsStore.Configure(Path.Combine(folder, "settings.json"));
            EventLog.Configure(folder);

            int port = FreePort();
            var settings = new AppSettings
            {
                Upstream = $"http://127.0.0.1:{upstream.Port}",
                ProxyBase = string.Empty,
                ProxySecret = string.Empty,
                LocalPort = port,
                ProxyToken = "thk_pool_testtoken",
            };
            settings.Keys.Add(new ApiKeyEntry { Key = "thk_live_testkey", Label = "тест" });

            proxy.Configure(() => settings, _ => { });
            if (!proxy.StartAsync(port).GetAwaiter().GetResult())
            {
                Check("прокси: запускается на свободном порту", false, proxy.LastError);
                return;
            }

            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(10) };
            string url = $"http://127.0.0.1:{port}/v1/models";

            CheckHttp("прокси: принимает ключ пула", 200, Send(http, url, "thk_pool_testtoken"), proxy.LastError);
            CheckHttp("прокси: принимает ключ из настроек", 200, Send(http, url, "thk_live_testkey"));
            CheckHttp("прокси: отклоняет чужой ключ", 403, Send(http, url, "thk_live_wrong"));
            CheckHttp("прокси: health без ключа читается", 200, Send(http, url, null));

            // A revoked panel key closes the proxy entirely, health endpoints included.
            settings.PanelBlocked = true;
            CheckHttp("прокси: отозванный доступ закрыт", 403, Send(http, url, "thk_pool_testtoken"));
            CheckHttp("прокси: при отзыве закрыт и health", 403, Send(http, url, null));
            settings.PanelBlocked = false;
            CheckHttp("прокси: после возврата доступа снова пускает", 200,
                Send(http, url, "thk_pool_testtoken"));
            CheckHttp("прокси: отклоняет чужой Host", 403,
                Send(http, url, "thk_pool_testtoken", host: "evil.example"));
            CheckHttp("прокси: отклоняет чужой Origin", 403,
                Send(http, url, "thk_pool_testtoken", origin: "https://evil.example"));

            settings.FreeOnly = true;
            string chat = $"http://127.0.0.1:{port}/v1/chat/completions";
            CheckHttp("прокси: чат без ключа не тратит токены", 403,
                Post(http, chat, null, "{\"model\":\"deepseek-v4.1-flash:free\"}"));
            CheckHttp("прокси: режим free-only блокирует платную модель", 400,
                Post(http, chat, "thk_pool_testtoken", "{\"model\":\"deepseek-v4.1-flash\"}"));
            CheckHttp("прокси: режим free-only пропускает :free", 200,
                Post(http, chat, "thk_pool_testtoken", "{\"model\":\"deepseek-v4.1-flash:free\"}"));
            CheckHttp("прокси: запрос с Expect: 100-continue проходит", 200,
                Post(http, chat, "thk_pool_testtoken", "{\"model\":\"deepseek-v4.1-flash:free\"}", expectContinue: true));
            Check("прокси: Expect не пересылается наверх",
                upstream.LastHead is not null && !upstream.LastHead.Contains("Expect:", StringComparison.OrdinalIgnoreCase),
                upstream.LastHead ?? "(нет запроса)");
        }
        catch (Exception ex)
        {
            Check("прокси: интеграционные проверки", false, ex.Message);
        }
        finally
        {
            proxy.StopAsync().GetAwaiter().GetResult();
            upstream.Dispose();
            try
            {
                Directory.Delete(folder, recursive: true);
            }
            catch
            {
                // Temp folder is harmless.
            }
        }
    }

    private static void CheckHttp(string name, int expected, int actual, string? detail = null) =>
        Check(name, expected == actual, $"HTTP {actual} (ожидалось {expected}) {detail}");

    private static int Send(HttpClient http, string url, string? token, string? host = null, string? origin = null)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        if (token is not null)
        {
            request.Headers.TryAddWithoutValidation("Authorization", "Bearer " + token);
        }
        if (host is not null)
        {
            request.Headers.Host = host;
        }

        if (origin is not null)
        {
            request.Headers.TryAddWithoutValidation("Origin", origin);
        }

        using var response = http.SendAsync(request).GetAwaiter().GetResult();
        return (int)response.StatusCode;
    }

    private static int Post(HttpClient http, string url, string? token, string json, bool expectContinue = false)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, url)
        {
            Content = new StringContent(json, Encoding.UTF8, "application/json"),
        };
        if (token is not null)
        {
            request.Headers.TryAddWithoutValidation("Authorization", "Bearer " + token);
        }

        if (expectContinue)
        {
            request.Headers.ExpectContinue = true;
        }

        using var response = http.SendAsync(request).GetAwaiter().GetResult();
        return (int)response.StatusCode;
    }

    private static int FreePort()
    {
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        int port = ((IPEndPoint)listener.LocalEndpoint).Port;
        listener.Stop();
        return port;
    }

    /// <summary>Minimal HTTP/1.1 server that always answers 200 with a small JSON body.</summary>
    private sealed class StubUpstream : IDisposable
    {
        private readonly TcpListener _listener = new(IPAddress.Loopback, 0);

        public StubUpstream()
        {
            _listener.Start();
            Port = ((IPEndPoint)_listener.LocalEndpoint).Port;
            _ = Task.Run(LoopAsync);
        }

        public int Port { get; }

        /// <summary>Raw request head seen by the stub, so tests can assert what was forwarded.</summary>
        public string? LastHead { get; private set; }

        private async Task LoopAsync()
        {
            while (true)
            {
                TcpClient client;
                try
                {
                    client = await _listener.AcceptTcpClientAsync();
                }
                catch
                {
                    return;
                }

                _ = Task.Run(() => ServeAsync(client));
            }
        }

        private async Task ServeAsync(TcpClient client)
        {
            using (client)
            {
                try
                {
                    var stream = client.GetStream();
                    var buffer = new byte[8192];
                    var head = new StringBuilder();

                    while (!head.ToString().Contains("\r\n\r\n", StringComparison.Ordinal))
                    {
                        int read = await stream.ReadAsync(buffer);
                        if (read <= 0)
                        {
                            return;
                        }

                        head.Append(Encoding.ASCII.GetString(buffer, 0, read));
                        if (head.Length > 64 * 1024)
                        {
                            return;
                        }
                    }

                    string text = head.ToString();
                    LastHead = text;
                    int split = text.IndexOf("\r\n\r\n", StringComparison.Ordinal) + 4;
                    int contentLength = 0;
                    foreach (string line in text[..split].Split("\r\n"))
                    {
                        if (line.StartsWith("Content-Length:", StringComparison.OrdinalIgnoreCase))
                        {
                            int.TryParse(line["Content-Length:".Length..].Trim(), out contentLength);
                        }
                    }

                    int alreadyRead = Encoding.ASCII.GetByteCount(text[split..]);
                    while (alreadyRead < contentLength)
                    {
                        int read = await stream.ReadAsync(buffer);
                        if (read <= 0)
                        {
                            break;
                        }

                        alreadyRead += read;
                    }

                    byte[] body = Encoding.UTF8.GetBytes("{\"object\":\"list\",\"data\":[]}");
                    string reply =
                        $"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {body.Length}\r\nConnection: close\r\n\r\n";
                    await stream.WriteAsync(Encoding.ASCII.GetBytes(reply));
                    await stream.WriteAsync(body);
                    await stream.FlushAsync();
                }
                catch
                {
                    // The proxy may close the connection first; nothing to report.
                }
            }
        }

        public void Dispose() => _listener.Stop();
    }
}