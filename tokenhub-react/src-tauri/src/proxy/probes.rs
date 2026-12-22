//! Reachability checks: relay health, models list, direct upstream and per-key probes.

use crate::settings::AppSettings;
use crate::SharedApp;
use pool::Fault;
use serde::Serialize;
use std::time::{Duration, Instant};

use super::pool;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckResult {
    pub name: String,
    pub status: String,
    pub detail: String,
    pub ms: u64,
}

const PROBE_TIMEOUT: Duration = Duration::from_secs(40);
const RELAY_TIMEOUT: Duration = Duration::from_secs(12);

fn describe(status: u16, body: &str) -> Option<String> {
    let lower = body.to_lowercase();
    match status {
        404 => Some("Адрес устарел — нажмите «Обновить»".into()),
        s if s >= 500 => Some("Сервер временно недоступен".into()),
        401 | 403 => {
            if lower.contains("region_blocked") || lower.contains("your region") || lower.contains("region is not available") {
                Some("регион заблокирован (region_blocked)".into())
            } else {
                Some("Сервер отклонил запрос".into())
            }
        }
        _ => {
            let trimmed: String = body.chars().take(160).collect();
            if trimmed.is_empty() { None } else { Some(trimmed) }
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
            let ok = if require_ok { status == 200 } else { status == 200 || status == 401 };
            let detail = describe(status, &body).unwrap_or_else(|| format!("HTTP {status}"));
            (ok, status, detail, started.elapsed().as_millis() as u64)
        }
        Err(_) => (
            false,
            0,
            "Сеть не пропускает адрес. Включите VPN или попробуйте позже.".into(),
            started.elapsed().as_millis() as u64,
        ),
    }
}

pub async fn relay_health(app: &SharedApp) -> CheckResult {
    let settings = app.settings.read().unwrap_or_else(|e| e.into_inner()).clone();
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
        return CheckResult { name: "Подключение".into(), status: "ok".into(), detail: format!("Релей отвечает нормально · {ms} мс"), ms };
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
    CheckResult { name: "Подключение".into(), status: "error".into(), detail, ms }
}

