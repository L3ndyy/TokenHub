//! `opencode.json` writing (merge, backup) and process launching — port of
//! TokenHub/Services/OpenCodeConfig.cs and Launcher.cs.

use crate::settings::AppSettings;
use serde::Serialize;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};

/// Windows: every helper process runs without a console window. Without this flag
/// `tasklist` / `taskkill` / `explorer` flash a black console window for a frame,
/// which is exactly the flicker that shows up when a screen switches.
pub fn hidden(mut command: Command) -> Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

pub fn output_hidden(program: &str, args: &[&str]) -> std::io::Result<Output> {
    hidden(Command::new(program)).args(args).output()
}

pub fn spawn_hidden(program: &str) -> std::io::Result<()> {
    hidden(Command::new(program))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
}

pub fn config_path() -> Option<PathBuf> {
    let home = dirs::home_dir()?;
    Some(home.join(".config").join("opencode").join("opencode.json"))
}

pub fn opencode_exe() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(local) = dirs::data_local_dir() {
        let dir = local.join("Programs").join("ai.opencode.desktop");
        // Current builds ship opencode-desktop.exe; older ones used OpenCode.exe.
        candidates.push(dir.join("opencode-desktop.exe"));
        candidates.push(dir.join("OpenCode.exe"));
    }
    // The CLI lives in a versioned folder under Roaming; pick the newest one so a
    // version bump in OpenCode does not hide an installed copy.
    if let Some(roaming) = dirs::data_dir() {
        let root = roaming.join("ai.opencode.desktop").join("cli");
        let mut newest: Option<(std::time::SystemTime, PathBuf)> = None;
        if let Ok(entries) = std::fs::read_dir(root) {
            for entry in entries.flatten() {
                let exe = entry.path().join("opencode-cli.exe");
                if !exe.is_file() {
                    continue;
                }
                let stamp = std::fs::metadata(&exe)
                    .and_then(|meta| meta.modified())
                    .unwrap_or(std::time::UNIX_EPOCH);
                if newest.as_ref().is_none_or(|(best, _)| stamp > *best) {
                    newest = Some((stamp, exe));
                }
            }
        }
        if let Some((_, exe)) = newest {
            candidates.push(exe);
        }
    }
    if let Some(local) = dirs::data_local_dir() {
        candidates.push(
            local
                .join("Programs")
                .join("ai.opencode.desktop")
                .join("opencode-cli.exe"),
        );
    }
    candidates.into_iter().find(|p| p.exists())
}

pub fn opencode_running() -> bool {
    let output = output_hidden("tasklist", &["/NH"]);
    match output {
        Ok(output) => {
            let text = String::from_utf8_lossy(&output.stdout).to_lowercase();
            ["opencode-desktop.exe", "opencode.exe", "opencode-cli.exe"]
                .iter()
                .any(|name| text.lines().any(|line| line.contains(name)))
        }
        Err(_) => false,
    }
}

/// `tasklist` costs tens of milliseconds and used to run on every UI render, so the
/// answer is cached for a few seconds.
pub fn running_cached(app: &crate::App) -> bool {
    let mut cache = app.running_cache.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((value, at)) = *cache {
        if at.elapsed() < std::time::Duration::from_secs(5) {
            return value;
        }
    }
    let value = opencode_running();
    *cache = Some((value, std::time::Instant::now()));
    value
}

fn read_node(path: &Path) -> Result<Value, String> {
    let raw = match std::fs::read_to_string(path) {
        Ok(raw) => raw,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(json!({})),
        Err(err) => {
            return Err(format!(
                "Не удалось прочитать {}: {err}",
                path.display()
            ))
        }
    };
    if raw.trim().is_empty() {
        return Ok(json!({}));
    }
    serde_json::from_str::<Value>(&strip_comments(&raw)).map_err(|err| {
        format!(
            "Файл {} содержит некорректный JSON: {err}",
            path.display()
        )
    })
}

