using System.IO;
using System.Windows;
using TokenHub.Services;

namespace TokenHub;

public partial class App : Application
{
    public static AppSettings Settings { get; private set; } = new();

    /// <summary>True when launched with --minimized, so the window starts in the tray (item T14).</summary>
    public static bool StartMinimized { get; private set; }

    /// <summary>True when launched with --show: the window must stay on screen even if the
    /// setting says to start in the tray. Used right after an update so the person sees it.</summary>
    public static bool ForceShow { get; private set; }

    /// <summary>
    /// Set by <c>--screenshot &lt;file&gt;</c>: paint the window once, write the frame and quit.
    /// CI uses it as a smoke test that the UI still renders.
    /// </summary>
    public static string? ScreenshotPath { get; private set; }

    /// <summary>
    /// Set by <c>--page &lt;nav&gt;</c>: which section to show before a screenshot is taken.
    /// Lets CI prove the inner pages render, not only the home screen.
    /// </summary>
    public static string? ScreenshotPage { get; private set; }

    private Mutex? _instance;

    protected override void OnStartup(StartupEventArgs e)
    {
        StartMinimized = e.Args.Any(a => string.Equals(a, "--minimized", StringComparison.OrdinalIgnoreCase));
        ForceShow = e.Args.Any(a => string.Equals(a, "--show", StringComparison.OrdinalIgnoreCase));

        for (int i = 0; i < e.Args.Length - 1; i++)
        {
            if (string.Equals(e.Args[i], "--screenshot", StringComparison.OrdinalIgnoreCase))
            {
                ScreenshotPath = e.Args[i + 1];
            }

            if (string.Equals(e.Args[i], "--page", StringComparison.OrdinalIgnoreCase))
            {
                ScreenshotPage = e.Args[i + 1];
            }
        }

        // A crash in the UI thread must be logged and explained, not silently kill the
        // app while OpenCode keeps talking to a proxy that no longer exists.
        DispatcherUnhandledException += (_, args) =>
        {
            EventLog.Write("Необработанная ошибка: " + args.Exception);
            args.Handled = true;
            MessageBox.Show(
                "Что-то пошло не так, но TokenHub продолжает работать." + Environment.NewLine + Environment.NewLine +
                args.Exception.Message + Environment.NewLine + Environment.NewLine +
                "Подробности записаны в events.log (Настройки → Открыть папку).",
                "TokenHub",
                MessageBoxButton.OK,
                MessageBoxImage.Warning);
        };

        AppDomain.CurrentDomain.UnhandledException += (_, args) =>
            EventLog.Write("Критическая ошибка: " + args.ExceptionObject);

        TaskScheduler.UnobservedTaskException += (_, args) =>
        {
            EventLog.Write("Фоновая ошибка: " + args.Exception);
            args.SetObserved();
        };

        // Item T3: only one TokenHub may run. A second launch just wakes the first.
        // A screenshot run is a one-shot render, so it may run beside the tray instance:
        // otherwise CI screenshots of inner pages would be impossible on a working PC.
        if (ScreenshotPath is null)
        {
            _instance = new Mutex(true, @"Local\TokenHub.SingleInstance", out bool createdNew);
            if (!createdNew)
            {
                Native.RequestShow("TokenHub");
                Shutdown();
                return;
            }
        }

        Settings = SettingsStore.Load();
        Theme.Apply(Settings.Theme, Settings.Accent);

        // A previous update may have left an old build behind; drop it once it is free.
        // The attempt is repeated because the process that held it may still be exiting.
        _ = Task.Run(() => Updater.CleanupOldVersions(attempts: 6));

        // A build that carries a proxy hands it to a fresh install; the example.invalid
        // stub in the source tree is what made a new machine fail its key check.
        if (ProxySeed.Apply(Settings))
        {
            EventLog.Write("Встроенный прокси применён: адрес из сборки вместо заглушки.");
        }

        // Daily token totals live next to the settings file this process owns.
        UsageStore.Configure(SettingsStore.FilePath);
        StatsStore.Configure(SettingsStore.FilePath);

        // The panel is what grants access. Without a key the window comes up on the
        // activation screen and nothing local serves traffic: no proxy, no pool.
        bool activated = !string.IsNullOrWhiteSpace(Settings.AccessKey) && !Settings.PanelBlocked;
        if (!activated && ScreenshotPath is null)
        {
            EventLog.Write("Ключ доступа не найден: приложение ждёт активации.");
        }
        else if (!activated && ScreenshotPath is not null)
        {
            // The screenshot build still renders the locked window, which is the point
            // of the CI smoke test.
            EventLog.Write("Скриншот без активации: окно отрисовано в заблокированном виде.");
        }

        // The pool credential is what opencode.json carries instead of a real key.
        if (activated)
        {
            Settings.EnsureProxyToken();
        }

        // Item T1: rewrite once so any keys stored in plain text by older versions
        // are upgraded to DPAPI ciphertext right away.
        SettingsStore.Save(Settings);
        EventLog.Write(
            $"TokenHub запущен: ключей {Settings.Keys.Count}, режим — " +
            (Settings.UsePool ? "локальный пул" : "прокси напрямую"));

        ImportExistingKey();
        TryWireMemory();

        if (activated)
        {
            LocalProxy.Instance.Configure(() => Settings, SettingsStore.Save);
            _ = StartPoolAsync();
        }

        // An existing pool route predates NVIDIA support; repair the provider block now
        // so OpenCode sees it without the user touching the route switch.
        try
        {
            OpenCodeConfig.EnsureNvidiaBlock();
        }
        catch
        {
            // A config that cannot be rewritten must not stop the app from starting.
        }

        base.OnStartup(e);
    }

