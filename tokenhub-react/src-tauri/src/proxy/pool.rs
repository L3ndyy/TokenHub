//! Key-pool policy: candidate ranking, failure classification, cooldowns.

use crate::settings::{ApiKeyEntry, AppSettings};
use chrono::{DateTime, Duration, Utc};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Fault {
    None,
    Invalid,
    ModelBlocked,
    Exhausted,
}

pub fn parse_utc(value: &Option<String>) -> Option<DateTime<Utc>> {
    let raw = value.as_ref()?;
    DateTime::parse_from_rfc3339(raw).ok().map(|d| d.with_timezone(&Utc))
}

pub fn available(entry: &ApiKeyEntry) -> bool {
    entry.enabled
        && !entry.invalid
        && parse_utc(&entry.exhausted_until_utc).map(|t| t <= Utc::now()).unwrap_or(true)
}

pub fn allows(entry: &ApiKeyEntry, model: &str) -> bool {
    if model.is_empty() {
        return true;
    }
    !entry.blocked_models.iter().any(|m| m.eq_ignore_ascii_case(model))
}

/// Which fault a failed upstream response means for the key that produced it.
pub fn classify(status: u16, body: &str) -> Fault {
    let lower = body.to_lowercase();
    if lower.contains("region_blocked") || lower.contains("sanction") {
        return Fault::None;
    }
    if status == 401 || lower.contains("invalid_api_key") || lower.contains("revoked") {
        return Fault::Invalid;
    }
    if status == 402
        && (lower.contains("cover this model")
            || lower.contains("not available for this model")
            || lower.contains("model is not available")
            || (lower.contains("balance_zero") && lower.contains("model")))
    {
        return Fault::ModelBlocked;
    }
    if status == 402 || status == 429 {
        return Fault::Exhausted;
    }
    if status == 403
        && (lower.contains("invalid_api_key")
            || lower.contains("quota")
            || lower.contains("credit")
            || lower.contains("balance"))
    {
        return Fault::Exhausted;
    }
    Fault::None
}

/// Cooldown for an exhausted key: honour `Retry-After` when it is usable.
pub fn cooldown(retry_after: Option<&str>, minutes: i32) -> Duration {
    let fallback = minutes.clamp(1, 1440);
    if let Some(raw) = retry_after {
        let raw = raw.trim();
        if let Ok(seconds) = raw.parse::<i64>() {
            if seconds > 0 {
                return Duration::seconds(seconds.clamp(5, 86400));
            }
        }
        if let Ok(moment) = DateTime::parse_from_rfc3339(raw) {
            let span = moment.with_timezone(&Utc) - Utc::now();
            if span > Duration::zero() {
                return span.min(Duration::hours(24));
            }
        }
    }
    Duration::minutes(fallback as i64)
}

/// Token Harbor refills free limits once a week, so a key that hit its quota is unusable
/// until the reset. Counting down from the moment it ran out is the honest approximation,
/// and it must not be extended by later checks of the same key.
pub const WEEKLY_COOLDOWN_DAYS: i64 = 7;

/// Reset moment for an exhausted key: an explicit `Retry-After` wins, then the cooldown that
/// is already ticking, and only then a fresh week starting now.
pub fn exhaustion_until(entry: &ApiKeyEntry, retry_after: Option<&str>) -> DateTime<Utc> {
    if let Some(raw) = retry_after {
        if let Ok(moment) = DateTime::parse_from_rfc3339(raw.trim()) {
            let moment = moment.with_timezone(&Utc);
            if moment > Utc::now() {
                return moment;
            }
        }
        if let Ok(seconds) = raw.trim().parse::<i64>() {
            if seconds > 5 {
                let moment = Utc::now() + Duration::seconds(seconds);
                // A short retry after a quota error is a rate limit, not the weekly reset.
                if seconds >= 3600 {
                    return moment;
                }
            }
        }
    }
    if let Some(existing) = parse_utc(&entry.exhausted_until_utc) {
        if existing > Utc::now() {
            return existing;
        }
    }
    Utc::now() + Duration::days(WEEKLY_COOLDOWN_DAYS)
}

/// Human reason from an upstream error body (`error.code` / `error.type`).
pub fn short_reason(body: &str) -> String {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(body) else {
        return String::new();
    };
    let code = value["error"]["code"].as_str().or_else(|| value["error"]["type"].as_str()).unwrap_or("");
    match code {
        "free_tier_limit_reached" => "лимит бесплатного тарифа".into(),
        "insufficient_quota" => "закончилась квота".into(),
        "invalid_api_key" | "invalid_key" => "ключ не принят".into(),
        "region_blocked" => "регион заблокирован".into(),
        "balance_zero" => "нулевой баланс".into(),
        "" => String::new(),
        other => other.to_string(),
    }
}

