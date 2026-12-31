//! Project memory: JSONL file shared with the WPF app (`%APPDATA%\TokenHub\memory.jsonl`).

pub mod mcp;

use serde::{Deserialize, Serialize};
use std::path::PathBuf;

const TEXT_LIMIT: usize = 4000;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct MemoryNote {
    pub id: String,
    pub at: String,
    pub kind: String,
    pub scope: String,
    pub text: String,
    pub tags: Vec<String>,
}

pub fn file_path(dir: &std::path::Path) -> PathBuf {
    dir.join("memory.jsonl")
}

pub fn normalize_kind(kind: &str) -> String {
    match kind.trim().to_lowercase().as_str() {
        "lesson" | "урок" => "lesson",
        "decision" | "решение" => "decision",
        "fact" | "факт" => "fact",
        "snippet" | "код" => "snippet",
        _ => "note",
    }
    .to_string()
}

pub fn load(dir: &std::path::Path) -> Vec<MemoryNote> {
    load_with_corrupt(dir).0
}

/// Reads notes and keeps corrupted lines aside so the next write does not silently drop them.
fn load_with_corrupt(dir: &std::path::Path) -> (Vec<MemoryNote>, Vec<String>) {
    let Ok(raw) = std::fs::read_to_string(file_path(dir)) else {
        return (Vec::new(), Vec::new());
    };
    let mut notes = Vec::new();
    let mut corrupt = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        match serde_json::from_str::<MemoryNote>(trimmed) {
            Ok(note) => notes.push(note),
            Err(_) => corrupt.push(line.to_string()),
        }
    }
    (notes, corrupt)
}

fn preserve_corrupt(dir: &std::path::Path, corrupt: &[String]) {
    if corrupt.is_empty() {
        return;
    }
    let path = dir.join("memory.jsonl.corrupt");
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let existing = std::fs::read_to_string(&path).unwrap_or_default();
    let known: std::collections::HashSet<&str> = existing.lines().collect();
    let mut append = String::new();
    for line in corrupt {
        if !known.contains(line.as_str()) {
            append.push_str(line);
            append.push('\n');
        }
    }
    if append.is_empty() {
        return;
    }
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
    {
        use std::io::Write;
        if file.write_all(append.as_bytes()).is_ok() {
            crate::logs::error(
                dir,
                "memory",
                &format!(
                    "повреждённые строки сохранены в {}: {}",
                    path.display(),
                    append.lines().count()
                ),
            );
        }
    }
}

fn write(
    dir: &std::path::Path,
    notes: &[MemoryNote],
    corrupt: &[String],
) -> Result<(), String> {
    preserve_corrupt(dir, corrupt);
    let mut sorted = notes.to_vec();
    sorted.sort_by(|a, b| a.at.cmp(&b.at));
    let text: String = sorted
        .iter()
        .filter_map(|note| serde_json::to_string(note).ok())
        .map(|line| format!("{line}\n"))
        .collect();
    let path = file_path(dir);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension(format!(
        "jsonl.tmp-{}-{}",
        std::process::id(),
        uuid::Uuid::new_v4().simple()
    ));
    if let Err(err) = std::fs::write(&tmp, text) {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!(
            "Не удалось записать {}: {err}",
            path.display()
        ));
    }
    let mut last_err = None;
    for attempt in 0..5u64 {
        match std::fs::rename(&tmp, &path) {
            Ok(()) => return Ok(()),
            Err(err) => {
                last_err = Some(err);
                std::thread::sleep(std::time::Duration::from_millis(20 * (attempt + 1)));
            }
        }
    }
    let _ = std::fs::remove_file(&tmp);
    Err(format!(
        "Не удалось заменить {}: {}",
        path.display(),
        last_err
            .map(|err| err.to_string())
            .unwrap_or_else(|| "неизвестная ошибка".into())
    ))
}

