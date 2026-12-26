//! Persisted pool statistics and token usage — same files as the WPF app
//! (`stats.json` map and `usage.json` object) so both apps share one history.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

pub const STATS_FILE: &str = "stats.json";
pub const USAGE_FILE: &str = "usage.json";
const HISTORY_DAYS: usize = 60;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct StatRow {
    pub requests: u64,
    pub failures: u64,
    pub total_ms: u64,
    pub last_ms: u64,
    pub last_utc: Option<String>,
}

impl StatRow {
    pub fn calls(&self) -> u64 {
        self.requests + self.failures
    }
    pub fn avg_ms(&self) -> u64 {
        let calls = self.calls();
        self.total_ms.checked_div(calls).unwrap_or(0)
    }
    pub fn record(&mut self, failure: bool, elapsed_ms: u64) {
        if failure {
            self.failures += 1;
        } else {
            self.requests += 1;
        }
        self.total_ms += elapsed_ms;
        self.last_ms = elapsed_ms;
        self.last_utc = Some(crate::now_iso());
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct Stats {
    #[serde(flatten)]
    pub rows: HashMap<String, StatRow>,
}

impl Stats {
    pub fn load(dir: &Path) -> (Self, bool) {
        let path = dir.join(STATS_FILE);
        match std::fs::read_to_string(&path) {
            // No file yet: an empty map is a valid starting point.
            Err(_) => (Stats::default(), true),
            Ok(raw) => match serde_json::from_str::<Stats>(&raw) {
                Ok(stats) => (stats, true),
                // Unreadable file: keep it untouched instead of replacing it with an empty map.
                Err(_) => (Stats::default(), false),
            },
        }
    }
    pub fn save(&self, dir: &Path) {
        write_json(&dir.join(STATS_FILE), self);
    }
    pub fn clear(&mut self) {
        self.rows.clear();
    }
    pub fn row(&mut self, id: &str) -> &mut StatRow {
        self.rows.entry(id.to_string()).or_default()
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct UsageDay {
    pub date: String,
    pub prompt_tokens: i64,
    pub completion_tokens: i64,
    pub responses: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct Usage {
    pub date: String,
    pub prompt_tokens: i64,
    pub completion_tokens: i64,
    pub responses: u64,
    pub history: Vec<UsageDay>,
}

impl Default for Usage {
    fn default() -> Self {
        Self {
            date: crate::today_key(),
            prompt_tokens: 0,
            completion_tokens: 0,
            responses: 0,
            history: Vec::new(),
        }
    }
}

impl Usage {
    pub fn load(dir: &Path) -> (Self, bool) {
        let path = dir.join(USAGE_FILE);
        match std::fs::read_to_string(&path) {
            Err(_) => (Usage::default(), true),
            Ok(raw) => match serde_json::from_str::<Usage>(&raw) {
                Ok(mut usage) => {
                    usage.roll_day();
                    (usage, true)
                }
                // Unreadable history must not be replaced by a blank one.
                Err(_) => (Usage::default(), false),
            },
        }
    }

    pub fn save(&self, dir: &Path) {
        write_json(&dir.join(USAGE_FILE), self);
    }

    /// Keeps `History` at one row per day, newest last, capped at 60 days.
    pub fn add(&mut self, prompt: i64, completion: i64) {
        if prompt <= 0 && completion <= 0 {
            return;
        }
        self.roll_day();
        self.prompt_tokens += prompt;
        self.completion_tokens += completion;
        self.responses += 1;
        let today = self.date.clone();
        let (p, c, r) = (self.prompt_tokens, self.completion_tokens, self.responses);
        match self.history.iter_mut().find(|d| d.date == today) {
            Some(day) => {
                day.prompt_tokens = p;
                day.completion_tokens = c;
                day.responses = r;
            }
            None => self.history.push(UsageDay {
                date: today,
                prompt_tokens: p,
                completion_tokens: c,
                responses: r,
            }),
        }
        if self.history.len() > HISTORY_DAYS {
            let drop = self.history.len() - HISTORY_DAYS;
            self.history.drain(..drop);
        }
    }

    /// Resets today's counters when the local date changed. Returns true when it rolled.
    pub fn roll_day(&mut self) -> bool {
        let today = crate::today_key();
        if self.date != today {
            self.date = today;
            self.prompt_tokens = 0;
            self.completion_tokens = 0;
            self.responses = 0;
            true
        } else {
            false
        }
    }

    /// All-time totals: today's live counters plus every other day in history.
    pub fn totals(&self) -> (i64, i64) {
        let mut prompt = self.prompt_tokens;
        let mut completion = self.completion_tokens;
        for day in self.history.iter().filter(|day| day.date != self.date) {
            prompt += day.prompt_tokens;
            completion += day.completion_tokens;
        }
        (prompt, completion)
    }

    pub fn reset(&mut self) {
        *self = Usage::default();
    }
}

/// Token counters from an OpenAI-style response body (non-streaming) or SSE chunk.
pub fn scan_usage(body: &str) -> (i64, i64) {
    if body.trim_start().starts_with("data:") {
        let mut prompt = 0;
        let mut completion = 0;
        for line in body.lines() {
            let Some(payload) = line.trim_start().strip_prefix("data:") else {
                continue;
            };
            let payload = payload.trim();
            if !payload.contains("usage") {
                continue;
            }
            if let Ok(value) = serde_json::from_str::<serde_json::Value>(payload) {
                let (p, c) = usage_of(&value);
                prompt += p;
                completion += c;
            }
        }
        (prompt, completion)
    } else if let Ok(value) = serde_json::from_str::<serde_json::Value>(body) {
        usage_of(&value)
    } else {
        (0, 0)
    }
}

fn usage_of(value: &serde_json::Value) -> (i64, i64) {
    let usage = &value["usage"];
    let prompt = usage["prompt_tokens"]
        .as_i64()
        .or_else(|| usage["input_tokens"].as_i64())
        .unwrap_or(0);
    let completion = usage["completion_tokens"]
        .as_i64()
        .or_else(|| usage["output_tokens"].as_i64())
        .unwrap_or(0);
    (prompt, completion)
}

fn write_json<T: Serialize>(path: &PathBuf, value: &T) {
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(text) = serde_json::to_string_pretty(value) {
        let _ = std::fs::write(path, text);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn totals_do_not_double_count_today() {
        let today = crate::today_key();
        let usage = Usage {
            date: today.clone(),
            prompt_tokens: 30,
            completion_tokens: 20,
            responses: 2,
            history: vec![
                UsageDay {
                    date: "2000-01-01".into(),
                    prompt_tokens: 100,
                    completion_tokens: 50,
                    responses: 5,
                },
                UsageDay {
                    date: today,
                    prompt_tokens: 30,
                    completion_tokens: 20,
                    responses: 2,
                },
            ],
        };
        assert_eq!(usage.totals(), (130, 70));
    }

    #[test]
    fn totals_include_today_when_history_lags() {
        let usage = Usage {
            date: crate::today_key(),
            prompt_tokens: 10,
            completion_tokens: 5,
            responses: 1,
            history: vec![UsageDay {
                date: "2000-01-01".into(),
                prompt_tokens: 7,
                completion_tokens: 3,
                responses: 1,
            }],
        };
        assert_eq!(usage.totals(), (17, 8));
    }
}