    protected override void OnExit(ExitEventArgs e)
    {
        try
        {
            LocalProxy.Instance.StopAsync().Wait(TimeSpan.FromSeconds(3));
        }
        catch
        {
            // Exiting anyway.
        }

        try
        {
            _instance?.ReleaseMutex();
            _instance?.Dispose();
        }
        catch
        {
            // Nothing to do on the way out.
        }

        base.OnExit(e);
    }

    /// <summary>
    /// Points OpenCode at the memory server that lives inside this exe. Silent on
    /// purpose: a missing config or a locked file must not block startup.
    /// </summary>
    public static void TryWireMemory()
    {
        try
        {
            if (!OpenCodeConfig.Exists)
            {
                return;
            }

            string exe = Environment.ProcessPath
                         ?? System.Diagnostics.Process.GetCurrentProcess().MainModule?.FileName
                         ?? string.Empty;

            OpenCodeConfig.EnsureMemory(
                exe,
                Path.Combine(SettingsStore.Directory, "memory-guide.md"));
        }
        catch
        {
            // Memory is optional; the rest of the app works without it.
        }
    }

    /// <summary>
    /// Brings the pool up after an activation that happened inside the window, so the
    /// user does not have to relaunch the app.
    /// </summary>
    public static async Task StartServicesAsync()
    {
        Settings.EnsureProxyToken();
        SettingsStore.Save(Settings);

        LocalProxy.Instance.Configure(() => Settings, SettingsStore.Save);
        await StartPoolAsync();

        try
        {
            OpenCodeConfig.EnsureNvidiaBlock();
        }
        catch
        {
            // Same as on startup: a config that cannot be rewritten is not fatal.
        }
    }

    /// <summary>Takes over a settings object loaded from a backup file (item T10).</summary>
    public static void ReplaceSettings(AppSettings settings)
    {
        Settings = settings;
        Settings.Keys ??= new List<ApiKeyEntry>();
        foreach (var key in Settings.Keys)
        {
            key.BlockedModels ??= new List<string>();
        }

        Theme.Apply(Settings.Theme, Settings.Accent);
        SettingsStore.Save(Settings);
    }

    private static async Task StartPoolAsync()
    {
        // A running Windows service already owns the port; a second listener would
        // silently move to another port and OpenCode would look at the wrong one.
        if (PoolService.Current == PoolService.State.Running)
        {
            return;
        }

        await LocalProxy.Instance.StartAsync();
        SynchronizePoolUrl();
    }

    /// <summary>
    /// If the proxy had to move to another port, OpenCode still points at the old
    /// one. Repair only a stale 127.0.0.1 address, never an unrelated one.
    /// </summary>
    private static void SynchronizePoolUrl()
    {
        if (!Settings.UsePool || !LocalProxy.Instance.Running)
        {
            return;
        }

        try
        {
            string wanted = Settings.LocalBaseUrl;
            string? current = OpenCodeConfig.GetBaseUrl();

            if (string.Equals(current, wanted, StringComparison.OrdinalIgnoreCase)
                || current is null
                || !current.Contains("127.0.0.1", StringComparison.OrdinalIgnoreCase))
            {
                return;
            }

            OpenCodeConfig.SetProvider(wanted, Settings.ProxyToken, Settings.DefaultModel);
        }
        catch
        {
            // A failed sync must not stop the app from starting.
        }
    }

    /// <summary>
    /// On the first run the pool is empty, but OpenCode already has one real key.
    /// Picking it up means failover works without re-typing anything.
    /// </summary>
    private static void ImportExistingKey()
    {
        if (Settings.Keys.Count > 0)
        {
            return;
        }

        string? key = OpenCodeConfig.GetApiKey();
        if (string.IsNullOrWhiteSpace(key)
            || !key.StartsWith("thk_", StringComparison.OrdinalIgnoreCase)
            || key.StartsWith("thk_pool_", StringComparison.OrdinalIgnoreCase)
            || key == Settings.ProxyToken)
        {
            return;
        }

        string trimmed = key.Trim();
        if (Settings.Keys.Any(k => k.Key == trimmed))
        {
            return;
        }

        Settings.Keys.Add(new ApiKeyEntry { Key = trimmed, Label = "Ключ из OpenCode" });
        SettingsStore.Save(Settings);
    }
}
