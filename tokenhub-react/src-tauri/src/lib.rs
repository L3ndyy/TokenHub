pub mod proxy;
pub mod settings;
pub mod keys;
pub mod memory;
pub mod skills;

use proxy::ProxyState;
use settings::AppSettings;
use keys::KeyEntry;
use memory::MemoryNote;
use skills::Skill;
use std::sync::Mutex;
use tauri::Manager;
use std::path::PathBuf;
use dirs::data_dir as dirs_data_dir;
use std::fs;
use serde::{Deserialize, Serialize};

pub fn data_dir() -> PathBuf {
    dirs::data_dir()
        .map(|dir| dir.join("TokenHub"))
        .unwrap_or_else(|| {
            std::env::current_dir().unwrap().join("TokenHub")
        })
}

pub fn load_json<T: for<'de> Deserialize<'de>>(filename: &str) -> Result<Vec<T>, String> {
    let path = data_dir().join(filename);
    if path.exists() {
        let content = fs::read_to_string(&path).map_err(|e| e.to_string())?;
        let data: Vec<T> = serde_json::from_str(&content).map_err(|e| e.to_string())?;
        Ok(data)
    } else {
        Ok(vec![])
    }
}

pub fn save_json<T: Serialize>(filename: &str, data: &[T]) -> Result<(), String> {
    let path = data_dir().join(filename);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let content = serde_json::to_string_pretty(data).map_err(|e| e.to_string())?;
    fs::write(&path, content).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn init_state(app: &tauri::App) -> Result<(), String> {
    // Initialize proxy state
    let proxy_state = ProxyState::new(app.handle().clone());
    app.manage(proxy_state);

    // Initialize settings
    let settings = AppSettings::load(app.handle());
    app.manage(Mutex::new(settings));

    // Initialize keys
    let keys = load_json::<KeyEntry>("keys.json").unwrap_or_default();
    app.manage(Mutex::new(keys));

    // Initialize memory notes
    let notes = load_json::<MemoryNote>("memory.json").unwrap_or_default();
    app.manage(Mutex::new(notes));

    // Initialize skills
    let skills = load_json::<Skill>("skills.json").unwrap_or_else(|_| vec![
        Skill {
            id: "1".to_string(),
            name: "TypeScript строгая типизация".to_string(),
            description: "Строгие типы без any".to_string(),
            category: "Разработка".to_string(),
            installed: true,
            favorite: true,
            is_new: false,
        },
        Skill {
            id: "2".to_string(),
            name: "React хуки best practices".to_string(),
            description: "Правила использования хуков".to_string(),
            category: "Разработка".to_string(),
            installed: true,
            favorite: false,
            is_new: false,
        },
    ]);
    app.manage(Mutex::new(skills));

    Ok(())
}