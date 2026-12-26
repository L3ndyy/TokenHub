pub mod autostart;
pub mod commands;
pub mod dpapi;
pub mod export;
pub mod legacy;
pub mod logs;
pub mod memory;
pub mod opencode;
pub mod panel;
pub mod proxy;
pub mod psscript;
pub mod settings;
pub mod skills;
pub mod updates;

use std::path::PathBuf;
use std::sync::{Arc, Mutex, RwLock};

/// Everything the commands and the proxy server share.
pub struct App {
    pub dir: PathBuf,
    pub settings: RwLock<settings::AppSettings>,
    pub pool: RwLock<proxy::Pool>,
    pub panel: RwLock<panel::PanelSnapshot>,
    pub server: Mutex<Option<proxy::ServerHandle>>,
    pub panel_base: Mutex<Option<String>>,
    /// Short-lived caches for things that would otherwise shell out or hit the disk on
    /// every render (checking OpenCode, scanning the skills folders).
    pub running_cache: Mutex<Option<(bool, std::time::Instant)>>,
    pub skills_cache: Mutex<Option<(Vec<skills::SkillEntry>, std::time::Instant)>>,
    /// Last settings write failure, cleared by the next successful save; the UI polls it.
    pub save_error: Mutex<Option<String>>,
    /// Failed authorization attempts on the local proxy: (window start, count).
    pub auth_failures: Mutex<(std::time::Instant, u32)>,
    pub http: reqwest::Client,
}

impl App {
    /// Persist settings and remember the last failure so the UI can tell the user instead of
    /// silently losing changes on the next start.
    pub fn save_settings(&self, snapshot: &settings::AppSettings) -> Result<(), String> {
        let result = snapshot.save(&self.dir);
        let mut slot = self.save_error.lock().unwrap_or_else(|e| e.into_inner());
        match &result {
            Ok(()) => *slot = None,
            Err(err) => {
                *slot = Some(err.clone());
                logs::error(&self.dir, "settings::save", err);
            }
        }
        result
    }
}

/// Writes the `tokenharbor` provider into `opencode.json` for the port the pool really
/// listens on (the preferred one may be taken). Used by the apply command, port fallback
/// and port changes in settings.
pub fn sync_opencode(app: &SharedApp) -> Result<String, String> {
    let (base, api_key, model) = {
        let mut settings = app.settings.write().unwrap_or_else(|e| e.into_inner());
        if settings.proxy_token.is_empty() {
            settings.ensure_proxy_token();
        }
        let recorded_port = app
            .pool
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .running
            .then(|| app.pool.read().unwrap_or_else(|e| e.into_inner()).port);
        let base = match recorded_port {
            Some(port) if settings.use_pool => settings.local_base_url_port(port),
            _ => settings.active_base_url(),
        };
        let api_key = if settings.use_pool {
            settings.proxy_token.clone()
        } else {
            settings.access_key.clone()
        };
        (base, api_key, settings.default_model.clone())
    };
    let snapshot = app
        .settings
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    app.save_settings(&snapshot)?;
    let path = opencode::set_provider(&app.dir, &base, &api_key, &model)?;
    if let Ok(exe) = std::env::current_exe() {
        let guide = app.dir.join("memory-guide.md");
        let _ = opencode::ensure_memory(&app.dir, &exe, &guide);
    }
    Ok(path.to_string_lossy().to_string())
}

pub type SharedApp = Arc<App>;

pub fn data_dir() -> PathBuf {
    dirs::data_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("TokenHub")
}

pub fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339()
}

pub fn today_key() -> String {
    chrono::Local::now().format("%Y-%m-%d").to_string()
}

pub fn build_app() -> SharedApp {
    let dir = data_dir();
    let _ = std::fs::create_dir_all(&dir);
    let mut settings = settings::AppSettings::load(&settings::settings_path(&dir));
    settings.ensure_proxy_token();
    if let Err(err) = skills::ensure_bundled() {
        logs::error(&dir, "skills::bundle", &err);
    }
    let pool = proxy::Pool::load(&dir, settings.local_port);
    let http = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(15))
        .pool_idle_timeout(std::time::Duration::from_secs(300))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());
    Arc::new(App {
        dir,
        settings: RwLock::new(settings),
        pool: RwLock::new(pool),
        panel: RwLock::new(panel::PanelSnapshot::default()),
        server: Mutex::new(None),
        panel_base: Mutex::new(None),
        running_cache: Mutex::new(None),
        skills_cache: Mutex::new(None),
        save_error: Mutex::new(None),
        auth_failures: Mutex::new((std::time::Instant::now(), 0)),
        http,
    })
}

/// Startup wiring: start the proxy when the pool is on, then sync the panel and heartbeat.
pub fn start_background(app: SharedApp) {
    tauri::async_runtime::spawn(async move {
        {
            let mut settings = app.settings.write().unwrap_or_else(|e| e.into_inner());
            if settings.use_pool && settings.keys.iter().any(|k| k.enabled) {
                settings.panel_blocked = false;
            }
            let snapshot = settings.clone();
            drop(settings);
            let _ = app.save_settings(&snapshot);
        }
        if app
            .settings
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .use_pool
        {
            if let Err(err) = proxy::start(app.clone(), None).await {
                logs::error(&app.dir, "startup::proxy", &err);
            }
        }
        // Keep OpenCode in sync after updates: this also removes the old duplicate
        // tokenharbor/nvidia pool entries for people upgrading from earlier builds.
        let has_opencode_config = opencode::config_path()
            .map(|path| path.exists())
            .unwrap_or(false);
        if app
            .settings
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .use_pool
            || has_opencode_config
        {
            if let Err(err) = sync_opencode(&app) {
                logs::error(&app.dir, "startup::opencode", &err);
            }
        }
        let _ = panel::sync(&app).await;

        let heartbeat = app.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::time::sleep(std::time::Duration::from_secs(15 * 60)).await;
                panel::heartbeat(&heartbeat).await;
                let settings = heartbeat
                    .settings
                    .read()
                    .unwrap_or_else(|e| e.into_inner())
                    .clone();
                let _ = heartbeat.save_settings(&settings);
            }
        });
    });
}
