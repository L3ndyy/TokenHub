//! Update check against the project's GitHub releases, plus download-and-run.
//! The installer is streamed to `%TEMP%`, its SHA-256 must match the GitHub asset
//! digest, and an Authenticode signature (when the installer carries one) is verified
//! with WinVerifyTrust before launch. The UI receives `update-progress` events.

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
    (
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
    )
}

fn is_preview_tag(tag: &str) -> bool {
    let lower = tag.to_lowercase();
    ["preview", "beta", "rc", "alpha"]
        .iter()
        .any(|marker| lower.contains(marker))
}

fn is_preview_release(release: &serde_json::Value) -> bool {
    release["prerelease"].as_bool() == Some(true)
        || is_preview_tag(release["tag_name"].as_str().unwrap_or(""))
}

fn is_preview_asset(name: &str) -> bool {
    let lower = name.to_lowercase();
    ["preview", "beta", "rc", "alpha"]
        .iter()
        .any(|marker| lower.contains(marker))
}

fn pick_asset(assets: &[serde_json::Value], channel: &str) -> Option<serde_json::Value> {
    let pick = |needle: &str, allow_preview: bool| {
        assets.iter().find(|asset| {
            asset["name"]
                .as_str()
                .map(|name| {
                    let lower = name.to_lowercase();
                    lower.contains(needle)
                        && lower.ends_with(".exe")
                        && (allow_preview || !is_preview_asset(name))
                })
                .unwrap_or(false)
        })
    };
    if channel == "preview" {
        pick("preview_x64-setup", true)
            .or_else(|| pick("x64-setup", false))
            .or_else(|| pick("-setup", false))
    } else {
        pick("x64-setup", false).or_else(|| pick("-setup", false))
    }
    .cloned()
}

/// Keeps only a plain `.exe` file name so a release asset can never escape %TEMP%.
fn safe_installer_name(raw: &str) -> String {
    let base = raw.rsplit(['/', '\\']).next().unwrap_or("");
    let cleaned: String = base
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ' '))
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    let lower = trimmed.to_lowercase();
    if trimmed.is_empty() || !lower.ends_with(".exe") || trimmed.contains("..") {
        return "TokenHub-setup.exe".into();
    }
    trimmed.to_string()
}

/// Newer when the numeric part is higher, or equal with a higher build suffix.
fn is_newer(latest: &str, current: &str) -> bool {
    let (l, c) = (version_tuple(latest), version_tuple(current));
    if l != c {
        return l > c;
    }
    let marker = |text: &str| {
        let lower = text.to_lowercase();
        if lower.contains("beta") {
            1
        } else if lower.contains("preview") {
            2
        } else {
            3
        }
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
        return Err(format!(
            "GitHub ответил ошибкой {}.",
            response.status().as_u16()
        ));
    }
    let releases: Vec<serde_json::Value> = response
        .json()
        .await
        .map_err(|_| "Некорректный ответ GitHub.".to_string())?;
    let current = current_version();
    let wanted_preview = app
        .settings
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .update_channel
        == "preview";
    let published: Vec<&serde_json::Value> = releases
        .iter()
        .filter(|release| release["draft"].as_bool() != Some(true))
        .filter(|release| wanted_preview || !is_preview_release(release))
        .collect();
    if published.is_empty() {
        return Err(if wanted_preview {
            "Пока нет ни одного опубликованного релиза.".into()
        } else {
            "Стабильных обновлений пока нет.".into()
        });
    }
    let newest = published
        .into_iter()
        .max_by_key(|release| {
            release["tag_name"]
                .as_str()
                .map(version_tuple)
                .unwrap_or((0, 0, 0))
        })
        .ok_or("Пока нет ни одного релиза.")?;

    let tag = newest["tag_name"].as_str().unwrap_or("").to_string();
    let channel = if is_preview_release(newest) {
        "preview"
    } else {
        "stable"
    };
    let (major, minor, patch) = version_tuple(&tag);
    let assets = newest["assets"].as_array().cloned().unwrap_or_default();
    let asset = pick_asset(&assets, channel);
    let digest = asset
        .as_ref()
        .and_then(|a| a["digest"].as_str())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);

    Ok(UpdateInfo {
        current: current.clone(),
        latest: format!("{major}.{minor}.{patch}"),
        newer: is_newer(&tag, &current),
        tag,
        url: newest["html_url"]
            .as_str()
            .unwrap_or(&format!("https://github.com/{REPO}/releases"))
            .to_string(),
        notes: newest["body"]
            .as_str()
            .unwrap_or("")
            .chars()
            .take(1500)
            .collect(),
        published_at: newest["published_at"].as_str().map(str::to_string),
        asset_name: asset
            .as_ref()
            .and_then(|a| a["name"].as_str().map(str::to_string)),
        asset_url: asset
            .as_ref()
            .and_then(|a| a["browser_download_url"].as_str().map(str::to_string)),
        asset_size: asset.as_ref().and_then(|a| a["size"].as_u64()).unwrap_or(0),
        asset_digest: digest,
        channel: channel.to_string(),
    })
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// Expected lowercase SHA-256 from a GitHub asset digest (`sha256:<64 hex>`).
fn expected_sha256(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    let value = trimmed
        .strip_prefix("sha256:")
        .unwrap_or(trimmed)
        .to_lowercase();
    if value.len() == 64 && value.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        Some(value)
    } else {
        None
    }
}

