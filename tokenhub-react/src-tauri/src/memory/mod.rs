use crate::save_json;
use tauri::{State, AppHandle};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use uuid::Uuid;
use chrono;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MemoryNote {
    pub id: String,
    pub note_type: String, // "fact", "decision", "lesson"
    pub title: String,
    pub project: String,
    pub date: String,
    pub created_at: String,
}

const NOTES_FILE: &str = "memory.json";

#[tauri::command]
pub async fn get_memory_notes(notes: State<'_, Mutex<Vec<MemoryNote>>>) -> Result<Vec<MemoryNote>, String> {
    Ok(notes.lock().unwrap().clone())
}

#[tauri::command]
pub async fn save_memory_note(
    notes: State<'_, Mutex<Vec<MemoryNote>>>,
    app_handle: AppHandle,
    note_type: String,
    title: String,
    project: String,
) -> Result<MemoryNote, String> {
    let mut ns = notes.lock().unwrap();
    let note = MemoryNote {
        id: Uuid::new_v4().to_string(),
        note_type,
        title,
        project,
        date: chrono::Utc::now().format("%d %B").to_string(),
        created_at: chrono::Utc::now().to_rfc3339(),
    };
    ns.insert(0, note.clone());
    save_json(NOTES_FILE, &ns)?;
    Ok(note)
}

#[tauri::command]
pub async fn delete_memory_note(
    notes: State<'_, Mutex<Vec<MemoryNote>>>,
    app_handle: AppHandle,
    note_id: String,
) -> Result<(), String> {
    let mut ns = notes.lock().unwrap();
    ns.retain(|n| n.id != note_id);
    save_json(NOTES_FILE, &ns)?;
    Ok(())
}

#[tauri::command]
pub async fn search_memory(
    notes: State<'_, Mutex<Vec<MemoryNote>>>,
    query: String,
) -> Result<Vec<MemoryNote>, String> {
    let ns = notes.lock().unwrap();
    let filtered: Vec<MemoryNote> = ns.iter()
        .filter(|n| n.title.to_lowercase().contains(&query.to_lowercase()) || n.project.to_lowercase().contains(&query.to_lowercase()))
        .cloned()
        .collect();
    Ok(filtered)
}