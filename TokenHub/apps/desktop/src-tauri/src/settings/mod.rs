//! Application settings — byte-compatible with the WPF app's `%APPDATA%\TokenHub\settings.json`
//! (PascalCase object, secrets DPAPI-protected with the `enc:v2:`/legacy `enc:v1:` prefix).

use crate::dpapi;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::path::{Path, PathBuf};

pub const SETTINGS_FILE: &str = "settings.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct ApiKeyEntry {
    pub id: String,
    pub provider: String,
    pub key: String,
    pub label: String,
    pub enabled: bool,
    pub panel_id: Option<String>,
    pub panel_daily_limit: i32,
    pub panel_models: String,
    pub panel_expires_at: Option<String>,
    pub invalid: bool,
    pub blocked_models: Vec<String>,
    pub exhausted_until_utc: Option<String>,
    pub added_at_utc: Option<String>,
    pub limit_reset_at_utc: Option<String>,
    pub limit_period_days: i32,
    pub last_status: String,
    pub last_check_utc: Option<String>,
}

impl Default for ApiKeyEntry {
    fn default() -> Self {
        Self {
            id: String::new(),
            provider: "tokenharbor".into(),
            key: String::new(),
            label: String::new(),
            enabled: true,
            panel_id: None,
            panel_daily_limit: 0,
            panel_models: String::new(),
            panel_expires_at: None,
            invalid: false,
            blocked_models: Vec::new(),
            exhausted_until_utc: None,
            added_at_utc: None,
            limit_reset_at_utc: None,
            limit_period_days: crate::proxy::pool::WEEKLY_COOLDOWN_DAYS as i32,
            last_status: "не проверен".into(),
            last_check_utc: None,
        }
    }
}

impl ApiKeyEntry {
    /// Managed keys come from the panel and are identified by PanelId.
    pub fn managed(&self) -> bool {
        self.panel_id
            .as_deref()
            .map(|s| !s.is_empty())
            .unwrap_or(false)
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct ProjectProfile {
    pub path: String,
    pub model: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct AppSettings {
    pub theme: String,
    pub accent: String,
    pub autostart: bool,
    pub proxy_base: String,
    pub proxy_secret: String,
    pub upstream: String,
    pub access_key: String,
    pub access_label: String,
    pub access_since: Option<String>,
    pub access_seen_until: Option<String>,
    pub last_update_check_utc: Option<String>,
    pub panel_blocked: bool,
    pub keys: Vec<ApiKeyEntry>,
    pub profiles: Vec<ProjectProfile>,
    pub favorite_skills: Vec<String>,
    pub compact_mode: bool,
    pub use_pool: bool,
    pub auto_failover: bool,
    pub cooldown_minutes: i32,
    pub key_strategy: String,
    pub start_minimized: bool,
    pub notify_events: bool,
    pub notify_messages: bool,
    pub notify_updates: bool,
    pub notifications_sent: HashMap<String, String>,
    pub first_run_done: bool,
    pub intro_seen: bool,
    pub proxy_token: String,
    pub free_only: bool,
    pub default_model: String,
    pub keys_sort: String,
    pub window_left: Option<f64>,
    pub window_top: Option<f64>,
    pub window_width: f64,
    pub window_height: f64,
    pub window_maximized: bool,
    pub local_port: i32,
    pub pool_reset_utc: Option<String>,
    pub update_channel: String,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme: "system".into(),
            accent: "#FF8B5CF6".into(),
            autostart: false,
            proxy_base: String::new(),
            proxy_secret: String::new(),
            upstream: "https://tokenharbor.ai".into(),
            access_key: String::new(),
            access_label: String::new(),
            access_since: None,
            access_seen_until: None,
            last_update_check_utc: None,
            panel_blocked: false,
            keys: Vec::new(),
            profiles: Vec::new(),
            favorite_skills: Vec::new(),
            compact_mode: false,
            use_pool: false,
            auto_failover: true,
            cooldown_minutes: 30,
            key_strategy: "ordered".into(),
            start_minimized: false,
            notify_events: true,
            notify_messages: true,
            notify_updates: true,
            notifications_sent: HashMap::new(),
            first_run_done: false,
            intro_seen: false,
            proxy_token: String::new(),
            free_only: true,
            default_model: "tokenhub/deepseek-v4.1-flash:free".into(),
            keys_sort: "manual".into(),
            window_left: None,
            window_top: None,
            window_width: 1040.0,
            window_height: 660.0,
            window_maximized: false,
            local_port: 8477,
            pool_reset_utc: None,
            update_channel: "stable".into(),
        }
    }
}

impl AppSettings {
    /// Reads one settings file, ignoring a UTF-8 BOM and returning None on any parse error.
    fn read_settings(path: &Path) -> Option<AppSettings> {
        let raw = std::fs::read_to_string(path).ok()?;
        serde_json::from_str(raw.trim_start_matches('\u{feff}')).ok()
    }

