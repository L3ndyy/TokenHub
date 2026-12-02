using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net.Http;
using System.Reflection;
using System.Text.Json;

namespace TokenHub.Services;

/// <summary>
/// A published release. <c>DownloadUrl</c> is the full installer, <c>SelfUrl</c> the small
/// archive the app replaces itself with.
/// </summary>
public sealed record UpdateInfo(
    string Version,
    string Notes,
    string? DownloadUrl,
    long SizeBytes,
    string? SelfUrl = null,
    long SelfSizeBytes = 0);

/// <summary>A chunk of a download: bytes so far and the whole size when known.</summary>
public sealed record DownloadProgress(long Received, long Total);

/// <summary>
/// Looks up the newest published build on GitHub Releases and, when the user asks,
/// downloads it. A build that carries a self-update archive quietly replaces its own exe
/// and restarts; older releases fall back to running the installer.
/// </summary>
public static class Updater
{
    public const string Repository = "L3ndyy/TokenHub";

    private static readonly HttpClient Http = CreateClient();

    private static HttpClient CreateClient()
    {
        var client = new HttpClient { Timeout = TimeSpan.FromSeconds(30) };
        client.DefaultRequestHeaders.UserAgent.ParseAdd("TokenHub");
        client.DefaultRequestHeaders.Accept.ParseAdd("application/vnd.github+json");
        return client;
    }

    /// <summary>Version of the running build, e.g. <c>1.0.0</c>.</summary>
    public static string CurrentVersion { get; } = ReadCurrentVersion();

    private static string ReadCurrentVersion()
    {
        var assembly = Assembly.GetExecutingAssembly();

        string? informational = assembly
            .GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion;

        if (!string.IsNullOrWhiteSpace(informational))
        {
            // The SDK appends "+<commit>" when a source revision is known.
            int plus = informational.IndexOf('+');
            return plus > 0 ? informational[..plus] : informational;
        }

        return assembly.GetName().Version?.ToString(3) ?? "0.0.0";
    }