/// `opencode.json` allows comments and trailing commas; be forgiving before parsing.
fn strip_comments(raw: &str) -> String {
    let mut without_comments = String::with_capacity(raw.len());
    let mut in_string = false;
    let mut escaped = false;
    let mut chars = raw.chars().peekable();
    while let Some(c) = chars.next() {
        if in_string {
            without_comments.push(c);
            if escaped {
                escaped = false;
            } else if c == '\\' {
                escaped = true;
            } else if c == '"' {
                in_string = false;
            }
            continue;
        }
        if c == '"' {
            in_string = true;
            without_comments.push(c);
            continue;
        }
        if c == '/' && chars.peek() == Some(&'/') {
            chars.next();
            for next in chars.by_ref() {
                if next == '\n' {
                    without_comments.push('\n');
                    break;
                }
            }
            continue;
        }
        if c == '/' && chars.peek() == Some(&'*') {
            chars.next();
            let mut prev = '\0';
            for next in chars.by_ref() {
                if prev == '*' && next == '/' {
                    break;
                }
                if next == '\n' {
                    without_comments.push('\n');
                }
                prev = next;
            }
            continue;
        }
        without_comments.push(c);
    }

    // Second pass: drop commas directly before a closing bracket/brace, outside strings.
    let chars: Vec<char> = without_comments.chars().collect();
    let mut out = String::with_capacity(without_comments.len());
    let mut in_string = false;
    let mut escaped = false;
    let mut index = 0;
    while index < chars.len() {
        let c = chars[index];
        if in_string {
            out.push(c);
            if escaped {
                escaped = false;
            } else if c == '\\' {
                escaped = true;
            } else if c == '"' {
                in_string = false;
            }
            index += 1;
            continue;
        }
        if c == '"' {
            in_string = true;
            out.push(c);
            index += 1;
            continue;
        }
        if c == ',' {
            let mut look = index + 1;
            while look < chars.len() && chars[look].is_whitespace() {
                look += 1;
            }
            if look < chars.len() && (chars[look] == '}' || chars[look] == ']') {
                index += 1;
                continue;
            }
        }
        out.push(c);
        index += 1;
    }
    out
}

const KEEP_BACKUPS: usize = 5;

fn backup(path: &Path, dir: &Path) -> Result<Option<PathBuf>, String> {
    if !path.exists() {
        return Ok(None);
    }
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    let mut target = dir.join(format!("opencode.json.backup-{stamp}"));
    let mut suffix = 1;
    while target.exists() {
        target = dir.join(format!("opencode.json.backup-{stamp}-{suffix}"));
        suffix += 1;
    }
    std::fs::copy(path, &target).map_err(|e| {
        format!(
            "Не удалось сделать резервную копию {}: {e}",
            path.display()
        )
    })?;
    prune_backups(dir);
    Ok(Some(target))
}

fn prune_backups(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let mut backups: Vec<PathBuf> = entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .map(|name| name.starts_with("opencode.json.backup-"))
                .unwrap_or(false)
        })
        .collect();
    if backups.len() <= KEEP_BACKUPS {
        return;
    }
    backups.sort();
    let remove_count = backups.len() - KEEP_BACKUPS;
    for old in backups.into_iter().take(remove_count) {
        let _ = std::fs::remove_file(old);
    }
}

fn write(path: &Path, node: &Value) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string_pretty(node).map_err(|e| e.to_string())?;
    let parent = path.parent().unwrap_or_else(|| Path::new("."));
    let tmp = parent.join(format!(
        ".opencode.json.tmp-{}-{}",
        std::process::id(),
        uuid::Uuid::new_v4().simple()
    ));
    if let Err(err) = std::fs::write(&tmp, text) {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("Не удалось записать {}: {err}", path.display()));
    }
    if let Err(err) = std::fs::rename(&tmp, path) {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("Не удалось заменить {}: {err}", path.display()));
    }
    Ok(())
}

pub fn default_models() -> Value {
    json!({
        "deepseek-v4.1-flash:free": { "name": "DeepSeek V4.1 Flash (free)" },
        "deepseek-v4-flash:free": { "name": "DeepSeek V4 Flash (free)" }
    })
}

/// OpenCode ships built-in catalogs for `tokenharbor` and `nvidia` (93 + 17 models). Using
/// those ids for our local pool made OpenCode show the whole upstream catalog under our
/// provider name, so the pool gets its own ids and the built-ins are disabled.
pub const POOL_PROVIDER_ID: &str = "tokenhub";
pub const POOL_NVIDIA_PROVIDER_ID: &str = "tokenhub-nvidia";
const LEGACY_PROVIDER_IDS: [&str; 2] = ["tokenharbor", "nvidia"];

