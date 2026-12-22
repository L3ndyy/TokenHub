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

/// Token Harbor refills free limits once a week. The first guess starts from the moment
/// the key was added (or created in the panel); later observations move the phase to the
/// real reset moment.
pub const WEEKLY_COOLDOWN_DAYS: i64 = 7;
/// When the predicted reset passed but the key is still exhausted, retry soon instead of
/// jumping a whole week. Repeated misses converge on the actual reset time.
const RETRY_STEP_HOURS: i64 = 6;

fn period(entry: &ApiKeyEntry) -> Duration {
    let days = if entry.limit_period_days > 0 {
        entry.limit_period_days as i64
    } else {
        WEEKLY_COOLDOWN_DAYS
    };
    Duration::days(days)
}

fn next_after(start: DateTime<Utc>, step: Duration, now: DateTime<Utc>) -> DateTime<Utc> {
    if start > now {
        return start;
    }
    let step_secs = step.num_seconds().max(1);
    let elapsed = (now - start).num_seconds().max(0);
    let cycles = elapsed / step_secs + 1;
    start + Duration::seconds(cycles.saturating_mul(step_secs))
}

/// Fills the weekly schedule for keys saved by older builds and keeps the next reset in the
/// future. Idempotent: it only moves the stored phase when the stored reset is missing or stale.
pub fn ensure_schedule(entry: &mut ApiKeyEntry, now: DateTime<Utc>) {
    if entry.limit_period_days <= 0 {
        entry.limit_period_days = WEEKLY_COOLDOWN_DAYS as i32;
    }
    let step = period(entry);
    let exhausted = parse_utc(&entry.exhausted_until_utc);
    if entry.added_at_utc.is_none() {
        let added = match exhausted {
            Some(moment) if moment > now => moment - step,
            _ => now,
        };
        entry.added_at_utc = Some(added.to_rfc3339());
    }
    let added = parse_utc(&entry.added_at_utc).unwrap_or(now);
    let mut reset = parse_utc(&entry.limit_reset_at_utc).unwrap_or_else(|| added + step);
    if let Some(moment) = exhausted {
        if moment > now {
            reset = moment;
        }
    }
    entry.limit_reset_at_utc = Some(next_after(reset, step, now).to_rfc3339());
}

/// Next weekly reset for display: the active cooldown wins, otherwise the stored phase
/// rolled forward to the next future occurrence.
pub fn effective_reset_at(entry: &ApiKeyEntry, now: DateTime<Utc>) -> Option<DateTime<Utc>> {
    if let Some(moment) = parse_utc(&entry.exhausted_until_utc) {
        if moment > now {
            return Some(moment);
        }
    }
    let step = period(entry);
    let base = parse_utc(&entry.limit_reset_at_utc)
        .or_else(|| parse_utc(&entry.added_at_utc).map(|added| added + step))
        .unwrap_or(now + step);
    Some(next_after(base, step, now))
}

/// Marks a key as exhausted and returns when it should be tried again. The first hit waits
/// for the scheduled weekly reset; after a missed prediction it retries with a short step so
/// the real reset moment can be observed and learned, without losing the stored phase.
pub fn exhaustion_until(entry: &mut ApiKeyEntry) -> DateTime<Utc> {
    let now = Utc::now();
    let previous = parse_utc(&entry.exhausted_until_utc);
    if let Some(moment) = previous {
        if moment > now {
            return moment;
        }
    }
    let until = if previous.is_some() {
        now + Duration::hours(RETRY_STEP_HOURS)
    } else {
        ensure_schedule(entry, now);
        parse_utc(&entry.limit_reset_at_utc).unwrap_or(now + period(entry))
    };
    entry.exhausted_until_utc = Some(until.to_rfc3339());
    until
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
            let until = exhaustion_until(entry);
            entry.exhausted_until_utc = Some(until.to_rfc3339());
            entry.last_status = with_suffix(&format!("лимит исчерпан (HTTP {status}), обновится раз в неделю"), body);
            format!("Ключ «{label}» исчерпан — переключаюсь на следующий")
        }
    };
    entry.last_check_utc = Some(Utc::now().to_rfc3339());
    notice
}

pub fn mark_healthy(settings: &mut AppSettings, id: &str) {
    let now = Utc::now();
    if let Some(entry) = settings.keys.iter_mut().find(|k| k.id == id) {
        let predicted = parse_utc(&entry.limit_reset_at_utc);
        let was_exhausted = entry.invalid || entry.exhausted_until_utc.is_some();
        if entry.invalid || entry.exhausted_until_utc.is_some() {
            entry.invalid = false;
            entry.exhausted_until_utc = None;
        }
        let step = period(entry);
        match predicted {
            Some(moment) if was_exhausted => {
                let tolerance = Duration::hours(RETRY_STEP_HOURS);
                let next = if now < moment || now - moment > tolerance {
                    // The key answered before the prediction or only after several retries:
                    // the real reset happened around `now`, so move the phase there.
                    now + step
                } else {
                    // The prediction held: keep its phase and advance to the next week.
                    let mut next = moment;
                    while next <= now {
                        next = next + step;
                    }
                    next
                };
                if entry.added_at_utc.is_none() {
                    entry.added_at_utc = Some((now - step).to_rfc3339());
                }
                entry.limit_reset_at_utc = Some(next.to_rfc3339());
            }
            _ => ensure_schedule(entry, now),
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
