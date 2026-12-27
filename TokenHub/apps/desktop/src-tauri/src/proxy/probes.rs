//! Reachability checks: relay health, models list, direct upstream and per-key probes.

use crate::settings::{ApiKeyEntry, AppSettings};
use crate::SharedApp;
use chrono::{DateTime, Duration as ChronoDuration, NaiveDate, NaiveTime, Utc};
use futures_util::stream::{self, StreamExt};
use pool::Fault;
use serde::Serialize;
use serde_json::json;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::Emitter;

use super::pool;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckResult {
    pub name: String,
    pub status: String,
    pub detail: String,
    pub ms: u64,
}

pub const CHECK_PROGRESS_EVENT: &str = "key-check-progress";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckProgress {
    pub done: usize,
    pub total: usize,
    pub name: String,
    pub status: String,
    pub detail: String,
}

const PROBE_TIMEOUT: Duration = Duration::from_secs(40);
const QUOTA_TIMEOUT: Duration = Duration::from_secs(30);
const RELAY_TIMEOUT: Duration = Duration::from_secs(12);
const CHECK_CACHE_TTL: Duration = Duration::from_secs(180);
const CHECK_CONCURRENCY: usize = 4;

fn describe(status: u16, body: &str) -> Option<String> {
    match status {
        404 => Some("Адрес устарел — нажмите «Обновить»".into()),
        s if s >= 500 => Some("Сервер временно недоступен".into()),
        401 | 403 => Some("Сервер отклонил запрос".into()),
        _ => {
            let trimmed: String = body.chars().take(160).collect();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed)
            }
        }
    }
}

async fn send(
    app: &SharedApp,
    url: &str,
    api_key: &str,
    timeout: Duration,
    require_ok: bool,
) -> (bool, u16, String, u64) {
    let started = Instant::now();
    let mut request = app.http.get(url).timeout(timeout);
    if !api_key.is_empty() {
        request = request.header("authorization", format!("Bearer {api_key}"));
    }
    match request.send().await {
        Ok(response) => {
            let status = response.status().as_u16();
            let body = response.text().await.unwrap_or_default();
            let ok = if require_ok {
                status == 200
            } else {
                status == 200 || status == 401
            };
            let detail = describe(status, &body).unwrap_or_else(|| format!("HTTP {status}"));
            (ok, status, detail, started.elapsed().as_millis() as u64)
        }
        Err(_) => (
            false,
            0,
            "Не удалось подключиться к серверу. Проверьте интернет и попробуйте позже.".into(),
            started.elapsed().as_millis() as u64,
        ),
    }
}

pub async fn relay_health(app: &SharedApp) -> CheckResult {
    let settings = app
        .settings
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    let configured = settings.proxy_base.trim().trim_end_matches('/').to_string();
    if configured.is_empty() || settings.proxy_secret.trim().is_empty() {
        return CheckResult {
            name: "Подключение".into(),
            status: "warn".into(),
            detail: "Маршрут не настроен".into(),
            ms: 0,
        };
    }
    let url = format!("{configured}/{}/health", settings.proxy_secret);
    let (ok, _, detail, ms) = send(app, &url, "", RELAY_TIMEOUT, false).await;
    if ok {
        return CheckResult {
            name: "Подключение".into(),
            status: "ok".into(),
            detail: format!("Релей отвечает нормально · {ms} мс"),
            ms,
        };
    }
    let alt = format!("{}/{}", super::RELAY_ALT, settings.proxy_secret);
    let (alt_ok, _, _, _) = send(app, &alt, "", RELAY_TIMEOUT, false).await;
    if alt_ok {
        return CheckResult {
            name: "Подключение".into(),
            status: "warn".into(),
            detail: "Работает через резервный релей".into(),
            ms,
        };
    }
    CheckResult {
        name: "Подключение".into(),
        status: "error".into(),
        detail,
        ms,
    }
}

pub async fn models_via_relay(app: &SharedApp) -> CheckResult {
    let settings = app
        .settings
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    let relay = app
        .pool
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .relay_base
        .clone()
        .or_else(|| {
            let base = settings.proxy_base.trim().trim_end_matches('/');
            if base.is_empty() {
                None
            } else {
                Some(base.to_string())
            }
        });
    let url = match relay {
        Some(base) => format!("{base}/{}/v1/models", settings.proxy_secret),
        None => format!("{}/v1/models", settings.upstream.trim_end_matches('/')),
    };
    // The relay only answers with a real key; without one it is a false alarm.
    let api_key = settings
        .keys
        .iter()
        .find(|key| pool::available(key) && !key.key.is_empty())
        .map(|key| key.key.clone())
        .unwrap_or_default();
    let (ok, _, detail, ms) = send(app, &url, &api_key, PROBE_TIMEOUT, true).await;
    CheckResult {
        name: "Модели".into(),
        status: if ok { "ok".into() } else { "error".into() },
        detail: if ok {
            format!("Список моделей получен · {ms} мс")
        } else {
            detail
        },
        ms,
    }
}

