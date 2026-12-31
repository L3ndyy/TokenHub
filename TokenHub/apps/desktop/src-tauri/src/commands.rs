//! Every Tauri command the UI can call. One place, so the frontend has a single contract.

use crate::memory::{self, MemoryNote, MemoryStats};
use crate::opencode::{self, OpenCodeStatus};
use crate::panel::{self, PanelSkill, PanelSnapshot};
use crate::proxy::{self, probes, ProxyStatus};
use crate::settings::{ApiKeyEntry, AppSettings, SettingsView};
use crate::skills::{self, SkillEntry};
use crate::SharedApp;
use serde::Serialize;
use serde_json::{json, Value};
use tauri::State;

fn persist(app: &SharedApp) -> Result<(), String> {
    let snapshot = app
        .settings
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    app.save_settings(&snapshot)
        .map_err(|err| format!("Не удалось сохранить настройки на диск: {err}"))
}

/* --------------------------------- settings -------------------------------- */

#[tauri::command]
pub fn get_settings(app: State<'_, SharedApp>) -> SettingsView {
    SettingsView::from(&*app.settings.read().unwrap_or_else(|e| e.into_inner()))
}

/// None after a successful save; the last write error otherwise.
#[tauri::command]
pub fn get_settings_error(app: State<'_, SharedApp>) -> Option<String> {
    app.save_error
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
}

#[tauri::command]
pub async fn update_settings(
    app: State<'_, SharedApp>,
    updates: Value,
) -> Result<SettingsView, String> {
    let autostart = updates.get("Autostart").and_then(|value| value.as_bool());
    let before = app
        .settings
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    let previous_port = before.local_port;
    let previous_use_pool = before.use_pool;
    {
        let mut settings = app.settings.write().unwrap_or_else(|e| e.into_inner());
        settings.apply_patch(&updates)?;
        settings.ensure_proxy_token();
    }
    if updates.get("Autostart").is_some() || updates.get("StartMinimized").is_some() {
        let minimized = app
            .settings
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .start_minimized;
        // The registry is the real switch; the settings flag alone does nothing.
        if let Ok(exe) = std::env::current_exe() {
            if let Some(enabled) = autostart {
                let _ = crate::autostart::apply(enabled, minimized, &exe);
            } else if crate::autostart::enabled() {
                // Autostart is on: its Run entry carries `--minimized` only while the switch is on.
                let _ = crate::autostart::apply(true, minimized, &exe);
            }
        }
    }
    let port_changed = app
        .settings
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .local_port
        != previous_port;
    let pool_started = !previous_use_pool
        && app
            .settings
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .use_pool;
    let pool_running = app.pool.read().unwrap_or_else(|e| e.into_inner()).running;
    if let Err(err) = persist(&app) {
        *app.settings.write().unwrap_or_else(|e| e.into_inner()) = before;
        return Err(err);
    }
    // A new port must take effect at once: restart the server and follow it in opencode.json.
    if port_changed || pool_started {
        let use_pool = app
            .settings
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .use_pool;
        if use_pool {
            // The home button starts the pool before flipping UsePool; restarting a live pool
            // only swaps its socket mid-flight, so keep it when the port did not change.
            if port_changed || !pool_running {
                proxy::stop(&app).await;
                if let Err(err) = proxy::start(app.inner().clone(), None).await {
                    crate::logs::error(&app.dir, "update_settings", &err);
                    // Roll back the settings so the UI and the next start match the real state.
                    *app.settings.write().unwrap_or_else(|e| e.into_inner()) = before.clone();
                    if let Err(save_err) = persist(&app) {
                        crate::logs::error(&app.dir, "update_settings", &save_err);
                    }
                    if before.use_pool {
                        if let Err(restart_err) =
                            proxy::start(app.inner().clone(), None).await
                        {
                            crate::logs::error(&app.dir, "update_settings", &restart_err);
                            return Err(format!(
                                "{err} Настройки возвращены, но прокси не восстановился: {restart_err}"
                            ));
                        }
                    }
                    return Err(format!("{err} Настройки возвращены к предыдущим."));
                }
            }
            if let Err(err) = crate::sync_opencode(&app) {
                crate::logs::error(
                    &app.dir,
                    "update_settings",
                    &format!("opencode.json: {err}"),
                );
            }
        } else if port_changed {
            if let Err(err) = crate::sync_opencode(&app) {
                crate::logs::error(
                    &app.dir,
                    "update_settings",
                    &format!("opencode.json: {err}"),
                );
            }
        }
    }
    Ok(SettingsView::from(
        &*app.settings.read().unwrap_or_else(|e| e.into_inner()),
    ))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub version: String,
    pub app_name: String,
    pub data_dir: String,
    pub config_path: Option<String>,
    pub memory_file: String,
    pub opencode_running: bool,
    pub access_label: String,
    pub access_key_set: bool,
    pub access_since: Option<String>,
    pub plan_expires_at: Option<String>,
    pub proxy_token_set: bool,
}