    pub fn load(path: &Path) -> Self {
        let mut settings = match Self::read_settings(path) {
            Some(settings) => settings,
            None => {
                // A broken main file must not silently reset everything: fall back to the
                // recovery copy first, then to the previous save, and heal the main file.
                let dir = path.parent().unwrap_or_else(|| Path::new("."));
                let recovery = recovery_path(dir);
                let bak = path.with_extension("json.bak");
                match Self::read_settings(&recovery) {
                    Some(settings) => {
                        let _ = std::fs::copy(&recovery, path);
                        settings
                    }
                    None => match Self::read_settings(&bak) {
                        Some(settings) => {
                            let _ = std::fs::copy(&bak, path);
                            settings
                        }
                        None => AppSettings::default(),
                    },
                }
            }
        };
        settings.decrypt();
        settings.migrate_opencode_provider_ids();
        settings.migrate_key_limits();
        settings
    }

    /// Older builds stored only a cooldown, not the key's weekly schedule. Seed it once so
    /// every key has a reset moment even before the first fresh request.
    fn migrate_key_limits(&mut self) {
        let now = chrono::Utc::now();
        for entry in &mut self.keys {
            crate::proxy::pool::ensure_schedule(entry, now);
        }
    }

    /// Older builds wrote the `tokenharbor` OpenCode provider id, which collides with the
    /// built-in catalog. Keep saved model references pointing at the new `tokenhub` provider.
    fn migrate_opencode_provider_ids(&mut self) {
        let fix = |model: &mut String| {
            if let Some(rest) = model.strip_prefix("tokenharbor/") {
                *model = format!("tokenhub/{rest}");
            }
        };
        fix(&mut self.default_model);
        for profile in &mut self.profiles {
            fix(&mut profile.model);
        }
    }

    /// DPAPI-protected fields: keeps the in-memory copy plain.
    fn decrypt(&mut self) {
        for (stored, target) in [
            (self.proxy_base.clone(), &mut self.proxy_base),
            (self.proxy_secret.clone(), &mut self.proxy_secret),
            (self.access_key.clone(), &mut self.access_key),
        ] {
            // Unreadable ciphertext (another machine) blanks the field, like the WPF app.
            *target = dpapi::unprotect(&stored).unwrap_or_default();
        }
        for key in &mut self.keys {
            let stored = key.key.clone();
            key.key = dpapi::unprotect(&stored).unwrap_or_default();
        }
    }

    fn encrypted(mut self: AppSettings) -> AppSettings {
        self.proxy_base = dpapi::protect(&self.proxy_base);
        self.proxy_secret = dpapi::protect(&self.proxy_secret);
        self.access_key = dpapi::protect(&self.access_key);
        for key in &mut self.keys {
            key.key = dpapi::protect(&key.key);
        }
        self
    }