pub async fn pool_models(app: &SharedApp) -> CheckResult {
    let port = app.pool.read().unwrap_or_else(|e| e.into_inner()).port;
    let url = format!("http://127.0.0.1:{port}/v1/models");
    let (ok, _, detail, ms) = send(app, &url, "", PROBE_TIMEOUT, true).await;
    CheckResult {
        name: "Локальный прокси".into(),
        status: if ok { "ok".into() } else { "error".into() },
        detail: if ok {
            format!("Отдаёт модели · {ms} мс")
        } else {
            detail
        },
        ms,
    }
}

pub async fn direct_upstream(app: &SharedApp) -> CheckResult {
    let settings = app
        .settings
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    // A direct route may be unavailable: the relay exists as a fallback.
    let relay_ready = app
        .pool
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .relay_base
        .is_some()
        || !settings.proxy_base.trim().is_empty();
    let url = format!("{}/v1/models", settings.upstream.trim_end_matches('/'));
    let (_, status, detail, ms) = send(app, &url, "", PROBE_TIMEOUT, false).await;
    let ok = status == 200 || status == 401;
    let status_word = if ok || relay_ready { "warn" } else { "error" };
    let detail = if ok || !relay_ready {
        detail
    } else {
        format!("{detail} — работаем через релей")
    };
    CheckResult {
        name: "Напрямую".into(),
        status: status_word.into(),
        detail,
        ms,
    }
}

/* ------------------------------ per-key probes ------------------------------ */

struct Reply {
    status: u16,
    body: String,
    retry_after: Option<String>,
    rate_reset: Option<String>,
}

fn header_of(headers: &reqwest::header::HeaderMap, name: &str) -> Option<String> {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
        .map(str::to_string)
}

async fn request(
    app: &SharedApp,
    method: reqwest::Method,
    url: &str,
    api_key: &str,
    body: Option<&serde_json::Value>,
    timeout: Duration,
) -> Option<Reply> {
    let mut builder = app.http.request(method, url).timeout(timeout);
    if !api_key.is_empty() {
        builder = builder.header("authorization", format!("Bearer {api_key}"));
    }
    if let Some(payload) = body {
        builder = builder
            .header("content-type", "application/json")
            .json(payload);
    }
    let response = builder.send().await.ok()?;
    let status = response.status().as_u16();
    let headers = response.headers().clone();
    let retry_after = header_of(&headers, "retry-after");
    let rate_reset = header_of(&headers, "x-ratelimit-reset")
        .or_else(|| header_of(&headers, "x-ratelimit-reset-requests"));
    let body = response.text().await.unwrap_or_default();
    Some(Reply {
        status,
        body,
        retry_after,
        rate_reset,
    })
}