enum SignatureStatus {
    Valid,
    Unsigned,
    Invalid(i32),
}

#[cfg(windows)]
fn verify_signature(path: &std::path::Path) -> SignatureStatus {
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;

    const WTD_UI_NONE: u32 = 2;
    const WTD_REVOKE_NONE: u32 = 0;
    const WTD_CHOICE_FILE: u32 = 1;
    const WTD_STATEACTION_VERIFY: u32 = 1;
    const WTD_STATEACTION_CLOSE: u32 = 2;
    const WTD_CACHE_ONLY_URL_RETRIEVAL: u32 = 0x1000;
    const TRUST_E_NOSIGNATURE: i32 = 0x800B0100u32 as i32;
    const TRUST_E_SUBJECT_FORM_UNKNOWN: i32 = 0x800B0003u32 as i32;
    const TRUST_E_PROVIDER_UNKNOWN: i32 = 0x800B0001u32 as i32;

    #[repr(C)]
    struct Guid {
        data1: u32,
        data2: u16,
        data3: u16,
        data4: [u8; 8],
    }
    #[repr(C)]
    struct WinTrustFileInfo {
        cb_struct: u32,
        file_path: *const u16,
        file_handle: *mut c_void,
        known_subject: *mut c_void,
    }
    #[repr(C)]
    struct WinTrustData {
        cb_struct: u32,
        policy_callback_data: *mut c_void,
        sip_client_data: *mut c_void,
        ui_choice: u32,
        revocation_checks: u32,
        union_choice: u32,
        file: *mut WinTrustFileInfo,
        state_action: u32,
        state_data: *mut c_void,
        url_reference: *mut u16,
        prov_flags: u32,
        ui_context: u32,
        signature_settings: *mut c_void,
    }

    #[link(name = "wintrust")]
    extern "system" {
        fn WinVerifyTrust(hwnd: *mut c_void, action: *const Guid, data: *mut c_void) -> i32;
    }

    const ACTION: Guid = Guid {
        data1: 0x00AA_C56B,
        data2: 0xCD44,
        data3: 0x11D0,
        data4: [0x8C, 0xC2, 0x00, 0xC0, 0x4F, 0xC2, 0x95, 0xEE],
    };

    let wide: Vec<u16> = path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let mut file = WinTrustFileInfo {
        cb_struct: std::mem::size_of::<WinTrustFileInfo>() as u32,
        file_path: wide.as_ptr(),
        file_handle: std::ptr::null_mut(),
        known_subject: std::ptr::null_mut(),
    };
    let mut data = WinTrustData {
        cb_struct: std::mem::size_of::<WinTrustData>() as u32,
        policy_callback_data: std::ptr::null_mut(),
        sip_client_data: std::ptr::null_mut(),
        ui_choice: WTD_UI_NONE,
        revocation_checks: WTD_REVOKE_NONE,
        union_choice: WTD_CHOICE_FILE,
        file: &mut file,
        state_action: WTD_STATEACTION_VERIFY,
        state_data: std::ptr::null_mut(),
        url_reference: std::ptr::null_mut(),
        prov_flags: WTD_CACHE_ONLY_URL_RETRIEVAL,
        ui_context: 0,
        signature_settings: std::ptr::null_mut(),
    };
    let result = unsafe {
        WinVerifyTrust(
            std::ptr::null_mut(),
            &ACTION,
            &mut data as *mut WinTrustData as *mut c_void,
        )
    };
    data.state_action = WTD_STATEACTION_CLOSE;
    unsafe {
        WinVerifyTrust(
            std::ptr::null_mut(),
            &ACTION,
            &mut data as *mut WinTrustData as *mut c_void,
        );
    }
    match result {
        0 => SignatureStatus::Valid,
        TRUST_E_NOSIGNATURE | TRUST_E_SUBJECT_FORM_UNKNOWN | TRUST_E_PROVIDER_UNKNOWN => {
            SignatureStatus::Unsigned
        }
        other => SignatureStatus::Invalid(other),
    }
}