    /// Atomic-ish save: temp file, then replace with a `.bak` of the previous good file.
    ///
    /// Takes the app directory, not the file: every caller passes `app.dir`, and treating that as
    /// a file wrote `TokenHub.json.tmp` next to the directory and then failed to rename it over
    /// the directory, so nothing was ever stored — keys and the panel key vanished on restart.
    pub fn save(&self, app_dir: &Path) -> Result<(), String> {
        let path = &settings_path(app_dir);
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let tmp = path.with_extension("json.tmp");
        let text =
            serde_json::to_string_pretty(&self.clone().encrypted()).map_err(|e| e.to_string())?;
        std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
        // Never replace a good backup with a corrupt primary file.
        if path.exists() && Self::read_settings(path).is_some() {
            let bak = path.with_extension("json.bak");
            let _ = std::fs::copy(path, &bak);
        }
        std::fs::rename(&tmp, path).map_err(|e| e.to_string())?;
        // Last known good copy and one dated copy per day (14 days kept).
        let dir = app_dir;
        let _ = std::fs::copy(path, recovery_path(dir));
        daily_backup(dir, path);
        Ok(())
    }

    /// Runtime pool token, created on first use (`thk_pool_` + 24 hex, like WPF).
    pub fn ensure_proxy_token(&mut self) {
        if self.proxy_token.trim().is_empty() {
            use rand::Rng;
            let mut rng = rand::thread_rng();
            let hex: String = (0..24)
                .map(|_| format!("{:x}", rng.gen_range(0..16u8)))
                .collect();
            self.proxy_token = format!("thk_pool_{hex}");
        }
    }

    pub fn pool_key(&self, id: &str) -> Option<&ApiKeyEntry> {
        self.keys.iter().find(|k| k.id == id)
    }

    /// `tokenharbor` / `nvidia`, from the explicit field or the key prefix.
    pub fn normalize_provider(provider: &str, key: &str) -> String {
        let trimmed = provider.trim().to_lowercase();
        if !trimmed.is_empty() {
            return trimmed;
        }
        if key.trim_start().starts_with("nvapi-") {
            "nvidia".into()
        } else {
            "tokenharbor".into()
        }
    }

    /// Merge a partial update (PascalCase keys, as the UI sends them).
    pub fn apply_patch(&mut self, patch: &Value) -> Result<(), String> {
        let Value::Object(map) = patch else {
            return Err("Ожидался объект настроек.".into());
        };
        let mut current = serde_json::to_value(self.clone()).map_err(|e| e.to_string())?;
        if let Value::Object(target) = &mut current {
            for (name, value) in map {
                // Secrets are encrypted in the same object; never accept them from the UI.
                if matches!(
                    name.as_str(),
                    "ProxyBase" | "ProxySecret" | "AccessKey" | "Keys" | "ProxyToken"
                ) {
                    continue;
                }
                target.insert(name.clone(), value.clone());
            }
        }
        let merged: AppSettings = serde_json::from_value(current).map_err(|e| e.to_string())?;
        let secrets = (
            self.proxy_base.clone(),
            self.proxy_secret.clone(),
            self.access_key.clone(),
            self.keys.clone(),
            self.proxy_token.clone(),
        );
        *self = merged;
        self.proxy_base = secrets.0;
        self.proxy_secret = secrets.1;
        self.access_key = secrets.2;
        self.keys = secrets.3;
        self.proxy_token = secrets.4;
        Ok(())
    }

    pub fn direct_base_url(&self) -> String {
        let base = self.proxy_base.trim().trim_end_matches('/');
        if base.is_empty() {
            return format!("{}/v1", self.upstream.trim_end_matches('/'));
        }
        format!("{base}/{}/v1", self.proxy_secret)
    }

    pub fn local_base_url(&self) -> String {
        self.local_base_url_port(self.local_port as u16)
    }

    /// Local pool URL for the port actually in use (the preferred port may be taken).
    pub fn local_base_url_port(&self, port: u16) -> String {
        format!("http://127.0.0.1:{port}/v1")
    }

    pub fn active_base_url(&self) -> String {
        if self.use_pool {
            self.local_base_url()
        } else {
            self.direct_base_url()
        }
    }
}

/// UI-safe view of the settings: no secret material leaves the backend.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsView {
    pub theme: String,
    pub accent: String,
    pub compact_mode: bool,
    pub autostart: bool,
    pub start_minimized: bool,
    pub use_pool: bool,
    pub auto_failover: bool,
    pub cooldown_minutes: i32,
    pub key_strategy: String,
    pub keys_sort: String,
    pub free_only: bool,
    pub default_model: String,
    pub notify_events: bool,
    pub notify_messages: bool,
    pub notify_updates: bool,
    pub local_port: i32,
    pub access_label: String,
    pub panel_blocked: bool,
    pub proxy_token_set: bool,
    pub relay_configured: bool,
    pub access_key_set: bool,
    pub active_base_url: String,
    pub upstream: String,
    pub update_channel: String,
    pub first_run_done: bool,
    pub intro_seen: bool,
}

