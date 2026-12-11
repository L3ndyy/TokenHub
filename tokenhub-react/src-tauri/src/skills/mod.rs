use crate::save_json;
use tauri::{State, AppHandle};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Skill {
    pub id: String,
    pub name: String,
    pub description: String,
    pub category: String,
    pub installed: bool,
    pub favorite: bool,
    pub is_new: bool,
}

const SKILLS_FILE: &str = "skills.json";

#[tauri::command]
pub async fn get_skills(skills: State<'_, Mutex<Vec<Skill>>>) -> Result<Vec<Skill>, String> {
    Ok(skills.lock().unwrap().clone())
}

#[tauri::command]
pub async fn install_skill(
    skills: State<'_, Mutex<Vec<Skill>>>,
    app_handle: AppHandle,
    skill_id: String,
) -> Result<(), String> {
    let mut ss = skills.lock().unwrap();
    if let Some(s) = ss.iter_mut().find(|s| s.id == skill_id) {
        s.installed = true;
        save_json(SKILLS_FILE, &ss)?;
    }
    Ok(())
}

#[tauri::command]
pub async fn update_skills(
    skills: State<'_, Mutex<Vec<Skill>>>,
    app_handle: AppHandle,
) -> Result<(), String> {
    // In a real app, this would fetch from the panel
    let mut ss = skills.lock().unwrap();
    for s in ss.iter_mut() {
        if !s.installed {
            s.is_new = true;
        }
    }
    save_json(SKILLS_FILE, &ss)?;
    Ok(())
}