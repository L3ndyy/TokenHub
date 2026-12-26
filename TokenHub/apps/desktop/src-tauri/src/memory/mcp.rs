//! Minimal MCP stdio server (`tokenhub --mcp-memory`), same tools as the WPF app.

use super::{load, stats, MemoryNote};
use serde_json::{json, Value};
use std::io::{BufRead, Write};
use std::path::{Path, PathBuf};

const PROTOCOL: &str = "2024-11-05";

pub fn run(dir: PathBuf) {
    let stdin = std::io::stdin();
    let mut stdout = std::io::stdout();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let request: Value = match serde_json::from_str(&line) {
            Ok(value) => value,
            Err(_) => {
                let _ = writeln!(stdout, "{}", error(Value::Null, -32700, "Parse error"));
                let _ = stdout.flush();
                continue;
            }
        };
        let id = request.get("id").cloned();
        let method = request["method"].as_str().unwrap_or("");
        let Some(id) = id else {
            continue; // notification
        };
        let result = match method {
            "initialize" => Ok(json!({
                "protocolVersion": PROTOCOL,
                "capabilities": { "tools": { "listChanged": false } },
                "serverInfo": { "name": "tokenhub-memory", "version": "1.0.0" }
            })),
            "ping" => Ok(json!({})),
            "tools/list" => Ok(json!({ "tools": tools() })),
            "tools/call" => Ok(call(&dir, &request["params"])),
            other => Err((-32601, format!("Method not found: {other}"))),
        };
        let payload = match result {
            Ok(value) => json!({ "jsonrpc": "2.0", "id": id, "result": value }),
            Err((code, message)) => error(id, code, &message),
        };
        let _ = writeln!(stdout, "{payload}");
        let _ = stdout.flush();
    }
}

fn error(id: Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

fn tools() -> Vec<Value> {
    vec![
        json!({
            "name": "memory_search",
            "description": "Найти заметки в памяти проекта.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string" },
                    "limit": { "type": "integer" },
                    "scope": { "type": "string" }
                },
                "required": ["query"]
            }
        }),
        json!({
            "name": "memory_save",
            "description": "Сохранить заметку: kind = lesson | decision | fact | snippet.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "text": { "type": "string" },
                    "kind": { "type": "string" },
                    "tags": { "type": "array", "items": { "type": "string" } },
                    "scope": { "type": "string" }
                },
                "required": ["text"]
            }
        }),
        json!({
            "name": "memory_recent",
            "description": "Последние заметки.",
            "inputSchema": {
                "type": "object",
                "properties": { "limit": { "type": "integer" }, "scope": { "type": "string" } }
            }
        }),
        json!({
            "name": "memory_forget",
            "description": "Удалить заметку по id.",
            "inputSchema": { "type": "object", "properties": { "id": { "type": "string" } }, "required": ["id"] }
        }),
        json!({
            "name": "memory_stats",
            "description": "Сколько заметок и тегов в памяти.",
            "inputSchema": { "type": "object", "properties": {} }
        }),
        json!({
            "name": "skill_search",
            "description": "Найти установленный скилл.",
            "inputSchema": { "type": "object", "properties": { "query": { "type": "string" } }, "required": ["query"] }
        }),
    ]
}

fn format_note(note: &MemoryNote) -> String {
    let tags = if note.tags.is_empty() {
        String::new()
    } else {
        format!(
            " · {}",
            note.tags
                .iter()
                .map(|t| format!("#{t}"))
                .collect::<Vec<_>>()
                .join(" ")
        )
    };
    format!(
        "[{}] {} · {}{}\n{}",
        note.id, note.at, note.kind, tags, note.text
    )
}

fn call(dir: &Path, params: &Value) -> Value {
    let name = params["name"].as_str().unwrap_or("");
    let args = &params["arguments"];
    let text = |value: Value| json!({ "content": [{ "type": "text", "text": value.as_str().unwrap_or("").to_string() }], "isError": false });
    let failure = |message: String| json!({ "content": [{ "type": "text", "text": message }], "isError": true });
    match name {
        "memory_search" => {
            let query = args["query"].as_str().unwrap_or("");
            let limit = args["limit"].as_u64().unwrap_or(8) as usize;
            let scope = args["scope"].as_str().unwrap_or("");
            let found = super::search(dir, query, scope, limit, "");
            if found.is_empty() {
                return text(json!("Ничего не найдено."));
            }
            text(json!(found
                .iter()
                .map(format_note)
                .collect::<Vec<_>>()
                .join("\n\n")))
        }
        "memory_save" => {
            let body = args["text"].as_str().unwrap_or("");
            let kind = args["kind"].as_str().unwrap_or("note");
            let scope = args["scope"].as_str().unwrap_or("");
            let tags: Vec<String> = args["tags"]
                .as_array()
                .map(|items| {
                    items
                        .iter()
                        .filter_map(|v| v.as_str().map(str::to_string))
                        .collect()
                })
                .unwrap_or_default();
            match super::add(dir, body, kind, scope, &tags) {
                Ok(note) => text(json!(format!(
                    "Сохранено: {} · {}{}",
                    note.id,
                    note.kind,
                    if note.tags.is_empty() {
                        String::new()
                    } else {
                        format!(" · #{}", note.tags.join(" #"))
                    }
                ))),
                Err(message) => failure(message),
            }
        }
        "memory_recent" => {
            let limit = args["limit"].as_u64().unwrap_or(10) as usize;
            let scope = args["scope"].as_str().unwrap_or("");
            let mut notes = load(dir);
            notes.sort_by(|a, b| b.at.cmp(&a.at));
            notes.retain(|note| scope.is_empty() || note.scope == scope);
            notes.truncate(limit);
            if notes.is_empty() {
                return text(json!("Память пуста."));
            }
            text(json!(notes
                .iter()
                .map(format_note)
                .collect::<Vec<_>>()
                .join("\n\n")))
        }
        "memory_forget" => {
            let id = args["id"].as_str().unwrap_or("");
            match super::remove(dir, id) {
                Ok(()) => text(json!(format!("Удалено: {id}"))),
                Err(message) => failure(message),
            }
        }
        "memory_stats" => {
            let stats = stats(dir);
            text(json!(format!(
                "Заметок: {} · проектов: {} · сегодня: {}\nТеги: {}",
                stats.total,
                stats.projects,
                stats.today,
                stats
                    .tags
                    .iter()
                    .map(|(tag, count)| format!("#{tag}({count})"))
                    .collect::<Vec<_>>()
                    .join(" ")
            )))
        }
        "skill_search" => {
            let query = args["query"].as_str().unwrap_or("").to_lowercase();
            let found: Vec<String> = crate::skills::scan()
                .into_iter()
                .filter(|skill| {
                    skill.name.to_lowercase().contains(&query)
                        || skill.description.to_lowercase().contains(&query)
                        || skill.title.to_lowercase().contains(&query)
                })
                .map(|skill| format!("{} — {}", skill.name, skill.description))
                .collect();
            if found.is_empty() {
                return text(json!("Скиллы не найдены."));
            }
            text(json!(found.join("\n")))
        }
        other => failure(format!("Неизвестный инструмент: {other}")),
    }
}
