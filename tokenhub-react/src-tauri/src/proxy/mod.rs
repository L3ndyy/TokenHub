use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Manager, State};
use serde::{Deserialize, Serialize};
use reqwest::Client;
use std::collections::HashMap;
use tokio::sync::RwLock;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PoolKey {
    pub id: String,
    pub label: String,
    pub masked: String,
    pub order: usize,
    pub primary: bool,
    pub enabled: bool,
    pub invalid: bool,
    pub available: bool,
    pub blocked_models: Vec<String>,
    pub exhausted_until_utc: Option<String>,
    pub last_status: String,
    pub requests: u64,
    pub failures: u64,
    pub avg_ms: u64,
    pub last_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProxyStatus {
    pub running: bool,
    pub port: u16,
    pub use_pool: bool,
    pub auto_failover: bool,
    pub key_strategy: String,
    pub cooldown_minutes: u32,
    pub open_code_base_url: String,
    pub active_key_id: String,
    pub requests: u64,
    pub failovers: u64,
    pub prompt_tokens: u64,
    pub completion_tokens: u64,
    pub prompt_tokens_today: u64,
    pub completion_tokens_today: u64,
    pub usage_responses_today: u64,
    pub last_error: String,
    pub keys: Vec<PoolKey>,
}

#[derive(Debug, Clone)]
pub struct ProxyState {
    pub inner: Arc<RwLock<ProxyStatus>>,
    pub app_handle: AppHandle,
}

impl ProxyState {
    pub fn new(app_handle: AppHandle) -> Self {
        Self {
            inner: Arc::new(RwLock::new(ProxyStatus {
                running: false,
                port: 8477,
                use_pool: true,
                auto_failover: true,
                key_strategy: "ordered".to_string(),
                cooldown_minutes: 30,
                open_code_base_url: "http://127.0.0.1:8477/v1".to_string(),
                active_key_id: String::new(),
                requests: 0,
                failovers: 0,
                prompt_tokens: 0,
                completion_tokens: 0,
                prompt_tokens_today: 0,
                completion_tokens_today: 0,
                usage_responses_today: 0,
                last_error: String::new(),
                keys: vec![],
            })),
            app_handle,
        }
    }

    pub async fn get_status(&self) -> ProxyStatus {
        self.inner.read().await.clone()
    }

    pub async fn update_status(&self, status: ProxyStatus) {
        *self.inner.write().await = status;
    }
}

#[tauri::command]
pub async fn get_proxy_status(state: State<'_, ProxyState>) -> Result<ProxyStatus, String> {
    Ok(state.get_status().await)
}

#[tauri::command]
pub async fn start_proxy_cmd(state: State<'_, ProxyState>) -> Result<(), String> {
    let mut status = state.inner.write().await;
    status.running = true;
    status.last_error = String::new();
    Ok(())
}

#[tauri::command]
pub async fn stop_proxy_cmd(state: State<'_, ProxyState>) -> Result<(), String> {
    let mut status = state.inner.write().await;
    status.running = false;
    Ok(())
}

#[tauri::command]
pub async fn check_proxy_cmd(state: State<'_, ProxyState>) -> Result<ProxyStatus, String> {
    // Simulate proxy check
    let mut status = state.inner.write().await;
    status.last_error = String::new();
    Ok(status.clone())
}

#[tauri::command]
pub async fn get_keys(state: State<'_, ProxyState>) -> Result<Vec<PoolKey>, String> {
    let status = state.inner.read().await;
    Ok(status.keys.clone())
}

#[tauri::command]
pub async fn add_key_cmd(state: State<'_, ProxyState>, label: String, key: String) -> Result<PoolKey, String> {
    let mut status = state.inner.write().await;
    let new_key = PoolKey {
        id: uuid::Uuid::new_v4().to_string(),
        label,
        masked: format!("••••{}", &key[key.len().saturating_sub(4)..]),
        order: status.keys.len(),
        primary: status.keys.is_empty(),
        enabled: true,
        invalid: false,
        available: true,
        blocked_models: vec![],
        exhausted_until_utc: None,
        last_status: "добавлен".to_string(),
        requests: 0,
        failures: 0,
        avg_ms: 0,
        last_ms: 0,
    };
    status.keys.push(new_key.clone());
    Ok(new_key)
}

#[tauri::command]
pub async fn remove_key_cmd(state: State<'_, ProxyState>, key_id: String) -> Result<(), String> {
    let mut status = state.inner.write().await;
    status.keys.retain(|k| k.id != key_id);
    Ok(())
}

#[tauri::command]
pub async fn toggle_key_cmd(state: State<'_, ProxyState>, key_id: String) -> Result<(), String> {
    let mut status = state.inner.write().await;
    if let Some(key) = status.keys.iter_mut().find(|k| k.id == key_id) {
        key.enabled = !key.enabled;
    }
    Ok(())
}

#[tauri::command]
pub async fn set_failover_cmd(state: State<'_, ProxyState>, enabled: bool) -> Result<(), String> {
    let mut status = state.inner.write().await;
    status.auto_failover = enabled;
    Ok(())
}