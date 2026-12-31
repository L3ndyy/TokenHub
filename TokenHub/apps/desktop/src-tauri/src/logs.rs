//! Local error journal with rotation: `%APPDATA%\TokenHub\logs\tokenhub.log`.
//! Errors used to disappear with the Console: now the last lines travel with the
//! diagnostics report and a panic is written before the process dies.

use std::io::Write;
use std::path::{Path, PathBuf};

const MAX_LOG_BYTES: u64 = 512 * 1024;
const KEEP_ROTATED: usize = 2;

pub fn log_dir(app_dir: &Path) -> PathBuf {
    app_dir.join("logs")
}

pub fn log_path(app_dir: &Path) -> PathBuf {
    log_dir(app_dir).join("tokenhub.log")
}

fn rotated_path(app_dir: &Path, index: usize) -> PathBuf {
    log_dir(app_dir).join(format!("tokenhub.log.{index}"))
}

fn rotate_if_needed(app_dir: &Path, path: &Path) {
    let too_big = std::fs::metadata(path)
        .map(|meta| meta.len() >= MAX_LOG_BYTES)
        .unwrap_or(false);
    if !too_big {
        return;
    }
    // tokenhub.log.(n-1) → n, newest old file is index 1.
    let _ = std::fs::remove_file(rotated_path(app_dir, KEEP_ROTATED));
    for index in (1..KEEP_ROTATED).rev() {
        let from = rotated_path(app_dir, index);
        if from.exists() {
            let _ = std::fs::rename(&from, rotated_path(app_dir, index + 1));
        }
    }
    let _ = std::fs::rename(path, rotated_path(app_dir, 1));
}

fn is_token_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_' || c == '-'
}

fn mask_token(run: &str, keep_prefix: usize) -> String {
    let chars: Vec<char> = run.chars().collect();
    if chars.len() <= keep_prefix {
        return run.to_string();
    }
    let prefix: String = chars[..keep_prefix].iter().collect();
    if chars.len() <= keep_prefix + 4 {
        return format!("{prefix}••••");
    }
    let tail: String = chars[chars.len() - 4..].iter().collect();
    format!("{prefix}••••{tail}")
}

fn scrub_bearer(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut index = 0;
    while index < chars.len() {
        let candidate: String = chars[index..].iter().take(6).collect();
        if candidate.eq_ignore_ascii_case("bearer") {
            let prev_ok = index == 0 || !chars[index - 1].is_ascii_alphanumeric();
            let next_ok =
                index + 6 >= chars.len() || !chars[index + 6].is_ascii_alphanumeric();
            if prev_ok && next_ok {
                out.extend(&chars[index..index + 6]);
                index += 6;
                let ws_start = index;
                while index < chars.len() && chars[index].is_whitespace() {
                    index += 1;
                }
                out.extend(&chars[ws_start..index]);
                if index < chars.len() {
                    let token_start = index;
                    while index < chars.len()
                        && !chars[index].is_whitespace()
                        && !matches!(chars[index], '"' | '\'' | ',' | ')' | '}' | ']')
                    {
                        index += 1;
                    }
                    let token: String = chars[token_start..index].iter().collect();
                    if token.chars().count() >= 8 {
                        out.push_str(&mask_token(&token, 0));
                    } else {
                        out.push_str(&token);
                    }
                    continue;
                }
                continue;
            }
        }
        out.push(chars[index]);
        index += 1;
    }
    out
}

/// Masks API keys, pool tokens, bearer tokens and long opaque tokens before text
/// leaves the machine (log file, diagnostics report, clipboard/Telegram).
pub fn scrub_secrets(text: &str) -> String {
    if text.is_empty() {
        return String::new();
    }
    let text = scrub_bearer(text);
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut index = 0;
    while index < chars.len() {
        if !is_token_char(chars[index]) {
            out.push(chars[index]);
            index += 1;
            continue;
        }
        let start = index;
        while index < chars.len() && is_token_char(chars[index]) {
            index += 1;
        }
        let run: String = chars[start..index].iter().collect();
        let already_masked = matches!(chars.get(index), Some('…') | Some('•'));
        if already_masked {
            out.push_str(&run);
            continue;
        }
        let lower = run.to_ascii_lowercase();
        let masked = if lower.starts_with("sk-") && run.chars().count() > 3 {
            mask_token(&run, 3)
        } else if lower.starts_with("nvapi-") && run.chars().count() > 6 {
            mask_token(&run, 6)
        } else if lower.starts_with("thk_pool_") && run.chars().count() > 9 {
            mask_token(&run, 9)
        } else if run.chars().count() >= 32
            && run.chars().any(|c| c.is_ascii_alphabetic())
            && run.chars().any(|c| c.is_ascii_digit())
        {
            mask_token(&run, 0)
        } else {
            run
        };
        out.push_str(&masked);
    }
    out
}

