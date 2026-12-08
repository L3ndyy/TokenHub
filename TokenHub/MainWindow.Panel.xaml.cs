using System.IO;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Threading;
using TokenHub.Services;

namespace TokenHub;

/// <summary>
/// The panel side of the window: the access gate, the notes and skills the panel
/// publishes, and the timer that keeps all three in sync.
/// </summary>
public partial class MainWindow
{
    private DispatcherTimer? _updateTimer;
    private DispatcherTimer? _beatTimer;
    private IReadOnlyList<string> _panelMessagesHash = Array.Empty<string>();

    // ---------------------------------------------------------------- gate

    /// <summary>
    /// Covers the window until the panel knows this installation. Called on every load,
    /// so a key revoked while the app runs brings the gate back. A stored key is never
    /// asked for again: only a deleted key (or a first run) shows the input.
    /// </summary>
    private void ApplyAccessGate()
    {
        if (string.IsNullOrWhiteSpace(App.Settings.AccessKey))
        {
            ShowGate(askForKey: true, "Нужен ключ доступа");
            return;
        }

        if (App.Settings.PanelBlocked)
        {
            // The key is stored; the panel only switched it off. Ask for nothing, wait.
            ShowGate(askForKey: false, "Доступ отключён");
            return;
        }

        BlockLayer.Visibility = Visibility.Collapsed;
        Shell.IsEnabled = true;
    }

    /// <summary>
    /// Shows the full-window gate. The key input appears only when a key has to be typed:
    /// first run, or the panel reported the stored key as unknown.
    /// </summary>
    private void ShowGate(bool askForKey, string title)
    {
        BlockLayer.Visibility = Visibility.Visible;
        BlockLayer.IsHitTestVisible = true;
        Shell.IsEnabled = false;
        TxtGateTitle.Text = title;

        AccessForm.Visibility = askForKey ? Visibility.Visible : Visibility.Collapsed;
        TxtGateLead.Text = askForKey
            ? "Token Hub работает только с ключом доступа: он выдаётся в панели управления и привязывает эту установку к вашему аккаунту."
            : "Ключ отключён в панели. Вводить его заново не нужно — приложение само вернётся в работу, когда доступ снова включат.";

        if (askForKey)
        {
            TxtAccessHint.Text = "Вставьте ключ целиком — он начинается с thub_.";
            TxtAccessKey.Focus();
        }
    }