/// Adds a note; an identical text in the same scope just refreshes its timestamp.
pub fn add(
    dir: &std::path::Path,
    text: &str,
    kind: &str,
    scope: &str,
    tags: &[String],
) -> Result<MemoryNote, String> {
    let text = text.trim();
    if text.is_empty() {
        return Err("Пустая заметка.".into());
    }
    let mut body: String = text.chars().take(TEXT_LIMIT).collect();
    body = body.replace("\r\n", "\n");
    if text.chars().count() > TEXT_LIMIT {
        body.push('…');
    }
    let kind = normalize_kind(kind);
    let tags: Vec<String> = {
        let mut cleaned: Vec<String> = tags
            .iter()
            .map(|tag| tag.trim().trim_start_matches('#').to_string())
            .filter(|tag| !tag.is_empty())
            .collect();
        cleaned.dedup();
        cleaned.truncate(12);
        cleaned
    };
    let (mut notes, corrupt) = load_with_corrupt(dir);
    let stamp = chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
    if let Some(existing) = notes
        .iter_mut()
        .find(|n| n.text == body && n.scope == scope)
    {
        existing.at = stamp.clone();
        let updated = existing.clone();
        write(dir, &notes, &corrupt)?;
        return Ok(updated);
    }
    let note = MemoryNote {
        id: uuid::Uuid::new_v4().to_string().replace('-', "")[..12].to_string(),
        at: stamp,
        kind,
        scope: scope.to_string(),
        text: body,
        tags,
    };
    notes.push(note.clone());
    write(dir, &notes, &corrupt)?;
    Ok(note)
}

pub fn remove(dir: &std::path::Path, id: &str) -> Result<(), String> {
    let (mut notes, corrupt) = load_with_corrupt(dir);
    notes.retain(|note| note.id != id);
    write(dir, &notes, &corrupt)
}

pub fn clear(dir: &std::path::Path) -> Result<(), String> {
    let (_, corrupt) = load_with_corrupt(dir);
    write(dir, &[], &corrupt)
}

fn words(query: &str) -> Vec<String> {
    let mut list: Vec<String> = query
        .split(|c: char| c.is_whitespace() || matches!(c, ',' | '.' | ';' | '\t' | '\n'))
        .map(|w| w.to_lowercase())
        .filter(|w| w.chars().count() > 1)
        .collect();
    list.dedup();
    list
}

/// Search: every query word must appear; recent notes rank higher.
pub fn search(
    dir: &std::path::Path,
    query: &str,
    scope: &str,
    limit: usize,
    kind: &str,
) -> Vec<MemoryNote> {
    let notes = load(dir);
    let query_words = words(query);
    let filter_scope = scope.trim().to_string();
    let filter_kind = kind.trim().to_lowercase();
    let mut scored: Vec<(i64, MemoryNote)> = notes
        .into_iter()
        .filter(|note| filter_scope.is_empty() || note.scope == filter_scope)
        .filter(|note| filter_kind.is_empty() || note.kind == filter_kind)
        .filter_map(|note| {
            let haystack =
                format!("{} {} {}", note.text, note.tags.join(" "), note.kind).to_lowercase();
            let mut score = 0i64;
            for word in &query_words {
                let hits = haystack.matches(word.as_str()).count() as i64;
                if hits == 0 {
                    return None;
                }
                score += hits;
            }
            let age_days = chrono::NaiveDateTime::parse_from_str(&note.at, "%Y-%m-%d %H:%M:%S")
                .ok()
                .map(|stamp| (chrono::Local::now().naive_local() - stamp).num_days())
                .unwrap_or(365);
            score += (30 - age_days).max(0);
            Some((score, note))
        })
        .collect();
    scored.sort_by(|a, b| b.0.cmp(&a.0).then(b.1.at.cmp(&a.1.at)));
    scored
        .into_iter()
        .take(limit.clamp(1, 50))
        .map(|(_, note)| note)
        .collect()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryStats {
    pub total: usize,
    pub projects: usize,
    pub today: usize,
    pub size_kb: u64,
    pub tags: Vec<(String, usize)>,
}

pub fn stats(dir: &std::path::Path) -> MemoryStats {
    let notes = load(dir);
    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    let mut tags: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    for note in &notes {
        for tag in &note.tags {
            *tags.entry(tag.clone()).or_insert(0) += 1;
        }
    }
    let mut tags: Vec<(String, usize)> = tags.into_iter().collect();
    tags.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    tags.truncate(12);
    let projects = notes
        .iter()
        .map(|note| note.scope.clone())
        .filter(|scope| !scope.is_empty())
        .collect::<std::collections::HashSet<_>>()
        .len();
    MemoryStats {
        total: notes.len(),
        projects,
        today: notes
            .iter()
            .filter(|note| note.at.starts_with(&today))
            .count(),
        size_kb: std::fs::metadata(file_path(dir))
            .map(|m| m.len() / 1024)
            .unwrap_or(0),
        tags,
    }
}
