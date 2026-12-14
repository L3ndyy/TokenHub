//! Update check against the project's GitHub releases, plus download-and-run.

use crate::SharedApp;
use serde::Serialize;
use std::time::Duration;

const REPO: &str = "L3ndyy/TokenHub";
const API: &str = "https://api.github.com/repos/L3ndyy/TokenHub/releases?per_page=20";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current: String,
    pub latest: String,
    pub newer: bool,
    pub tag: String,
    pub url: String,
    pub notes: String,
    pub published_at: Option<String>,
    pub asset_name: Option<String>,
    pub asset_url: Option<String>,
    pub asset_size: u64,
    pub channel: String,
}

fn current_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/// "v1.13.9-preview" → (1, 13, 9)
fn version_tuple(text: &str) -> (u32, u32, u32) {
    let cleaned = text.trim_start_matches(['v', 'V']);
    let numeric: String = cleaned
        .chars()
        .take_while(|c| c.is_ascii_digit() || *c == '.')
        .collect();
    let mut parts = numeric.split('.').map(|p| p.parse::<u32>().unwrap_or(0));
    (parts.next().unwrap_or(0), parts.next().unwrap_or(0), parts.next().unwrap_or(0))
}

/// Newer when the numeric part is higher, or equal with a higher build suffix.
fn is_newer(latest: &str, current: &str) -> bool {
    let (l, c) = (version_tuple(latest), version_tuple(current));
    if l != c {
        return l > c;
    }
    let marker = |text: &str| {
        let lower = text.to_lowercase();
        if lower.contains("beta") { 1 } else if lower.contains("preview") { 2 } else { 3 }
    };
    marker(latest) > marker(current)
}

pub async fn check(app: &SharedApp) -> Result<UpdateInfo, String> {
    let response = app
        .http
        .get(API)
        .timeout(Duration::from_secs(15))
        .header("user-agent", "TokenHub")
        .header("accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|_| "Не удалось проверить обновления — нет связи с GitHub.".to_string())?;
    if !response.status().is_success() {
        return Err(format!("GitHub ответил ошибкой {}.", response.status().as_u16()));
    }
    let releases: Vec<serde_json::Value> = response
        .json()
        .await
        .map_err(|_| "Некорректный ответ GitHub.".to_string())?;
    let current = current_version();
    let newest = releases
        .iter()
        .filter(|release| release["draft"].as_bool() != Some(true))
        .max_by_key(|release| release["tag_name"].as_str().map(version_tuple).unwrap_or((0, 0, 0)))
        .ok_or("Пока нет ни одного релиза.")?;

    let tag = newest["tag_name"].as_str().unwrap_or("").to_string();
    let channel = if tag.to_lowercase().contains("preview") { "preview" } else { "release" };
    let (major, minor, patch) = version_tuple(&tag);
    // Prefer the installer that matches this app line: the preview build first, then the plain one.
    let assets = newest["assets"].as_array().cloned().unwrap_or_default();
    let pick = |needle: &str| {
        assets.iter().find(|asset| {
            asset["name"]
                .as_str()
                .map(|name| name.to_lowercase().contains(needle) && name.to_lowercase().ends_with(".exe"))
                .unwrap_or(false)
        })
    };
    let asset = pick("preview_x64-setup").or_else(|| pick("x64-setup")).or_else(|| pick("-setup"));

    Ok(UpdateInfo {
        current: current.clone(),
        latest: format!("{major}.{minor}.{patch}"),
        newer: is_newer(&tag, &current),
        tag,
        url: newest["html_url"].as_str().unwrap_or(&format!("https://github.com/{REPO}/releases")).to_string(),
        notes: newest["body"].as_str().unwrap_or("").chars().take(600).collect(),
        published_at: newest["published_at"].as_str().map(str::to_string),
        asset_name: asset.and_then(|a| a["name"].as_str().map(str::to_string)),
        asset_url: asset.and_then(|a| a["browser_download_url"].as_str().map(str::to_string)),
        asset_size: asset.and_then(|a| a["size"].as_u64()).unwrap_or(0),
        channel: channel.to_string(),
    })
}

/// Downloads the newest installer into %TEMP% and starts it. The installer itself stops this
/// process while it replaces the files, so nothing else is needed here.
pub async fn install(app: &SharedApp) -> Result<String, String> {
    let info = check(app).await?;
    if !info.newer {
        return Err("Обновлений нет — у вас последняя версия.".into());
    }
    let asset_url = info.asset_url.clone().ok_or("В релизе нет установщика для Windows.")?;
    let response = app
        .http
        .get(&asset_url)
        .timeout(Duration::from_secs(600))
        .header("user-agent", "TokenHub")
        .send()
        .await
        .map_err(|_| "Не удалось скачать установщик.".to_string())?;
    if !response.status().is_success() {
        return Err(format!("Скачивание сорвалось: HTTP {}.", response.status().as_u16()));
    }
    let bytes = response.bytes().await.map_err(|_| "Установщик не получен полностью.".to_string())?;
    let name = info.asset_name.clone().unwrap_or_else(|| "TokenHub-setup.exe".into());
    let path = std::env::temp_dir().join(name);
    std::fs::write(&path, &bytes).map_err(|e| format!("Не удалось сохранить установщик: {e}"))?;

    // The installer skips the copy while TokenHub.exe is alive, so a detached helper waits for
    // this process to be gone, installs silently, then brings the app back. It outlives us:
    // the installer terminates this process by name, not its children.
    let app = std::env::current_exe().map_err(|e| e.to_string())?;
    let quote = |value: &std::path::Path| value.display().to_string().replace('\'', "''");
    let script = format!(
        "Start-Sleep -Seconds 3\n\
         Start-Process -FilePath '{}' -ArgumentList '/S' -Wait\n\
         Start-Process -FilePath '{}'",
        quote(&path),
        quote(&app)
    );
    let encoded = crate::psscript::encode(&script);
    crate::opencode::hidden(std::process::Command::new("powershell"))
        .args(["-NoProfile", "-WindowStyle", "Hidden", "-EncodedCommand", &encoded])
        .spawn()
        .map_err(|e| format!("Не удалось запустить установщик: {e}"))?;

    Ok(format!("Обновление {} ставится — приложение закроется и вернётся само", info.latest))
}