#[cfg(not(windows))]
fn verify_signature(_path: &std::path::Path) -> SignatureStatus {
    SignatureStatus::Unsigned
}

/// Downloads the newest installer into %TEMP%, verifies its SHA-256 and starts it. The
/// installer itself stops this process while it replaces the files.
pub async fn install(
    app: &SharedApp,
    emitter: Option<&tauri::AppHandle>,
) -> Result<String, String> {
    let info = check(app).await?;
    if !info.newer {
        return Err("Обновлений нет — у вас последняя версия.".into());
    }
    let asset_url = info
        .asset_url
        .clone()
        .ok_or("В релизе нет установщика для Windows.")?;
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
        return Err(format!(
            "Скачивание сорвалось: HTTP {}.",
            response.status().as_u16()
        ));
    }
    let name = safe_installer_name(info.asset_name.as_deref().unwrap_or("TokenHub-setup.exe"));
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
                crate::logs::error(
                    &app.dir,
                    "updates::download",
                    &format!("поток прерван: {err}"),
                );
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
            let percent = downloaded
                .saturating_mul(100)
                .checked_div(total)
                .unwrap_or(0)
                .min(100) as u8;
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
    let fail_verify = |app: &SharedApp, message: &str, log: &str| {
        let _ = std::fs::remove_file(&path);
        crate::logs::error(&app.dir, "updates::verify", log);
        emit_progress(
            emitter,
            UpdateProgress {
                stage: "error".into(),
                downloaded,
                total,
                percent: 100,
                message: message.to_string(),
            },
        );
        message.to_string()
    };
    let Some(expected_raw) = info.asset_digest.as_deref() else {
        return Err(fail_verify(
            app,
            "В релизе не опубликована контрольная сумма SHA-256 — установка отменена.",
            "digest не опубликован",
        ));
    };
    let Some(expected) = expected_sha256(expected_raw) else {
        return Err(fail_verify(
            app,
            "Контрольная сумма установщика в релизе некорректна — установка отменена.",
            &format!("некорректный digest: {expected_raw}"),
        ));
    };
    if expected != computed {
        return Err(fail_verify(
            app,
            "Контрольная сумма установщика не совпала — загрузка отменена.",
            &format!("SHA-256 не совпал: ожидалось {expected}, получено {computed}"),
        ));
    }
    crate::logs::info(
        &app.dir,
        "updates::verify",
        &format!("SHA-256 подтверждён: {computed}"),
    );

    emit_progress(
        emitter,
        UpdateProgress {
            stage: "verify".into(),
            downloaded,
            total,
            percent: 100,
            message: "Проверяем цифровую подпись установщика…".into(),
        },
    );
    match verify_signature(&path) {
        SignatureStatus::Valid => {
            crate::logs::info(
                &app.dir,
                "updates::verify",
                "подпись Authenticode действительна",
            );
        }
        SignatureStatus::Unsigned => {
            crate::logs::info(
                &app.dir,
                "updates::verify",
                "подпись Authenticode отсутствует — установка продолжается после проверки SHA-256",
            );
        }
        SignatureStatus::Invalid(code) => {
            return Err(fail_verify(
                app,
                "Цифровая подпись установщика недействительна — установка отменена.",
                &format!("Authenticode отклонён: 0x{:08X}", code as u32),
            ));
        }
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
        .args([
            "-NoProfile",
            "-WindowStyle",
            "Hidden",
            "-EncodedCommand",
            &encoded,
        ])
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
            message: format!(
                "Устанавливаем TokenHub {} — окно закроется и вернётся само",
                info.latest
            ),
        },
    );
    crate::logs::info(
        &app.dir,
        "updates::install",
        &format!("запущена установка {}", info.tag),
    );
    Ok(format!(
        "Обновление {} ставится — приложение закроется и вернётся само",
        info.latest
    ))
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

    #[test]
    fn stable_channel_never_picks_preview_asset() {
        let assets = vec![
            serde_json::json!({ "name": "TokenHub_1.15.0_preview_x64-setup.exe" }),
            serde_json::json!({ "name": "TokenHub_1.15.0_x64-setup.exe" }),
        ];
        let stable = pick_asset(&assets, "stable").unwrap();
        assert_eq!(stable["name"], "TokenHub_1.15.0_x64-setup.exe");
        let preview = pick_asset(&assets, "preview").unwrap();
        assert_eq!(preview["name"], "TokenHub_1.15.0_preview_x64-setup.exe");

        let preview_only = vec![serde_json::json!({
            "name": "TokenHub_1.15.0_preview_x64-setup.exe"
        })];
        assert!(pick_asset(&preview_only, "stable").is_none());
    }

    #[test]
    fn prerelease_flag_marks_release_preview() {
        let flagged = serde_json::json!({
            "tag_name": "v1.15.0",
            "prerelease": true
        });
        assert!(is_preview_release(&flagged));
        let stable = serde_json::json!({
            "tag_name": "v1.15.0",
            "prerelease": false
        });
        assert!(!is_preview_release(&stable));
    }

    #[test]
    fn installer_name_is_sanitized() {
        assert_eq!(
            safe_installer_name("TokenHub_1.15.0_x64-setup.exe"),
            "TokenHub_1.15.0_x64-setup.exe"
        );
        assert_eq!(safe_installer_name("..\\..\\evil.exe"), "evil.exe");
        assert_eq!(
            safe_installer_name("dir/sub/TokenHub-setup.exe"),
            "TokenHub-setup.exe"
        );
        assert_eq!(safe_installer_name("..\\..\\"), "TokenHub-setup.exe");
        assert_eq!(safe_installer_name("evil.bat"), "TokenHub-setup.exe");
        assert_eq!(safe_installer_name("a..b.exe"), "TokenHub-setup.exe");
    }

    #[test]
    fn digest_must_be_sha256_hex() {
        let good = "a".repeat(64);
        assert_eq!(
            expected_sha256(&format!("sha256:{good}")),
            Some(good.clone())
        );
        assert_eq!(expected_sha256(&good), Some(good));
        assert_eq!(expected_sha256("sha256:xyz"), None);
        assert_eq!(expected_sha256(""), None);
    }
}