/// Base URL for a provider path (`/v1/models`, `/v1/chat/completions`), via the relay
/// when it is configured, otherwise directly upstream.
fn endpoint(settings: &AppSettings, provider: &str, path: &str) -> String {
    let base = settings.proxy_base.trim().trim_end_matches('/');
    let secret = settings.proxy_secret.trim();
    let relay = !base.is_empty() && !secret.is_empty();
    match (provider, relay) {
        ("nvidia", true) => format!("{base}/{secret}/nvidia{path}"),
        ("nvidia", false) => format!("https://integrate.api.nvidia.com{path}"),
        (_, true) => format!("{base}/{secret}{path}"),
        (_, false) => format!("{}{path}", settings.upstream.trim_end_matches('/')),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum QuotaVerdict {
    Works,
    Invalid,
    Exhausted,
    ModelBlocked,
    Unchecked,
}

fn looks_model_blocked(status: u16, body: &str) -> bool {
    if status != 400 && status != 404 {
        return false;
    }
    let lower = body.to_lowercase();
    lower.contains("model")
        || lower.contains("not found")
        || lower.contains("does not exist")
        || lower.contains("not supported")
}

/// Turns a quota-probe response into a key verdict. Network errors and 5xx are
/// `Unchecked`: they say nothing about the key and must not change its state.
pub fn quota_verdict(status: u16, body: &str) -> QuotaVerdict {
    if status == 0 || status >= 500 {
        return QuotaVerdict::Unchecked;
    }
    if status == 200 {
        return QuotaVerdict::Works;
    }
    match pool::classify(status, body) {
        Fault::Invalid => QuotaVerdict::Invalid,
        Fault::Exhausted => QuotaVerdict::Exhausted,
        Fault::ModelBlocked => QuotaVerdict::ModelBlocked,
        Fault::None => {
            if looks_model_blocked(status, body) {
                QuotaVerdict::ModelBlocked
            } else {
                QuotaVerdict::Unchecked
            }
        }
    }
}

fn parse_reset_value(raw: &str, now: DateTime<Utc>) -> Option<DateTime<Utc>> {
    let raw = raw.trim();
    if raw.is_empty() {
        return None;
    }
    if let Ok(number) = raw.parse::<i64>() {
        if number > 1_000_000_000 {
            return DateTime::from_timestamp(number, 0);
        }
        if number > 0 {
            return Some(now + ChronoDuration::seconds(number));
        }
        return None;
    }
    if let Ok(date) = DateTime::parse_from_rfc3339(raw) {
        return Some(date.with_timezone(&Utc));
    }
    if let Ok(date) = DateTime::parse_from_rfc2822(raw) {
        return Some(date.with_timezone(&Utc));
    }
    None
}

fn month_number(token: &str) -> Option<u32> {
    let token = token
        .trim_matches(|c: char| !c.is_ascii_alphabetic())
        .to_ascii_lowercase();
    match token.as_str() {
        "jan" | "january" => Some(1),
        "feb" | "february" => Some(2),
        "mar" | "march" => Some(3),
        "apr" | "april" => Some(4),
        "may" => Some(5),
        "jun" | "june" => Some(6),
        "jul" | "july" => Some(7),
        "aug" | "august" => Some(8),
        "sep" | "sept" | "september" => Some(9),
        "oct" | "october" => Some(10),
        "nov" | "november" => Some(11),
        "dec" | "december" => Some(12),
        _ => None,
    }
}

fn parse_digits(token: &str) -> Option<i64> {
    let digits: String = token
        .trim_matches(|c: char| !c.is_ascii_digit())
        .chars()
        .collect();
    if digits.is_empty() {
        None
    } else {
        digits.parse::<i64>().ok()
    }
}

fn parse_clock(token: &str) -> Option<(u32, u32)> {
    let token = token.trim_matches(|c: char| !c.is_ascii_digit() && c != ':');
    let (hours, minutes) = token.split_once(':')?;
    if minutes.contains(':') {
        return None;
    }
    let hours = hours.parse::<u32>().ok()?;
    let minutes = minutes.parse::<u32>().ok()?;
    if hours < 24 && minutes < 60 {
        Some((hours, minutes))
    } else {
        None
    }
}

fn parse_year(token: &str) -> Option<i64> {
    parse_digits(token).filter(|year| (2000..=2100).contains(year))
}

/// Token Harbor states the real reset in the error message, e.g.
/// "Your next rolling 7-day period starts on 2 Jan 2027 at 22:31 UTC."
/// Parse that moment so it wins over the generic `Retry-After` header.
fn reset_from_text(message: &str) -> Option<DateTime<Utc>> {
    let tokens: Vec<&str> = message.split_whitespace().collect();
    for (index, token) in tokens.iter().enumerate() {
        let Some(month) = month_number(token) else {
            continue;
        };
        // "2 Jan 2027" or "Jan 2, 2027"
        let (day, after_day) = if let Some(day) = index
            .checked_sub(1)
            .and_then(|i| tokens.get(i))
            .and_then(|value| parse_digits(value))
            .filter(|day| (1..=31).contains(day))
        {
            (day, index + 1)
        } else if let Some(day) = tokens
            .get(index + 1)
            .and_then(|value| parse_digits(value))
            .filter(|day| (1..=31).contains(day))
        {
            (day, index + 2)
        } else {
            continue;
        };
        let Some((year_index, year)) = tokens
            .iter()
            .enumerate()
            .skip(after_day)
            .take(3)
            .find_map(|(i, value)| parse_year(value).map(|year| (i, year)))
        else {
            continue;
        };
        let Some((clock_index, (hour, minute))) = tokens
            .iter()
            .enumerate()
            .skip(year_index + 1)
            .take(4)
            .find_map(|(i, value)| parse_clock(value).map(|clock| (i, clock)))
        else {
            continue;
        };
        if let Some(zone) = tokens.get(clock_index + 1) {
            let zone = zone.trim_matches(|c: char| !c.is_ascii_alphabetic());
            if !zone.is_empty()
                && !zone.eq_ignore_ascii_case("utc")
                && !zone.eq_ignore_ascii_case("gmt")
            {
                continue;
            }
        }
        let date = NaiveDate::from_ymd_opt(year as i32, month, day as u32)?;
        let time = NaiveTime::from_hms_opt(hour, minute, 0)?;
        return Some(DateTime::from_naive_utc_and_offset(
            date.and_time(time),
            Utc,
        ));
    }
    None
}

fn reset_from_message(body: &str) -> Option<DateTime<Utc>> {
    let value = serde_json::from_str::<serde_json::Value>(body).ok()?;
    let message = value["error"]["message"]
        .as_str()
        .or_else(|| value["message"].as_str())?;
    reset_from_text(message)
}

/// Exact reset moment from the response when the server provides one.
pub fn reset_from_parts(
    retry_after: Option<&str>,
    rate_reset: Option<&str>,
    body: &str,
    now: DateTime<Utc>,
) -> Option<DateTime<Utc>> {
    let future = |value: Option<DateTime<Utc>>| value.filter(|moment| *moment > now);
    if let Some(moment) = future(reset_from_message(body)) {
        return Some(moment);
    }
    if let Some(moment) = future(retry_after.and_then(|value| parse_reset_value(value, now))) {
        return Some(moment);
    }
    if let Some(moment) = future(rate_reset.and_then(|value| parse_reset_value(value, now))) {
        return Some(moment);
    }
    let Ok(value) = serde_json::from_str::<serde_json::Value>(body) else {
        return None;
    };
    for pointer in [
        "/reset_at",
        "/error/reset_at",
        "/resets_at",
        "/error/resets_at",
        "/resetAt",
        "/error/resetAt",
    ] {
        let Some(raw) = value.pointer(pointer) else {
            continue;
        };
        let text = raw
            .as_str()
            .map(str::to_string)
            .or_else(|| raw.as_i64().map(|n| n.to_string()));
        if let Some(moment) = future(text.and_then(|value| parse_reset_value(&value, now))) {
            return Some(moment);
        }
    }
    None
}

fn parse_panel_models(raw: &str) -> Vec<String> {
    let raw = raw.trim();
    if raw.is_empty() {
        return Vec::new();
    }
    if let Ok(serde_json::Value::Array(items)) = serde_json::from_str::<serde_json::Value>(raw) {
        return items
            .into_iter()
            .filter_map(|value| value.as_str().map(str::to_string))
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty())
            .collect();
    }
    raw.split([',', ';', '\n', '\r', ' ', '\t'])
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .collect()
}

fn quota_models(entry: &ApiKeyEntry, provider: &str, free_only: bool) -> Vec<String> {
    let mut models = parse_panel_models(&entry.panel_models);
    if provider == "tokenharbor" {
        if free_only {
            models.retain(|model| model.to_lowercase().ends_with(":free"));
        }
        for model in super::MODELS {
            if !models
                .iter()
                .any(|existing| existing.eq_ignore_ascii_case(model))
            {
                models.push(model.to_string());
            }
        }
    }
    if models.is_empty() {
        if provider == "nvidia" {
            models.push("meta/llama-3.1-8b-instruct".to_string());
        } else {
            models.push(super::MODELS[0].to_string());
        }
    }
    // Models already known to be blocked go last so a working model is tried first.
    let blocked = &entry.blocked_models;
    models.sort_by_key(|model| {
        blocked
            .iter()
            .any(|known| known.eq_ignore_ascii_case(model))
    });
    models
}

struct QuotaProbe {
    verdict: QuotaVerdict,
    status: u16,
    body: String,
    model: String,
    blocked: Vec<String>,
    reset: Option<DateTime<Utc>>,
}

async fn probe_quota(app: &SharedApp, settings: &AppSettings, entry: &ApiKeyEntry) -> QuotaProbe {
    let provider = AppSettings::normalize_provider(&entry.provider, &entry.key);
    let models = quota_models(entry, &provider, settings.free_only);
    let url = endpoint(settings, &provider, "/v1/chat/completions");
    let mut blocked: Vec<String> = Vec::new();
    let mut last = QuotaProbe {
        verdict: QuotaVerdict::Unchecked,
        status: 0,
        body: String::new(),
        model: String::new(),
        blocked: Vec::new(),
        reset: None,
    };
    for (index, model) in models.iter().enumerate() {
        let payload = json!({
            "model": model,
            "messages": [{"role": "user", "content": "ping"}],
            "max_tokens": 1,
            "stream": false
        });
        let Some(reply) = request(
            app,
            reqwest::Method::POST,
            &url,
            &entry.key,
            Some(&payload),
            QUOTA_TIMEOUT,
        )
        .await
        else {
            return QuotaProbe {
                verdict: QuotaVerdict::Unchecked,
                status: 0,
                body: String::new(),
                model: model.clone(),
                blocked,
                reset: None,
            };
        };
        let verdict = quota_verdict(reply.status, &reply.body);
        if verdict == QuotaVerdict::ModelBlocked {
            blocked.push(model.clone());
            let is_last = index + 1 == models.len();
            last = QuotaProbe {
                verdict,
                status: reply.status,
                body: reply.body,
                model: model.clone(),
                blocked: blocked.clone(),
                reset: None,
            };
            if !is_last {
                continue;
            }
            return last;
        }
        let reset = if verdict == QuotaVerdict::Exhausted {
            reset_from_parts(
                reply.retry_after.as_deref(),
                reply.rate_reset.as_deref(),
                &reply.body,
                Utc::now(),
            )
        } else {
            None
        };
        return QuotaProbe {
            verdict,
            status: reply.status,
            body: reply.body,
            model: model.clone(),
            blocked,
            reset,
        };
    }
    last
}

fn mark_models_valid(settings: &mut AppSettings, id: &str) {
    if let Some(target) = settings.keys.iter_mut().find(|k| k.id == id) {
        target.invalid = false;
        // `/v1/models` proves the key is accepted, not that its quota is available:
        // exhausted_until_utc and limit_reset_at_utc must stay untouched.
        target.last_check_utc = Some(Utc::now().to_rfc3339());
        target.last_status = "ключ действителен · лимит не проверен".into();
    }
}

fn check_failure_text(status: u16, body: &str) -> String {
    let reason = pool::short_reason(body);
    if reason.is_empty() {
        format!("проверка не удалась · HTTP {status}")
    } else {
        format!("проверка не удалась · {reason}")
    }
}

/// Quick authorization check via `/v1/models`. It never clears a limit pause.
pub async fn check_key(app: &SharedApp, id: &str) -> Result<String, String> {
    let settings = app
        .settings
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    let entry = settings.pool_key(id).cloned().ok_or("Ключ не найден")?;
    let provider = AppSettings::normalize_provider(&entry.provider, &entry.key);
    let url = endpoint(&settings, &provider, "/v1/models");
    let reply = request(
        app,
        reqwest::Method::GET,
        &url,
        &entry.key,
        None,
        PROBE_TIMEOUT,
    )
    .await;
    let mut guard = app.settings.write().unwrap_or_else(|e| e.into_inner());
    if guard.pool_key(id).is_none() {
        return Err("Ключ не найден".into());
    }
    let status_text = match reply {
        None => {
            if let Some(target) = guard.keys.iter_mut().find(|k| k.id == id) {
                target.last_status = "ошибка сети".into();
            }
            "ошибка сети".to_string()
        }
        Some(reply) if reply.status == 200 => {
            mark_models_valid(&mut guard, id);
            "ключ действителен · лимит не проверен".to_string()
        }
        Some(reply) => {
            let fault = pool::classify(reply.status, &reply.body);
            let fault = if fault == Fault::ModelBlocked {
                Fault::Exhausted
            } else {
                fault
            };
            if fault != Fault::None {
                pool::mark_key(&mut guard, id, fault, "", reply.status, &reply.body);
            } else if let Some(target) = guard.keys.iter_mut().find(|k| k.id == id) {
                target.last_check_utc = Some(Utc::now().to_rfc3339());
                target.last_status = check_failure_text(reply.status, &reply.body);
            }
            guard
                .pool_key(id)
                .map(|k| k.last_status.clone())
                .unwrap_or_default()
        }
    };
    let snapshot = guard.clone();
    drop(guard);
    let _ = app.save_settings(&snapshot);
    Ok(status_text)
}

fn apply_quota(settings: &mut AppSettings, id: &str, outcome: &QuotaProbe) -> (String, String) {
    match outcome.verdict {
        QuotaVerdict::Works => {
            pool::mark_healthy(settings, id);
            if let Some(entry) = settings.keys.iter_mut().find(|k| k.id == id) {
                for model in &outcome.blocked {
                    if !entry
                        .blocked_models
                        .iter()
                        .any(|m| m.eq_ignore_ascii_case(model))
                    {
                        entry.blocked_models.push(model.clone());
                    }
                }
                entry.last_check_utc = Some(Utc::now().to_rfc3339());
                entry.last_status = "работает · лимит в норме".into();
                return ("ok".into(), entry.last_status.clone());
            }
            ("ok".into(), "работает · лимит в норме".into())
        }
        QuotaVerdict::Invalid => {
            pool::mark_key(
                settings,
                id,
                Fault::Invalid,
                &outcome.model,
                outcome.status,
                &outcome.body,
            );
            let text = settings
                .pool_key(id)
                .map(|k| k.last_status.clone())
                .unwrap_or_else(|| "недействителен".into());
            ("error".into(), text)
        }
        QuotaVerdict::Exhausted => {
            pool::mark_key_at(
                settings,
                id,
                Fault::Exhausted,
                &outcome.model,
                outcome.status,
                &outcome.body,
                outcome.reset,
            );
            let text = settings
                .pool_key(id)
                .map(|k| k.last_status.clone())
                .unwrap_or_default();
            ("error".into(), text)
        }
        QuotaVerdict::ModelBlocked => {
            if let Some(entry) = settings.keys.iter_mut().find(|k| k.id == id) {
                for model in &outcome.blocked {
                    if !entry
                        .blocked_models
                        .iter()
                        .any(|m| m.eq_ignore_ascii_case(model))
                    {
                        entry.blocked_models.push(model.clone());
                    }
                }
                let reason = pool::short_reason(&outcome.body);
                let list = if outcome.blocked.is_empty() {
                    outcome.model.clone()
                } else {
                    outcome.blocked.join(", ")
                };
                entry.last_status = if reason.is_empty() {
                    format!("модели недоступны: {list}")
                } else {
                    format!("модели недоступны: {list} · {reason}")
                };
                entry.last_check_utc = Some(Utc::now().to_rfc3339());
                return ("error".into(), entry.last_status.clone());
            }
            ("error".into(), "модели недоступны".into())
        }
        QuotaVerdict::Unchecked => {
            let detail = if outcome.status == 0 {
                "не проверено: сеть недоступна — состояние не изменено".to_string()
            } else {
                let base = format!("не проверено: HTTP {}", outcome.status);
                let reason = pool::short_reason(&outcome.body);
                if reason.is_empty() {
                    base
                } else {
                    format!("{base} · {reason}")
                }
            };
            ("warn".into(), detail)
        }
    }
}

struct CachedCheck {
    at: Instant,
    status: String,
    detail: String,
}

static CHECK_CACHE: OnceLock<Mutex<HashMap<String, CachedCheck>>> = OnceLock::new();

fn cache_key(entry: &ApiKeyEntry) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(entry.key.as_bytes());
    let hash: String = digest
        .iter()
        .take(8)
        .map(|byte| format!("{byte:02x}"))
        .collect();
    format!("{}:{hash}", entry.id)
}

