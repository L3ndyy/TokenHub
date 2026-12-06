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

    // ---------------------------------------------------------------- pool behaviour (T6, T16)

    /// <summary>Fills the model picker; keeps a custom model visible instead of dropping it.</summary>
    private void FillModels(string current)
    {
        var models = OpenCodeConfig.KnownModels().ToList();
        string id = current.StartsWith("tokenharbor/", StringComparison.OrdinalIgnoreCase)
            ? current["tokenharbor/".Length..]
            : current;

        if (!string.IsNullOrWhiteSpace(id) && !models.Contains(id, StringComparer.OrdinalIgnoreCase))
        {
            models.Insert(0, id);
        }

        CmbModel.ItemsSource = models;
        CmbModel.SelectedItem = models.FirstOrDefault(m => string.Equals(m, id, StringComparison.OrdinalIgnoreCase))
                                ?? models.FirstOrDefault();

        if (CmbProfileModel is not null)
        {
            object? chosen = CmbProfileModel.SelectedItem;
            CmbProfileModel.ItemsSource = models;
            CmbProfileModel.SelectedItem = chosen is string text && models.Contains(text)
                ? text
                : CmbModel.SelectedItem;
        }
    }

    private void Model_Changed(object sender, SelectionChangedEventArgs e)
    {
        if (_loading || CmbModel.SelectedItem is not string model)
        {
            return;
        }

        App.Settings.DefaultModel = "tokenharbor/" + model;
        SettingsStore.Save(App.Settings);

        // Only touch opencode.json when the pool actually drives it.
        if (App.Settings.UsePool && OpenCodeConfig.Exists)
        {
            try
            {
                OpenCodeConfig.SetProvider(App.Settings.LocalBaseUrl, App.Settings.ProxyToken, App.Settings.DefaultModel);
            }
            catch (Exception ex)
            {
                Journal("Не удалось записать модель в OpenCode: " + ex.Message, Kind.Fail);
                return;
            }
        }

        Journal($"Модель по умолчанию: {model}", Kind.Ok);
    }

    // ---------------------------------------------------------------- project profiles

    private void RenderProfiles()
    {
        if (ProfilesList is null)
        {
            return;
        }

        ProfilesList.Children.Clear();
        var profiles = App.Settings.Profiles ??= new List<ProjectProfile>();

        if (profiles.Count == 0)
        {
            ProfilesList.Children.Add(new TextBlock
            {
                Text = "Профилей нет. Выберите модель и добавьте папку проекта — TokenHub запомнит её.",
                Style = (Style)FindResource("Caption"),
                TextWrapping = TextWrapping.Wrap,
                Margin = new Thickness(0, 6, 0, 0),
            });
            return;
        }

        foreach (var profile in profiles.ToList())
        {
            ProfilesList.Children.Add(BuildProfileRow(profile));
        }
    }

    private FrameworkElement BuildProfileRow(ProjectProfile profile)
    {
        string folder = Path.GetFileName(
            profile.Path.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar));

        var text = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
        text.Children.Add(new TextBlock
        {
            Text = string.IsNullOrEmpty(folder) ? profile.Path : folder,
            Style = (Style)FindResource("CardTitle"),
            FontSize = 13,
        });
        text.Children.Add(new TextBlock
        {
            Text = $"{profile.Model} · {profile.Path}",
            Style = (Style)FindResource("Caption"),
            TextTrimming = TextTrimming.CharacterEllipsis,
            TextWrapping = TextWrapping.NoWrap,
            Margin = new Thickness(0, 2, 12, 0),
        });

        var buttons = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            VerticalAlignment = VerticalAlignment.Center,
        };

        var apply = new Button
        {
            Content = "Применить",
            Style = (Style)FindResource("SubtleButton"),
            Tag = profile.Path,
            Margin = new Thickness(0, 0, 6, 0),
        };
        AutomationProperties.SetName(apply, "Применить профиль к " + folder);
        apply.Click += ApplyProfile_Click;
        buttons.Children.Add(apply);

        var remove = new Button
        {
            Content = "Убрать",
            Style = (Style)FindResource("SubtleButton"),
            Tag = profile.Path,
        };
        AutomationProperties.SetName(remove, "Убрать профиль " + folder);
        remove.Click += RemoveProfile_Click;
        buttons.Children.Add(remove);

        var grid = new Grid();
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        Grid.SetColumn(buttons, 1);
        grid.Children.Add(text);
        grid.Children.Add(buttons);

        return new Border
        {
            Background = ResBrush("Br.Control"),
            BorderBrush = ResBrush("Br.ControlBorder"),
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(6),
            Padding = new Thickness(10, 8, 10, 8),
            Margin = new Thickness(0, 6, 0, 0),
            Child = grid,
        };
    }

    private void AddProfile_Click(object sender, RoutedEventArgs e)
    {
        var dialog = new Microsoft.Win32.OpenFolderDialog
        {
            Title = "Папка проекта для профиля",
            Multiselect = false,
        };

        if (dialog.ShowDialog(this) != true)
        {
            return;
        }

        string path = dialog.FolderName.TrimEnd(Path.DirectorySeparatorChar);
        var profiles = App.Settings.Profiles ??= new List<ProjectProfile>();

        if (profiles.Any(p => string.Equals(p.Path, path, StringComparison.OrdinalIgnoreCase)))
        {
            Status("Профиль для этой папки уже есть.", Kind.Unknown);
            return;
        }

        string model = CmbProfileModel.SelectedItem as string ?? App.Settings.DefaultModel;
        if (!model.StartsWith("tokenharbor/", StringComparison.OrdinalIgnoreCase))
        {
            model = "tokenharbor/" + model;
        }

        profiles.Add(new ProjectProfile { Path = path, Model = model });
        SettingsStore.Save(App.Settings);
        RenderProfiles();
        Status($"Профиль добавлен: {Path.GetFileName(path)} → {model}", Kind.Ok);
    }

    private void RemoveProfile_Click(object sender, RoutedEventArgs e)
    {
        if (sender is not Button button || button.Tag is not string path)
        {
            return;
        }

        string folder = Path.GetFileName(path.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar));

        var answer = MessageBox.Show(
            $"Убрать профиль «{folder}»?\n\nПривязка модели к этой папке пропадёт. Профиль можно добавить снова.",
            "TokenHub",
            MessageBoxButton.OKCancel,
            MessageBoxImage.Warning);

        if (answer != MessageBoxResult.OK)
        {
            return;
        }

        App.Settings.Profiles?.RemoveAll(p => string.Equals(p.Path, path, StringComparison.OrdinalIgnoreCase));
        SettingsStore.Save(App.Settings);
        RenderProfiles();
        Status("Профиль убран.", Kind.Ok);
    }

    private void ApplyProfile_Click(object sender, RoutedEventArgs e)
    {
        if (sender is not Button button || button.Tag is not string path)
        {
            return;
        }

        var profile = App.Settings.Profiles?
            .FirstOrDefault(p => string.Equals(p.Path, path, StringComparison.OrdinalIgnoreCase));
        if (profile is null)
        {
            return;
        }

        try
        {
            string file = Path.Combine(path, "opencode.json");
            System.Text.Json.Nodes.JsonNode root = File.Exists(file)
                ? System.Text.Json.Nodes.JsonNode.Parse(File.ReadAllText(file)) ?? new System.Text.Json.Nodes.JsonObject()
                : new System.Text.Json.Nodes.JsonObject();

            if (root is not System.Text.Json.Nodes.JsonObject obj)
            {
                Status("opencode.json в проекте имеет неожиданный формат — не трогаю.", Kind.Fail);
                return;
            }

            obj["$schema"] ??= "https://opencode.ai/config.json";
            obj["model"] = profile.Model;

            File.WriteAllText(
                file,
                obj.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));

            Journal($"Профиль {Path.GetFileName(path)}: модель {profile.Model}", Kind.Ok);
            Status($"Профиль применён: {Path.GetFileName(path)} → {profile.Model}", Kind.Ok);
        }
        catch (Exception ex)
        {
            Status("Не удалось применить профиль: " + ex.Message, Kind.Fail);
        }
    }

    private void FreeOnly_Changed(object sender, RoutedEventArgs e)
    {
        if (_loading)
        {
            return;
        }

        App.Settings.FreeOnly = TglFreeOnly.IsChecked == true;
        SettingsStore.Save(App.Settings);
        Journal(
            App.Settings.FreeOnly ? "Включены только бесплатные модели" : "Разрешены все модели",
            Kind.Ok);
    }

    private static void SelectCombo(ComboBox combo, string tag)
    {
        foreach (var item in combo.Items)
        {
            if (item is ComboBoxItem candidate
                && string.Equals((string?)candidate.Tag, tag, StringComparison.OrdinalIgnoreCase))
            {
                combo.SelectedItem = candidate;
                return;
            }
        }

        combo.SelectedIndex = 0;
    }

    private static string? SelectedTag(ComboBox combo) =>
        (combo.SelectedItem as ComboBoxItem)?.Tag as string;

    private void Strategy_Changed(object sender, SelectionChangedEventArgs e)
    {
        if (_loading)
        {
            return;
        }

        string tag = SelectedTag(CmbStrategy) ?? "ordered";
        App.Settings.KeyStrategy = tag;
        SettingsStore.Save(App.Settings);
        RefreshStats();
        Journal($"Переключение ключей: {StrategyName(tag)}", Kind.Ok);
    }

    private void Cooldown_Changed(object sender, TextChangedEventArgs e)
    {
        if (_loading)
        {
            return;
        }

        if (int.TryParse(TxtCooldown.Text.Trim(), out int minutes))
        {
            App.Settings.CooldownMinutes = Math.Clamp(minutes, 1, 24 * 60);
            SettingsStore.Save(App.Settings);
        }
    }

    private void Minimized_Changed(object sender, RoutedEventArgs e)
    {
        if (_loading)
        {
            return;
        }

        App.Settings.StartMinimized = TglMinimized.IsChecked == true;
        SettingsStore.Save(App.Settings);
    }

    private void SearchKeys_Changed(object sender, TextChangedEventArgs e)
    {
        if (_loading)
        {
            return;
        }

        RenderKeys();
    }

    private void SortKeys_Changed(object sender, SelectionChangedEventArgs e)
    {
        if (_loading)
        {
            return;
        }

        App.Settings.KeysSort = SelectedTag(CmbSort) ?? "manual";
        SettingsStore.Save(App.Settings);
        RenderKeys();
    }

    private void ServiceUpdate_Click(object sender, RoutedEventArgs e) =>
        _ = RunServiceAsync(PoolService.Update, "Обновляю файлы службы", PoolService.State.Running);

    // ---------------------------------------------------------------- command palette (V10)

    private void MainWindow_PreviewKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.K && (Keyboard.Modifiers & ModifierKeys.Control) == ModifierKeys.Control)
        {
            e.Handled = true;
            OpenPalette();
        }
    }

    private void OpenPalette()
    {
        var palette = new PaletteWindow { Owner = this };
        palette.ShowDialog();

        if (palette.Chosen is { } command)
        {
            RunPaletteCommand(command);
        }
    }

    private void RunPaletteCommand(string command)
    {
        switch (command)
        {
            case "checkAll": _ = CheckAllKeysAsync(); break;
            case "apply": _ = ApplyPoolAsync(inform: true); break;
            case "keys": NavKeys.IsChecked = true; break;
            case "network": NavNetwork.IsChecked = true; break;
            case "settings": NavSettings.IsChecked = true; break;
            case "journal": OpenJournal(); break;
            case "diagnostics": ExportDiagnostics_Click(this, new RoutedEventArgs()); break;
            case "config": OpenConfig_Click(this, new RoutedEventArgs()); break;
            case "hub": OpenHubFolder_Click(this, new RoutedEventArgs()); break;
            case "opencode": LaunchOpenCode_Click(this, new RoutedEventArgs()); break;
            case "terminal": OpenTerminal_Click(this, new RoutedEventArgs()); break;
        }
    }

    /// <summary>Home checks first, then a quiet sweep over the key pool (auto-check on start).</summary>
    private async Task StartupChecksAsync()
    {
        await CheckAllAsync();

        if (App.Settings.Keys.Count > 0)
        {
            await CheckAllKeysAsync();
        }

        await CheckUpdateSilentlyAsync();
    }

    /// <summary>
    /// One quiet look at GitHub on start-up. A failed check stays quiet — the button in
    /// "Быстрые действия" is there for anyone who wants to see the error.
    /// </summary>
    private async Task CheckUpdateSilentlyAsync()
    {
        // A start in the tray still deserves an update: the banner waits in the window
        // until it is opened, and a six-hour throttle keeps GitHub out of the hot path.
        var last = App.Settings.LastUpdateCheckUtc;
        if (last is DateTime when && DateTime.UtcNow - when < TimeSpan.FromHours(6))
        {
            return;
        }

        App.Settings.LastUpdateCheckUtc = DateTime.UtcNow;
        SettingsStore.Save(App.Settings);

        var (ok, newer, info, _) = await Updater.CheckAsync();
        if (!ok || !newer || info is null)
        {
            RenderProfileUpdateState();
            return;
        }

        _pendingUpdate = info;
        TxtUpdateTitle.Text = $"Доступна версия {info.Version}";
        string notes = HeadlineOf(info.Notes);
        TxtUpdateDetail.Text = (notes.Length > 0 ? $"Что нового: {notes} " : string.Empty) +
                               $"У вас {Updater.CurrentVersion}. Обновится и запустится сама.";
        UpdateBanner.Visibility = Visibility.Visible;
        RenderProfileUpdateState();
    }

    /// <summary>First meaningful lines of the release notes, short enough for the banner.</summary>
    private static string HeadlineOf(string notes)
    {
        var line = (notes ?? string.Empty)
            .Split('\n')
            .Select(part => part.Trim().TrimStart('*', '-', '#'))
            .FirstOrDefault(part => part.Length > 0) ?? string.Empty;

        return line.Length <= 160 ? line : line[..157] + "…";
    }

    // ---------------------------------------------------------------- profile

    /// <summary>Version and update state on the profile page.</summary>
    private void RenderProfileUpdateState()
    {
        if (TxtProfileVersion is null)
        {
            return;
        }

        TxtProfileVersion.Text = $"Версия {Updater.CurrentVersion}";
        if (_pendingUpdate is not null)
        {
            string notes = HeadlineOf(_pendingUpdate.Notes);
            TxtProfileUpdate.Text = $"Доступна {_pendingUpdate.Version}." + (notes.Length > 0 ? " " + notes : string.Empty);
            BtnProfileUpdate.Visibility = Visibility.Visible;
        }
        else
        {
            TxtProfileUpdate.Text = "Обновлений нет.";
            BtnProfileUpdate.Visibility = Visibility.Collapsed;
        }
    }

    private async void ProfileCheckUpdate_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            await ProfileCheckUpdate_ClickAsync(sender, e);
        }
        catch (Exception ex)
        {
            BtnProfileCheck.IsEnabled = true;
            Status("Ошибка проверки обновлений: " + ex.Message, Kind.Fail);
        }
    }

    private async Task ProfileCheckUpdate_ClickAsync(object sender, RoutedEventArgs e)
    {
        BtnProfileCheck.IsEnabled = false;
        TxtProfileUpdate.Text = "Проверяю обновления…";

        var (ok, _, info, message) = await Updater.CheckAsync();
        if (info is not null)
        {
            _pendingUpdate = info;
        }

        BtnProfileCheck.IsEnabled = true;
        RenderProfileUpdateState();

        if (!ok || info is null)
        {
            TxtProfileUpdate.Text = message;
            Status(message, ok ? Kind.Ok : Kind.Fail);
        }
    }

    private async void ProfileInstallUpdate_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            await ProfileInstallUpdate_ClickAsync(sender, e);
        }
        catch (Exception ex)
        {
            Status("Ошибка установки обновления: " + ex.Message, Kind.Fail);
        }
    }

    private async Task ProfileInstallUpdate_ClickAsync(object sender, RoutedEventArgs e)
    {
        if (_pendingUpdate is null)
        {
            return;
        }

        await InstallUpdateAsync(_pendingUpdate);
    }

    private void ProfileSupport_Click(object sender, RoutedEventArgs e) => AccessRenew_Click(sender, e);

    private void DismissUpdateBanner_Click(object sender, RoutedEventArgs e) =>
        UpdateBanner.Visibility = Visibility.Collapsed;

    private async void UpdateBanner_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            await UpdateBanner_ClickAsync(sender, e);
        }
        catch (Exception ex)
        {
            Status("Ошибка установки обновления: " + ex.Message, Kind.Fail);
        }
    }

    private async Task UpdateBanner_ClickAsync(object sender, RoutedEventArgs e)
    {
        if (_pendingUpdate is null)
        {
            return;
        }

        await InstallUpdateAsync(_pendingUpdate);
    }

    /// <summary>
    /// Replaces the running build with the downloaded one and restarts. Older releases
    /// without a self-update archive fall back to running the installer.
    /// </summary>
    private async Task InstallUpdateAsync(UpdateInfo info)
    {
        try
        {
            Busy(true);
            ShowUpdateLayer(info);

            if (info.SelfUrl is not null)
            {
                string exe = await Updater.DownloadSelfAsync(info, new Progress<DownloadProgress>(UpdateDownloadProgress));

                SetUpdateStage("Устанавливаю новую версию...", 1);
                EventLog.Write($"Обновление: новая сборка {exe}");

                // The service ships the same binaries, so bring it along before the app
                // restarts. Only when it is actually running; a stopped service is left alone.
                if (PoolService.Current == PoolService.State.Running && PoolService.PayloadOutdated)
                {
                    SetUpdateStage("Обновляю службу пула...", 1);
                    PoolService.Update();
                }

                // The memory servers hold the old build; stop them, swap the exe, then come
                // back as the new version once this process is gone. Nothing has to be
                // closed by hand and no file looks "busy".
                Updater.StopSiblingProcesses();
                string target = Environment.ProcessPath!;
                Updater.SwapInPlace(exe);
                SetUpdateStage("Перезапускаюсь...", 1);
                RestartWhenGone(target);
                Application.Current.Shutdown();
                return;
            }

            string path = await Updater.DownloadAndRunAsync(info, new Progress<DownloadProgress>(UpdateDownloadProgress));
            SetUpdateStage("Установщик запущен — окно закроется", 1);
            Busy(false);
            EventLog.Write($"Обновление: запущен установщик {path}");
        }
        catch (Exception ex)
        {
            HideUpdateLayer();
            Busy(false);
            Status("Не удалось обновить", Kind.Fail);
            MessageBox.Show(this, ex.Message, "Обновление", MessageBoxButton.OK, MessageBoxImage.Warning);
        }
    }

    // ---------------------------------------------------------------- update progress

    private DateTime _updateStartedUtc;
    private long _updateTotal;

    private void ShowUpdateLayer(UpdateInfo info)
    {
        _updateStartedUtc = DateTime.UtcNow;
        _updateTotal = info.SelfUrl is not null ? info.SelfSizeBytes : info.SizeBytes;

        TxtUpdateLayerTitle.Text = $"Обновление до {info.Version}";
        TxtUpdateStage.Text = _updateTotal > 0
            ? $"Скачиваю {Mb(_updateTotal)} МБ"
            : "Скачиваю обновление...";
        UpdateBar.Value = 0;
        TxtUpdatePercent.Text = "0%";
        TxtUpdateSpeed.Text = string.Empty;
        UpdateLayer.Visibility = Visibility.Visible;
        UpdateBanner.Visibility = Visibility.Collapsed;
    }

    private void HideUpdateLayer() => UpdateLayer.Visibility = Visibility.Collapsed;

    private void SetUpdateStage(string text, double fraction)
    {
        TxtUpdateStage.Text = text;
        UpdateBar.Value = fraction;
        TxtUpdatePercent.Text = $"{fraction * 100:0}%";
    }

    private void UpdateDownloadProgress(DownloadProgress progress)
    {
        long total = progress.Total > 0 ? progress.Total : _updateTotal;
        double fraction = total > 0 ? Math.Clamp((double)progress.Received / total, 0, 1) : 0;

        UpdateBar.Value = fraction;
        TxtUpdatePercent.Text = $"{fraction * 100:0}%";
        TxtUpdateStage.Text = total > 0
            ? $"Скачиваю {Mb(progress.Received)} из {Mb(total)} МБ"
            : $"Скачано {Mb(progress.Received)} МБ";

        double seconds = (DateTime.UtcNow - _updateStartedUtc).TotalSeconds;
        if (seconds > 0.4 && progress.Received > 0)
        {
            double speed = progress.Received / seconds / (1024d * 1024d);
            TxtUpdateSpeed.Text = $"Скорость: {speed:0.0} МБ/с · осталось примерно {Remaining(progress, total, speed)}";
        }
    }

    private static string Mb(long bytes) => (bytes / 1024d / 1024d).ToString("0.0");

    private static string Remaining(DownloadProgress progress, long total, double speed)
    {
        if (total <= 0 || speed <= 0.05)
        {
            return "…";
        }

        int seconds = (int)Math.Max(0, (total - progress.Received) / (speed * 1024d * 1024d));
        return seconds >= 60 ? $"{seconds / 60} мин {seconds % 60} с" : $"{seconds} с";
    }

    /// <summary>
    /// Launches this app again once the current process is gone, so the port and the files
    /// are free. A tiny hidden helper waits for this pid, then starts the swapped exe.
    /// </summary>
    private static void RestartWhenGone(string exe)
    {
        string quoted = exe.Replace("'", "''");
        string command =
            $"Wait-Process -Id {Environment.ProcessId} -ErrorAction SilentlyContinue; " +
            $"Start-Sleep -Milliseconds 600; Start-Process -FilePath '{quoted}' -ArgumentList '--show'";

        var psi = new System.Diagnostics.ProcessStartInfo(
            "powershell.exe",
            "-NoProfile -NonInteractive -WindowStyle Hidden -Command \"" + command + "\"")
        {
            UseShellExecute = false,
            CreateNoWindow = true,
        };

        System.Diagnostics.Process.Start(psi);
    }

    protected override void OnSourceInitialized(EventArgs e)
    {
        base.OnSourceInitialized(e);
        var handle = new WindowInteropHelper(this).Handle;
        Native.TryEnableMica(handle, Theme.IsDark(App.Settings.Theme));

        // Item 1: the window lives in the notification area so the pool keeps running
        // after the user "closes" it.
        if (Tray.Install(handle, "TokenHub — пул ключей Token Hub"))
        {
            HwndSource.FromHwnd(handle)?.AddHook(WndProc);
        }

        LocalProxy.Instance.Notice += OnPoolNotice;
    }
}