#[tauri::command]
pub async fn get_app_info(app: State<'_, SharedApp>) -> Result<AppInfo, String> {
    let running = opencode::running_cached(&app);
    let settings = app.settings.read().unwrap_or_else(|e| e.into_inner());
    Ok(AppInfo {
        version: env!("CARGO_PKG_VERSION").to_string(),
        app_name: "TokenHub".to_string(),
        data_dir: app.dir.to_string_lossy().to_string(),
        config_path: opencode::config_path().map(|p| p.to_string_lossy().to_string()),
        memory_file: memory::file_path(&app.dir).to_string_lossy().to_string(),
        opencode_running: running,
        access_label: settings.access_label.clone(),
        access_key_set: !settings.access_key.trim().is_empty(),
        access_since: settings.access_since.clone(),
        plan_expires_at: settings.access_seen_until.clone(),
        proxy_token_set: !settings.proxy_token.is_empty(),
    })
}

/* --------------------------------- updates --------------------------------- */

#[tauri::command]
pub async fn check_updates(
    app: State<'_, SharedApp>,
) -> Result<crate::updates::UpdateInfo, String> {
    let handle = app.inner().clone();
    crate::updates::check(&handle).await
}

#[tauri::command]
pub async fn install_update(
    app: State<'_, SharedApp>,
    handle: tauri::AppHandle,
) -> Result<String, String> {
    let state = app.inner().clone();
    crate::updates::install(&state, Some(&handle)).await
}

/* --------------------------------- latency --------------------------------- */

#[tauri::command]
pub async fn check_latency(
    app: State<'_, SharedApp>,
) -> Result<Vec<probes::LatencyResult>, String> {
    let handle = app.inner().clone();
    Ok(probes::latency(&handle).await)
}

/* --------------------------- keys file, diagnostics ------------------------- */

#[tauri::command]
pub fn export_keys(app: State<'_, SharedApp>) -> Result<String, String> {
    crate::export::export_keys(&app)
}

#[tauri::command]
pub fn import_keys(app: State<'_, SharedApp>, path: String) -> Result<usize, String> {
    let added = crate::export::import_keys(&app, &path)?;
    // The pool is rebuilt from settings on the next status call, so nothing else is needed.
    Ok(added)
}

#[tauri::command]
pub async fn export_diagnostics(app: State<'_, SharedApp>) -> Result<String, String> {
    let handle = app.inner().clone();
    let latency: Vec<(String, u64, bool)> = probes::latency(&handle)
        .await
        .into_iter()
        .map(|entry| (entry.name, entry.ms, entry.ok))
        .collect();
    crate::export::diagnostics(&handle, &latency)
}

