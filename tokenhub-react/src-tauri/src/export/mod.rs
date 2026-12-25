//! Key export/import and the diagnostics report — the two "help me" features a user needs
//! when something goes wrong on their machine.

use crate::proxy::pool;
use crate::proxy::probes::CheckResult;
use crate::settings::{ApiKeyEntry, AppSettings};
use crate::SharedApp;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct KeyBundle {
    pub version: i32,
    pub exported_utc: String,
    pub keys: Vec<BundleKey>,
    pub profiles: Vec<crate::settings::ProjectProfile>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct BundleKey {
    pub key: String,
    pub label: String,
    pub provider: String,
    pub enabled: bool,
}

impl Default for KeyBundle {
    fn default() -> Self {
        Self { version: 1, exported_utc: String::new(), keys: Vec::new(), profiles: Vec::new() }
    }
}

impl Default for BundleKey {
    fn default() -> Self {
        Self { key: String::new(), label: String::new(), provider: "tokenharbor".into(), enabled: true }
    }
}

fn documents() -> PathBuf {
    dirs::document_dir().or_else(|| dirs::home_dir().map(|home| home.join("Documents"))).unwrap_or_else(|| PathBuf::from("."))
}

/// Encrypted envelope written by `export_keys`: the payload is DPAPI-protected, so the
/// file is readable only by this Windows user on this machine. `import_keys` still reads
/// the plain v1 bundle written by older builds.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct EncryptedBundle {
    pub format: String,
    pub version: i32,
    pub protected: bool,
    pub data: String,
}

impl Default for EncryptedBundle {
    fn default() -> Self {
        Self { format: "TokenHub-Keys-Protected".into(), version: 2, protected: true, data: String::new() }
    }
}

/// Writes the bundle next to the user's documents and returns the file path.
pub fn export_keys(app: &SharedApp) -> Result<String, String> {
    let settings = app.settings.read().unwrap_or_else(|e| e.into_inner()).clone();
    let bundle = KeyBundle {
        version: 1,
        exported_utc: crate::now_iso(),
        keys: settings
            .keys
            .iter()
            .filter(|key| !key.key.trim().is_empty())
            .map(|key| BundleKey {
                key: key.key.clone(),
                label: key.label.clone(),
                provider: AppSettings::normalize_provider(&key.provider, &key.key),
                enabled: key.enabled,
            })
            .collect(),
        profiles: settings.profiles.clone(),
    };
    let plain = serde_json::to_string(&bundle).map_err(|e| e.to_string())?;
    let sealed = crate::dpapi::protect(&plain);
    if !crate::dpapi::is_ciphertext(&sealed) {
        crate::logs::error(&app.dir, "export_keys", "DPAPI не зашифровал резервную копию");
        return Err("Не удалось зашифровать файл ключей средствами Windows.".into());
    }
    let envelope = EncryptedBundle { data: sealed, ..Default::default() };
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M");
    let path = documents().join(format!("TokenHub-keys-{stamp}.json"));
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let text = serde_json::to_string_pretty(&envelope).map_err(|e| e.to_string())?;
    std::fs::write(&path, text).map_err(|e| format!("Не удалось записать файл: {e}"))?;
    crate::logs::info(&app.dir, "export_keys", &format!("резервная копия ключей зашифрована: {}", path.display()));
    Ok(path.to_string_lossy().to_string())
}