fn nvidia_models() -> Value {
    json!({
        "nvidia/nemotron-3-ultra-550b-a55b": { "name": "Nemotron 3 Ultra" },
        "nvidia/nemotron-3.5-super-vl-120b-a12b": { "name": "Nemotron 3.5 Super VL" },
        "nvidia/nemotron-3.5-lightning-30b-a3b": { "name": "Nemotron 3.5 Lightning" },
        "minimaxai/minimax-m3.1-flash": { "name": "MiniMax M3.1 Flash" }
    })
}

fn pool_root(base_url: &str) -> Option<String> {
    if !(base_url.starts_with("http://127.0.0.1") || base_url.starts_with("http://localhost")) {
        return None;
    }
    base_url.strip_suffix("/v1").map(|s| s.to_string())
}

/// Merges a provider block without dropping anything the user already had there.
fn merge_provider(
    node: &mut Value,
    id: &str,
    display_name: &str,
    base_url: &str,
    api_key: &str,
    models: Value,
) {
    if !node["provider"][id].is_object() {
        node["provider"][id] = json!({});
    }
    let provider = &mut node["provider"][id];
    if provider["npm"].is_null() {
        provider["npm"] = json!("@ai-sdk/openai-compatible");
    }
    provider["name"] = json!(display_name);
    if !provider["options"].is_object() {
        provider["options"] = json!({});
    }
    provider["options"]["baseURL"] = json!(base_url);
    if !api_key.is_empty() {
        provider["options"]["apiKey"] = json!(api_key);
    }
    // Keep the user's own model list when it is already there.
    if !provider["models"].is_object() {
        provider["models"] = models;
    }
}

fn local_url(value: &str) -> bool {
    value.starts_with("http://127.0.0.1") || value.starts_with("http://localhost")
}

fn is_our_legacy_provider(provider: &Value) -> bool {
    let base = provider["options"]["baseURL"].as_str().unwrap_or("");
    let name = provider["name"].as_str().unwrap_or("");
    local_url(base) || name == "Token Hub"
}

fn disable_builtin_providers(node: &mut Value, ids: &[String]) {
    if ids.is_empty() {
        return;
    }
    if !node["disabled_providers"].is_array() {
        node["disabled_providers"] = json!([]);
    }
    let Some(list) = node["disabled_providers"].as_array_mut() else {
        return;
    };
    for id in ids {
        if !list.iter().any(|item| item.as_str() == Some(id.as_str())) {
            list.push(json!(id));
        }
    }
}

/// A provider the user owns may share the legacy id; make sure it stays enabled.
fn enable_provider(node: &mut Value, id: &str) {
    if let Some(list) = node["disabled_providers"].as_array_mut() {
        list.retain(|item| item.as_str() != Some(id));
    }
}

/// Removes the old `tokenharbor` / `nvidia` pool entries and disables the built-in catalogs
/// that share those ids. A provider the user configured themselves is never touched.
fn cleanup_legacy_providers(node: &mut Value) {
    if !node["provider"].is_object() {
        node["provider"] = json!({});
    }
    let mut disable = Vec::new();
    let mut enable = Vec::new();
    if let Some(providers) = node["provider"].as_object_mut() {
        for id in LEGACY_PROVIDER_IDS {
            match providers.get(id) {
                Some(existing) if is_our_legacy_provider(existing) => {
                    providers.remove(id);
                    disable.push(id.to_string());
                }
                Some(_) => enable.push(id.to_string()),
                None => disable.push(id.to_string()),
            }
        }
    }
    for id in enable {
        enable_provider(node, &id);
    }
    disable_builtin_providers(node, &disable);
}

fn migrate_model_ref(model: &str) -> String {
    if let Some(rest) = model.strip_prefix("tokenharbor/") {
        format!("{POOL_PROVIDER_ID}/{rest}")
    } else {
        model.to_string()
    }
}

fn apply_provider(node: &mut Value, base_url: &str, api_key: &str, model: &str) {
    if !node.is_object() {
        *node = json!({});
    }
    if node.get("$schema").is_none() {
        node["$schema"] = json!("https://opencode.ai/config.json");
    }
    cleanup_legacy_providers(node);
    merge_provider(
        node,
        POOL_PROVIDER_ID,
        "Token Hub",
        base_url,
        api_key,
        default_models(),
    );
    if let Some(root) = pool_root(base_url) {
        merge_provider(
            node,
            POOL_NVIDIA_PROVIDER_ID,
            "Token Hub · NVIDIA",
            &format!("{root}/nvidia/v1"),
            api_key,
            nvidia_models(),
        );
    }
    let model = if model.is_empty() {
        "tokenharbor/deepseek-v4.1-flash:free"
    } else {
        model
    };
    node["model"] = json!(migrate_model_ref(model));
    if let Some(small) = node
        .get("small_model")
        .and_then(|value| value.as_str())
        .map(str::to_string)
    {
        node["small_model"] = json!(migrate_model_ref(&small));
    }
}