/// Full scan for the "send to support" button: probes run concurrently so a single dead
/// endpoint does not stretch the wait to a minute. Returns a short report that fits into
/// one Telegram message; the full report is saved to a file by `export_diagnostics`.
#[tauri::command]
pub async fn collect_diagnostics(app: State<'_, SharedApp>) -> Result<String, String> {
    let handle = app.inner().clone();
    let (latency, relay, models, pool, upstream) = tokio::join!(
        probes::latency(&handle),
        probes::relay_health(&handle),
        probes::models_via_relay(&handle),
        probes::pool_models(&handle),
        probes::direct_upstream(&handle),
    );
    let latency: Vec<(String, u64, bool)> = latency
        .into_iter()
        .map(|entry| (entry.name, entry.ms, entry.ok))
        .collect();
    let checks = vec![relay, models, pool, upstream];
    crate::export::diagnostics_short_text(&handle, &latency, &checks)
}

#[tauri::command]
pub fn autostart_enabled() -> bool {
    crate::autostart::enabled()
}

/* ---------------------------------- proxy ---------------------------------- */

#[tauri::command]
pub fn get_proxy_status(app: State<'_, SharedApp>) -> ProxyStatus {
    proxy::status_of(&app)
}

#[tauri::command]
pub async fn start_proxy(app: State<'_, SharedApp>) -> Result<u16, String> {
    let handle = app.inner().clone();
    proxy::start(handle, None).await
}

#[tauri::command]
pub async fn restart_proxy(app: State<'_, SharedApp>) -> Result<ProxyStatus, String> {
    let handle = app.inner().clone();
    proxy::stop(&handle).await;
    proxy::start(handle.clone(), None).await?;
    Ok(proxy::status_of(&handle))
}

#[tauri::command]
pub async fn stop_proxy(app: State<'_, SharedApp>) -> Result<ProxyStatus, String> {
    proxy::stop(&app).await;
    Ok(proxy::status_of(&app))
}

#[tauri::command]
pub async fn check_proxy(app: State<'_, SharedApp>) -> Result<Vec<probes::CheckResult>, String> {
    let handle = app.inner().clone();
    Ok(vec![
        probes::relay_health(&handle).await,
        probes::models_via_relay(&handle).await,
        probes::pool_models(&handle).await,
        probes::direct_upstream(&handle).await,
    ])
}

#[tauri::command]
pub fn legacy_status() -> crate::legacy::LegacyStatus {
    crate::legacy::status()
}

#[tauri::command]
pub async fn remove_legacy() -> Result<crate::legacy::LegacyStatus, String> {
    // Elevated waits and a service stop: keep it off the UI thread.
    tokio::task::spawn_blocking(crate::legacy::remove)
        .await
        .map_err(|err| err.to_string())?
}

#[tauri::command]
pub fn reset_cooldowns(app: State<'_, SharedApp>) -> ProxyStatus {
    {
        let mut settings = app.settings.write().unwrap_or_else(|e| e.into_inner());
        proxy::pool::reset_cooldowns(&mut settings);
    }
    {
        let mut pool = app.pool.write().unwrap_or_else(|e| e.into_inner());
        pool.active_key_id = None;
        pool.last_error.clear();
        pool.notices.clear();
    }
    if let Err(err) = persist(&app) {
        crate::logs::error(&app.dir, "reset_cooldowns", &err);
    }
    proxy::status_of(&app)
}

/* ----------------------------------- keys ---------------------------------- */

#[tauri::command]
pub async fn list_keys(app: State<'_, SharedApp>) -> Result<Vec<proxy::KeyStatus>, String> {
    Ok(proxy::status_of(&app).keys)
}

#[tauri::command]
pub fn add_key(
    app: State<'_, SharedApp>,
    label: String,
    key: String,
    provider: Option<String>,
) -> Result<String, String> {
    let key = key.trim().to_string();
    if key.is_empty() {
        return Err("Вставьте ключ доступа.".into());
    }
    let id = uuid::Uuid::new_v4().to_string().replace('-', "");
    let now = chrono::Utc::now();
    let period_days = proxy::pool::WEEKLY_COOLDOWN_DAYS;
    {
        let mut settings = app.settings.write().unwrap_or_else(|e| e.into_inner());
        settings.keys.push(ApiKeyEntry {
            id: id.clone(),
            provider: AppSettings::normalize_provider(provider.as_deref().unwrap_or(""), &key),
            key,
            label: if label.trim().is_empty() {
                "Ключ".into()
            } else {
                label.trim().to_string()
            },
            enabled: true,
            panel_id: None,
            panel_daily_limit: 0,
            panel_models: String::new(),
            panel_expires_at: None,
            invalid: false,
            blocked_models: Vec::new(),
            exhausted_until_utc: None,
            added_at_utc: Some(now.to_rfc3339()),
            limit_reset_at_utc: Some((now + chrono::Duration::days(period_days)).to_rfc3339()),
            limit_period_days: period_days as i32,
            last_status: "не проверен".into(),
            last_check_utc: None,
        });
    }
    persist(&app)?;
    Ok(id)
}