    /// <summary>
    /// Reads the latest release. <c>Ok</c> means the check itself worked; <c>Newer</c>
    /// is true only when that release is a newer version with something to download.
    /// </summary>
    public static async Task<(bool Ok, bool Newer, UpdateInfo? Info, string Message)> CheckAsync(
        CancellationToken token = default)
    {
        try
        {
            string url = $"https://api.github.com/repos/{Repository}/releases/latest";
            using var response = await Http.GetAsync(url, token);

            if (response.StatusCode == System.Net.HttpStatusCode.NotFound)
            {
                return (false, false, null, "Релизы ещё не опубликованы.");
            }

            if (!response.IsSuccessStatusCode)
            {
                return (false, false, null, $"GitHub ответил HTTP {(int)response.StatusCode}.");
            }

            using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync(token));
            var root = doc.RootElement;

            string tag = root.TryGetProperty("tag_name", out var tagElement) ? tagElement.GetString() ?? "" : "";
            string version = tag.TrimStart('v', 'V');
            string notes = root.TryGetProperty("body", out var bodyElement) ? bodyElement.GetString() ?? "" : "";

            var assets = new List<(string Name, string Url, long Size)>();
            if (root.TryGetProperty("assets", out var assetList) && assetList.ValueKind == JsonValueKind.Array)
            {
                foreach (var asset in assetList.EnumerateArray())
                {
                    string name = asset.TryGetProperty("name", out var nameElement) ? nameElement.GetString() ?? "" : "";
                    string? assetUrl = asset.TryGetProperty("browser_download_url", out var urlElement)
                        ? urlElement.GetString()
                        : null;
                    long size = asset.TryGetProperty("size", out var sizeElement) && sizeElement.TryGetInt64(out long bytes)
                        ? bytes
                        : 0;

                    if (!string.IsNullOrWhiteSpace(name) && !string.IsNullOrWhiteSpace(assetUrl))
                    {
                        assets.Add((name, assetUrl!, size));
                    }
                }
            }

            var (installerUrl, installerSize, selfUrl, selfSize) = PickAssets(assets);
            if (installerUrl is null && selfUrl is null)
            {
                return (true, false, null, $"Версия {version} опубликована без установщика.");
            }

            bool newer = Compare(version, CurrentVersion) > 0;
            var info = new UpdateInfo(version, notes, installerUrl, installerSize, selfUrl, selfSize);
            string message = newer
                ? $"Доступна версия {version}."
                : $"Установлена последняя версия ({CurrentVersion}).";

            return (true, newer, newer ? info : null, message);
        }
        catch (Exception ex)
        {
            return (false, false, null, "Не удалось проверить обновления: " + ex.Message);
        }
    }

    /// <summary>
    /// Sorts a release's assets: the setup executable is the installer, a zip is the build
    /// the app swaps itself with. Anything else is ignored. A bare exe is never mistaken
    /// for the installer, so an older updater keeps picking the setup.
    /// </summary>
    public static (string? InstallerUrl, long InstallerSize, string? SelfUrl, long SelfSize) PickAssets(
        IEnumerable<(string Name, string Url, long Size)> assets)
    {
        string? installerUrl = null;
        string? selfUrl = null;
        long installerSize = 0;
        long selfSize = 0;

        foreach (var asset in assets)
        {
            if (installerUrl is null
                && asset.Name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)
                && asset.Name.Contains("Setup", StringComparison.OrdinalIgnoreCase))
            {
                installerUrl = asset.Url;
                installerSize = asset.Size;
            }
            else if (selfUrl is null && asset.Name.EndsWith(".zip", StringComparison.OrdinalIgnoreCase))
            {
                selfUrl = asset.Url;
                selfSize = asset.Size;
            }
        }

        return (installerUrl, installerSize, selfUrl, selfSize);
    }

    /// <summary>Downloads the installer into %TEMP% and starts it, returning its path.</summary>
    public static async Task<string> DownloadAndRunAsync(
        UpdateInfo info,
        IProgress<DownloadProgress>? progress = null,
        CancellationToken token = default)
    {
        if (string.IsNullOrWhiteSpace(info.DownloadUrl))
        {
            throw new InvalidOperationException("В релизе нет установщика.");
        }

        string path = Path.Combine(Path.GetTempPath(), $"TokenHub-Setup-{info.Version}.exe");

        using (var response = await Http.GetAsync(info.DownloadUrl, HttpCompletionOption.ResponseHeadersRead, token))
        {
            response.EnsureSuccessStatusCode();
            long total = response.Content.Headers.ContentLength ?? info.SizeBytes;
            await using var source = await response.Content.ReadAsStreamAsync(token);
            await using var target = File.Create(path);
            await CopyAsync(source, target, total, progress, token);
        }

        Process.Start(new ProcessStartInfo(path) { UseShellExecute = true });
        return path;
    }

    /// <summary>Downloads the self-update archive and unpacks the new TokenHub.exe from it.</summary>
    public static async Task<string> DownloadSelfAsync(
        UpdateInfo info,
        IProgress<DownloadProgress>? progress = null,
        CancellationToken token = default)
    {
        if (string.IsNullOrWhiteSpace(info.SelfUrl))
        {
            throw new InvalidOperationException("В релизе нет архива обновления.");
        }

        string archive = Path.Combine(Path.GetTempPath(), $"TokenHub-{info.Version}-new.zip");

        using (var response = await Http.GetAsync(info.SelfUrl, HttpCompletionOption.ResponseHeadersRead, token))
        {
            response.EnsureSuccessStatusCode();
            long total = response.Content.Headers.ContentLength ?? info.SelfSizeBytes;
            await using var source = await response.Content.ReadAsStreamAsync(token);
            await using var target = File.Create(archive);
            await CopyAsync(source, target, total, progress, token);
        }

        string folder = Path.Combine(Path.GetTempPath(), $"TokenHub-{info.Version}-new");
        if (Directory.Exists(folder))
        {
            Directory.Delete(folder, true);
        }

        Directory.CreateDirectory(folder);
        ZipFile.ExtractToDirectory(archive, folder);

        string exe = Path.Combine(folder, "TokenHub.exe");
        if (!File.Exists(exe))
        {
            throw new InvalidOperationException("В архиве обновления нет TokenHub.exe.");
        }

        return exe;
    }

    /// <summary>Copies a stream in chunks and reports progress so the window can show it.</summary>
    private static async Task CopyAsync(
        Stream source,
        Stream target,
        long total,
        IProgress<DownloadProgress>? progress,
        CancellationToken token)
    {
        var buffer = new byte[81920];
        long received = 0;
        int read;

        while ((read = await source.ReadAsync(buffer, token)) > 0)
        {
            await target.WriteAsync(buffer.AsMemory(0, read), token);
            received += read;
            progress?.Report(new DownloadProgress(received, total));
        }

        progress?.Report(new DownloadProgress(received, total));
    }

    /// <summary>The folder the running build lives in.</summary>
    public static string InstallDirectory =>
        Path.GetDirectoryName(Environment.ProcessPath ?? AppContext.BaseDirectory) ?? AppContext.BaseDirectory;

    /// <summary>
    /// Stops the other TokenHub processes started from this folder — the memory servers
    /// OpenCode keeps open. They hold the old build and would keep serving it after an update.
    /// </summary>
    public static void StopSiblingProcesses()
    {
        string dir = InstallDirectory;
        int self = Environment.ProcessId;

        foreach (var process in Process.GetProcessesByName("TokenHub"))
        {
            try
            {
                if (process.Id == self)
                {
                    continue;
                }

                string? path = process.MainModule?.FileName;
                if (path is not null
                    && string.Equals(Path.GetDirectoryName(path), dir, StringComparison.OrdinalIgnoreCase))
                {
                    process.Kill(entireProcessTree: true);
                    process.WaitForExit(5000);
                }
            }
            catch
            {
                // A process that vanished or is out of reach is not a reason to stop.
            }
            finally
            {
                process.Dispose();
            }
        }
    }

    /// <summary>
    /// Puts the downloaded build in place of the running one. The running image keeps working
    /// from the renamed file, so nothing is "busy": the next start is the new build. A failed
    /// swap puts the old build back instead of leaving the folder without an exe.
    /// </summary>
    public static void SwapInPlace(string newExe)
    {
        string target = Environment.ProcessPath
            ?? throw new InvalidOperationException("Не удалось определить путь к приложению.");
        string dir = Path.GetDirectoryName(target)
            ?? throw new InvalidOperationException("Не удалось определить папку приложения.");

        string staged = Path.Combine(dir, "TokenHub.new.exe");
        File.Copy(newExe, staged, overwrite: true);

        string old = Path.Combine(dir, $"TokenHub.old-{DateTime.Now:yyyyMMddHHmmss}.exe");
        File.Move(target, old);

        try
        {
            File.Move(staged, target);
        }
        catch
        {
            File.Move(old, target);
            throw;
        }
    }

    /// <summary>
    /// Deletes builds left behind by earlier updates. Best effort: a file another process
    /// still holds open is skipped, and a later attempt picks it up once it is free.
    /// </summary>
    public static void CleanupOldVersions(int attempts = 1)
    {
        int tries = Math.Max(1, attempts);

        for (int attempt = 0; attempt < tries; attempt++)
        {
            bool leftSomething = false;

            try
            {
                foreach (string file in Directory.GetFiles(InstallDirectory, "TokenHub.old*.exe"))
                {
                    try
                    {
                        File.Delete(file);
                    }
                    catch
                    {
                        leftSomething = true;
                    }
                }
            }
            catch
            {
                return;
            }

            if (!leftSomething)
            {
                break;
            }

            if (attempt + 1 < tries)
            {
                Thread.Sleep(700);
            }
        }
    }

    private static int Compare(string left, string right)
    {
        return System.Version.TryParse(Pad(left), out var a) && System.Version.TryParse(Pad(right), out var b)
            ? a.CompareTo(b)
            : string.CompareOrdinal(left, right);

        static string Pad(string value) => value.Split('.', StringSplitOptions.RemoveEmptyEntries) switch
        {
            [var major] => $"{major}.0.0",
            [var major, var minor] => $"{major}.{minor}.0",
            [var major, var minor, var patch, ..] => $"{major}.{minor}.{patch}",
            _ => "0.0.0",
        };
    }
}
