use crate::save_json;
use tauri::{State, AppHandle};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct KeyEntry {
    pub id: String,
    pub label: String,
    pub key: String,
    pub managed: bool,
    pub enabled: bool,
    pub created_at: String,
}

const KEYS_FILE: &str = "keys.json";

#[tauri::command]
pub async fn get_keys_list(keys: State<'_, Mutex<Vec<KeyEntry>>>) -> Result<Vec<KeyEntry>, String> {
    Ok(keys.lock().unwrap().clone())
}

#[tauri::command]
pub async fn add_key(
    keys: State<'_, Mutex<Vec<KeyEntry>>>,
    app_handle: AppHandle,
    label: String,
    key: String,
) -> Result<KeyEntry, String> {
    let mut ks = keys.lock().unwrap();
    let entry = KeyEntry {
        id: Uuid::new_v4().to_string(),
        label,
        key,
        managed: false,
        enabled: true,
        created_at: chrono::Utc::now().to_rfc3339(),
    };
    ks.push(entry.clone());
    save_json(KEYS_FILE, &ks)?;
    Ok(entry)
}

#[tauri::command]
pub async fn remove_key(
    keys: State<'_, Mutex<Vec<KeyEntry>>>,
    app_handle: AppHandle,
    key_id: String,
) -> Result<(), String> {
    let mut ks = keys.lock().unwrap();
    ks.retain(|k| k.id != key_id);
    save_json(KEYS_FILE, &ks)?;
    Ok(())
}

#[tauri::command]
pub async fn toggle_key(
    keys: State<'_, Mutex<Vec<KeyEntry>>>,
    app_handle: AppHandle,
    key_id: String,
) -> Result<(), String> {
    let mut ks = keys.lock().unwrap();
    if let Some(k) = ks.iter_mut().find(|k| k.id == key_id) {
        k.enabled = !k.enabled;
        save_json(KEYS_FILE, &ks)?;
    }
    Ok(())
}

#[tauri::command]
pub async fn set_failover(
    app_handle: AppHandle,
    enabled: bool,
) -> Result<(), String> {
    // This would update the proxy settings
    Ok(())
}