/// Adds the keys from a bundle that are not in the pool yet. Returns how many were added.
pub fn import_keys(app: &SharedApp, path: &str) -> Result<usize, String> {
    let raw = std::fs::read_to_string(path).map_err(|_| "Файл не найден или недоступен.".to_string())?;
    let value: serde_json::Value =
        serde_json::from_str(&raw).map_err(|_| "Это не файл резервных ключей TokenHub.".to_string())?;
    // The encrypted envelope also deserializes as an empty KeyBundle (every field has a
    // default), so the format marker must be checked before parsing the plain bundle.
    let encrypted = value
        .get("Format")
        .and_then(|format| format.as_str())
        .map(|format| format == "TokenHub-Keys-Protected")
        .unwrap_or(false)
        || value.get("Data").is_some();
    let bundle: KeyBundle = if encrypted {
        let envelope: EncryptedBundle = serde_json::from_value(value)
            .map_err(|_| "Это не файл резервных ключей TokenHub.".to_string())?;
        if envelope.format != "TokenHub-Keys-Protected" {
            return Err("Это не файл резервных ключей TokenHub.".into());
        }
        let plain = crate::dpapi::unprotect(&envelope.data)
            .ok_or("Файл ключей зашифрован для другого пользователя или компьютера.")?;
        serde_json::from_str(&plain)
            .map_err(|_| "Файл ключей повреждён или имеет неверный формат.".to_string())?
    } else {
        serde_json::from_value(value)
            .map_err(|_| "Это не файл резервных ключей TokenHub.".to_string())?
    };
    let mut added = 0usize;
    {
        let mut settings = app.settings.write().unwrap_or_else(|e| e.into_inner());
        let now = chrono::Utc::now();
        for item in bundle.keys {
            let key = item.key.trim().to_string();
            if key.is_empty() || settings.keys.iter().any(|existing| existing.key == key) {
                continue;
            }
            let mut entry = ApiKeyEntry {
                id: uuid::Uuid::new_v4().to_string().replace('-', ""),
                provider: AppSettings::normalize_provider(&item.provider, &key),
                key,
                label: if item.label.trim().is_empty() { "Из файла".into() } else { item.label },
                enabled: item.enabled,
                ..Default::default()
            };
            crate::proxy::pool::ensure_schedule(&mut entry, now);
            settings.keys.push(entry);
            added += 1;
        }
        for profile in bundle.profiles {
            if !settings.profiles.iter().any(|existing| existing.path == profile.path) {
                settings.profiles.push(profile);
            }
        }
    }
    let snapshot = app.settings.read().unwrap_or_else(|e| e.into_inner()).clone();
    app.save_settings(&snapshot)?;
    Ok(added)
}