fn cache_get(entry: &ApiKeyEntry) -> Option<(String, String)> {
    let cache = CHECK_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    let guard = cache.lock().unwrap_or_else(|e| e.into_inner());
    let item = guard.get(&cache_key(entry))?;
    if item.at.elapsed() <= CHECK_CACHE_TTL {
        Some((item.status.clone(), item.detail.clone()))
    } else {
        None
    }
}

fn cache_put(entry: &ApiKeyEntry, status: &str, detail: &str) {
    if status == "warn" {
        return;
    }
    let cache = CHECK_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    let mut guard = cache.lock().unwrap_or_else(|e| e.into_inner());
    if guard.len() > 256 {
        guard.clear();
    }
    guard.insert(
        cache_key(entry),
        CachedCheck {
            at: Instant::now(),
            status: status.to_string(),
            detail: detail.to_string(),
        },
    );
}

/// Real quota check: one minimal generation request per key (spends a single token).
pub async fn check_key_quota(app: &SharedApp, id: &str) -> Result<String, String> {
    let settings = app
        .settings
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    let entry = settings.pool_key(id).cloned().ok_or("Ключ не найден")?;
    let outcome = probe_quota(app, &settings, &entry).await;
    let mut guard = app.settings.write().unwrap_or_else(|e| e.into_inner());
    let (status, detail) = apply_quota(&mut guard, id, &outcome);
    let snapshot = guard.clone();
    drop(guard);
    cache_put(&entry, &status, &detail);
    let _ = app.save_settings(&snapshot);
    Ok(detail)
}

