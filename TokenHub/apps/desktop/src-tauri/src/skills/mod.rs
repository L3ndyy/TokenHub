//! Skills catalogue: what is installed on disk (both OpenCode roots) plus what the panel offers.

use crate::settings::AppSettings;
use serde::Serialize;
use std::path::PathBuf;

const DESCRIPTION_LIMIT: usize = 320;
const BUNDLE_VERSION: &str = "2026-12-22";
const BUNDLE_MARKER: &str = ".tokenhub-skills-bundle";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillEntry {
    pub id: String,
    pub name: String,
    pub title: String,
    pub description: String,
    pub installed: bool,
    pub favorite: bool,
    pub is_new: bool,
    pub source: String,
}

pub fn install_root() -> Option<PathBuf> {
    Some(
        dirs::home_dir()?
            .join(".config")
            .join("opencode")
            .join("skills"),
    )
}

pub fn read_roots() -> Vec<PathBuf> {
    let home = dirs::home_dir();
    match home {
        Some(home) => vec![
            home.join(".config").join("opencode").join("skills"),
            home.join(".agents").join("skills"),
        ],
        None => Vec::new(),
    }
}

/// Description from a `SKILL.md` front-matter block (first 40 lines).
fn front_matter(path: &PathBuf) -> Option<(String, String)> {
    let raw = std::fs::read_to_string(path).ok()?;
    let mut title = String::new();
    let mut description = String::new();
    let mut collecting = false;
    for line in raw.lines().take(40) {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("name:") {
            title = rest.trim().trim_matches('"').to_string();
        }
        if let Some(rest) = trimmed.strip_prefix("description:") {
            collecting = true;
            description = rest.trim().trim_matches('"').to_string();
            continue;
        }
        if collecting {
            if trimmed.starts_with('>') || trimmed.starts_with('|') {
                continue;
            }
            if line.starts_with(' ') || line.starts_with('\t') {
                if !description.is_empty() {
                    description.push(' ');
                }
                description.push_str(trimmed);
                continue;
            }
            collecting = false;
        }
    }
    let description = description.trim().to_string();
    if description.is_empty() {
        return None;
    }
    let mut short: String = description.chars().take(DESCRIPTION_LIMIT).collect();
    if description.chars().count() > DESCRIPTION_LIMIT {
        if let Some(cut) = short.rfind(' ') {
            short.truncate(cut);
        }
        short.push('…');
    }
    Some((title, short))
}

/// Every folder under a root that has a `SKILL.md`.
pub fn scan() -> Vec<SkillEntry> {
    let mut found: Vec<SkillEntry> = Vec::new();
    for root in read_roots() {
        let Ok(entries) = std::fs::read_dir(&root) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_dir() {
                continue;
            }
            let skill_file = path.join("SKILL.md");
            if !skill_file.exists() {
                continue;
            }
            let name = path
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_default();
            let (title, description) = front_matter(&skill_file).unwrap_or_default();
            if found.iter().any(|s| s.id == name) {
                continue;
            }
            found.push(SkillEntry {
                id: name.clone(),
                name: name.clone(),
                title: if title.is_empty() { name } else { title },
                description,
                installed: true,
                favorite: false,
                is_new: false,
                source: root.to_string_lossy().to_string(),
            });
        }
    }
    found.sort_by_key(|a| a.name.to_lowercase());
    found
}

/// Every folder under a root that has a `SKILL.md`. Cached for a few seconds: the
/// sidebar asks for this on every mount, and it used to walk the disk each time.
pub fn scan_cached(app: &crate::App) -> Vec<SkillEntry> {
    const TTL: std::time::Duration = std::time::Duration::from_secs(10);
    let mut cache = app.skills_cache.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((items, at)) = &*cache {
        if at.elapsed() < TTL {
            return items.clone();
        }
    }
    let items = scan();
    *cache = Some((items.clone(), std::time::Instant::now()));
    items
}

/// Catalogue = installed skills + panel offers, with favourites applied.
pub fn catalogue(
    settings: &AppSettings,
    panel: &[crate::panel::PanelSkill],
    installed: Vec<SkillEntry>,
) -> Vec<SkillEntry> {
    let mut list = installed;
    for favourite in &settings.favorite_skills {
        if let Some(entry) = list.iter_mut().find(|s| &s.id == favourite) {
            entry.favorite = true;
        }
    }
    let cutoff = chrono::Utc::now() - chrono::Duration::days(3);
    for skill in panel {
        if skill.slug.trim().is_empty() {
            continue;
        }
        let stamp = skill
            .updated_at
            .as_deref()
            .or(skill.created_at.as_deref())
            .and_then(|raw| chrono::DateTime::parse_from_rfc3339(raw).ok())
            .map(|d| d.with_timezone(&chrono::Utc));
        match list.iter_mut().find(|s| s.id == skill.slug) {
            Some(entry) => {
                entry.description = skill.description.clone();
                entry.title = skill.title.clone();
                entry.is_new = stamp.map(|d| d > cutoff).unwrap_or(false);
            }
            None => list.push(SkillEntry {
                id: skill.slug.clone(),
                name: skill.slug.clone(),
                title: skill.title.clone(),
                description: skill.description.clone(),
                installed: false,
                favorite: settings.favorite_skills.contains(&skill.slug),
                is_new: stamp.map(|d| d > cutoff).unwrap_or(false),
                source: "panel".into(),
            }),
        }
    }
    list
}