/// Writes the pool providers into `opencode.json`, migrating the old ids along the way.
pub fn set_provider(
    dir: &Path,
    base_url: &str,
    api_key: &str,
    model: &str,
) -> Result<PathBuf, String> {
    let path = config_path().ok_or("Не найден профиль пользователя")?;
    let mut node = read_node(&path)?;
    backup(&path, dir)?;
    apply_provider(&mut node, base_url, api_key, model);
    write(&path, &node)?;
    Ok(path)
}

fn is_memory_guide(value: &str) -> bool {
    value
        .replace('/', "\\")
        .to_lowercase()
        .ends_with("\\tokenhub\\memory-guide.md")
}

/// Keeps other instruction files, but drops stale TokenHub guides left by older homes/tests
/// and removes duplicates. The current guide is always present exactly once.
fn sanitize_instructions(node: &mut Value, current: &str) {
    let mut kept: Vec<Value> = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    if let Some(items) = node["instructions"].as_array() {
        for item in items {
            let Some(text) = item.as_str() else { continue };
            let key = text.to_lowercase();
            if seen.contains(&key) || (is_memory_guide(text) && !text.eq_ignore_ascii_case(current))
            {
                continue;
            }
            seen.push(key);
            kept.push(json!(text));
        }
    }
    if !seen.iter().any(|key| key == &current.to_lowercase()) {
        kept.push(json!(current));
    }
    node["instructions"] = json!(kept);
}

/// Registers the memory MCP server in `opencode.json` and returns the config path.
pub fn ensure_memory(dir: &Path, exe: &Path, guide: &Path) -> Result<PathBuf, String> {
    let path = config_path().ok_or("Не найден профиль пользователя")?;
    let mut node = read_node(&path)?;
    if !node.is_object() {
        node = json!({});
    }
    let before = node.clone();
    if let Some(parent) = guide.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if !guide.exists() {
        let _ = std::fs::write(guide, MEMORY_GUIDE);
    }
    if !node["mcp"].is_object() {
        node["mcp"] = json!({});
    }
    node["mcp"]["tokenhub-memory"] = json!({
        "type": "local",
        "command": [exe.to_string_lossy(), "--mcp-memory"],
        "enabled": true
    });
    sanitize_instructions(&mut node, &guide.to_string_lossy());
    if node == before {
        return Ok(path);
    }
    backup(&path, dir)?;
    write(&path, &node)?;
    Ok(path)
}

pub const MEMORY_GUIDE: &str = "# TokenHub Memory\n\nOpenCode плагин TokenHub хранит заметки проекта в `%APPDATA%\\TokenHub\\memory.jsonl`.\n\nИнструменты: `memory_search`, `memory_save`, `memory_recent`, `memory_forget`, `memory_stats`.\n";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenCodeStatus {
    pub running: bool,
    pub exe_path: Option<String>,
    pub config_path: Option<String>,
    pub config_exists: bool,
    pub base_url: String,
    pub token_set: bool,
}

pub fn status(settings: &AppSettings, running: bool) -> OpenCodeStatus {
    let config = config_path();
    OpenCodeStatus {
        running,
        exe_path: opencode_exe().map(|p| p.to_string_lossy().to_string()),
        config_exists: config.as_ref().map(|p| p.exists()).unwrap_or(false),
        config_path: config.map(|p| p.to_string_lossy().to_string()),
        base_url: settings.active_base_url(),
        token_set: !settings.proxy_token.is_empty(),
    }
}