impl From<&AppSettings> for SettingsView {
    fn from(s: &AppSettings) -> Self {
        Self {
            theme: s.theme.clone(),
            accent: s.accent.clone(),
            compact_mode: s.compact_mode,
            autostart: s.autostart,
            start_minimized: s.start_minimized,
            use_pool: s.use_pool,
            auto_failover: s.auto_failover,
            cooldown_minutes: s.cooldown_minutes,
            key_strategy: s.key_strategy.clone(),
            keys_sort: s.keys_sort.clone(),
            free_only: s.free_only,
            default_model: s.default_model.clone(),
            notify_events: s.notify_events,
            notify_messages: s.notify_messages,
            notify_updates: s.notify_updates,
            local_port: s.local_port,
            access_label: s.access_label.clone(),
            panel_blocked: s.panel_blocked,
            proxy_token_set: !s.proxy_token.is_empty(),
            relay_configured: !s.proxy_base.trim().is_empty() && !s.proxy_secret.trim().is_empty(),
            access_key_set: !s.access_key.trim().is_empty(),
            active_base_url: s.active_base_url(),
            upstream: s.upstream.clone(),
            update_channel: if s.update_channel == "preview" {
                "preview".into()
            } else {
                "stable".into()
            },
            first_run_done: s.first_run_done,
            intro_seen: s.intro_seen,
        }
    }
}

pub fn settings_path(app_dir: &Path) -> PathBuf {
    app_dir.join(SETTINGS_FILE)
}

pub fn recovery_path(app_dir: &Path) -> PathBuf {
    app_dir.join("settings.recovery.json")
}

pub fn backups_dir(app_dir: &Path) -> PathBuf {
    app_dir.join("backups")
}