/// Writes a panel skill into the OpenCode skills folder.
pub fn install(slug: &str, title: &str, body: &str) -> Result<PathBuf, String> {
    let root = install_root().ok_or("Не найден профиль пользователя")?;
    let target = root.join(slug);
    std::fs::create_dir_all(&target).map_err(|e| e.to_string())?;
    // Zip-slip guard: the resolved path must stay inside the skills root.
    let resolved = std::fs::canonicalize(&target).map_err(|e| e.to_string())?;
    let root_resolved = std::fs::canonicalize(&root).unwrap_or(root.clone());
    if !resolved.starts_with(&root_resolved) {
        return Err("Недопустимое имя скилла.".into());
    }
    let text = if body.trim().is_empty() {
        format!("# {title}\n")
    } else {
        body.to_string()
    };
    let file = resolved.join("SKILL.md");
    std::fs::write(&file, text).map_err(|e| e.to_string())?;
    Ok(file)
}

/// Installs a skill from a local folder that already contains `SKILL.md`.
pub fn import_folder(source: &PathBuf) -> Result<usize, String> {
    let root = install_root().ok_or("Не найден профиль пользователя")?;
    let skill_file = source.join("SKILL.md");
    if !skill_file.exists() {
        return Err("В папке нет SKILL.md.".into());
    }
    let name = source
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let target = root.join(&name);
    std::fs::create_dir_all(&target).map_err(|e| e.to_string())?;
    let mut copied = 0usize;
    for entry in walk(source) {
        let relative = entry.strip_prefix(source).map_err(|e| e.to_string())?;
        let destination = target.join(relative);
        if let Some(parent) = destination.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        std::fs::copy(&entry, &destination).map_err(|e| e.to_string())?;
        copied += 1;
    }
    Ok(copied)
}

fn walk(root: &PathBuf) -> Vec<PathBuf> {
    let mut files = Vec::new();
    let Ok(entries) = std::fs::read_dir(root) else {
        return files;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            files.extend(walk(&path));
        } else {
            files.push(path);
        }
    }
    files
}

/// Unpacks the bundled skill collection (all 201 owner skills with their extra files)
/// into the OpenCode folder. Runs once per bundle version; later starts are a no-op.
pub fn ensure_bundled() -> Result<usize, String> {
    let root = install_root().ok_or("Не найден профиль пользователя")?;
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let marker = root.join(BUNDLE_MARKER);
    if std::fs::read_to_string(&marker)
        .map(|v| v.trim() == BUNDLE_VERSION)
        .unwrap_or(false)
    {
        return Ok(0);
    }
    let bytes: &[u8] = include_bytes!("../../resources/skills.zip");
    let mut archive =
        zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|e| e.to_string())?;
    let mut written = 0usize;
    let mut skills: std::collections::HashSet<String> = std::collections::HashSet::new();
    for index in 0..archive.len() {
        let mut file = archive.by_index(index).map_err(|e| e.to_string())?;
        let name = file.name().map_err(|e| e.to_string())?.replace('\\', "/");
        let Some(rest) = name.strip_prefix("skills/") else {
            continue;
        };
        if rest.is_empty() || rest.ends_with('/') {
            continue;
        }
        let relative = std::path::Path::new(rest);
        // Zip-slip guard: only plain relative components are allowed.
        if !relative
            .components()
            .all(|part| matches!(part, std::path::Component::Normal(_)))
        {
            continue;
        }
        let target = root.join(relative);
        if !target.starts_with(&root) {
            continue;
        }
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut out = std::fs::File::create(&target).map_err(|e| e.to_string())?;
        std::io::copy(&mut file, &mut out).map_err(|e| e.to_string())?;
        written += 1;
        if let Some(first) = relative.components().next() {
            skills.insert(first.as_os_str().to_string_lossy().to_string());
        }
    }
    std::fs::write(&marker, BUNDLE_VERSION).map_err(|e| e.to_string())?;
    let _ = written;
    Ok(skills.len())
}

pub fn open_folder() -> Result<(), String> {
    let root = install_root().ok_or("Не найден профиль пользователя")?;
    std::fs::create_dir_all(&root).ok();
    crate::opencode::open_path(&root)
}
