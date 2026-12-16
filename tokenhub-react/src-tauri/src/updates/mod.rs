//! Update check against the project's GitHub releases, plus download-and-run.
//! The installer is streamed to `%TEMP%`, its SHA-256 is checked against the
//! GitHub asset digest (when the release publishes one) and the UI receives
//! progress events `update-progress` on the way.

use crate::SharedApp;
use futures_util::StreamExt;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::time::{Duration, Instant};
use tauri::Emitter;

const REPO: &str = "L3ndyy/TokenHub";
const API: &str = "https://api.github.com/repos/L3ndyy/TokenHub/releases?per_page=20";
pub const PROGRESS_EVENT: &str = "update-progress";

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
    pub asset_digest: Option<String>,
    pub channel: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgress {
    pub stage: String,
    pub downloaded: u64,
    pub total: u64,
    pub percent: u8,
    pub message: String,
}

fn emit_progress(emitter: Option<&tauri::AppHandle>, progress: UpdateProgress) {
    if let Some(handle) = emitter {
        let _ = handle.emit(PROGRESS_EVENT, progress);
    }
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

fn is_preview_tag(tag: &str) -> bool {
    let lower = tag.to_lowercase();
    ["preview", "beta", "rc", "alpha"].iter().any(|marker| lower.contains(marker))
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
    let response = match app
        .http
        .get(API)
        .timeout(Duration::from_secs(15))
        .header("user-agent", "TokenHub")
        .header("accept", "application/vnd.github+json")
        .send()
        .await
    {
        Ok(response) => response,
        Err(err) => {
            let message = "Не удалось проверить обновления — нет связи с GitHub.".to_string();
            crate::logs::error(&app.dir, "updates::check", &format!("{message} ({err})"));
            return Err(message);
        }
    };
    if !response.status().is_success() {
        return Err(format!("GitHub ответил ошибкой {}.", response.status().as_u16()));
    }
    let releases: Vec<serde_json::Value> = response
        .json()
        .await
        .map_err(|_| "Некорректный ответ GitHub.".to_string())?;
    let current = current_version();
    let wanted_preview = app.settings.read().unwrap().update_channel == "preview";
    let published: Vec<&serde_json::Value> = releases
        .iter()
        .filter(|release| release["draft"].as_bool() != Some(true))
        .filter(|release| {
            let tag = release["tag_name"].as_str().unwrap_or("");
            if wanted_preview { true } else { !is_preview_tag(tag) }
        })
        .collect();
    // A missing stable build must not block updates: fall back to every published release.
    let pool: Vec<&serde_json::Value> = if published.is_empty() {
        releases.iter().filter(|release| release["draft"].as_bool() != Some(true)).collect()
    } else {
        published
    };
    let newest = pool
        .into_iter()
        .max_by_key(|release| release["tag_name"].as_str().map(version_tuple).unwrap_or((0, 0, 0)))
        .ok_or("Пока нет ни одного релиза.")?;

    let tag = newest["tag_name"].as_str().unwrap_or("").to_string();
    let channel = if is_preview_tag(&tag) { "preview" } else { "stable" };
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
    let digest = asset
        .and_then(|a| a["digest"].as_str())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);

    Ok(UpdateInfo {
        current: current.clone(),
        latest: format!("{major}.{minor}.{patch}"),
        newer: is_newer(&tag, &current),
        tag,
        url: newest["html_url"].as_str().unwrap_or(&format!("https://github.com/{REPO}/releases")).to_string(),
        notes: newest["body"].as_str().unwrap_or("").chars().take(1500).collect(),
        published_at: newest["published_at"].as_str().map(str::to_string),
        asset_name: asset.and_then(|a| a["name"].as_str().map(str::to_string)),
        asset_url: asset.and_then(|a| a["browser_download_url"].as_str().map(str::to_string)),
        asset_size: asset.and_then(|a| a["size"].as_u64()).unwrap_or(0),
        asset_digest: digest,
        channel: channel.to_string(),
    })
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// Downloads the newest installer into %TEMP%, verifies its SHA-256 and starts it. The
/// installer itself stops this process while it replaces the files.
pub async fn install(app: &SharedApp, emitter: Option<&tauri::AppHandle>) -> Result<String, String> {
    let info = check(app).await?;
    if !info.newer {
        return Err("Обновлений нет — у вас последняя версия.".into());
    }
    let asset_url = info.asset_url.clone().ok_or("В релизе нет установщика для Windows.")?;
    let total = info.asset_size;
    emit_progress(
        emitter,
        UpdateProgress {
            stage: "download".into(),
            downloaded: 0,
            total,
            percent: 0,
            message: format!("Скачиваем TokenHub {}…", info.latest),
        },
    );
    let response = match app
        .http
        .get(&asset_url)
        .timeout(Duration::from_secs(600))
        .header("user-agent", "TokenHub")
        .send()
        .await
    {
        Ok(response) => response,
        Err(err) => {
            crate::logs::error(&app.dir, "updates::download", &format!("{err}"));
            return Err("Не удалось скачать установщик.".to_string());
        }
    };
    if !response.status().is_success() {
        return Err(format!("Скачивание сорвалось: HTTP {}.", response.status().as_u16()));
    }
    let name = info.asset_name.clone().unwrap_or_else(|| "TokenHub-setup.exe".into());
    let path = std::env::temp_dir().join(name);
    let mut file = tokio::fs::File::create(&path)
        .await
        .map_err(|e| format!("Не удалось сохранить установщик: {e}"))?;
    let mut stream = response.bytes_stream();
    let mut hasher = Sha256::new();
    let mut downloaded: u64 = 0;
    let mut last_emit = Instant::now();
    while let Some(chunk) = stream.next().await {
        let chunk = match chunk {
            Ok(chunk) => chunk,
            Err(err) => {
                let _ = tokio::fs::remove_file(&path).await;
                crate::logs::error(&app.dir, "updates::download", &format!("поток прерван: {err}"));
                return Err("Установщик не получен полностью.".into());
            }
        };
        hasher.update(&chunk);
        tokio::io::AsyncWriteExt::write_all(&mut file, &chunk)
            .await
            .map_err(|e| format!("Не удалось записать установщик: {e}"))?;
        downloaded += chunk.len() as u64;
        if last_emit.elapsed() >= Duration::from_millis(120) || (total > 0 && downloaded >= total) {
            last_emit = Instant::now();
            let percent = if total > 0 { ((downloaded.saturating_mul(100) / total).min(100)) as u8 } else { 0 };
            emit_progress(
                emitter,
                UpdateProgress {
                    stage: "download".into(),
                    downloaded,
                    total,
                    percent,
                    message: format!("Скачано {} МБ", downloaded / (1024 * 1024)),
                },
            );
        }
    }
    let _ = tokio::io::AsyncWriteExt::flush(&mut file).await;
    drop(file);

    let computed = hex(&hasher.finalize());
    emit_progress(
        emitter,
        UpdateProgress {
            stage: "verify".into(),
            downloaded,
            total,
            percent: 100,
            message: "Проверяем контрольную сумму SHA-256…".into(),
        },
    );
    if let Some(expected_raw) = &info.asset_digest {
        let expected = expected_raw.strip_prefix("sha256:").unwrap_or(expected_raw).to_lowercase();
        if expected != computed {
            let _ = std::fs::remove_file(&path);
            let message = "Контрольная сумма установщика не совпала — загрузка отменена.".to_string();
            crate::logs::error(
                &app.dir,
                "updates::verify",
                &format!("SHA-256 не совпал: ожидалось {expected}, получено {computed}"),
            );
            emit_progress(
                emitter,
                UpdateProgress {
                    stage: "error".into(),
                    downloaded,
                    total,
                    percent: 100,
                    message: message.clone(),
                },
            );
            return Err(message);
        }
        crate::logs::info(&app.dir, "updates::verify", &format!("SHA-256 подтверждён: {computed}"));
    } else {
        // The release does not publish a digest (older GitHub assets): record what we got.
        crate::logs::info(
            &app.dir,
            "updates::verify",
            &format!("digest не опубликован, посчитан SHA-256: {computed}"),
        );
    }

    // The installer skips the copy while TokenHub.exe is alive, so a detached helper waits for
    // this process to be gone, installs silently, then brings the app back. It outlives us:
    // the installer terminates this process by name, not its children.
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let quote = |value: &std::path::Path| value.display().to_string().replace('\'', "''");
    let script = format!(
        "Start-Sleep -Seconds 3\n\
         Start-Process -FilePath '{}' -ArgumentList '/S' -Wait\n\
         Start-Process -FilePath '{}'",
        quote(&path),
        quote(&exe)
    );
    let encoded = crate::psscript::encode(&script);
    crate::opencode::hidden(std::process::Command::new("powershell"))
        .args(["-NoProfile", "-WindowStyle", "Hidden", "-EncodedCommand", &encoded])
        .spawn()
        .map_err(|e| {
            crate::logs::error(&app.dir, "updates::launch", &e.to_string());
            format!("Не удалось запустить установщик: {e}")
        })?;

    emit_progress(
        emitter,
        UpdateProgress {
            stage: "installing".into(),
            downloaded,
            total,
            percent: 100,
            message: format!("Устанавливаем TokenHub {} — окно закроется и вернётся само", info.latest),
        },
    );
    crate::logs::info(&app.dir, "updates::install", &format!("запущена установка {}", info.tag));
    Ok(format!("Обновление {} ставится — приложение закроется и вернётся само", info.latest))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_order_is_numeric() {
        assert!(is_newer("v1.15.0", "1.14.8"));
        assert!(!is_newer("v1.14.8", "1.14.8"));
        assert!(is_newer("v1.10.0", "1.9.9"));
        assert!(is_newer("v1.15.0", "v1.15.0-preview"));
        assert!(!is_newer("v1.15.0-preview", "v1.15.0"));
    }

    #[test]
    fn preview_tags_are_recognised() {
        assert!(is_preview_tag("v1.15.0-preview"));
        assert!(is_preview_tag("v1.15.0-beta.1"));
        assert!(!is_preview_tag("v1.15.0"));
        assert_eq!(version_tuple("v1.15.3-rc1"), (1, 15, 3));
    }
}