pub async fn models_via_relay(app: &SharedApp) -> CheckResult {
    let settings = app.settings.read().unwrap_or_else(|e| e.into_inner()).clone();
    let relay = app.pool.read().unwrap_or_else(|e| e.into_inner()).relay_base.clone().or_else(|| {
        let base = settings.proxy_base.trim().trim_end_matches('/');
        if base.is_empty() { None } else { Some(base.to_string()) }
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
        detail: if ok { format!("Список моделей получен · {ms} мс") } else { detail },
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
        detail: if ok { format!("Отдаёт модели · {ms} мс") } else { detail },
        ms,
    }
}

pub async fn direct_upstream(app: &SharedApp) -> CheckResult {
    let settings = app.settings.read().unwrap_or_else(|e| e.into_inner()).clone();
    // A blocked direct route is the normal case: the relay exists to bypass it.
    let relay_ready = app.pool.read().unwrap_or_else(|e| e.into_inner()).relay_base.is_some()
        || !settings.proxy_base.trim().is_empty();
    let url = format!("{}/v1/models", settings.upstream.trim_end_matches('/'));
    let (_, status, detail, ms) = send(app, &url, "", PROBE_TIMEOUT, false).await;
    let ok = status == 200 || status == 401;
    let status_word = if ok {
        "warn"
    } else if relay_ready {
        "warn"
    } else {
        "error"
    };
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

/// Checks one key against the upstream and stores the verdict in settings.
pub async fn check_key(app: &SharedApp, id: &str) -> Result<String, String> {
    let settings = app.settings.read().unwrap_or_else(|e| e.into_inner()).clone();
    let entry = settings.pool_key(id).cloned().ok_or("Ключ не найден")?;
    let provider = AppSettings::normalize_provider(&entry.provider, &entry.key);
    let (url, direct) = if provider == "nvidia" {
        let base = settings.proxy_base.trim().trim_end_matches('/');
        if base.is_empty() || settings.proxy_secret.trim().is_empty() {
            ("https://integrate.api.nvidia.com/v1/models".to_string(), true)
        } else {
            (format!("{base}/{}/nvidia/v1/models", settings.proxy_secret), false)
        }
    } else {
        let base = settings.proxy_base.trim().trim_end_matches('/');
        if base.is_empty() || settings.proxy_secret.trim().is_empty() {
            (format!("{}/v1/models", settings.upstream.trim_end_matches('/')), true)
        } else {
            (format!("{base}/{}/v1/models", settings.proxy_secret), false)
        }
    };
    let _ = direct;
    let (ok, status, _detail, _) = send(app, &url, &entry.key, PROBE_TIMEOUT, true).await;
    let mut guard = app.settings.write().unwrap_or_else(|e| e.into_inner());
    let (status_text, fault_kind) = if ok {
        pool::mark_healthy(&mut guard, id);
        let Some(target) = guard.keys.iter_mut().find(|k| k.id == id) else {
            return Err("Ключ не найден".into());
        };
        target.last_check_utc = Some(chrono::Utc::now().to_rfc3339());
        target.last_status = "ключ принят".to_string();
        ("ключ принят".to_string(), None)
    } else {
        let Some(target) = guard.keys.iter_mut().find(|k| k.id == id) else {
            return Err("Ключ не найден".into());
        };
        let status_text = match status {
            401 => {
                target.invalid = true;
                "недействителен".to_string()
            }
            402 | 429 => {
                // Free limits refill weekly: keep the window that is already ticking and
                // start a fresh week only when the key was not marked yet.
                let until = pool::exhaustion_until(target);
                target.exhausted_until_utc = Some(until.to_rfc3339());
                "лимит исчерпан, обновится раз в неделю".to_string()
            }
            0 => "ошибка сети".to_string(),
            other => format!("HTTP {other}"),
        };
        let fault_kind = if target.invalid {
            Some(Fault::Invalid)
        } else if target.exhausted_until_utc.is_some() {
            Some(Fault::Exhausted)
        } else {
            None
        };
        if fault_kind.is_none() {
            target.last_check_utc = Some(chrono::Utc::now().to_rfc3339());
        }
        target.last_status = status_text.clone();
        (status_text, fault_kind)
    };
    let _ = fault_kind;
    let snapshot = guard.clone();
    drop(guard);
    let _ = app.save_settings(&snapshot);
    Ok(status_text)
}

/// Round-trip time to the endpoints that matter, measured as an HTTP request (ICMP ping is
/// blocked by most hosting). Outlook: any answer counts, even 401 — we measure the network.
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
/// is often blocked (workers.dev), so a single candidate would always look like a failure.
async fn measure_first(app: &SharedApp, name: &str, urls: &[String]) -> LatencyResult {
    let mut last = LatencyResult { name: name.to_string(), ms: 0, ok: false };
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
    let settings = app.settings.read().unwrap_or_else(|e| e.into_inner()).clone();
    let cached = app.pool.read().unwrap_or_else(|e| e.into_inner()).relay_base.clone();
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
            &[format!("{}/v1/models", settings.upstream.trim_end_matches('/'))],
        )
        .await,
    ]
}

pub async fn check_all(app: &SharedApp) -> Result<Vec<CheckResult>, String> {    let ids: Vec<String> = app.settings.read().unwrap_or_else(|e| e.into_inner()).keys.iter().map(|k| k.id.clone()).collect();
    let mut results = Vec::new();
    for id in ids {
        let label = app
            .settings
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .pool_key(&id)
            .map(|k| k.label.clone())
            .unwrap_or_default();
        let started = Instant::now();
        let status = check_key(app, &id).await.unwrap_or_else(|e| e);
        results.push(CheckResult {
            name: label,
            status: if status.starts_with("ключ принят") { "ok".into() } else { "error".into() },
            detail: status,
            ms: started.elapsed().as_millis() as u64,
        });
    }
    Ok(results)
}