#[tauri::command]
pub fn update_key(
    app: State<'_, SharedApp>,
    id: String,
    label: Option<String>,
    key: Option<String>,
) -> Result<(), String> {
    {
        let mut settings = app.settings.write().unwrap_or_else(|e| e.into_inner());
        let entry = settings
            .keys
            .iter_mut()
            .find(|k| k.id == id)
            .ok_or("Ключ не найден")?;
        if let Some(label) = label {
            entry.label = label;
        }
        if let Some(key) = key {
            if !key.trim().is_empty() {
                let now = chrono::Utc::now();
                entry.key = key.trim().to_string();
                entry.provider = AppSettings::normalize_provider("", &entry.key);
                entry.invalid = false;
                entry.exhausted_until_utc = None;
                entry.blocked_models.clear();
                entry.added_at_utc = Some(now.to_rfc3339());
                entry.limit_reset_at_utc = None;
                proxy::pool::ensure_schedule(entry, now);
                entry.last_status = "не проверен".into();
            }
        }
    }
    persist(&app)?;
    Ok(())
}

#[tauri::command]
pub fn remove_key(app: State<'_, SharedApp>, id: String) -> Result<(), String> {
    {
        let mut settings = app.settings.write().unwrap_or_else(|e| e.into_inner());
        settings.keys.retain(|k| k.id != id);
    }
    {
        let mut pool = app.pool.write().unwrap_or_else(|e| e.into_inner());
        if pool.active_key_id.as_deref() == Some(id.as_str()) {
            pool.active_key_id = None;
        }
    }
    persist(&app)?;
    Ok(())
}

#[tauri::command]
pub fn toggle_key(app: State<'_, SharedApp>, id: String) -> Result<bool, String> {
    let enabled = {
        let mut settings = app.settings.write().unwrap_or_else(|e| e.into_inner());
        let entry = settings
            .keys
            .iter_mut()
            .find(|k| k.id == id)
            .ok_or("Ключ не найден")?;
        entry.enabled = !entry.enabled;
        entry.enabled
    };
    persist(&app)?;
    Ok(enabled)
}

#[tauri::command]
pub fn reorder_keys(app: State<'_, SharedApp>, ids: Vec<String>) -> Result<(), String> {
    {
        let mut settings = app.settings.write().unwrap_or_else(|e| e.into_inner());
        let mut ordered: Vec<ApiKeyEntry> = Vec::with_capacity(settings.keys.len());
        for id in &ids {
            if let Some(entry) = settings.keys.iter().find(|k| &k.id == id) {
                ordered.push(entry.clone());
            }
        }
        for entry in &settings.keys {
            if !ids.contains(&entry.id) {
                ordered.push(entry.clone());
            }
        }
        settings.keys = ordered;
    }
    persist(&app)?;
    Ok(())
}

#[tauri::command]
pub async fn check_key(app: State<'_, SharedApp>, id: String) -> Result<String, String> {
    let handle = app.inner().clone();
    let result = probes::check_key(&handle, &id).await;
    if let Err(err) = persist(&app) {
        crate::logs::error(&app.dir, "check_key", &err);
    }
    result
}

#[tauri::command]
pub async fn check_key_quota(app: State<'_, SharedApp>, id: String) -> Result<String, String> {
    let handle = app.inner().clone();
    let result = probes::check_key_quota(&handle, &id).await;
    if let Err(err) = persist(&app) {
        crate::logs::error(&app.dir, "check_key_quota", &err);
    }
    result
}