    private async void Activate_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            await Activate_ClickAsync(sender, e);
        }
        catch (Exception ex)
        {
            BtnActivate.IsEnabled = true;
            TxtAccessHint.Text = "Ошибка активации: " + ex.Message;
        }
    }

    private async Task Activate_ClickAsync(object sender, RoutedEventArgs e)
    {
        string key = TxtAccessKey.Text.Trim();
        if (key.Length == 0)
        {
            TxtAccessHint.Text = "Вставьте ключ доступа.";
            return;
        }

        BtnActivate.IsEnabled = false;
        TxtAccessHint.Text = "Проверяем ключ...";

        var (ok, label, error) = await PanelClient.ActivateAsync(key, App.Settings);

        BtnActivate.IsEnabled = true;

        if (!ok)
        {
            TxtAccessHint.Text = error;
            return;
        }

        App.Settings.AccessKey = key;
        App.Settings.AccessLabel = label;
        App.Settings.PanelBlocked = false;
        SettingsStore.Save(App.Settings);

        TxtAccessKey.Text = string.Empty;
        Unlock();
        await RefreshPanelAsync();

        Journal(
            string.IsNullOrWhiteSpace(label) ? "Доступ активирован" : $"Доступ активирован: {label}",
            Kind.Ok);
    }

    /// <summary>Takes the gate away and brings the pool up, as a normal start would.</summary>
    private void Unlock()
    {
        BlockLayer.Visibility = Visibility.Collapsed;
        Shell.IsEnabled = true;
        _ = App.StartServicesAsync();
    }

    // ---------------------------------------------------------------- sync

    private void StartPanelSync()
    {
        if (_updateTimer is null)
        {
            // No panel polling at all: every request boots the Worker and is a chance to
            // exceed the free CPU budget. The copy refreshes on start and when «Проверить»
            // is pressed. The slow timer only asks GitHub about a new version, which costs
            // this project nothing, so the update banner still appears in the tray.
            _updateTimer = new DispatcherTimer { Interval = TimeSpan.FromHours(6) };
            _updateTimer.Tick += (_, _) => _ = CheckUpdateSilentlyAsync();
            _updateTimer.Start();

            // Presence only: one tiny request that touches a single row, so the panel's
            // "online" stays real without the app polling the whole state.
            _beatTimer = new DispatcherTimer { Interval = TimeSpan.FromMinutes(15) };
            _beatTimer.Tick += (_, _) => _ = PanelClient.HeartbeatAsync(App.Settings, Updater.CurrentVersion);
            _beatTimer.Start();

            PanelClient.Changed += () => Dispatcher.BeginInvoke(
                DispatcherPriority.Background,
                new Action(RenderPanelState));
        }

        _ = RefreshPanelAsync();
    }

    private async Task RefreshPanelAsync()
    {
        if (string.IsNullOrWhiteSpace(App.Settings.AccessKey))
        {
            return;
        }

        var before = App.Settings.Keys.Select(k => (k.Id, k.Enabled, k.Key)).ToList();
        bool blockedBefore = App.Settings.PanelBlocked;
        var usage = HandedUsage();
        await PanelClient.SyncAsync(App.Settings, Updater.CurrentVersion, usage);
        var after = App.Settings.Keys.Select(k => (k.Id, k.Enabled, k.Key)).ToList();

        if (!before.SequenceEqual(after) || blockedBefore != App.Settings.PanelBlocked)
        {
            // A key switched off in the panel was switched off here too.
            SettingsStore.Save(App.Settings);
            RefreshLocalState();
            RenderKeys();
        }

        RenderPanelState();
        UpdatePanelSyncText();

        if (PanelClient.Denied)
        {
            if (PanelClient.KeyUnknown)
            {
                // The key was deleted in the panel: this is the only case where a new one
                // has to be typed. Drop the dead key so it stops being polled.
                PanelClient.Forget(App.Settings);
                App.Settings.PanelBlocked = false;
                SettingsStore.Save(App.Settings);
                Lock("Ключ удалён", askForKey: true);
            }
            else
            {
                // Switched off in the panel: keep the key, wait for it to be switched on.
                Lock("Доступ отключён", askForKey: false);
            }
        }
        else if (App.Settings.PanelBlocked == false && BlockLayer.Visibility == Visibility.Visible)
        {
            // The panel knows this installation again (the key was switched back on),
            // so the window may open and the pool may serve traffic again.
            UnlockIfNeeded();
        }
    }

    /// <summary>
    /// Counters for the keys the panel handed out, so the admin sees how much each one
    /// served. Only numbers and the panel's key id leave the machine.
    /// </summary>
    private List<PanelUsage> HandedUsage()
    {
        var usage = new List<PanelUsage>();
        foreach (var key in App.Settings.Keys.Where(k => k.Managed && !string.IsNullOrWhiteSpace(k.PanelId)))
        {
            int requests = 0;
            int failures = 0;

            var local = LocalProxy.Instance.StatOf(key.Id);
            if (local is not null)
            {
                requests += local.Requests;
                failures += local.Failures;
            }

            if (_serviceKeyStats.TryGetValue(key.Id, out var service))
            {
                requests += service.Requests;
                failures += service.Failures;
            }

            usage.Add(new PanelUsage(key.PanelId!, requests, failures));
        }

        return usage;
    }

    private void PanelSync_Click(object sender, RoutedEventArgs e) => _ = RefreshPanelAsync();

    /// <summary>Shows how fresh the panel copy is, or why the last sync failed.</summary>
    private void UpdatePanelSyncText()
    {
        if (TxtPanelSync is null)
        {
            return;
        }

        if (!string.IsNullOrWhiteSpace(PanelClient.LastError))
        {
            // Только при проблеме и одной строкой: подробности — в «Диагностике».
            TxtPanelSync.Text = PanelClient.ServerUnavailable
                ? "Прокси: временно недоступен"
                : "Прокси: нет связи";
            TxtPanelSync.ToolTip = PanelClient.LastError;
            TxtPanelSync.Visibility = Visibility.Visible;
            RefreshHomeHero();
            return;
        }

        TxtPanelSync.Text = PanelClient.LastSyncUtc is DateTime at
            ? $"Прокси: обновлено в {at.ToLocalTime():HH:mm:ss}"
            : "Прокси: ещё не синхронизировался";
        TxtPanelSync.ToolTip = null;
        TxtPanelSync.Visibility = Visibility.Collapsed;
        RefreshHomeHero();
    }

    private void UnlockIfNeeded()
    {
        if (BlockLayer.Visibility != Visibility.Visible)
        {
            return;
        }

        Unlock();
    }

    /// <summary>Puts the gate back when the panel stops recognising this installation.</summary>
    private void Lock(string title, bool askForKey)
    {
        bool alreadyShowing = BlockLayer.Visibility == Visibility.Visible && TxtGateTitle.Text == title;
        ShowGate(askForKey, title);

        if (!alreadyShowing)
        {
            Journal(title, Kind.Fail);
        }

        _ = LocalProxy.Instance.StopAsync();
    }

    private void RenderPanelState()
    {
        RenderPanelMessages();
        RenderPanelSkills();
        RenderSkills();
        RenderAccessCard();
        RenderProfileUpdateState();
    }

    // ---------------------------------------------------------------- my access

    /// <summary>
    /// The one-card answer to "what do I have": the panel's label, the term with a
    /// progress bar, and the limits the handed keys carry.
    /// </summary>
    private void RenderAccessCard()
    {
        if (TxtAccessName is null)
        {
            return;
        }

        var snapshot = PanelClient.Latest;
        var label = !string.IsNullOrWhiteSpace(snapshot?.Label)
            ? snapshot!.Label
            : App.Settings.AccessLabel;
        TxtAccessName.Text = string.IsNullOrWhiteSpace(label) ? "Ключ доступа активен" : label;
        TxtProfileInitial.Text = string.IsNullOrWhiteSpace(label)
            ? "T"
            : label.Trim()[..1].ToUpperInvariant();
        TxtProfileSince.Text = snapshot?.PlanCreatedAt is DateTime created
            ? $"ключ от {created.ToLocalTime():dd.MM.yyyy}"
            : string.Empty;

        DateTime? until = snapshot?.PlanExpiresAt;
        if (until is null)
        {
            TxtAccessState.Text = "бессрочно";
            AccessProgress.Visibility = Visibility.Collapsed;
            TxtAccessTerm.Text = "Срок не ограничен.";
            SetAccessPill(false);
        }
        else
        {
            var left = until.Value.ToLocalTime() - DateTime.Now;
            int days = (int)Math.Ceiling(left.TotalDays);
            TxtAccessState.Text = days <= 0
                ? "истекает сегодня"
                : days == 1 ? "остался 1 день" : $"осталось {days} дн.";
            TxtAccessTerm.Text = $"Действует до {until.Value.ToLocalTime():dd.MM.yyyy}.";
            SetAccessPill(days <= 3);

            var since = App.Settings.AccessSince;
            if (since is DateTime from && until.Value > from)
            {
                double total = (until.Value - from).TotalSeconds;
                double done = (DateTime.UtcNow - from).TotalSeconds;
                AccessProgress.Value = Math.Clamp(total <= 0 ? 1 : done / total, 0, 1);
                AccessProgress.Visibility = Visibility.Visible;
            }
            else
            {
                AccessProgress.Visibility = Visibility.Collapsed;
            }
        }

        var managed = App.Settings.Keys.Where(k => k.Managed).ToList();
        var limits = managed.Where(k => k.PanelDailyLimit > 0)
            .Select(k => $"{k.PanelDailyLimit}/день")
            .Distinct()
            .ToList();
        var models = managed.SelectMany(k => k.PanelModels
                .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();
        TxtAccessQuota.Text = managed.Count == 0
            ? "Ключи из панели ещё не выданы."
            : $"Ключей из панели: {managed.Count}."
              + (limits.Count > 0 ? $" Лимит: {string.Join(", ", limits)}." : string.Empty)
              + (models.Count > 0 ? $" Модели: {string.Join(", ", models)}." : string.Empty);
    }

    /// <summary>
    /// Soft pill for the access state: accent while there is time, danger when the
    /// term is about to end. The colour is the whole signal, so it must follow the text.
    /// </summary>
    private void SetAccessPill(bool urgent)
    {
        if (AccessStatePill is null)
        {
            return;
        }

        AccessStatePill.Background = ResBrush(urgent ? "Br.DangerSoft" : "Br.AccentSoft");
        TxtAccessState.Foreground = ResBrush(urgent ? "Br.Danger" : "Br.Accent");
    }

    private void AccessRenew_Click(object sender, RoutedEventArgs e)
    {
        string bot = PanelClient.Latest?.Bot ?? string.Empty;
        if (string.IsNullOrWhiteSpace(bot))
        {
            Status("Адрес бота неизвестен — обновите связь с панелью.", Kind.Fail);
            return;
        }

        try
        {
            System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo
            {
                FileName = $"https://t.me/{bot}",
                UseShellExecute = true,
            });
            Status("Открываю бота Telegram для продления.", Kind.Ok);
        }
        catch (Exception ex)
        {
            Status("Не удалось открыть Telegram: " + ex.Message, Kind.Fail);
        }
    }

    private void AccessChange_Click(object sender, RoutedEventArgs e) =>
        ShowGate(askForKey: true, "Смена ключа доступа");

    // ---------------------------------------------------------------- messages

    private void RenderPanelMessages()
    {
        var messages = PanelClient.Latest?.Messages ?? Array.Empty<PanelMessage>();

        if (messages.Count == 0)
        {
            CardMessages.Visibility = Visibility.Collapsed;
            MessagesHost.Children.Clear();
            _panelMessagesHash = Array.Empty<string>();
            return;
        }

        CardMessages.Visibility = Visibility.Visible;

        var signature = messages.Select(m => $"{m.Title}|{m.Body}|{m.Severity}").ToList();
        if (signature.SequenceEqual(_panelMessagesHash))
        {
            return;
        }

        // A message the person has not seen yet is worth a balloon: the window is often
        // in the tray while OpenCode is being used.
        if (_panelMessagesHash.Count > 0 && App.Settings.NotifyMessages)
        {
            var fresh = messages[0];
            Tray.Notify(
                new System.Windows.Interop.WindowInteropHelper(this).Handle,
                string.IsNullOrWhiteSpace(fresh.Title) ? "Сообщение от панели" : fresh.Title,
                fresh.Body,
                string.Equals(fresh.Severity, "warning", StringComparison.OrdinalIgnoreCase));
        }

        _panelMessagesHash = signature;
        MessagesHost.Children.Clear();

        foreach (var message in messages)
        {
            var text = new StackPanel();
            text.Children.Add(new TextBlock
            {
                Text = message.Title,
                FontWeight = FontWeights.SemiBold,
                TextWrapping = TextWrapping.Wrap,
            });

            if (!string.IsNullOrWhiteSpace(message.Body))
            {
                text.Children.Add(new TextBlock
                {
                    Text = message.Body,
                    TextWrapping = TextWrapping.Wrap,
                    Margin = new Thickness(0, 4, 0, 0),
                    Foreground = (Brush)Application.Current.Resources["Br.TextSecondary"],
                });
            }

            MessagesHost.Children.Add(new Border
            {
                BorderThickness = new Thickness(3, 0, 0, 0),
                BorderBrush = (Brush)Application.Current.Resources[
                    message.Severity == "critical" ? "Br.Danger" : "Br.Accent"],
                Padding = new Thickness(12, 0, 0, 0),
                Margin = new Thickness(0, 0, 0, 10),
                Child = text,
            });
        }
    }

    // ---------------------------------------------------------------- skills

    private void RenderPanelSkills()
    {
        // The catalogue below already lists everything the panel publishes. This card lifts
        // what is fresh (three days) and what is already installed, so both are one click away.
        var skills = (PanelClient.Latest?.Skills ?? Array.Empty<PanelSkill>())
            .Where(skill => skill.IsNew || Skills.IsInstalled(skill.Slug))
            .OrderByDescending(skill => skill.IsNew)
            .ThenByDescending(skill => skill.UpdatedAt ?? skill.CreatedAt)
            .ToList();

        if (skills.Count == 0)
        {
            CardPanelSkills.Visibility = Visibility.Collapsed;
            PanelSkillsHost.Children.Clear();
            return;
        }

        int fresh = skills.Count(skill => skill.IsNew);
        CardPanelSkills.Visibility = Visibility.Visible;
        TxtPanelSkillsNote.Text =
            $"Новые за последние 3 дня: {fresh}. Установленные остаются здесь с пометкой. " +
            "Всё это есть и в каталоге ниже.";

        PanelSkillsHost.Children.Clear();

        foreach (var skill in skills)
        {
            bool installed = Skills.IsInstalled(skill.Slug);

            var info = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
            info.Children.Add(new TextBlock
            {
                Text = skill.Title,
                FontWeight = FontWeights.SemiBold,
                TextWrapping = TextWrapping.Wrap,
            });

            string when = (skill.UpdatedAt ?? skill.CreatedAt) is DateTime at
                ? $" · {at.ToLocalTime():dd.MM}"
                : string.Empty;
            info.Children.Add(new TextBlock
            {
                Text = $"{skill.Slug} · версия {skill.Version}{when}"
                    + (installed ? " · ✓ установлено" : string.Empty)
                    + (string.IsNullOrWhiteSpace(skill.Description) ? string.Empty : $" · {skill.Description}"),
                TextWrapping = TextWrapping.Wrap,
                Margin = new Thickness(0, 2, 0, 0),
                Foreground = (Brush)Application.Current.Resources["Br.TextSecondary"],
            });

            var button = new Button
            {
                Style = (Style)Application.Current.Resources[
                    installed ? "SubtleButton" : "AccentButton"],
                Content = installed ? "Обновить" : "Установить",
                VerticalAlignment = VerticalAlignment.Center,
                Margin = new Thickness(12, 0, 0, 0),
            };
            button.Click += (_, _) => InstallPanelSkill(skill);

            var row = new DockPanel { Margin = new Thickness(0, 0, 0, 12) };
            DockPanel.SetDock(button, Dock.Right);
            row.Children.Add(button);
            row.Children.Add(info);
            PanelSkillsHost.Children.Add(row);
        }
    }

    /// <summary>
    /// Writes a panel skill next to the shipped ones, in the shape OpenCode expects:
    /// one folder per skill with a SKILL.md inside.
    /// </summary>
    private void InstallPanelSkill(PanelSkill skill)
    {
        try
        {
            if (!WritePanelSkill(skill))
            {
                throw new IOException("Не удалось записать скилл в " + Skills.Folder);
            }

            Skills.Reload();
            RenderSkills();
            RefreshSkillsState();
            UpdateSkillsHint();
            RenderPanelSkills();
            Journal($"Скилл «{skill.Title}» установлен из панели", Kind.Ok);
        }
        catch (Exception ex)
        {
            Journal("Не удалось установить скилл: " + ex.Message, Kind.Fail);
        }
    }

    /// <summary>Writes one panel skill; the caller decides when to redraw.</summary>
    private static bool WritePanelSkill(PanelSkill skill)
    {
        if (string.IsNullOrWhiteSpace(skill.Slug))
        {
            return false;
        }

        string folder = Path.Combine(Skills.Folder, skill.Slug);
        Directory.CreateDirectory(folder);
        File.WriteAllText(
            Path.Combine(folder, "SKILL.md"),
            string.IsNullOrWhiteSpace(skill.Body) ? $"# {skill.Title}\n" : skill.Body,
            new UTF8Encoding(false));
        return true;
    }
}