/// Appends one line; never panics and never blocks the caller with an error.
pub fn write_line(app_dir: &Path, level: &str, context: &str, message: &str) {
    let dir = log_dir(app_dir);
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    let path = log_path(app_dir);
    rotate_if_needed(app_dir, &path);
    let line = format!(
        "{} [{}] {}: {}\n",
        chrono::Local::now().format("%Y-%m-%d %H:%M:%S"),
        level,
        context,
        scrub_secrets(&message.replace(['\r', '\n'], " "))
    );
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
    {
        let _ = file.write_all(line.as_bytes());
    }
}

pub fn error(app_dir: &Path, context: &str, message: &str) {
    write_line(app_dir, "ERROR", context, message);
}

pub fn info(app_dir: &Path, context: &str, message: &str) {
    write_line(app_dir, "INFO", context, message);
}

/// Last `limit` lines from the current file and its newest rotation, oldest first.
pub fn tail(app_dir: &Path, limit: usize) -> Vec<String> {
    let mut files = vec![rotated_path(app_dir, 1), log_path(app_dir)];
    let mut lines: Vec<String> = Vec::new();
    for path in files.drain(..) {
        if let Ok(raw) = std::fs::read_to_string(&path) {
            for line in raw.lines() {
                if !line.trim().is_empty() {
                    lines.push(line.to_string());
                }
            }
        }
    }
    if lines.len() > limit {
        lines.split_off(lines.len() - limit)
    } else {
        lines
    }
}

/// Writes the panic message and location to the app data folder, then lets the
/// default hook print it as before.
pub fn install_panic_hook() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let dir = crate::data_dir();
        let payload = info
            .payload()
            .downcast_ref::<&str>()
            .map(|s| s.to_string())
            .or_else(|| info.payload().downcast_ref::<String>().cloned())
            .unwrap_or_else(|| "без описания".into());
        let location = info
            .location()
            .map(|loc| format!("{}:{}:{}", loc.file(), loc.line(), loc.column()))
            .unwrap_or_else(|| "неизвестно".into());
        error(&dir, "panic", &format!("{payload} ({location})"));
        previous(info);
    }));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "tokenhub-logs-test-{}-{}-{}",
            name,
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn tail_returns_newest_lines() {
        let dir = temp_dir("tail");
        for index in 0..5 {
            error(&dir, "test", &format!("ошибка {index}"));
        }
        let lines = tail(&dir, 2);
        assert_eq!(lines.len(), 2);
        assert!(lines[1].contains("ошибка 4"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn secrets_are_masked_in_logs_and_scrub() {
        assert_eq!(scrub_secrets("sk-abcdef1234567890"), "sk-••••7890");
        assert_eq!(scrub_secrets("nvapi-abcdef1234567890"), "nvapi-••••7890");
        assert_eq!(scrub_secrets("thk_pool_abcdef123456"), "thk_pool_••••3456");
        assert_eq!(scrub_secrets("Bearer abcdef1234567890"), "Bearer ••••7890");
        assert!(!scrub_secrets("token=ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890").contains("ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890"));
        // Already masked values stay readable.
        assert_eq!(scrub_secrets("ключ sk-••••1234"), "ключ sk-••••1234");
        let dir = temp_dir("scrub");
        error(&dir, "test", "Authorization: Bearer abcdef1234567890");
        let lines = tail(&dir, 5);
        assert!(lines.iter().any(|line| line.contains("Bearer ••••7890")));
        assert!(!lines.iter().any(|line| line.contains("abcdef1234567890")));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn rotate_keeps_old_file() {
        let dir = temp_dir("rotate");
        std::fs::create_dir_all(log_dir(&dir)).unwrap();
        let path = log_path(&dir);
        std::fs::write(&path, vec![b'x'; MAX_LOG_BYTES as usize]).unwrap();
        error(&dir, "after", "новая строка");
        assert!(rotated_path(&dir, 1).exists());
        let lines = tail(&dir, 10);
        assert!(lines.iter().any(|line| line.contains("новая строка")));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
