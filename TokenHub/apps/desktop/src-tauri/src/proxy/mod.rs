//! Local OpenAI-compatible proxy: relay/direct routing, key pool with failover,
//! usage accounting and the status/models endpoints the UI reads.

pub mod pool;
pub mod probes;
pub mod stats;

use crate::settings::{ApiKeyEntry, AppSettings};
use crate::SharedApp;
use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Router;
use futures_util::StreamExt;
use pool::Fault;
use serde::Serialize;
use serde_json::json;
use std::time::{Duration, Instant};

pub const DEFAULT_PORT: i32 = 8477;
pub const RELAY_ALT: &str = "https://relay.postroenie.online";
const FIRST_BYTE_TIMEOUT: Duration = Duration::from_secs(120);
const STREAM_IDLE_TIMEOUT: Duration = Duration::from_secs(180);
const JSON_CAP: usize = 4 * 1024 * 1024;

/// Runtime pool state (counters + persisted stats/usage). Settings hold the key list itself.
pub struct Pool {
    pub running: bool,
    pub port: u16,
    /// The port the user asked for; `port_busy` means it was taken and `port` is a neighbour.
    pub preferred_port: u16,
    pub port_busy: bool,
    pub requests: u64,
    pub failovers: u64,
    pub last_error: String,
    pub active_key_id: Option<String>,
    pub cursor: usize,
    pub stats: stats::Stats,
    pub usage: stats::Usage,
    /// The files parsed cleanly. When they did not, they are never overwritten.
    pub stats_ok: bool,
    pub usage_ok: bool,
    /// There is something new worth writing.
    pub stats_dirty: bool,
    pub usage_dirty: bool,
    pub relay_base: Option<String>,
    pub relay_checked: Option<Instant>,
    pub notices: Vec<String>,
}

impl Pool {
    pub fn load(dir: &std::path::Path, port: i32) -> Self {
        let (stats, stats_ok) = stats::Stats::load(dir);
        let (usage, usage_ok) = stats::Usage::load(dir);
        Self {
            running: false,
            port: port as u16,
            preferred_port: port as u16,
            port_busy: false,
            requests: 0,
            failovers: 0,
            last_error: String::new(),
            active_key_id: None,
            cursor: 0,
            stats,
            usage,
            stats_ok,
            usage_ok,
            stats_dirty: false,
            usage_dirty: false,
            relay_base: None,
            relay_checked: None,
            notices: Vec::new(),
        }
    }

    /// Writes only when the file was readable and something actually changed, so a fresh
    /// instance can never replace another app's counters with an empty map.
    pub fn save_stats(&mut self, dir: &std::path::Path) {
        if self.stats_ok && self.stats_dirty {
            self.stats.save(dir);
            self.stats_dirty = false;
        }
    }

    pub fn save_usage(&mut self, dir: &std::path::Path) {
        if self.usage_ok && self.usage_dirty {
            self.usage.save(dir);
            self.usage_dirty = false;
        }
    }

    pub fn pool_stats(&mut self) -> &mut stats::StatRow {
        self.stats.row("@pool")
    }
}

pub struct ServerHandle {
    pub port: u16,
    pub shutdown: Option<tokio::sync::oneshot::Sender<()>>,
}