fn with_suffix(text: &str, body: &str) -> String {
    let reason = short_reason(body);
    if reason.is_empty() {
        text.to_string()
    } else {
        format!("{text} · {reason}")
    }
}

/// Applies a fault to the key that produced it. Returns the notice text, if any.
pub fn mark_key(
    settings: &mut AppSettings,
    id: &str,
    fault: Fault,
    model: &str,
    status: u16,
    retry_after: Option<&str>,
    body: &str,
) -> String {
    let Some(entry) = settings.keys.iter_mut().find(|k| k.id == id) else {
        return String::new();
    };
    let label = if entry.label.is_empty() { "Ключ".to_string() } else { entry.label.clone() };
    let notice = match fault {
        Fault::Invalid => {
            entry.invalid = true;
            entry.last_status = with_suffix("недействителен", body);
            format!("Ключ «{label}» недействителен — переключаюсь на следующий")
        }
        Fault::ModelBlocked => {
            if !entry.blocked_models.iter().any(|m| m.eq_ignore_ascii_case(model)) {
                entry.blocked_models.push(model.to_string());
            }
            entry.last_status = with_suffix(&format!("модель {model} недоступна"), body);
            format!("Ключ «{label}» не подходит для модели {model} — беру следующий")
        }
        _ => {
            let until = exhaustion_until(entry, retry_after);
            entry.exhausted_until_utc = Some(until.to_rfc3339());
            entry.last_status = with_suffix(&format!("лимит исчерпан (HTTP {status}), обновится раз в неделю"), body);
            format!("Ключ «{label}» исчерпан — переключаюсь на следующий")
        }
    };
    entry.last_check_utc = Some(Utc::now().to_rfc3339());
    notice
}

pub fn mark_healthy(settings: &mut AppSettings, id: &str) {
    if let Some(entry) = settings.keys.iter_mut().find(|k| k.id == id) {
        if entry.invalid || entry.exhausted_until_utc.is_some() {
            entry.invalid = false;
            entry.exhausted_until_utc = None;
        }
    }
}

pub fn reset_cooldowns(settings: &mut AppSettings) {
    for entry in &mut settings.keys {
        entry.exhausted_until_utc = None;
        entry.invalid = false;
        entry.blocked_models.clear();
        entry.last_status = "не проверен".into();
    }
}

/// Picks the next key to try: enabled, allowed for the model, not tried yet, ranked by strategy.
pub fn next_candidate(
    settings: &AppSettings,
    active_key_id: Option<&str>,
    cursor: usize,
    tried: &[String],
    provider: &str,
    model: &str,
    allow_probe: bool,
    stats: &crate::proxy::stats::Stats,
) -> Option<String> {
    let pool: Vec<&ApiKeyEntry> = settings
        .keys
        .iter()
        .filter(|k| {
            k.enabled
                && AppSettings::normalize_provider(&k.provider, &k.key) == provider
                && allows(k, model)
                && !tried.contains(&k.id)
        })
        .collect();
    if pool.is_empty() {
        return None;
    }
    let mut usable: Vec<&ApiKeyEntry> = pool.iter().copied().filter(|k| available(k)).collect();
    if usable.is_empty() && allow_probe {
        let mut probe = pool.clone();
        probe.sort_by_key(|k| {
            (
                if k.invalid { 1 } else { 0 },
                parse_utc(&k.exhausted_until_utc).unwrap_or(DateTime::<Utc>::MIN_UTC),
            )
        });
        usable = probe.into_iter().take(1).collect();
    }
    if usable.is_empty() {
        return None;
    }
    let calls = |id: &str| stats.rows.get(id).map(|r| r.calls()).unwrap_or(0);
    let is_active = |id: &str| active_key_id == Some(id);
    let strategy = settings.key_strategy.as_str();
    let chosen = match strategy {
        "roundRobin" => {
            let start = cursor % usable.len();
            Some(usable[start].id.clone())
        }
        "leastUsed" => usable
            .iter()
            .min_by_key(|k| (calls(&k.id), !is_active(&k.id)))
            .map(|k| k.id.clone()),
        _ => usable
            .iter()
            .min_by_key(|k| !is_active(&k.id))
            .map(|k| k.id.clone()),
    };
    chosen
}
