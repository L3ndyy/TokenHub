//! Panel (admin) client: activation, sync, heartbeat — mirrors TokenHub/Services/PanelClient.cs.

use crate::settings::{ApiKeyEntry, AppSettings};
use crate::SharedApp;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::time::Duration;

pub const DEFAULT_BASE_URL: &str = "https://panel.postroenie.online";
pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PanelMessage {
    pub id: String,
    pub title: String,
    pub body: String,
    pub severity: String,
    pub created_at: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PanelSkill {
    pub slug: String,
    pub title: String,
    pub description: String,
    pub body: String,
    pub version: i32,
    pub created_at: Option<String>,
    pub updated_at: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PlanInfo {
    pub expires_at: Option<String>,
    pub created_at: Option<String>,
    pub enabled: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct HandedKey {
    pub id: String,
    pub provider: String,
    pub key: String,
    pub label: String,
    pub daily_limit: i32,
    pub models: String,
    pub expires_at: Option<String>,
    pub created_at: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct WeeklyInfo {
    pub available: bool,
    pub key_count: i32,
    pub limit_tokens: i64,
    pub remaining_tokens: i64,
    pub used_pct: i32,
    pub reset_at: Option<String>,
    pub exhausted: bool,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PanelSnapshot {
    pub label: String,
    pub plan: PlanInfo,
    pub weekly: WeeklyInfo,
    pub bot: String,
    pub messages: Vec<PanelMessage>,
    pub skills: Vec<PanelSkill>,
    pub denied: bool,
    pub key_unknown: bool,
    pub server_unavailable: bool,
    pub last_sync_utc: Option<String>,
    pub access_key_set: bool,
    pub base_url: String,
}

pub fn fingerprint(key: &str) -> String {
    let digest = Sha256::digest(key.as_bytes());
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn base_url(settings: &AppSettings) -> String {
    base_urls(settings)
        .into_iter()
        .next()
        .unwrap_or_else(|| DEFAULT_BASE_URL.to_string())
}

/// Panel gateway. The relay no longer proxies the panel (its panel paths return 404),
/// so the app talks to the panel domain directly.
pub fn base_urls(_settings: &AppSettings) -> Vec<String> {
    vec![DEFAULT_BASE_URL.to_string()]
}

struct PanelReply {
    status: u16,
    body: Value,
}

async fn post(app: &SharedApp, access_key: &str, payload: Value) -> Result<PanelReply, String> {
    let mut bases = {
        let settings = app.settings.read().unwrap_or_else(|e| e.into_inner());
        base_urls(&settings)
    };
    // Remember the gateway that worked, so the failed one is not retried every time.
    if let Some(cached) = app
        .panel_base
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
    {
        bases.retain(|base| base != &cached);
        bases.insert(0, cached);
    }
    let mut last_error = String::from("Сервер панели недоступен");
    for base in bases {
        let url = format!("{base}/api/app");
        let request = app
            .http
            .post(&url)
            .timeout(Duration::from_secs(15))
            .header("content-type", "application/json; charset=utf-8")
            .header("x-tokenhub-key", access_key)
            .json(&payload)
            .send()
            .await;
        match request {
            Ok(response) => {
                let status = response.status().as_u16();
                let text = response.text().await.unwrap_or_default();
                let body = serde_json::from_str::<Value>(&text).unwrap_or(Value::Null);
                *app.panel_base.lock().unwrap_or_else(|e| e.into_inner()) = Some(base);
                return Ok(PanelReply { status, body });
            }
            Err(error) => last_error = error.to_string(),
        }
    }
    Err(last_error)
}

type SnapshotParts = (
    String,
    PlanInfo,
    WeeklyInfo,
    String,
    Vec<PanelMessage>,
    Vec<PanelSkill>,
    Vec<HandedKey>,
    Option<(String, String)>,
);

fn parse_snapshot(body: &Value) -> SnapshotParts {
    let text = |v: &Value| v.as_str().unwrap_or("").to_string();
    let label = text(&body["label"]);
    let plan = PlanInfo {
        expires_at: body["plan"]["expiresAt"].as_str().map(str::to_string),
        created_at: body["plan"]["createdAt"].as_str().map(str::to_string),
        enabled: body["plan"]["enabled"].as_bool().unwrap_or(false),
    };
    let bot = text(&body["bot"]);
    let weekly = WeeklyInfo {
        available: body["weekly"]["available"].as_bool().unwrap_or(false),
        key_count: body["weekly"]["keyCount"].as_i64().unwrap_or(0) as i32,
        limit_tokens: body["weekly"]["limitTokens"].as_i64().unwrap_or(0),
        remaining_tokens: body["weekly"]["remainingTokens"].as_i64().unwrap_or(0),
        used_pct: body["weekly"]["usedPct"].as_i64().unwrap_or(0) as i32,
        reset_at: body["weekly"]["resetAt"].as_str().map(str::to_string),
        exhausted: body["weekly"]["exhausted"].as_bool().unwrap_or(false),
    };
    let messages = body["messages"]
        .as_array()
        .map(|items| {
            items
                .iter()
                .map(|m| PanelMessage {
                    id: text(&m["id"]),
                    title: text(&m["title"]),
                    body: text(&m["body"]),
                    severity: m["severity"].as_str().unwrap_or("info").to_string(),
                    created_at: m["createdAt"].as_str().map(str::to_string),
                })
                .collect()
        })
        .unwrap_or_default();
    let skills = body["skills"]
        .as_array()
        .map(|items| {
            items
                .iter()
                .map(|s| PanelSkill {
                    slug: text(&s["slug"]),
                    title: text(&s["title"]),
                    description: text(&s["description"]),
                    body: text(&s["body"]),
                    version: s["version"].as_i64().unwrap_or(1) as i32,
                    created_at: s["createdAt"].as_str().map(str::to_string),
                    updated_at: s["updatedAt"].as_str().map(str::to_string),
                })
                .collect()
        })
        .unwrap_or_default();
    let handed = body["handed"]
        .as_array()
        .map(|items| {
            items
                .iter()
                .map(|h| HandedKey {
                    id: text(&h["id"]),
                    provider: text(&h["provider"]),
                    key: text(&h["key"]),
                    label: if text(&h["label"]).is_empty() {
                        "Ключ от панели".into()
                    } else {
                        text(&h["label"])
                    },
                    daily_limit: h["dailyLimit"].as_i64().unwrap_or(0) as i32,
                    models: text(&h["models"]),
                    expires_at: h["expiresAt"].as_str().map(str::to_string),
                    created_at: h["createdAt"].as_str().map(str::to_string),
                })
                .collect()
        })
        .unwrap_or_default();
    let proxy = match (
        &body["proxy"]["base"].as_str(),
        &body["proxy"]["secret"].as_str(),
    ) {
        (Some(base), Some(secret)) if !base.trim().is_empty() && !secret.trim().is_empty() => {
            Some((base.trim().to_string(), secret.trim().to_string()))
        }
        _ => None,
    };
    (label, plan, weekly, bot, messages, skills, handed, proxy)
}

fn apply_states(settings: &mut AppSettings, body: &Value) {
    let Some(states) = body["states"].as_object() else {
        return;
    };
    for entry in &mut settings.keys {
        if entry.key.is_empty() {
            continue;
        }
        let id = fingerprint(&entry.key);
        if let Some(Value::Bool(false)) = states.get(&id) {
            if entry.enabled {
                entry.enabled = false;
                entry.last_status = "Выключен в панели".into();
            }
        }
    }
}

fn apply_handed(settings: &mut AppSettings, handed: &[HandedKey]) {
    let delivered: Vec<&HandedKey> = handed.iter().filter(|h| !h.key.trim().is_empty()).collect();
    settings.keys.retain(|k| {
        !k.managed()
            || delivered
                .iter()
                .any(|h| h.id == k.panel_id.clone().unwrap_or_default())
    });
    for item in delivered {
        let now = chrono::Utc::now();
        let added = item
            .created_at
            .as_deref()
            .and_then(|s| crate::proxy::pool::parse_utc(&Some(s.to_string())))
            .filter(|moment| *moment <= now)
            .unwrap_or(now);
        let existing = settings
            .keys
            .iter_mut()
            .find(|k| k.panel_id.as_deref() == Some(item.id.as_str()));
        match existing {
            Some(entry) => {
                let changed = entry.key != item.key;
                entry.key = item.key.clone();
                entry.label = item.label.clone();
                entry.panel_daily_limit = item.daily_limit;
                entry.panel_models = item.models.clone();
                entry.panel_expires_at = item.expires_at.clone();
                entry.enabled = true;
                if changed {
                    entry.invalid = false;
                    entry.exhausted_until_utc = None;
                    entry.blocked_models.clear();
                    entry.added_at_utc = Some(added.to_rfc3339());
                    entry.limit_reset_at_utc = None;
                    crate::proxy::pool::ensure_schedule(entry, now);
                }
            }
            None => {
                let mut entry = ApiKeyEntry {
                    id: uuid::Uuid::new_v4().to_string().replace('-', ""),
                    provider: AppSettings::normalize_provider(&item.provider, &item.key),
                    key: item.key.clone(),
                    label: item.label.clone(),
                    enabled: true,
                    panel_id: Some(item.id.clone()),
                    panel_daily_limit: item.daily_limit,
                    panel_models: item.models.clone(),
                    panel_expires_at: item.expires_at.clone(),
                    invalid: false,
                    blocked_models: Vec::new(),
                    exhausted_until_utc: None,
                    added_at_utc: Some(added.to_rfc3339()),
                    limit_reset_at_utc: None,
                    limit_period_days: crate::proxy::pool::WEEKLY_COOLDOWN_DAYS as i32,
                    last_status: "не проверен".into(),
                    last_check_utc: None,
                };
                crate::proxy::pool::ensure_schedule(&mut entry, now);
                settings.keys.push(entry);
            }
        }
    }
}

fn usage_payload(app: &SharedApp) -> Vec<Value> {
    let pool = app.pool.read().unwrap_or_else(|e| e.into_inner());
    let settings = app.settings.read().unwrap_or_else(|e| e.into_inner());
    settings
        .keys
        .iter()
        .filter(|k| k.managed())
        .filter_map(|k| {
            let row = pool.stats.rows.get(&k.id);
            let (requests, failures) = row.map(|r| (r.requests, r.failures)).unwrap_or((0, 0));
            if requests == 0 && failures == 0 {
                return None;
            }
            Some(json!({ "id": k.panel_id, "requests": requests, "failures": failures }))
        })
        .collect()
}

fn keys_payload(settings: &AppSettings) -> Vec<Value> {
    settings
        .keys
        .iter()
        .filter(|k| !k.managed() && !k.key.trim().is_empty())
        .map(|k| {
            json!({
                "fingerprint": fingerprint(&k.key),
                "provider": AppSettings::normalize_provider(&k.provider, &k.key),
                "label": k.label,
            })
        })
        .collect()
}

fn write_snapshot(app: &SharedApp, snapshot: PanelSnapshot) {
    *app.panel.write().unwrap_or_else(|e| e.into_inner()) = snapshot;
}

/// Full sync: sends keys + usage, applies states/handed/plan/proxy back into settings.
pub async fn sync(app: &SharedApp) -> PanelSnapshot {
    let (access_key, version_payload) = {
        let settings = app.settings.read().unwrap_or_else(|e| e.into_inner());
        (
            settings.access_key.clone(),
            json!({
                "version": APP_VERSION,
                "keys": keys_payload(&settings),
            }),
        )
    };
    if access_key.trim().is_empty() {
        let snapshot = PanelSnapshot {
            denied: false,
            key_unknown: true,
            base_url: base_url(&app.settings.read().unwrap_or_else(|e| e.into_inner())),
            ..Default::default()
        };
        write_snapshot(app, snapshot.clone());
        return snapshot;
    }
    let mut payload = version_payload;
    let usage = usage_payload(app);
    if !usage.is_empty() {
        payload["usage"] = Value::Array(usage);
    }

    let reply = match post(app, &access_key, payload).await {
        Ok(reply) => reply,
        Err(_) => {
            let mut snapshot = app.panel.read().unwrap_or_else(|e| e.into_inner()).clone();
            snapshot.server_unavailable = true;
            snapshot.last_sync_utc = Some(crate::now_iso());
            snapshot.access_key_set = true;
            write_snapshot(app, snapshot.clone());
            return snapshot;
        }
    };

    if reply.status == 401 || reply.status == 403 {
        let snapshot = PanelSnapshot {
            denied: true,
            key_unknown: reply.status == 401,
            last_sync_utc: Some(crate::now_iso()),
            access_key_set: true,
            base_url: base_url(&app.settings.read().unwrap_or_else(|e| e.into_inner())),
            ..Default::default()
        };
        {
            let mut settings = app.settings.write().unwrap_or_else(|e| e.into_inner());
            settings.panel_blocked = true;
            let snapshot_settings = settings.clone();
            drop(settings);
            let _ = app.save_settings(&snapshot_settings);
        }
        write_snapshot(app, snapshot.clone());
        return snapshot;
    }
    if !(200..300).contains(&reply.status) {
        let mut snapshot = app.panel.read().unwrap_or_else(|e| e.into_inner()).clone();
        snapshot.server_unavailable = reply.status == 402 || reply.status >= 500;
        snapshot.last_sync_utc = Some(crate::now_iso());
        snapshot.access_key_set = true;
        write_snapshot(app, snapshot.clone());
        return snapshot;
    }

    let (label, plan, weekly, bot, messages, skills, handed, proxy) = parse_snapshot(&reply.body);
    {
        let mut settings = app.settings.write().unwrap_or_else(|e| e.into_inner());
        settings.panel_blocked = false;
        if !label.trim().is_empty() {
            settings.access_label = label.clone();
        }
        if let Some((base, secret)) = proxy {
            settings.proxy_base = base;
            settings.proxy_secret = secret;
        }
        settings.access_seen_until = plan.expires_at.clone();
        if settings.access_since.is_none() {
            settings.access_since = plan.created_at.clone();
        }
        apply_states(&mut settings, &reply.body);
        apply_handed(&mut settings, &handed);
        let snapshot_settings = settings.clone();
        drop(settings);
        let _ = app.save_settings(&snapshot_settings);
    }

    let snapshot = PanelSnapshot {
        label,
        plan,
        weekly,
        bot,
        messages,
        skills,
        denied: false,
        key_unknown: false,
        server_unavailable: false,
        last_sync_utc: Some(crate::now_iso()),
        access_key_set: true,
        base_url: base_url(&app.settings.read().unwrap_or_else(|e| e.into_inner())),
    };
    write_snapshot(app, snapshot.clone());
    snapshot
}

/// Validates an access key without storing it: the UI decides when to keep it.
pub async fn activate(app: &SharedApp, access_key: &str) -> Result<String, String> {
    let reply = post(app, access_key, json!({ "version": "", "keys": [] }))
        .await
        .map_err(|_| "Сервер панели недоступен — проверьте подключение.".to_string())?;
    match reply.status {
        200..=299 => Ok(reply.body["label"]
            .as_str()
            .unwrap_or("")
            .trim()
            .to_string()),
        401 => Err("Ключ не подходит. Скопируйте его заново из бота.".into()),
        403 => Err("Ключ выключен. Напишите боту, чтобы включить.".into()),
        402 => Err("Ключ не оплачен или срок истёк.".into()),
        code if code >= 500 => Err("Сервер панели временно недоступен. Попробуйте позже.".into()),
        code => Err(format!("Панель ответила ошибкой {code}.")),
    }
}

pub async fn heartbeat(app: &SharedApp) {
    let access_key = app
        .settings
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .access_key
        .clone();
    if access_key.trim().is_empty() {
        return;
    }
    let _ = post(
        app,
        &access_key,
        json!({ "version": APP_VERSION, "heartbeat": true }),
    )
    .await;
}

pub fn forget(app: &SharedApp) {
    {
        let mut settings = app.settings.write().unwrap_or_else(|e| e.into_inner());
        settings.access_key.clear();
        settings.access_label.clear();
        settings.panel_blocked = false;
        let snapshot = settings.clone();
        drop(settings);
        let _ = app.save_settings(&snapshot);
    }
    write_snapshot(app, PanelSnapshot::default());
}

pub fn current(app: &SharedApp) -> PanelSnapshot {
    let mut snapshot = app.panel.read().unwrap_or_else(|e| e.into_inner()).clone();
    let settings = app.settings.read().unwrap_or_else(|e| e.into_inner());
    snapshot.access_key_set = !settings.access_key.trim().is_empty();
    snapshot.base_url = base_url(&settings);
    if snapshot.label.is_empty() {
        snapshot.label = settings.access_label.clone();
    }
    snapshot
}
