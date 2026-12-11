use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use crate::save_json;
use std::sync::Mutex;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppSettings {
    pub version: String,
    pub theme: String,
    pub accent: String,
    pub compact_mode: bool,
    pub autostart: bool,
    pub start_minimized: bool,
    pub auto_failover: bool,
    pub key_strategy: String,
    pub cooldown_minutes: u32,
    pub free_only: bool,
    pub default_model: String,
    pub notify_events: bool,
    pub notify_messages: bool,
    pub notify_updates: bool,
    pub use_pool: bool,
    pub local_port: u16,
    pub proxy_base: String,
    pub proxy_secret: String,
    pub access_key: String,
    pub access_label: String,
    pub keys: Vec<String>,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            version: "1.13.8".to_string(),
            theme: "system".to_string(),
            accent: "#8b5cf6".to_string(),
            compact_mode: false,
            autostart: false,
            start_minimized: false,
            auto_failover: true,
            key_strategy: "ordered".to_string(),
            cooldown_minutes: 30,
            free_only: true,
            default_model: "deepseek-v4.1-flash:free".to_string(),
            notify_events: true,
            notify_messages: true,
            notify_updates: true,
            use_pool: true,
            local_port: 8477,
            proxy_base: "https://relay.postroenie.online".to_string(),
            proxy_secret: String::new(),
            access_key: String::new(),
            access_label: String::new(),
            keys: vec![],
        }
    }
}

const SETTINGS_FILE: &str = "settings.json";

impl AppSettings {
    pub fn load(_app_handle: &AppHandle) -> Self {
        let path = crate::data_dir().join(SETTINGS_FILE);
        if let Ok(content) = std::fs::read_to_string(&path) {
            if let Ok(s) = serde_json::from_str::<AppSettings>(&content) {
                return s;
            }
            if let Ok(list) = serde_json::from_str::<Vec<AppSettings>>(&content) {
                if let Some(s) = list.into_iter().next() {
                    return s;
                }
            }
        }
        Self::default()
    }

    pub fn save(&self, _app_handle: &AppHandle) -> Result<(), String> {
        save_json("settings.json", &[self.clone()])?;
        Ok(())
    }
}

#[tauri::command]
pub async fn get_settings(settings: State<'_, Mutex<AppSettings>>) -> Result<AppSettings, String> {
    Ok(settings.lock().unwrap().clone())
}

#[tauri::command]
pub async fn update_settings(
    settings: State<'_, Mutex<AppSettings>>,
    app_handle: tauri::AppHandle,
    updates: serde_json::Value,
) -> Result<AppSettings, String> {
    let mut s = settings.lock().unwrap();
    if let Ok(new_settings) = serde_json::from_value(updates) {
        *s = new_settings;
    }
    s.save(&app_handle)?;
    Ok(s.clone())
}