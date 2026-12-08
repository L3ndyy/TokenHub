using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Threading;
using TokenHub.Services;

namespace TokenHub;

public partial class MainWindow
{

    // ---------------------------------------------------------------- diagnostics

    /// <summary>Fills the on-screen diagnostics card: environment, relay DNS and the log tail.</summary>
    private void RenderDiagnostics()
    {
        try
        {
            TxtDiagReport.Text = Diagnostics.Report(App.Settings);
        }
        catch (Exception ex)
        {
            TxtDiagReport.Text = "Не удалось собрать отчёт: " + ex.Message;
        }
    }

    private void DiagRefresh_Click(object sender, RoutedEventArgs e) => RenderDiagnostics();

    private void DiagCopy_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            Clipboard.SetText(TxtDiagReport.Text ?? string.Empty);
            Status("Отчёт диагностики скопирован", Kind.Ok);
        }
        catch (Exception ex)
        {
            Status("Не удалось скопировать: " + ex.Message, Kind.Fail);
        }
    }

    private void Notify_Changed(object sender, RoutedEventArgs e)
    {
        if (_loading)
        {
            return;
        }

        App.Settings.NotifyEvents = TglNotifyEvents.IsChecked == true;
        App.Settings.NotifyMessages = TglNotifyMessages.IsChecked == true;
        App.Settings.NotifyUpdates = TglNotifyUpdates.IsChecked == true;
        SettingsStore.Save(App.Settings);
        Status("Настройки уведомлений сохранены", Kind.Ok);
    }

    // ---------------------------------------------------------------- settings backup (T10)

    private void BackupAll_Click(object sender, RoutedEventArgs e)
    {
        var dialog = new Microsoft.Win32.SaveFileDialog
        {
            Title = "Резервная копия TokenHub",
            FileName = $"tokenhub-backup-{DateTime.Now:yyyyMMdd}.json",
            Filter = "JSON (*.json)|*.json|Все файлы (*.*)|*.*",
            DefaultExt = ".json",
        };

        if (dialog.ShowDialog(this) != true)
        {
            return;
        }

        try
        {
            File.WriteAllText(
                dialog.FileName,
                JsonSerializer.Serialize(App.Settings, new JsonSerializerOptions { WriteIndented = true }));
            Journal($"Копия настроек сохранена: {Path.GetFileName(dialog.FileName)}", Kind.Ok);
        }
        catch (Exception ex)
        {
            Status("Не удалось сохранить копию: " + ex.Message, Kind.Fail);
        }
    }

    private void RestoreAll_Click(object sender, RoutedEventArgs e)
    {
        var dialog = new Microsoft.Win32.OpenFileDialog
        {
            Title = "Восстановление настроек TokenHub",
            Filter = "JSON (*.json)|*.json|Все файлы (*.*)|*.*",
            CheckFileExists = true,
        };

        if (dialog.ShowDialog(this) != true)
        {
            return;
        }

        try
        {
            var loaded = JsonSerializer.Deserialize<AppSettings>(File.ReadAllText(dialog.FileName));
            if (loaded is null)
            {
                Status("Файл не распознан", Kind.Fail);
                return;
            }

            loaded.Keys ??= new List<ApiKeyEntry>();
            if (MessageBox.Show(
                    $"Заменить текущие настройки? Ключей в копии: {loaded.Keys.Count}.",
                    "TokenHub", MessageBoxButton.OKCancel, MessageBoxImage.Warning) != MessageBoxResult.OK)
            {
                return;
            }

            App.ReplaceSettings(loaded);
            RefreshAllFromSettings();
            Journal("Настройки восстановлены из копии", Kind.Ok);
        }
        catch (Exception ex)
        {
            Status("Не удалось восстановить: " + ex.Message, Kind.Fail);
        }
    }

    /// <summary>Re-reads every control after the whole settings object was replaced.</summary>
    private void RefreshAllFromSettings()
    {
        _loading = true;
        var s = App.Settings;

        TglFailover.IsChecked = s.AutoFailover;
        TglMinimized.IsChecked = s.StartMinimized;
        TxtCooldown.Text = s.CooldownMinutes.ToString();
        SelectCombo(CmbStrategy, s.KeyStrategy);
        SelectCombo(CmbSort, s.KeysSort);

        ThemeSystem.IsChecked = s.Theme == "system";
        ThemeDark.IsChecked = s.Theme == "dark";
        ThemeLight.IsChecked = s.Theme == "light";
        TglCompact.IsChecked = s.CompactMode;
        TglNotifyEvents.IsChecked = s.NotifyEvents;
        TglNotifyMessages.IsChecked = s.NotifyMessages;
        TglNotifyUpdates.IsChecked = s.NotifyUpdates;

        FillModels(s.DefaultModel);
        TglFreeOnly.IsChecked = s.FreeOnly;

        MarkAccent();
        _loading = false;

        ApplyCompactMode();
        RenderKeys();
        RefreshPoolState();
        RenderProfiles();
        RefreshStats();
        RefreshModeText();
        RenderDiagnostics();
    }

    // ---------------------------------------------------------------- local state

    /// <summary>Last relay check outcome; null until the user has run a check.</summary>
    private bool? _proxyOk;

    private void RefreshLocalState()
    {
        int oc = Launcher.OpenCodeRunningCount();
        Dot(DotOc, oc > 0 ? Kind.Ok : Kind.Unknown);
        HomeOcStatus.Text = oc > 0 ? "Запущен" : "Не запущен";
        HomeOcDetail.Text = Launcher.OpenCodeExe is null
            ? "Приложение OpenCode не найдено"
            : $"Процессов: {oc}";

        RefreshModeText();
        RefreshHomeHero();
    }

    /// <summary>The one-line answer on the home page: fine, needs attention, or ready to start.</summary>
    private void RefreshHomeHero()
    {
        if (TxtHomeHero is null || TxtHomeHeroDetail is null || HeroDot is null)
        {
            return;
        }

        bool running = Launcher.OpenCodeRunningCount() > 0;
        bool panelOk = string.IsNullOrWhiteSpace(PanelClient.LastError);

        string title;
        string detail;
        Kind kind;

        if (!panelOk)
        {
            title = "Нужно внимание";
            detail = PanelClient.ServerUnavailable
                ? "Прокси временно недоступен — остальное работает"
                : "Нет связи с прокси — проверьте интернет";
            kind = Kind.Fail;
        }
        else if (_proxyOk == false)
        {
            title = "Нужно внимание";
            detail = "Подключение не отвечает — откройте «Настройки → Диагностика»";
            kind = Kind.Fail;
        }
        else if (running)
        {
            title = "Всё работает";
            detail = "OpenCode запущен, подключение активно";
            kind = Kind.Ok;
        }
        else
        {
            title = "Готово к запуску";
            detail = "OpenCode ещё не запущен — нажмите «Открыть OpenCode»";
            kind = Kind.Unknown;
        }

        Dot(HeroDot, kind);
        TxtHomeHero.Text = title;
        TxtHomeHeroDetail.Text = detail;
    }

    private void RefreshModeText()
    {
        var settings = App.Settings;
        string? current = OpenCodeConfig.Exists ? OpenCodeConfig.GetBaseUrl() : null;

        string mode;
        if (current is null)
        {
            mode = "Конфиг OpenCode не найден.";
        }
        else if (current.Contains("127.0.0.1", StringComparison.OrdinalIgnoreCase)
                 || current.Contains("localhost", StringComparison.OrdinalIgnoreCase))
        {
            mode = "Через локальное подключение — переключение идёт без перезапуска.";
        }
        else if (current.Contains("/api/proxy/", StringComparison.OrdinalIgnoreCase))
        {
            mode = "Открыт через подключение — регион не важен.";
        }
        else if (current.Contains(settings.Upstream, StringComparison.OrdinalIgnoreCase))
        {
            mode = "Напрямую к провайдеру (в России обычно недоступно).";
        }
        else
        {
            mode = "Свой адрес.";
        }

        TxtMode.Text = $"Сейчас: {mode}";
    }

    // ---------------------------------------------------------------- checks
    private async Task CheckAllAsync()
    {
        Busy(true);
        Status("Проверяю соединение и подключение...", Kind.Busy);

        var settings = App.Settings;

        SetDot(DotProxy, Kind.Busy);
        HomeProxyStatus.Text = "Проверка...";

        var health = await Probes.ProxyHealthAsync(settings);
        _proxyOk = health.Ok;
        SetDot(DotProxy, health.Ok ? Kind.Ok : Kind.Fail);
        HomeProxyStatus.Text = health.Ok ? "Работает" : "Не отвечает";
        HomeProxyDetail.Text = health.Ok ? "Защищённый маршрут активен" : health.Detail;
        RefreshHomeHero();

        Busy(false);
        Status(
            health.Ok ? "Подключение отвечает" : "Подключение не отвечает — смотрите раздел «Подключение»",
            health.Ok ? Kind.Ok : Kind.Fail);
    }

    private void CheckAll_Click(object sender, RoutedEventArgs e) => _ = CheckAllAsync();

    private async void CheckUpdate_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            await CheckUpdate_ClickAsync(sender, e);
        }
        catch (Exception ex)
        {
            Busy(false);
            BtnUpdate.IsEnabled = true;
            Status("Ошибка проверки обновлений: " + ex.Message, Kind.Fail);
        }
    }

    private async Task CheckUpdate_ClickAsync(object sender, RoutedEventArgs e)
    {
        BtnUpdate.IsEnabled = false;
        Busy(true);
        Status("Проверяю обновления...", Kind.Busy);

        var (ok, newer, info, message) = await Updater.CheckAsync();

        Busy(false);
        BtnUpdate.IsEnabled = true;
        Status(message, ok ? Kind.Ok : Kind.Fail);

        if (info is null)
        {
            if (!ok)
            {
                MessageBox.Show(this, message, "Обновление", MessageBoxButton.OK, MessageBoxImage.Information);
            }

            return;
        }

        var answer = MessageBox.Show(
            this,
            $"Доступна версия {info.Version} (у вас {Updater.CurrentVersion}).\n\n" +
            "Скачать и обновить сейчас? Программа обновится и запустится заново.",
            "Обновление",
            MessageBoxButton.YesNo,
            MessageBoxImage.Question);

        if (answer != MessageBoxResult.Yes)
        {
            Status("Обновление отложено", Kind.Unknown);
            return;
        }

        await InstallUpdateAsync(info);
    }

    private async void CheckProxy_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            await CheckProxy_ClickAsync(sender, e);
        }
        catch (Exception ex)
        {
            Busy(false);
            Status("Ошибка проверки подключения: " + ex.Message, Kind.Fail);
        }
    }

    private async Task CheckProxy_ClickAsync(object sender, RoutedEventArgs e)
    {
        Busy(true);
        Status("Проверяю подключение…", Kind.Busy);
        var result = await Probes.ProxyHealthAsync(App.Settings);
        LogCheck(result);
        _proxyOk = result.Ok;
        SetDot(DotProxy, result.Ok ? Kind.Ok : Kind.Fail);
        HomeProxyStatus.Text = result.Ok ? "Работает" : "Не отвечает";
        HomeProxyDetail.Text = result.Ok ? "Защищённый маршрут активен" : result.Detail;
        RefreshHomeHero();
        Busy(false);
        Status(result.Summary, result.Ok ? Kind.Ok : Kind.Fail);

        // One button answers both "does the proxy work" and "what does the panel say":
        // the manual sync lives here instead of a tight background timer.
        await RefreshPanelAsync();
    }

    private async void CheckModels_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            await CheckModels_ClickAsync(sender, e);
        }
        catch (Exception ex)
        {
            Busy(false);
            Status("Ошибка запроса моделей: " + ex.Message, Kind.Fail);
        }
    }

    private async Task CheckModels_ClickAsync(object sender, RoutedEventArgs e)
    {
        Busy(true);
        Status("Запрашиваю список моделей…", Kind.Busy);
        var settings = App.Settings;
        var result = settings.UsePool && LocalProxy.Instance.Running
            ? await Probes.PoolModelsAsync(settings)
            : await Probes.ProxyModelsAsync(settings, OpenCodeConfig.GetApiKey());

        LogCheck(result);
        Busy(false);
        Status(result.Summary, result.Ok ? Kind.Ok : Kind.Fail);
    }

    private async void CheckDirect_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            await CheckDirect_ClickAsync(sender, e);
        }
        catch (Exception ex)
        {
            Busy(false);
            Status("Ошибка проверки прямого доступа: " + ex.Message, Kind.Fail);
        }
    }

    private async Task CheckDirect_ClickAsync(object sender, RoutedEventArgs e)
    {
        Busy(true);
        Status("Проверяю прямой доступ…", Kind.Busy);
        var result = await Probes.DirectUpstreamAsync(App.Settings, OpenCodeConfig.GetApiKey());
        LogCheck(result);
        Busy(false);
        Status(result.Summary, result.Ok ? Kind.Ok : Kind.Fail);
    }


    private void LogCheck(ProbeResult result)
    {
        string line = $"[{DateTime.Now:HH:mm:ss}] {(result.Ok ? "OK  " : "FAIL")} {result.Summary}{Environment.NewLine}          {result.Detail}";
        TxtChecks.Text = string.IsNullOrEmpty(TxtChecks.Text) ? line : TxtChecks.Text + Environment.NewLine + line;
        TxtChecks.ScrollToEnd();
    }

    private static void SetDot(System.Windows.Shapes.Ellipse dot, Kind kind) => Dot(dot, kind);

    // ---------------------------------------------------------------- proxy mode

    private void UseProxy_Click(object sender, RoutedEventArgs e) => ApplyBaseUrl(App.Settings.BaseUrl);

    private void UseDirect_Click(object sender, RoutedEventArgs e) =>
        ApplyBaseUrl($"{App.Settings.Upstream.TrimEnd('/')}/v1");

    private void ApplyBaseUrl(string url)
    {
        try
        {
            string? backup = OpenCodeConfig.SetBaseUrl(url);
            RefreshModeText();
            Status(backup is null
                    ? "Создан новый конфиг OpenCode с нужным адресом"
                    : $"Адрес провайдера обновлён. Бэкап: {Path.GetFileName(backup)}",
                Kind.Ok);
        }
        catch (Exception ex)
        {
            Status("Не удалось изменить конфиг: " + ex.Message, Kind.Fail);
        }
    }
}