/* ---------------------------------- status --------------------------------- */

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyStatus {
    pub id: String,
    pub label: String,
    pub masked: String,
    pub provider: String,
    pub order: usize,
    pub primary: bool,
    pub enabled: bool,
    pub invalid: bool,
    pub available: bool,
    pub managed: bool,
    pub blocked_models: Vec<String>,
    pub exhausted_until_utc: Option<String>,
    pub limit_reset_at_utc: Option<String>,
    pub added_at_utc: Option<String>,
    pub last_status: String,
    pub last_check_utc: Option<String>,
    pub requests: u64,
    pub failures: u64,
    pub avg_ms: u64,
    pub last_ms: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyStatus {
    pub running: bool,
    pub port: u16,
    pub preferred_port: u16,
    pub port_busy: bool,
    pub use_pool: bool,
    pub auto_failover: bool,
    pub key_strategy: String,
    pub cooldown_minutes: i32,
    pub free_only: bool,
    pub open_code_base_url: String,
    pub active_key_id: Option<String>,
    pub requests: u64,
    pub failovers: u64,
    pub prompt_tokens: i64,
    pub completion_tokens: i64,
    pub prompt_tokens_today: i64,
    pub completion_tokens_today: i64,
    pub usage_responses_today: u64,
    pub last_error: String,
    pub notices: Vec<String>,
    pub keys: Vec<KeyStatus>,
}

pub fn status_of(app: &SharedApp) -> ProxyStatus {
    let settings = app.settings.read().unwrap_or_else(|e| e.into_inner());
    let mut pool = app.pool.write().unwrap_or_else(|e| e.into_inner());
    if pool.usage.roll_day() {
        pool.usage_dirty = true;
        pool.save_usage(&app.dir);
    }
    let (prompt_total, completion_total) = pool.usage.totals();
    let keys = settings
        .keys
        .iter()
        .enumerate()
        .map(|(index, key)| {
            let row = pool.stats.rows.get(&key.id).cloned().unwrap_or_default();
            KeyStatus {
                id: key.id.clone(),
                label: key.label.clone(),
                masked: crate::dpapi::mask(&key.key),
                provider: AppSettings::normalize_provider(&key.provider, &key.key),
                order: index,
                primary: index == 0,
                enabled: key.enabled,
                invalid: key.invalid,
                available: pool::available(key),
                managed: key.managed(),
                blocked_models: key.blocked_models.clone(),
                exhausted_until_utc: key.exhausted_until_utc.clone(),
                limit_reset_at_utc: pool::effective_reset_at(key, chrono::Utc::now())
                    .map(|moment| moment.to_rfc3339()),
                added_at_utc: key.added_at_utc.clone(),
                last_status: key.last_status.clone(),
                last_check_utc: key.last_check_utc.clone(),
                requests: row.requests,
                failures: row.failures,
                avg_ms: row.avg_ms(),
                last_ms: row.last_ms,
            }
        })
        .collect();
    ProxyStatus {
        running: pool.running,
        port: pool.port,
        preferred_port: pool.preferred_port,
        port_busy: pool.port_busy,
        use_pool: settings.use_pool,
        auto_failover: settings.auto_failover,
        key_strategy: settings.key_strategy.clone(),
        cooldown_minutes: settings.cooldown_minutes,
        free_only: settings.free_only,
        open_code_base_url: if settings.use_pool && pool.running {
            settings.local_base_url_port(pool.port)
        } else {
            settings.active_base_url()
        },
        active_key_id: pool.active_key_id.clone(),
        requests: pool.requests,
        failovers: pool.failovers,
        prompt_tokens: prompt_total,
        completion_tokens: completion_total,
        prompt_tokens_today: pool.usage.prompt_tokens,
        completion_tokens_today: pool.usage.completion_tokens,
        usage_responses_today: pool.usage.responses,
        last_error: pool.last_error.clone(),
        notices: pool.notices.iter().rev().take(20).cloned().collect(),
        keys,
    }
}

pub const MODELS: [&str; 2] = ["deepseek-v4.1-flash:free", "deepseek-v4-flash:free"];

fn models_json() -> serde_json::Value {
    json!({
        "object": "list",
        "data": MODELS.iter().map(|id| json!({
            "id": id, "object": "model", "created": 0, "owned_by": "tokenhub"
        })).collect::<Vec<_>>()
    })
}

/* ---------------------------------- server --------------------------------- */

pub async fn start(app: SharedApp, fixed_port: Option<i32>) -> Result<u16, String> {
    {
        let pool = app.pool.read().unwrap_or_else(|e| e.into_inner());
        if pool.running {
            return Ok(pool.port);
        }
    }
    let preferred = fixed_port.filter(|p| *p > 0).unwrap_or_else(|| {
        let port = app
            .settings
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .local_port;
        if (1024..65000).contains(&port) {
            port
        } else {
            DEFAULT_PORT
        }
    });
    let attempts = if fixed_port.is_some() { 1 } else { 10 };
    let router = Router::new().fallback(handle).with_state(app.clone());

    for offset in 0..attempts {
        let port = (preferred + offset) as u16;
        let listener = match tokio::net::TcpListener::bind(("127.0.0.1", port)).await {
            Ok(listener) => listener,
            Err(_) => continue,
        };
        let (tx, rx) = tokio::sync::oneshot::channel::<()>();
        let server = router.clone();
        tokio::spawn(async move {
            let _ = axum::serve(listener, server)
                .with_graceful_shutdown(async {
                    let _ = rx.await;
                })
                .await;
        });
        app.server
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .replace(ServerHandle {
                port,
                shutdown: Some(tx),
            });
        {
            let mut pool = app.pool.write().unwrap_or_else(|e| e.into_inner());
            pool.running = true;
            pool.port = port;
            pool.preferred_port = preferred as u16;
            pool.port_busy = port != preferred as u16;
            pool.last_error.clear();
        }
        if port != preferred as u16 {
            crate::logs::info(
                &app.dir,
                "proxy::start",
                &format!("порт {preferred} занят — прокси слушает {port}"),
            );
        }
        // OpenCode must follow the port that actually answered: both when the pool moved to a
        // neighbour and when a retry gave the preferred port back.
        if app
            .settings
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .use_pool
        {
            match crate::sync_opencode(&app) {
                Ok(path) => crate::logs::info(
                    &app.dir,
                    "proxy::start",
                    &format!("opencode.json обновлён: {path}"),
                ),
                Err(err) => crate::logs::error(
                    &app.dir,
                    "proxy::start",
                    &format!("opencode.json не обновлён: {err}"),
                ),
            }
        }
        if fixed_port.is_none() {
            // The port is only pinned when the preference was invalid; a busy port falls back
            // to the next free one without rewriting the user's setting.
            let current = app
                .settings
                .read()
                .unwrap_or_else(|e| e.into_inner())
                .local_port;
            if !(1024..65000).contains(&current) {
                let snapshot = {
                    let mut settings = app.settings.write().unwrap_or_else(|e| e.into_inner());
                    settings.local_port = port as i32;
                    settings.clone()
                };
                let _ = app.save_settings(&snapshot);
            }
        }
        return Ok(port);
    }
    let message = format!(
        "Не удалось занять порт {preferred}…{}",
        preferred + attempts - 1
    );
    crate::logs::error(&app.dir, "proxy::start", &message);
    Err(message)
}

pub async fn stop(app: &SharedApp) {
    let handle = app.server.lock().unwrap_or_else(|e| e.into_inner()).take();
    if let Some(mut handle) = handle {
        let port = handle.port;
        if let Some(tx) = handle.shutdown.take() {
            let _ = tx.send(());
        }
        // Wait until the old listener lets go of the port: a toggle off/on restarts the pool
        // immediately and must not mistake its own closing socket for a busy port.
        for _ in 0..50 {
            if tokio::net::TcpStream::connect(("127.0.0.1", port))
                .await
                .is_err()
            {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }
    let mut pool = app.pool.write().unwrap_or_else(|e| e.into_inner());
    pool.running = false;
    pool.port_busy = false;
    pool.save_stats(&app.dir);
    pool.save_usage(&app.dir);
}

fn is_local(headers: &HeaderMap) -> bool {
    let host = headers
        .get("host")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_lowercase();
    let host_only = host
        .rsplit_once(':')
        .map(|(h, _)| h.to_string())
        .unwrap_or(host);
    let host_only = host_only.trim_start_matches('[').trim_end_matches(']');
    if !matches!(host_only, "127.0.0.1" | "localhost" | "::1") {
        return false;
    }
    if let Some(origin) = headers.get("origin").and_then(|v| v.to_str().ok()) {
        let origin = origin.to_lowercase();
        if !(origin.starts_with("http://127.0.0.1")
            || origin.starts_with("http://localhost")
            || origin.starts_with("http://[::1]"))
        {
            return false;
        }
    }
    true
}

fn constant_time_eq(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// Loopback only, plus the pool token or any real key for non-health paths.
fn authorized(app: &SharedApp, headers: &HeaderMap, method: &str, path: &str) -> bool {
    let settings = app.settings.read().unwrap_or_else(|e| e.into_inner());
    if settings.panel_blocked {
        return false;
    }
    let auth = headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .trim()
        .to_string();
    if auth.is_empty() {
        let health = path.ends_with("/models") || path == "/__status" || path == "/status";
        return method.eq_ignore_ascii_case("GET") && health;
    }
    let value = auth
        .strip_prefix("Bearer ")
        .or_else(|| auth.strip_prefix("bearer "))
        .unwrap_or(&auth)
        .trim();
    if !settings.proxy_token.is_empty() && constant_time_eq(value, &settings.proxy_token) {
        return true;
    }
    settings
        .keys
        .iter()
        .any(|k| !k.key.is_empty() && constant_time_eq(value, &k.key))
}

/// Human wait for the exhausted message: minutes matter here, a 40-minute pause must not
/// read as "через 1 дн.".
fn wait_text(mut wait: chrono::Duration) -> String {
    if wait < chrono::Duration::zero() {
        wait = chrono::Duration::zero();
    }
    let mins = wait.num_minutes().max(1);
    if mins < 60 {
        format!("через {mins} мин.")
    } else if mins < 24 * 60 {
        if mins % 60 == 0 {
            format!("через {} ч.", mins / 60)
        } else {
            format!("через {} ч. {} мин.", mins / 60, mins % 60)
        }
    } else {
        format!("через {} дн.", wait.num_days().max(1))
    }
}

/// Message for the client when every key is blocked: say when the first one comes back.
fn exhausted_message(settings: &AppSettings) -> String {
    let soonest = settings
        .keys
        .iter()
        .filter(|key| key.enabled)
        .filter_map(|key| pool::parse_utc(&key.exhausted_until_utc))
        .filter(|moment| *moment > chrono::Utc::now())
        .min();
    match soonest {
        Some(moment) => {
            let wait = moment - chrono::Utc::now();
            format!(
                "Все ключи исчерпаны. Ближайшее восстановление: {} ({}). Добавьте рабочий ключ в TokenHub.",
                moment.format("%d.%m.%Y %H:%M"),
                wait_text(wait)
            )
        }
        None => {
            "Все ключи исчерпаны или недействительны. Добавьте рабочий ключ в TokenHub.".to_string()
        }
    }
}

fn error_json(status: StatusCode, kind: &str, message: &str) -> Response {
    (
        status,
        [("content-type", "application/json; charset=utf-8")],
        json!({ "error": { "message": message, "type": kind, "code": kind } }).to_string(),
    )
        .into_response()
}

/// Which upstream base to use: the configured relay if it answers `/status`, else the backup.
async fn choose_relay(app: &SharedApp, configured: &str) -> Option<String> {
    let configured = configured.trim().trim_end_matches('/').to_string();
    if configured.is_empty() {
        return None;
    }
    if let Some(base) = app
        .pool
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .relay_base
        .clone()
    {
        return Some(base);
    }
    let candidates = [configured.clone(), RELAY_ALT.to_string()];
    for base in candidates
        .iter()
        .filter(|b| b.to_lowercase() != configured.to_lowercase() || **b == configured)
    {
        let url = format!("{base}/status");
        if app
            .http
            .get(&url)
            .timeout(Duration::from_secs(4))
            .send()
            .await
            .map(|r| r.status().is_success())
            .unwrap_or(false)
        {
            app.pool
                .write()
                .unwrap_or_else(|e| e.into_inner())
                .relay_base = Some(base.clone());
            app.pool
                .write()
                .unwrap_or_else(|e| e.into_inner())
                .relay_checked = Some(Instant::now());
            return Some(base.clone());
        }
    }
    app.pool
        .write()
        .unwrap_or_else(|e| e.into_inner())
        .relay_base = None;
    app.pool
        .write()
        .unwrap_or_else(|e| e.into_inner())
        .relay_checked = Some(Instant::now());
    None
}

fn upstream_url(
    settings: &AppSettings,
    relay: Option<&str>,
    provider: &str,
    path: &str,
    query: &str,
) -> String {
    match (provider, relay) {
        ("nvidia", Some(base)) => format!("{base}/{}/nvidia{path}{query}", settings.proxy_secret),
        ("nvidia", None) => format!("https://integrate.api.nvidia.com{path}{query}"),
        (_, Some(base)) => format!("{base}/{}{path}{query}", settings.proxy_secret),
        (_, None) => format!("{}{path}{query}", settings.upstream.trim_end_matches('/')),
    }
}

fn model_of(body: &[u8]) -> String {
    serde_json::from_slice::<serde_json::Value>(body)
        .ok()
        .and_then(|v| v["model"].as_str().map(|s| s.to_string()))
        .unwrap_or_default()
}

async fn handle(State(app): State<SharedApp>, request: Request) -> Response {
    let (parts, body) = request.into_parts();
    let method = parts.method.as_str().to_string();
    let path = parts.uri.path().to_string();
    let query = parts
        .uri
        .query()
        .map(|q| format!("?{q}"))
        .unwrap_or_default();
    let headers = parts.headers.clone();

    if !is_local(&headers) {
        return error_json(
            StatusCode::FORBIDDEN,
            "forbidden",
            "Запрос отклонён локальным прокси TokenHub.",
        );
    }
    if !authorized(&app, &headers, &method, &path) {
        // Wrong keys are counted: twenty misses in ten seconds throttle the caller instead
        // of letting it hammer the endpoint forever.
        if headers.get("authorization").is_some() {
            let limited = {
                let mut guard = app.auth_failures.lock().unwrap_or_else(|e| e.into_inner());
                if guard.0.elapsed() > Duration::from_secs(10) {
                    *guard = (Instant::now(), 0);
                }
                guard.1 = guard.1.saturating_add(1);
                guard.1 > 20
            };
            if limited {
                return error_json(
                    StatusCode::TOO_MANY_REQUESTS,
                    "too_many_attempts",
                    "Слишком много неверных ключей. Подождите несколько секунд.",
                );
            }
        }
        return error_json(
            StatusCode::FORBIDDEN,
            "forbidden",
            "Запрос отклонён локальным прокси TokenHub.",
        );
    }
    if headers.get("authorization").is_some() {
        let mut guard = app.auth_failures.lock().unwrap_or_else(|e| e.into_inner());
        guard.1 = 0;
    }
    if path == "/status" || path == "/__status" || path == "/nvidia/status" {
        return axum::Json(status_of(&app)).into_response();
    }

    let (provider, clean_path) = if let Some(rest) = path.strip_prefix("/nvidia") {
        ("nvidia", rest.to_string())
    } else {
        ("tokenharbor", path.clone())
    };
    let free_only = app
        .settings
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .free_only;
    if clean_path.ends_with("/models") && provider == "tokenharbor" && free_only {
        return axum::Json(models_json()).into_response();
    }

    let body = match axum::body::to_bytes(body, 64 * 1024 * 1024).await {
        Ok(bytes) => bytes,
        Err(_) => {
            return error_json(
                StatusCode::BAD_REQUEST,
                "bad_request",
                "Тело запроса не прочитано.",
            )
        }
    };
    let model = model_of(&body);
    if provider == "tokenharbor" && free_only && !model.is_empty() && !model.ends_with(":free") {
        return error_json(
            StatusCode::BAD_REQUEST,
            "free_only",
            "В TokenHub включён режим только бесплатных моделей. Выберите модель с суффиксом :free.",
        );
    }

    let settings = app
        .settings
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    let relay = choose_relay(&app, &settings.proxy_base).await;
    if !settings.proxy_base.trim().is_empty() && relay.is_none() {
        app.pool
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .last_error = "Защищённый маршрут не отвечает".into();
        return error_json(
            StatusCode::SERVICE_UNAVAILABLE,
            "relay_unavailable",
            "Защищённый маршрут TokenHub не отвечает. Проверьте подключение.",
        );
    }
    app.pool
        .write()
        .unwrap_or_else(|e| e.into_inner())
        .last_error
        .clear();

    let mut tried: Vec<String> = Vec::new();
    let total_keys = settings.keys.len();
    for attempt in 0..=total_keys {
        let allow_probe = settings.auto_failover && attempt > 0;
        let candidate = pool::next_candidate(
            &settings,
            app.pool
                .read()
                .unwrap_or_else(|e| e.into_inner())
                .active_key_id
                .as_deref(),
            app.pool.read().unwrap_or_else(|e| e.into_inner()).cursor,
            &tried,
            provider,
            &model,
            allow_probe,
            &app.pool.read().unwrap_or_else(|e| e.into_inner()).stats,
        );
        if attempt == 0 && settings.key_strategy == "roundRobin" {
            app.pool.write().unwrap_or_else(|e| e.into_inner()).cursor += 1;
        }
        let key = candidate
            .as_deref()
            .and_then(|id| settings.pool_key(id))
            .cloned();
        if key.is_none() && attempt == 0 {
            let message = exhausted_message(&settings);
            return error_json(
                StatusCode::TOO_MANY_REQUESTS,
                "all_keys_exhausted",
                &message,
            );
        }
        let url = upstream_url(&settings, relay.as_deref(), provider, &clean_path, &query);
        let started = Instant::now();
        let mut builder = app.http.request(
            reqwest::Method::from_bytes(method.as_bytes()).unwrap_or(reqwest::Method::GET),
            &url,
        );
        for (name, value) in headers.iter() {
            let name_lower = name.as_str().to_lowercase();
            if matches!(
                name_lower.as_str(),
                "host"
                    | "connection"
                    | "keep-alive"
                    | "transfer-encoding"
                    | "content-length"
                    | "accept-encoding"
                    | "expect"
                    | "authorization"
            ) {
                continue;
            }
            builder = builder.header(name.clone(), value.clone());
        }
        if let Some(key) = &key {
            if !key.key.is_empty() {
                builder = builder.header("authorization", format!("Bearer {}", key.key));
            }
        }
        if !body.is_empty() {
            builder = builder.body(body.to_vec());
        }

        let response = match tokio::time::timeout(FIRST_BYTE_TIMEOUT, builder.send()).await {
            Err(_) => {
                record(&app, key.as_ref(), true, started.elapsed());
                return error_json(
                    StatusCode::GATEWAY_TIMEOUT,
                    "proxy_timeout",
                    "Сервер не ответил за 2 минуты.",
                );
            }
            Ok(Err(err)) => {
                record(&app, key.as_ref(), true, started.elapsed());
                return error_json(
                    StatusCode::BAD_GATEWAY,
                    "proxy_network_error",
                    &err.to_string(),
                );
            }
            Ok(Ok(response)) => response,
        };

        let status = response.status();
        let retry_after = response
            .headers()
            .get("retry-after")
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);
        let rate_reset = response
            .headers()
            .get("x-ratelimit-reset")
            .or_else(|| response.headers().get("x-ratelimit-reset-requests"))
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);
        let content_type = response
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string();
        let is_stream = content_type.contains("event-stream");
        let is_json = content_type.contains("json") && !is_stream;

        if status.as_u16() >= 400 {
            let body_text = response.text().await.unwrap_or_default();
            record(&app, key.as_ref(), true, started.elapsed());
            if let Some(key) = &key {
                let fault = pool::classify(status.as_u16(), &body_text);
                if settings.auto_failover && fault != Fault::None && tried.len() < total_keys {
                    let reset = probes::reset_from_parts(
                        retry_after.as_deref(),
                        rate_reset.as_deref(),
                        &body_text,
                        chrono::Utc::now(),
                    );
                    let mut guard = app.settings.write().unwrap_or_else(|e| e.into_inner());
                    let notice = pool::mark_key_at(
                        &mut guard,
                        &key.id,
                        fault,
                        &model,
                        status.as_u16(),
                        &body_text,
                        reset,
                    );
                    {
                        let mut pool = app.pool.write().unwrap_or_else(|e| e.into_inner());
                        pool.active_key_id = None;
                        pool.failovers += 1;
                        pool.last_error = format!(
                            "{}: {}",
                            key.label,
                            guard
                                .keys
                                .iter()
                                .find(|k| k.id == key.id)
                                .map(|k| k.last_status.clone())
                                .unwrap_or_default()
                        );
                        pool.notices.push(notice);
                        if pool.notices.len() > 50 {
                            pool.notices.remove(0);
                        }
                    }
                    let snapshot = guard.clone();
                    drop(guard);
                    let _ = app.save_settings(&snapshot);
                    tried.push(key.id.clone());
                    continue;
                }
                app.pool
                    .write()
                    .unwrap_or_else(|e| e.into_inner())
                    .last_error = body_text.chars().take(160).collect();
            }
            return (
                status,
                [("content-type", "application/json; charset=utf-8")],
                body_text,
            )
                .into_response();
        }

        // Success: only a real generation proves the key is not out of quota. A 200 from
        // `GET /v1/models` just says the key is accepted, so it must not clear an exhaustion pause.
        if let Some(key) = &key {
            if pool::is_generation(&method, &clean_path) {
                let mut guard = app.settings.write().unwrap_or_else(|e| e.into_inner());
                pool::mark_healthy(&mut guard, &key.id);
                let snapshot = guard.clone();
                drop(guard);
                let _ = app.save_settings(&snapshot);
            }
            app.pool
                .write()
                .unwrap_or_else(|e| e.into_inner())
                .active_key_id = Some(key.id.clone());
        }
        record(&app, key.as_ref(), false, started.elapsed());

        let mut response_headers = HeaderMap::new();
        for (name, value) in response.headers().iter() {
            if name.as_str().to_lowercase().starts_with("x-ratelimit") {
                response_headers.append(name.clone(), value.clone());
            }
        }
        if let Some(ct) = response.headers().get("content-type") {
            response_headers.insert("content-type", ct.clone());
        }

        if is_json || !is_stream {
            let text = match tokio::time::timeout(STREAM_IDLE_TIMEOUT, response.text()).await {
                Ok(Ok(text)) => text,
                _ => String::new(),
            };
            if text.len() <= JSON_CAP {
                let (prompt, completion) = stats::scan_usage(&text);
                if prompt > 0 || completion > 0 {
                    let mut pool = app.pool.write().unwrap_or_else(|e| e.into_inner());
                    pool.usage.add(prompt, completion);
                    pool.usage_dirty = true;
                    // Small file, but not on every request: flush every fifth response.
                    if pool.usage.responses % 5 == 0 {
                        pool.save_usage(&app.dir);
                    }
                }
            }
            let mut builder = Response::builder().status(status);
            for (name, value) in response_headers.iter() {
                builder = builder.header(name, value);
            }
            return builder.body(Body::from(text)).unwrap_or_else(|_| {
                error_json(
                    StatusCode::BAD_GATEWAY,
                    "proxy_network_error",
                    "Ответ не собран.",
                )
            });
        }

        // SSE and other streaming bodies pass through chunk by chunk.
        let app_for_stream = app.clone();
        let stream = response.bytes_stream().map(move |chunk| match chunk {
            Ok(bytes) => {
                let text = String::from_utf8_lossy(&bytes);
                if text.contains("usage") {
                    let (prompt, completion) = stats::scan_usage(&text);
                    if prompt > 0 || completion > 0 {
                        let mut pool = app_for_stream
                            .pool
                            .write()
                            .unwrap_or_else(|e| e.into_inner());
                        pool.usage.add(prompt, completion);
                        pool.usage_dirty = true;
                    }
                }
                Ok::<_, std::io::Error>(bytes)
            }
            Err(err) => Err(std::io::Error::other(err)),
        });
        let mut builder = Response::builder().status(status);
        for (name, value) in response_headers.iter() {
            builder = builder.header(name, value);
        }
        return builder.body(Body::from_stream(stream)).unwrap_or_else(|_| {
            error_json(
                StatusCode::BAD_GATEWAY,
                "proxy_network_error",
                "Поток не открыт.",
            )
        });
    }

    let message = exhausted_message(&settings);
    error_json(
        StatusCode::TOO_MANY_REQUESTS,
        "all_keys_exhausted",
        &message,
    )
}

fn record(app: &SharedApp, key: Option<&ApiKeyEntry>, failure: bool, elapsed: Duration) {
    let millis = elapsed.as_millis() as u64;
    let mut pool = app.pool.write().unwrap_or_else(|e| e.into_inner());
    pool.requests += 1;
    pool.pool_stats().record(failure, millis);
    if let Some(key) = key {
        let id = key.id.clone();
        pool.stats.row(&id).record(failure, millis);
    }
    pool.stats_dirty = true;
    if pool.requests.is_multiple_of(25) {
        pool.save_stats(&app.dir);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wait_text_counts_minutes_and_hours() {
        assert_eq!(wait_text(chrono::Duration::seconds(-5)), "через 1 мин.");
        assert_eq!(wait_text(chrono::Duration::minutes(50)), "через 50 мин.");
        assert_eq!(
            wait_text(chrono::Duration::minutes(90)),
            "через 1 ч. 30 мин."
        );
        assert_eq!(wait_text(chrono::Duration::hours(2)), "через 2 ч.");
        assert_eq!(wait_text(chrono::Duration::days(3)), "через 3 дн.");
    }

    #[test]
    fn exhausted_message_says_minutes_for_a_short_pause() {
        let mut settings = AppSettings::default();
        let mut entry = ApiKeyEntry {
            enabled: true,
            ..Default::default()
        };
        entry.exhausted_until_utc =
            Some((chrono::Utc::now() + chrono::Duration::minutes(40)).to_rfc3339());
        settings.keys.push(entry);
        let message = exhausted_message(&settings);
        assert!(message.contains("мин."), "{message}");
        assert!(!message.contains("дн."), "{message}");
    }
}