/// One copy per local day, never overwritten, pruned to the newest 14 files.
fn daily_backup(app_dir: &Path, source: &Path) {
    let dir = backups_dir(app_dir);
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    let stamp = chrono::Local::now().format("%Y-%m-%d");
    let target = dir.join(format!("settings-{stamp}.json"));
    if !target.exists() {
        let _ = std::fs::copy(source, &target);
    }
    let mut days: Vec<PathBuf> = std::fs::read_dir(&dir)
        .map(|entries| {
            entries
                .flatten()
                .map(|entry| entry.path())
                .filter(|path| {
                    path.file_name()
                        .and_then(|name| name.to_str())
                        .map(|name| name.starts_with("settings-") && name.ends_with(".json"))
                        .unwrap_or(false)
                })
                .collect()
        })
        .unwrap_or_default();
    days.sort();
    while days.len() > 14 {
        let oldest = days.remove(0);
        let _ = std::fs::remove_file(oldest);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "tokenhub-settings-test-{}-{}-{}",
            name,
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn sample(label: &str) -> AppSettings {
        let mut settings = AppSettings {
            access_key: "thk_access_test".into(),
            access_label: label.into(),
            ..Default::default()
        };
        settings.keys.push(ApiKeyEntry {
            id: "k1".into(),
            provider: "tokenharbor".into(),
            key: "sk-test-secret".into(),
            label: "Ключ".into(),
            enabled: true,
            ..Default::default()
        });
        settings
    }

    #[test]
    fn save_round_trips_inside_the_app_dir() {
        let dir = temp_dir("roundtrip");
        sample("Проверка").save(&dir).unwrap();
        assert!(settings_path(&dir).exists());
        let loaded = AppSettings::load(&settings_path(&dir));
        assert_eq!(loaded.access_key, "thk_access_test");
        assert_eq!(loaded.access_label, "Проверка");
        assert_eq!(loaded.keys.len(), 1);
        assert_eq!(loaded.keys[0].key, "sk-test-secret");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn load_ignores_utf8_bom() {
        let dir = temp_dir("bom");
        sample("С BOM").save(&dir).unwrap();
        let path = settings_path(&dir);
        let mut bytes = vec![0xEF, 0xBB, 0xBF];
        bytes.extend(std::fs::read(&path).unwrap());
        std::fs::write(&path, bytes).unwrap();
        let loaded = AppSettings::load(&path);
        assert_eq!(loaded.access_label, "С BOM");
        assert_eq!(loaded.keys.len(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn corrupt_main_falls_back_to_backup() {
        let dir = temp_dir("backup");
        sample("первая").save(&dir).unwrap();
        sample("вторая").save(&dir).unwrap();
        let path = settings_path(&dir);
        std::fs::write(&path, "{ broken").unwrap();
        let loaded = AppSettings::load(&path);
        // The recovery copy holds the newest good save, the .bak one the save before it.
        assert_eq!(loaded.access_label, "вторая");
        assert_eq!(loaded.keys.len(), 1);
        // Saving after recovery must keep the backup readable, not overwrite it with junk.
        loaded.save(&dir).unwrap();
        let healed = AppSettings::load(&path);
        assert_eq!(healed.access_label, "вторая");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn corrupt_main_falls_back_to_recovery_copy() {
        let dir = temp_dir("recovery");
        sample("первая").save(&dir).unwrap();
        sample("последняя").save(&dir).unwrap();
        let path = settings_path(&dir);
        std::fs::write(&path, "{ broken").unwrap();
        let loaded = AppSettings::load(&path);
        assert_eq!(loaded.access_label, "последняя");
        assert!(recovery_path(&dir).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn save_creates_daily_backup() {
        let dir = temp_dir("daily");
        sample("суточная").save(&dir).unwrap();
        let stamp = chrono::Local::now().format("%Y-%m-%d");
        let daily = backups_dir(&dir).join(format!("settings-{stamp}.json"));
        assert!(daily.exists());
        let loaded = AppSettings::load(&daily);
        assert_eq!(loaded.access_label, "суточная");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn apply_patch_keeps_secrets_intact() {
        let mut settings = sample("Секреты");
        settings.proxy_token = "thk_pool_deadbeef".into();
        settings.proxy_secret = "relay-secret".into();
        settings.proxy_base = "https://relay.example".into();
        let patch = serde_json::json!({
            "AccessLabel": "Новое имя",
            "Keys": [],
            "ProxyToken": "hacked",
            "ProxySecret": "",
            "ProxyBase": "",
            "AccessKey": "",
            "CompactMode": true,
            "UpdateChannel": "preview"
        });
        settings.apply_patch(&patch).unwrap();
        assert_eq!(settings.access_label, "Новое имя");
        assert_eq!(settings.keys.len(), 1);
        assert_eq!(settings.proxy_token, "thk_pool_deadbeef");
        assert_eq!(settings.proxy_secret, "relay-secret");
        assert_eq!(settings.proxy_base, "https://relay.example");
        assert_eq!(settings.access_key, "thk_access_test");
        assert!(settings.compact_mode);
        assert_eq!(settings.update_channel, "preview");
    }

    #[test]
    fn settings_view_hides_secrets() {
        let settings = sample("Вид");
        let text = serde_json::to_string(&SettingsView::from(&settings)).unwrap();
        assert!(!text.contains("sk-test-secret"));
        assert!(!text.contains("thk_access_test"));
        assert!(text.contains("\"updateChannel\":\"stable\""));
    }

    #[test]
    fn legacy_model_refs_move_to_new_provider_id() {
        let mut settings = AppSettings {
            default_model: "tokenharbor/deepseek-v4.1-flash:free".into(),
            ..Default::default()
        };
        settings.profiles.push(ProjectProfile {
            path: "C:\\work".into(),
            model: "tokenharbor/deepseek-v4-flash:free".into(),
        });
        settings.migrate_opencode_provider_ids();
        assert_eq!(settings.default_model, "tokenhub/deepseek-v4.1-flash:free");
        assert_eq!(
            settings.profiles[0].model,
            "tokenhub/deepseek-v4-flash:free"
        );
    }
}