pub fn start() -> Result<(), String> {
    let exe = opencode_exe().ok_or("OpenCode не найден на этом компьютере")?;
    let dir = exe.parent().map(|p| p.to_path_buf()).unwrap_or_default();
    hidden(Command::new(&exe))
        .current_dir(dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

pub fn restart() -> Result<(), String> {
    for image in [
        "opencode-desktop.exe",
        "OpenCode.exe",
        "opencode-cli.exe",
        "opencode-pty.exe",
    ] {
        let _ = output_hidden("taskkill", &["/IM", image, "/T", "/F"]);
    }
    std::thread::sleep(std::time::Duration::from_millis(1500));
    start()
}

pub fn open_path(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Err(format!("Не найдено: {}", path.display()));
    }
    hidden(Command::new("explorer"))
        .arg(path)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

pub fn reveal(path: &Path) -> Result<(), String> {
    if !path.exists() {
        if let Some(parent) = path.parent() {
            return open_path(parent);
        }
        return Err(format!("Не найдено: {}", path.display()));
    }
    hidden(Command::new("explorer"))
        .arg(format!("/select,{}", path.display()))
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

fn validate_https_url(url: &str) -> Result<(), String> {
    let rest = url
        .strip_prefix("https://")
        .ok_or("Ссылка должна начинаться с https://")?;
    if rest.is_empty() || rest.starts_with('/') {
        return Err("Некорректная ссылка.".into());
    }
    if url.len() > 2048 {
        return Err("Ссылка слишком длинная.".into());
    }
    if url
        .chars()
        .any(|c| c.is_whitespace() || c.is_control() || matches!(c, '\\' | '"' | '\''))
    {
        return Err("Ссылка содержит недопустимые символы.".into());
    }
    let host = rest
        .split(['/', '?', '#'])
        .next()
        .unwrap_or("")
        .split(':')
        .next()
        .unwrap_or("");
    if host.is_empty()
        || host.starts_with('.')
        || host.ends_with('.')
        || host.contains("..")
        || host.contains('@')
    {
        return Err("Некорректный адрес ссылки.".into());
    }
    Ok(())
}

pub fn open_url(url: &str) -> Result<(), String> {
    let trimmed = url.trim();
    validate_https_url(trimmed)?;
    #[cfg(windows)]
    {
        use std::ffi::c_void;
        use std::os::windows::ffi::OsStrExt;

        #[link(name = "shell32")]
        extern "system" {
            fn ShellExecuteW(
                hwnd: *mut c_void,
                operation: *const u16,
                file: *const u16,
                parameters: *const u16,
                directory: *const u16,
                show_cmd: i32,
            ) -> isize;
        }

        let wide = |text: &str| -> Vec<u16> {
            std::ffi::OsStr::new(text)
                .encode_wide()
                .chain(std::iter::once(0))
                .collect()
        };
        let operation = wide("open");
        let target = wide(trimmed);
        let result = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                operation.as_ptr(),
                target.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                1,
            )
        };
        if result <= 32 {
            return Err("Не удалось открыть ссылку в браузере.".into());
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        Err("Открытие ссылок поддерживается только в Windows.".into())
    }
}

pub fn open_terminal(dir: &Path) -> Result<(), String> {
    std::fs::create_dir_all(dir).ok();
    // The terminal must be visible, so this one is spawned normally on purpose.
    let wt = Command::new("wt.exe")
        .args(["-d", &dir.to_string_lossy()])
        .spawn();
    match wt {
        Ok(_) => Ok(()),
        Err(_) => Command::new("powershell.exe")
            .arg("-NoExit")
            .current_dir(dir)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrates_legacy_pool_providers() {
        let mut node = json!({
            "provider": {
                "tokenharbor": {
                    "name": "Token Hub",
                    "options": { "baseURL": "http://127.0.0.1:8477/v1" }
                },
                "nvidia": {
                    "name": "Token Hub",
                    "options": { "baseURL": "http://127.0.0.1:8477/nvidia/v1" }
                },
                "refuseless": { "name": "Refuseless" }
            },
            "model": "tokenharbor/deepseek-v4.1-flash:free"
        });
        apply_provider(
            &mut node,
            "http://127.0.0.1:8477/v1",
            "test-token",
            "tokenharbor/deepseek-v4.1-flash:free",
        );
        assert!(node["provider"]["tokenharbor"].is_null());
        assert!(node["provider"]["nvidia"].is_null());
        assert_eq!(node["provider"]["refuseless"]["name"], "Refuseless");
        assert_eq!(node["provider"][POOL_PROVIDER_ID]["name"], "Token Hub");
        assert_eq!(
            node["provider"][POOL_NVIDIA_PROVIDER_ID]["name"],
            "Token Hub · NVIDIA"
        );
        assert_eq!(node["model"], "tokenhub/deepseek-v4.1-flash:free");
        let disabled = node["disabled_providers"].as_array().unwrap();
        assert!(disabled.iter().any(|id| id == "tokenharbor"));
        assert!(disabled.iter().any(|id| id == "nvidia"));
    }

    #[test]
    fn keeps_user_owned_provider_with_old_id() {
        let mut node = json!({
            "provider": {
                "nvidia": {
                    "name": "My NVIDIA",
                    "options": { "baseURL": "https://integrate.api.nvidia.com/v1" }
                }
            },
            "disabled_providers": ["nvidia"]
        });
        apply_provider(&mut node, "http://127.0.0.1:8477/v1", "test-token", "");
        assert_eq!(node["provider"]["nvidia"]["name"], "My NVIDIA");
        let disabled = node["disabled_providers"].as_array().unwrap();
        assert!(!disabled.iter().any(|id| id == "nvidia"));
        assert!(disabled.iter().any(|id| id == "tokenharbor"));
    }

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "tokenhub-opencode-test-{}-{}-{}",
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
    fn strip_comments_handles_trailing_commas_and_strings() {
        let raw = r#"{
            // line comment
            "url": "https://example.com/a,}",
            /* block comment */
            "list": [1, 2,],
            "nested": { "a": "x,]", },
        }"#;
        let value: Value = serde_json::from_str(&strip_comments(raw)).unwrap();
        assert_eq!(value["url"], "https://example.com/a,}");
        assert_eq!(value["list"], json!([1, 2]));
        assert_eq!(value["nested"]["a"], "x,]");
    }

    #[test]
    fn read_node_distinguishes_missing_and_broken_files() {
        let dir = temp_dir("read");
        let path = dir.join("opencode.json");
        assert_eq!(read_node(&path).unwrap(), json!({}));

        std::fs::write(&path, "{ broken json").unwrap();
        assert!(read_node(&path).is_err());
        // The broken file must stay untouched (no backup/write on parse error).
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "{ broken json");

        std::fs::write(&path, "{ \"model\": \"a/b\", }").unwrap();
        assert_eq!(read_node(&path).unwrap()["model"], "a/b");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn write_is_atomic_and_leaves_no_temp_files() {
        let dir = temp_dir("write");
        let path = dir.join("opencode.json");
        std::fs::write(&path, "old").unwrap();
        write(&path, &json!({ "ok": true })).unwrap();
        assert_eq!(read_node(&path).unwrap(), json!({ "ok": true }));
        let leftovers: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .filter(|entry| entry.file_name().to_string_lossy().contains(".tmp-"))
            .collect();
        assert!(leftovers.is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn backup_rotation_keeps_newest_files() {
        let dir = temp_dir("backups");
        let path = dir.join("opencode.json");
        std::fs::write(&path, "current").unwrap();
        for index in 0..(KEEP_BACKUPS + 3) {
            std::fs::write(
                dir.join(format!("opencode.json.backup-2026010{index}-000000")),
                "old",
            )
            .unwrap();
        }
        let created = backup(&path, &dir).unwrap().unwrap();
        assert!(created.exists());
        let count = std::fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .filter(|entry| {
                entry
                    .file_name()
                    .to_string_lossy()
                    .starts_with("opencode.json.backup-")
            })
            .count();
        assert_eq!(count, KEEP_BACKUPS);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn open_url_accepts_only_valid_https() {
        assert!(validate_https_url("https://t.me/T0kenHubsup_bot").is_ok());
        assert!(validate_https_url("https://opencode.ai/desktop?x=1").is_ok());
        assert!(validate_https_url("http://example.com").is_err());
        assert!(validate_https_url("https://example.com/a b").is_err());
        assert!(validate_https_url("https://example.com/\"calc").is_err());
        assert!(validate_https_url("https:///empty").is_err());
        assert!(validate_https_url("https://user@example.com").is_err());
    }

    #[test]
    fn instructions_keep_only_current_tokenhub_guide() {
        let current = "C:\\Users\\me\\AppData\\Roaming\\TokenHub\\memory-guide.md";
        let mut node = json!({
            "instructions": [
                current,
                "C:\\Users\\me\\AppData\\Local\\Temp\\th-fake-home\\AppData\\Roaming\\TokenHub\\memory-guide.md",
                current,
                "C:\\work\\AGENTS.md",
                "C:\\work\\AGENTS.md"
            ]
        });
        sanitize_instructions(&mut node, current);
        assert_eq!(
            node["instructions"],
            json!([current, "C:\\work\\AGENTS.md"])
        );
    }
}