pub async fn check_all(app: &SharedApp) -> Result<Vec<CheckResult>, String> {
    check_all_with_progress(app, None).await
}

/// Checks every key in parallel (up to four at once), emits progress events and reuses
/// recent verdicts for a few minutes so pressing the button twice does not spend tokens again.
pub async fn check_all_with_progress(
    app: &SharedApp,
    handle: Option<&tauri::AppHandle>,
) -> Result<Vec<CheckResult>, String> {
    let settings = app
        .settings
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    let entries = settings.keys.clone();
    let total = entries.len();
    let app_for = app.clone();
    let settings_for = settings.clone();
    let mut stream = stream::iter(entries.into_iter().enumerate())
        .map(move |(index, entry)| {
            let app = app_for.clone();
            let settings_snapshot = settings_for.clone();
            async move {
                let started = Instant::now();
                let (status, detail) = match cache_get(&entry) {
                    Some((status, detail)) => (status, detail),
                    None => {
                        let outcome = probe_quota(&app, &settings_snapshot, &entry).await;
                        let (status, detail) = {
                            let mut guard = app.settings.write().unwrap_or_else(|e| e.into_inner());
                            apply_quota(&mut guard, &entry.id, &outcome)
                        };
                        cache_put(&entry, &status, &detail);
                        (status, detail)
                    }
                };
                let result = CheckResult {
                    name: entry.label.clone(),
                    status,
                    detail,
                    ms: started.elapsed().as_millis() as u64,
                };
                (index, result)
            }
        })
        .buffer_unordered(CHECK_CONCURRENCY);

    let mut ordered: Vec<Option<CheckResult>> = vec![None; total];
    let mut done = 0usize;
    while let Some((index, result)) = stream.next().await {
        done += 1;
        if let Some(slot) = ordered.get_mut(index) {
            *slot = Some(result.clone());
        }
        if let Some(handle) = handle {
            let _ = handle.emit(
                CHECK_PROGRESS_EVENT,
                &CheckProgress {
                    done,
                    total,
                    name: result.name.clone(),
                    status: result.status.clone(),
                    detail: result.detail.clone(),
                },
            );
        }
    }
    let snapshot = app
        .settings
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    let _ = app.save_settings(&snapshot);
    Ok(ordered.into_iter().flatten().collect())
}

