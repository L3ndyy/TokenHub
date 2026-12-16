pub mod autostart;
pub mod commands;
pub mod dpapi;
pub mod export;
pub mod legacy;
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
    pub http: reqwest::Client,
}

impl App {
    /// Persist settings and remember the last failure so the UI can tell the user instead of
    /// silently losing changes on the next start.
    pub fn save_settings(&self, snapshot: &settings::AppSettings) -> Result<(), String> {
        let result = snapshot.save(&self.dir);
        let mut slot = self.save_error.lock().unwrap();
        match &result {
            Ok(()) => *slot = None,
            Err(err) => *slot = Some(err.clone()),
        }
        result
    }
}

pub type SharedApp = Arc<App>;

pub fn data_dir() -> PathBuf {
    dirs::data_dir().unwrap_or_else(|| PathBuf::from(".")).join("TokenHub")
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
        http,
    })
}

/// Startup wiring: start the proxy when the pool is on, then sync the panel and heartbeat.
pub fn start_background(app: SharedApp) {
    tauri::async_runtime::spawn(async move {
        {
            let mut settings = app.settings.write().unwrap();
            if settings.use_pool && settings.keys.iter().any(|k| k.enabled) {
                settings.panel_blocked = false;
            }
            let snapshot = settings.clone();
            drop(settings);
            let _ = app.save_settings(&snapshot);
        }
        if app.settings.read().unwrap().use_pool {
            let _ = proxy::start(app.clone(), None).await;
        }
        let _ = panel::sync(&app).await;

        let heartbeat = app.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::time::sleep(std::time::Duration::from_secs(15 * 60)).await;
                panel::heartbeat(&heartbeat).await;
                let settings = heartbeat.settings.read().unwrap().clone();
                let _ = heartbeat.save_settings(&settings);
            }
        });
    });
}