/// Builds the diagnostics text without touching disk: used for the saved file and for the
/// "send to support" button that copies it to the clipboard.
pub fn diagnostics_text(app: &SharedApp, latency: &[(String, u64, bool)], checks: &[CheckResult]) -> Result<String, String> {
    let settings = app.settings.read().unwrap_or_else(|e| e.into_inner()).clone();
    let mut pool_state = app.pool.write().unwrap_or_else(|e| e.into_inner());
    if pool_state.usage.roll_day() {
        pool_state.usage_dirty = true;
    }
    let panel = app.panel.read().unwrap_or_else(|e| e.into_inner()).clone();

    let mut report = String::new();
    report.push_str(&format!("TokenHub {} — отчёт\n", env!("CARGO_PKG_VERSION")));
    report.push_str(&format!("дата: {}\n", chrono::Local::now().format("%Y-%m-%d %H:%M:%S")));
    report.push_str(&format!("система: {} {}\n\n", std::env::consts::OS, std::env::consts::ARCH));

    report.push_str("--- приложение\n");
    report.push_str(&format!("данные: {}\n", app.dir.display()));
    report.push_str(&format!("конфиг OpenCode: {}\n", crate::opencode::config_path().map(|p| p.to_string_lossy().to_string()).unwrap_or_else(|| "не найден".into())));
    report.push_str(&format!("память: {}\n", crate::memory::file_path(&app.dir).display()));
    report.push_str(&format!("OpenCode запущен: {}\n", crate::opencode::running_cached(app)));
    report.push_str(&format!("автозапуск: {}\n\n", crate::autostart::enabled()));

    report.push_str("--- прокси\n");
    report.push_str(&format!(
        "работает: {} порт: {} маршрут: {}\n",
        pool_state.running,
        pool_state.port,
        if settings.use_pool { "локальный пул" } else { "напрямую" }
    ));
    report.push_str(&format!(
        "запросов: {} переключений: {} стратегия: {} автопереключение: {}\n",
        pool_state.requests, pool_state.failovers, settings.key_strategy, settings.auto_failover
    ));
    report.push_str(&format!(
        "токенов сегодня: {} подсказка + {} ответ, ответов: {}\n",
        pool_state.usage.prompt_tokens, pool_state.usage.completion_tokens, pool_state.usage.responses
    ));
    report.push_str(&format!("последняя ошибка: {}\n\n", if pool_state.last_error.is_empty() { "нет".to_string() } else { pool_state.last_error.clone() }));

    report.push_str("--- задержка\n");
    for (name, ms, ok) in latency {
        report.push_str(&format!("{name}: {} ({} мс)\n", if *ok { "ответил" } else { "нет ответа" }, ms));
    }
    report.push_str(&format!("шлюз панели: {}\n\n", app.panel_base.lock().unwrap_or_else(|e| e.into_inner()).clone().unwrap_or_else(|| "не определён".into())));

    if !checks.is_empty() {
        report.push_str("--- проверка связи\n");
        for check in checks {
            let status = match check.status.as_str() {
                "ok" => "ok",
                "warn" => "внимание",
                "error" => "ошибка",
                other => other,
            };
            report.push_str(&format!(
                "{}: {} — {} ({} мс)\n",
                check.name, status, check.detail, check.ms
            ));
        }
        report.push('\n');
    }

    report.push_str("--- ключи (только маски)\n");
    for (index, key) in settings.keys.iter().enumerate() {
        let row = pool_state.stats.rows.get(&key.id).cloned().unwrap_or_default();
        let label = if key.label.is_empty() { "без метки".to_string() } else { key.label.clone() };
        report.push_str(&format!(
            "{}. {} · {} · {} · ключ {} · принят: {} · доступен: {} · запросов {} провалов {} · {}\n",
            index + 1,
            label,
            AppSettings::normalize_provider(&key.provider, &key.key),
            if key.enabled { "включён" } else { "выключен" },
            crate::dpapi::mask(&key.key),
            !key.invalid,
            pool::available(key),
            row.requests,
            row.failures,
            key.last_status
        ));
    }

    report.push_str("\n--- настройки (без секретов)\n");
    report.push_str(&format!(
        "тема: {} · компактный: {} · только бесплатные: {} · модель по умолчанию: {}\n",
        settings.theme, settings.compact_mode, settings.free_only, settings.default_model
    ));
    report.push_str(&format!(
        "панель: {} · ключ доступа: {} · блокировка панели: {}\n",
        if settings.access_label.is_empty() { "не активирована".to_string() } else { settings.access_label.clone() },
        if settings.access_key.is_empty() { "нет" } else { "есть" },
        settings.panel_blocked
    ));
    report.push_str(&format!(
        "защищённый маршрут настроен: {} · секрет: {}\n\n",
        !settings.proxy_base.trim().is_empty(),
        if settings.proxy_secret.is_empty() { "нет" } else { "есть" }
    ));

    report.push_str("--- панель\n");
    report.push_str(&format!(
        "сообщений: {} · скиллов: {} · план до: {}\n\n",
        panel.messages.len(),
        panel.skills.len(),
        panel.plan.expires_at.clone().unwrap_or_else(|| "не ограничен".into())
    ));

    report.push_str("--- расход по дням\n");
    let mut history = pool_state.usage.history.clone();
    history.sort_by(|a, b| a.date.cmp(&b.date));
    for day in history.iter().rev().take(14) {
        report.push_str(&format!(
            "{}: {} токенов, {} ответов\n",
            day.date,
            day.prompt_tokens + day.completion_tokens,
            day.responses
        ));
    }

    report.push_str("\n--- последние события\n");
    for notice in pool_state.notices.iter().rev().take(40) {
        report.push_str(&format!("{notice}\n"));
    }

    let journal = crate::logs::tail(&app.dir, 40);
    report.push_str("\n--- журнал ошибок\n");
    if journal.is_empty() {
        report.push_str("ошибок не записано\n");
    } else {
        for line in journal {
            report.push_str(&format!("{line}\n"));
        }
    }

    pool_state.stats_dirty = true;
    pool_state.usage_dirty = true;
    pool_state.save_stats(&app.dir);
    pool_state.save_usage(&app.dir);
    drop(pool_state);

    Ok(report)
}

fn write_report(report: &str) -> Result<String, String> {
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M");
    let path = documents().join(format!("TokenHub-report-{stamp}.txt"));
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    std::fs::write(&path, report).map_err(|e| format!("Не удалось записать отчёт: {e}"))?;
    Ok(path.to_string_lossy().to_string())
}

/// Builds the report and saves it into Documents, returning the file path.
pub fn diagnostics(app: &SharedApp, latency: &[(String, u64, bool)]) -> Result<String, String> {
    let report = diagnostics_text(app, latency, &[])?;
    write_report(&report)
}