/// Round-trip time to the endpoints that matter, measured as an HTTP request (ICMP ping is
/// filtered by most hosting). Outlook: any answer counts, even 401 — we measure the network.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LatencyResult {
    pub name: String,
    pub ms: u64,
    pub ok: bool,
}

async fn measure(app: &SharedApp, name: &str, url: &str) -> LatencyResult {
    let started = Instant::now();
    let answer = app
        .http
        .get(url)
        .timeout(Duration::from_secs(4))
        .header("user-agent", "TokenHub")
        .send()
        .await;
    LatencyResult {
        name: name.to_string(),
        ms: started.elapsed().as_millis() as u64,
        ok: answer.is_ok(),
    }
}

/// Tries the addresses in order and reports the first one that answered — the configured host
/// may be unavailable (workers.dev), so a single candidate would always look like a failure.
async fn measure_first(app: &SharedApp, name: &str, urls: &[String]) -> LatencyResult {
    let mut last = LatencyResult {
        name: name.to_string(),
        ms: 0,
        ok: false,
    };
    for url in urls {
        let result = measure(app, name, url).await;
        if result.ok {
            return result;
        }
        last = result;
    }
    last
}

pub async fn latency(app: &SharedApp) -> Vec<LatencyResult> {
    let settings = app
        .settings
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    let cached = app
        .pool
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .relay_base
        .clone();
    let configured = settings.proxy_base.trim().trim_end_matches('/').to_string();

    let mut relay_urls: Vec<String> = Vec::new();
    if let Some(base) = cached {
        relay_urls.push(format!("{base}/status"));
    }
    if !configured.is_empty() {
        relay_urls.push(format!("{configured}/status"));
    }
    relay_urls.push(format!("{}/status", super::RELAY_ALT));
    relay_urls.dedup();

    let mut panel_urls: Vec<String> = crate::panel::base_urls(&settings);
    if panel_urls.is_empty() {
        panel_urls.push(crate::panel::DEFAULT_BASE_URL.to_string());
    }

    vec![
        measure_first(app, "Подключение", &relay_urls).await,
        measure_first(app, "Панель", &panel_urls).await,
        measure_first(
            app,
            "Прямой апстрим",
            &[format!(
                "{}/v1/models",
                settings.upstream.trim_end_matches('/')
            )],
        )
        .await,
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Duration as ChronoDuration;

    fn key() -> ApiKeyEntry {
        ApiKeyEntry {
            id: "k1".into(),
            provider: "tokenharbor".into(),
            key: "sk-test".into(),
            label: "Основной".into(),
            enabled: true,
            ..Default::default()
        }
    }

    fn probe(verdict: QuotaVerdict, status: u16, body: &str) -> QuotaProbe {
        QuotaProbe {
            verdict,
            status,
            body: body.to_string(),
            model: "deepseek-v4.1-flash:free".into(),
            blocked: Vec::new(),
            reset: None,
        }
    }

    #[test]
    fn quota_verdict_handles_every_outcome() {
        assert_eq!(quota_verdict(200, "{}"), QuotaVerdict::Works);
        assert_eq!(quota_verdict(401, "{}"), QuotaVerdict::Invalid);
        assert_eq!(
            quota_verdict(402, r#"{"error":{"code":"free_tier_limit_reached"}}"#),
            QuotaVerdict::Exhausted
        );
        assert_eq!(quota_verdict(429, "{}"), QuotaVerdict::Exhausted);
        assert_eq!(
            quota_verdict(403, r#"{"error":{"code":"quota"}}"#),
            QuotaVerdict::Exhausted
        );
        assert_eq!(
            quota_verdict(402, r#"{"error":{"message":"does not cover this model"}}"#),
            QuotaVerdict::ModelBlocked
        );
        assert_eq!(
            quota_verdict(400, r#"{"error":{"message":"model not found"}}"#),
            QuotaVerdict::ModelBlocked
        );
        assert_eq!(
            quota_verdict(404, r#"{"error":{"message":"model does not exist"}}"#),
            QuotaVerdict::ModelBlocked
        );
        assert_eq!(quota_verdict(0, ""), QuotaVerdict::Unchecked);
        assert_eq!(quota_verdict(500, "{}"), QuotaVerdict::Unchecked);
        assert_eq!(
            quota_verdict(403, r#"{"error":{"code":"region_blocked"}}"#),
            QuotaVerdict::Unchecked
        );
    }

    #[test]
    fn reset_uses_headers_and_body() {
        let now = Utc::now();
        let retry = reset_from_parts(Some("120"), None, "", now).unwrap();
        assert!((retry - now).num_seconds() - 120 <= 1);
        let stamp = (now + ChronoDuration::hours(5)).timestamp().to_string();
        let rate = reset_from_parts(None, Some(&stamp), "", now).unwrap();
        assert_eq!(rate.timestamp(), stamp.parse::<i64>().unwrap());
        let at = now + ChronoDuration::hours(2);
        let body = format!(r#"{{"error":{{"reset_at":"{}"}}}}"#, at.to_rfc3339());
        assert_eq!(reset_from_parts(None, None, &body, now), Some(at));
        assert!(reset_from_parts(Some("-5"), None, "", now).is_none());
    }

    #[test]
    fn reset_reads_token_harbor_message_before_retry_after() {
        let now = DateTime::parse_from_rfc3339("2026-12-27T20:59:00Z")
            .unwrap()
            .with_timezone(&Utc);
        let body = r#"{"error":{"message":"You've used this period's free allowance. Your next rolling 7-day period starts on 2 Jan 2027 at 22:31 UTC. Use the paid model 'deepseek-v4.1-flash' to keep going.","type":"free_tier_limit_reached","code":"free_tier_limit_reached"}}"#;
        let reset = reset_from_parts(Some("3600"), None, body, now).unwrap();
        assert_eq!(reset.to_rfc3339(), "2027-01-02T22:31:00+00:00");
        let long =
            r#"{"error":{"message":"Your allowance resets on January 2, 2027 at 22:31 UTC."}}"#;
        assert_eq!(
            reset_from_parts(None, None, long, now)
                .unwrap()
                .to_rfc3339(),
            "2027-01-02T22:31:00+00:00"
        );
    }

    #[test]
    fn models_ok_does_not_clear_exhaustion() {
        let mut settings = AppSettings::default();
        let mut entry = key();
        let until = (Utc::now() + ChronoDuration::days(3)).to_rfc3339();
        entry.exhausted_until_utc = Some(until.clone());
        entry.limit_reset_at_utc = Some(until.clone());
        entry.invalid = true;
        settings.keys.push(entry);
        mark_models_valid(&mut settings, "k1");
        let entry = &settings.keys[0];
        assert_eq!(entry.exhausted_until_utc, Some(until.clone()));
        assert_eq!(entry.limit_reset_at_utc, Some(until));
        assert!(!entry.invalid);
        assert_eq!(entry.last_status, "ключ действителен · лимит не проверен");
    }

    #[test]
    fn apply_quota_updates_state_by_verdict() {
        let mut settings = AppSettings::default();
        settings.keys.push(key());
        let (status, detail) = apply_quota(
            &mut settings,
            "k1",
            &probe(QuotaVerdict::Invalid, 401, "{}"),
        );
        assert_eq!(status, "error");
        assert!(settings.keys[0].invalid);
        assert!(detail.contains("недействителен"));

        let mut settings = AppSettings::default();
        settings.keys.push(key());
        let reset = Utc::now() + ChronoDuration::hours(4);
        let mut outcome = probe(
            QuotaVerdict::Exhausted,
            429,
            r#"{"error":{"code":"free_tier_limit_reached"}}"#,
        );
        outcome.reset = Some(reset);
        let (status, detail) = apply_quota(&mut settings, "k1", &outcome);
        assert_eq!(status, "error");
        assert_eq!(
            settings.keys[0].exhausted_until_utc,
            Some(reset.to_rfc3339())
        );
        assert!(detail.contains("лимит исчерпан до"));

        let mut settings = AppSettings::default();
        let mut entry = key();
        let until = (Utc::now() + ChronoDuration::days(2)).to_rfc3339();
        entry.exhausted_until_utc = Some(until.clone());
        entry.last_status = "лимит исчерпан".into();
        settings.keys.push(entry);
        let (status, _) = apply_quota(
            &mut settings,
            "k1",
            &probe(QuotaVerdict::Unchecked, 500, "{}"),
        );
        assert_eq!(status, "warn");
        assert_eq!(settings.keys[0].exhausted_until_utc, Some(until));
        assert_eq!(settings.keys[0].last_status, "лимит исчерпан");

        let mut settings = AppSettings::default();
        let mut entry = key();
        entry.exhausted_until_utc = Some((Utc::now() + ChronoDuration::days(2)).to_rfc3339());
        settings.keys.push(entry);
        let (status, _) = apply_quota(&mut settings, "k1", &probe(QuotaVerdict::Works, 200, "{}"));
        assert_eq!(status, "ok");
        assert!(settings.keys[0].exhausted_until_utc.is_none());
        assert_eq!(settings.keys[0].last_status, "работает · лимит в норме");
    }

    #[test]
    fn model_blocked_tries_next_model_and_marks_blocked() {
        let mut settings = AppSettings::default();
        settings.keys.push(key());
        let mut outcome = probe(
            QuotaVerdict::ModelBlocked,
            400,
            r#"{"error":{"message":"model not found"}}"#,
        );
        outcome.blocked = vec!["bad-model".into(), "also-bad".into()];
        let (status, detail) = apply_quota(&mut settings, "k1", &outcome);
        assert_eq!(status, "error");
        assert_eq!(
            settings.keys[0].blocked_models,
            vec!["bad-model", "also-bad"]
        );
        assert!(detail.contains("модели недоступны"));
    }

    #[test]
    fn quota_models_prefers_panel_and_free_models() {
        let mut entry = key();
        entry.panel_models = r#"["paid-model", "free-a:free"]"#.into();
        let models = quota_models(&entry, "tokenharbor", true);
        assert_eq!(models[0], "free-a:free");
        assert!(models.iter().any(|m| m == "deepseek-v4.1-flash:free"));
        assert!(!models.iter().any(|m| m == "paid-model"));
    }
}
