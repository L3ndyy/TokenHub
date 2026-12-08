using System.Windows;
using System.Windows.Controls;
using TokenHub.Services;

namespace TokenHub;

/// <summary>
/// First-run wizard. A freshly installed OpenCode has no
/// <c>~/.config/opencode</c>, so the app fills it in instead of sending the user
/// to edit JSON by hand (item requested by the user).
/// </summary>
public partial class FirstRunWindow : Window
{
    /// <summary>True when the user finished the wizard, false when they chose "Позже".</summary>
    public bool Applied { get; private set; }

    /// <summary>How many skill folders were copied during this run.</summary>
    public int SkillsInstalled { get; private set; }

    public FirstRunWindow()
    {
        InitializeComponent();

        int skills = Skills.Catalog.Count;
        TglSkills.IsChecked = skills > 0;
        TglSkills.IsEnabled = skills > 0;
        TxtSkillsTitle.Text = skills > 0
            ? $"Установить скиллы ({skills})"
            : "Скиллы недоступны";
        TxtSkillsDetail.Text = skills > 0
            ? $"Скопировать в {Skills.Folder}. Уже установленные не пострадают."
            : "В этой сборке нет набора скиллов.";

        TxtPlan.Text =
            $"OpenCode:   {OpenCodeConfig.FilePath}{Environment.NewLine}" +
            $"Скиллы:     {Skills.Folder}{Environment.NewLine}" +
            $"Резервные ключи: {App.Settings.LocalBaseUrl}{Environment.NewLine}{Environment.NewLine}" +
            "TokenHub подключит OpenCode к локальному пулу, и ключи будут переключаться без перезапуска.";

        // The pool is useless if there is nothing to point at it, so say so up front.
        string? exe = Launcher.OpenCodeExe;
        if (exe is null)
        {
            TxtOpenCode.Text = "OpenCode не найден. Установите его с opencode.ai — TokenHub настроит его сам.";
            TxtOpenCode.SetResourceReference(TextBlock.ForegroundProperty, "Br.Danger");
        }
        else
        {
            TxtOpenCode.Text = "OpenCode найден: " + exe;
        }

        TglAutostart.IsChecked = Launcher.IsAutostartEnabled();

        // The step strip doubles as a status: the access key step is the one the app can
        // already tell apart, so it is the only one that changes colour here.
        bool hasAccess = !string.IsNullOrWhiteSpace(App.Settings.AccessKey);
        Step1.Text = (hasAccess ? "1 · Ключ доступа ✓" : "1 · Ключ доступа");
        Step1.SetResourceReference(
            TextBlock.ForegroundProperty,
            hasAccess ? "Br.Success" : "Br.TextSecondary");
    }

    private void Later_Click(object sender, RoutedEventArgs e)
    {
        // Remember the "no", so the wizard does not open on every launch.
        App.Settings.FirstRunDone = true;
        SettingsStore.Save(App.Settings);
        Applied = false;
        DialogResult = false;
    }

    private async void Done_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            await Done_ClickAsync(sender, e);
        }
        catch (Exception ex)
        {
            TxtStatus.Text = "Не удалось сохранить настройки: " + ex.Message;
            if (sender is Button button)
            {
                button.IsEnabled = true;
            }
        }
    }

    private async Task Done_ClickAsync(object sender, RoutedEventArgs e)
    {
        string key = TxtKey.Text.Trim();

        // This field takes the access key the panel issues (thub_...), not a provider key.
        // It used to check thk_, so a valid access key was rejected on the first run.
        bool accessKey = key.StartsWith("thub_", StringComparison.OrdinalIgnoreCase);
        bool legacyKey = key.StartsWith("thk_", StringComparison.OrdinalIgnoreCase);

        if (key.Length > 0 && !accessKey && !legacyKey)
        {
            TxtStatus.Text = "Ключ доступа начинается с thub_ — скопируйте его из бота после оплаты.";
            TxtKey.Focus();
            return;
        }

        if (key.Length == 0 && App.Settings.Keys.Count == 0)
        {
            TxtStatus.Text = "Без ключа OpenCode не сможет работать. Вставьте ключ или нажмите «Позже».";
            TxtKey.Focus();
            return;
        }

        if (sender is Button done)
        {
            done.IsEnabled = false;
        }

        // A typo in the key is the most common first-run mistake, and it only shows
        // up later as "OpenCode cannot answer". Check it now, through /v1/models.
        if (key.Length > 0)
        {
            TxtStatus.Text = "Проверяю ключ…";
            var probe = await Probes.KeyAsync(App.Settings, key);

            // A route that is down is not a bad key: say so, keep the key, and let the
            // pool verify it once the connection works.
            if (!probe.Ok && !probe.Network)
            {
                TxtStatus.Text = "Ключ не подошёл — " + probe.Summary + ". " +
                                "Проверьте его в личном кабинете провайдера.";
                return;
            }

            if (!probe.Ok)
            {
                EventLog.Write("Первый запуск: ключ сохранён, проверить не удалось — " + probe.Detail);
            }
        }

        TxtStatus.Text = string.Empty;

        if (key.Length > 0 && App.Settings.Keys.All(k => k.Key != key))
        {
            App.Settings.Keys.Add(new ApiKeyEntry
            {
                Key = key,
                Label = $"Ключ {App.Settings.Keys.Count + 1}",
            });
        }

        App.Settings.UsePool = true;

        if (TglSkills.IsChecked == true)
        {
            SkillsInstalled = Skills.InstallAll();
        }

        App.Settings.FirstRunDone = true;
        Launcher.SetAutostart(TglAutostart.IsChecked == true);
        SettingsStore.Save(App.Settings);
        EventLog.Write($"Первый запуск: ключей {App.Settings.Keys.Count}, скиллов {SkillsInstalled}");

        Applied = true;
        DialogResult = true;
    }
}