#[tauri::command]
pub async fn check_all_keys(
    app: State<'_, SharedApp>,
    handle: tauri::AppHandle,
) -> Result<Vec<probes::CheckResult>, String> {
    let shared = app.inner().clone();
    let result = probes::check_all_with_progress(&shared, Some(&handle)).await;
    if let Err(err) = persist(&app) {
        crate::logs::error(&app.dir, "check_all_keys", &err);
    }
    result
}

#[tauri::command]
pub fn set_failover(app: State<'_, SharedApp>, enabled: bool) -> Result<(), String> {
    app.settings
        .write()
        .unwrap_or_else(|e| e.into_inner())
        .auto_failover = enabled;
    persist(&app)?;
    Ok(())
}

#[tauri::command]
pub fn set_key_strategy(app: State<'_, SharedApp>, strategy: String) -> Result<(), String> {
    let allowed = ["ordered", "roundRobin", "leastUsed"];
    if !allowed.contains(&strategy.as_str()) {
        return Err("Неизвестная стратегия.".into());
    }
    app.settings
        .write()
        .unwrap_or_else(|e| e.into_inner())
        .key_strategy = strategy;
    persist(&app)?;
    Ok(())
}

/* ---------------------------------- panel ---------------------------------- */

#[tauri::command]
pub fn get_panel(app: State<'_, SharedApp>) -> PanelSnapshot {
    panel::current(&app)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivateResult {
    pub ok: bool,
    pub label: String,
    pub error: Option<String>,
}

#[tauri::command]
pub async fn panel_activate(
    app: State<'_, SharedApp>,
    access_key: String,
) -> Result<ActivateResult, String> {
    let handle = app.inner().clone();
    match panel::activate(&handle, access_key.trim()).await {
        Ok(label) => {
            {
                let mut settings = app.settings.write().unwrap_or_else(|e| e.into_inner());
                settings.access_key = access_key.trim().to_string();
                settings.access_label = label.clone();
                settings.panel_blocked = false;
                settings.access_since = Some(crate::now_iso());
            }
            // A key that cannot be written to disk would silently disappear on the next start,
            // so say so instead of reporting a successful activation.
            let saved = {
                let snapshot = app
                    .settings
                    .read()
                    .unwrap_or_else(|e| e.into_inner())
                    .clone();
                app.save_settings(&snapshot)
            };
            if let Err(err) = saved {
                return Ok(ActivateResult {
                    ok: false,
                    label: String::new(),
                    error: Some(format!("Ключ принят, но не сохранился на диск: {err}")),
                });
            }
            let snapshot = panel::sync(&handle).await;
            Ok(ActivateResult {
                ok: true,
                label: if snapshot.label.is_empty() {
                    label
                } else {
                    snapshot.label
                },
                error: None,
            })
        }
        Err(error) => Ok(ActivateResult {
            ok: false,
            label: String::new(),
            error: Some(error),
        }),
    }
}

#[tauri::command]
pub async fn panel_sync(app: State<'_, SharedApp>) -> Result<PanelSnapshot, String> {
    let handle = app.inner().clone();
    let snapshot = panel::sync(&handle).await;
    persist(&app)?;
    Ok(snapshot)
}

#[tauri::command]
pub async fn panel_heartbeat(app: State<'_, SharedApp>) -> Result<(), String> {
    let handle = app.inner().clone();
    panel::heartbeat(&handle).await;
    Ok(())
}

#[tauri::command]
pub fn panel_forget(app: State<'_, SharedApp>) {
    panel::forget(&app);
}

/* --------------------------------- opencode -------------------------------- */

#[tauri::command]
pub async fn get_opencode_status(app: State<'_, SharedApp>) -> Result<OpenCodeStatus, String> {
    let running = opencode::running_cached(&app);
    let settings = app.settings.read().unwrap_or_else(|e| e.into_inner());
    Ok(opencode::status(&settings, running))
}

#[tauri::command]
pub fn apply_opencode_config(app: State<'_, SharedApp>) -> Result<String, String> {
    crate::sync_opencode(&app)
}

#[tauri::command]
pub fn open_opencode() -> Result<(), String> {
    opencode::start()
}

#[tauri::command]
pub fn restart_opencode() -> Result<(), String> {
    opencode::restart()
}

#[tauri::command]
pub fn open_path(path: String) -> Result<(), String> {
    opencode::open_path(std::path::Path::new(&path))
}

#[tauri::command]
pub fn reveal_path(path: String) -> Result<(), String> {
    opencode::reveal(std::path::Path::new(&path))
}

#[tauri::command]
pub fn open_terminal(path: String) -> Result<(), String> {
    opencode::open_terminal(std::path::Path::new(&path))
}

#[tauri::command]
pub fn open_url(url: String) -> Result<(), String> {
    opencode::open_url(&url)
}

#[tauri::command]
pub fn open_config_file(app: State<'_, SharedApp>) -> Result<(), String> {
    let path = opencode::config_path().ok_or("Не найден профиль пользователя")?;
    if !path.exists() {
        let settings = app.settings.read().unwrap_or_else(|e| e.into_inner());
        drop(settings);
        apply_opencode_config(app)?;
    }
    opencode::reveal(&path)
}

/* ---------------------------------- skills --------------------------------- */

#[tauri::command]
pub async fn list_skills(app: State<'_, SharedApp>) -> Result<Vec<SkillEntry>, String> {
    let settings = app
        .settings
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    let panel_skills: Vec<PanelSkill> = app
        .panel
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .skills
        .clone();
    Ok(skills::catalogue(
        &settings,
        &panel_skills,
        skills::scan_cached(&app),
    ))
}

#[tauri::command]
pub async fn install_skill(app: State<'_, SharedApp>, id: String) -> Result<String, String> {
    let (title, body) = {
        let panel = app.panel.read().unwrap_or_else(|e| e.into_inner());
        match panel.skills.iter().find(|s| s.slug == id) {
            Some(skill) => (skill.title.clone(), skill.body.clone()),
            None => return Err("Скилл не найден в панели.".into()),
        }
    };
    let file = skills::install(&id, &title, &body)?;
    *app.skills_cache.lock().unwrap_or_else(|e| e.into_inner()) = None;
    Ok(file.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn import_skill_folder(path: String) -> Result<usize, String> {
    let copied = skills::import_folder(&std::path::PathBuf::from(path))?;
    Ok(copied)
}

#[tauri::command]
pub fn toggle_favorite_skill(
    app: State<'_, SharedApp>,
    id: String,
    on: bool,
) -> Result<(), String> {
    {
        let mut settings = app.settings.write().unwrap_or_else(|e| e.into_inner());
        settings.favorite_skills.retain(|f| f != &id);
        if on {
            settings.favorite_skills.push(id);
        }
    }
    persist(&app)?;
    Ok(())
}

#[tauri::command]
pub fn open_skills_folder() -> Result<(), String> {
    skills::open_folder()
}

/* ---------------------------------- memory --------------------------------- */

#[tauri::command]
pub async fn list_memory(
    app: State<'_, SharedApp>,
    query: Option<String>,
    scope: Option<String>,
    kind: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<MemoryNote>, String> {
    let dir = app.dir.clone();
    Ok(match query {
        Some(query) if !query.trim().is_empty() => memory::search(
            &dir,
            &query,
            scope.as_deref().unwrap_or(""),
            limit.unwrap_or(50),
            kind.as_deref().unwrap_or(""),
        ),
        _ => {
            let mut notes = memory::load(&dir);
            notes.sort_by(|a, b| b.at.cmp(&a.at));
            if let Some(kind) = kind {
                if !kind.trim().is_empty() {
                    notes.retain(|n| n.kind == kind);
                }
            }
            notes.truncate(limit.unwrap_or(50));
            notes
        }
    })
}

#[tauri::command]
pub fn save_memory(
    app: State<'_, SharedApp>,
    text: String,
    kind: Option<String>,
    tags: Option<Vec<String>>,
    scope: Option<String>,
) -> Result<MemoryNote, String> {
    let scope = scope.unwrap_or_else(|| app.dir.to_string_lossy().to_string());
    memory::add(
        &app.dir,
        &text,
        kind.as_deref().unwrap_or("note"),
        &scope,
        &tags.unwrap_or_default(),
    )
}

#[tauri::command]
pub fn delete_memory(app: State<'_, SharedApp>, id: String) -> Result<(), String> {
    memory::remove(&app.dir, &id)
}

#[tauri::command]
pub fn clear_memory(app: State<'_, SharedApp>) -> Result<(), String> {
    memory::clear(&app.dir)
}

#[tauri::command]
pub fn memory_stats(app: State<'_, SharedApp>) -> MemoryStats {
    memory::stats(&app.dir)
}

#[tauri::command]
pub fn open_memory_file(app: State<'_, SharedApp>) -> Result<(), String> {
    opencode::reveal(&memory::file_path(&app.dir))
}

/* ---------------------------------- usage ---------------------------------- */

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageView {
    pub date: String,
    pub prompt_tokens_today: i64,
    pub completion_tokens_today: i64,
    pub responses_today: u64,
    pub week: Vec<proxy::stats::UsageDay>,
    /// Every stored day, oldest first — so the UI can compare this week with the previous one.
    pub history: Vec<proxy::stats::UsageDay>,
    pub total_prompt_tokens: i64,
    pub total_completion_tokens: i64,
    pub pool_requests: u64,
    pub pool_failures: u64,
    pub keys: usize,
    pub enabled_keys: usize,
    pub available_keys: usize,
}

#[tauri::command]
pub fn get_usage(app: State<'_, SharedApp>) -> UsageView {
    let settings = app
        .settings
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    let mut pool = app.pool.write().unwrap_or_else(|e| e.into_inner());
    if pool.usage.roll_day() {
        pool.usage_dirty = true;
        pool.save_usage(&app.dir);
    }
    let today = pool.usage.date.clone();
    let (total_prompt_tokens, total_completion_tokens) = pool.usage.totals();
    let week: Vec<proxy::stats::UsageDay> = pool
        .usage
        .history
        .iter()
        .rev()
        .take(7)
        .cloned()
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    let pool_row = pool.stats.rows.get("@pool").cloned().unwrap_or_default();
    UsageView {
        date: today,
        prompt_tokens_today: pool.usage.prompt_tokens,
        completion_tokens_today: pool.usage.completion_tokens,
        responses_today: pool.usage.responses,
        week,
        history: pool.usage.history.clone(),
        total_prompt_tokens,
        total_completion_tokens,
        pool_requests: pool_row.requests,
        pool_failures: pool_row.failures,
        keys: settings.keys.len(),
        enabled_keys: settings.keys.iter().filter(|k| k.enabled).count(),
        available_keys: settings
            .keys
            .iter()
            .filter(|k| proxy::pool::available(k))
            .count(),
    }
}

#[tauri::command]
pub fn reset_stats(app: State<'_, SharedApp>) {
    {
        let mut pool = app.pool.write().unwrap_or_else(|e| e.into_inner());
        pool.stats.clear();
        pool.usage.reset();
        pool.requests = 0;
        pool.failovers = 0;
        pool.last_error.clear();
        pool.notices.clear();
        // An explicit reset is the one case where empty data is intended.
        pool.stats_ok = true;
        pool.usage_ok = true;
        pool.stats_dirty = true;
        pool.usage_dirty = true;
        pool.save_stats(&app.dir);
        pool.save_usage(&app.dir);
    }
}

/* ---------------------------------- events --------------------------------- */

#[tauri::command]
pub fn get_events(app: State<'_, SharedApp>) -> Vec<Value> {
    app.pool
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .notices
        .iter()
        .rev()
        .map(|text| json!({ "text": text, "at": "" }))
        .collect()
}
