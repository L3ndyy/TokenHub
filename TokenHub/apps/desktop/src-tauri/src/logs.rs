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
        message.replace(['\r', '\n'], " ")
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
