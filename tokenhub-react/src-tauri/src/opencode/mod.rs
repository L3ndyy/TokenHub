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
    hidden(Command::new(program)).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().map(|_| ())
}

pub fn config_path() -> Option<PathBuf> {
    let home = dirs::home_dir()?;
    Some(home.join(".config").join("opencode").join("opencode.json"))
}

pub fn opencode_exe() -> Option<PathBuf> {
    let candidates = [
        dirs::data_local_dir().map(|p| p.join("Programs").join("ai.opencode.desktop").join("OpenCode.exe")),
        dirs::data_dir().map(|p| p.join("ai.opencode.desktop").join("cli").join("2.3.0-x64").join("opencode-cli.exe")),
    ];
    candidates.into_iter().flatten().find(|p| p.exists())
}

pub fn opencode_running() -> bool {
    let output = output_hidden("tasklist", &["/FI", "IMAGENAME eq OpenCode.exe", "/NH"]);
    match output {
        Ok(output) => String::from_utf8_lossy(&output.stdout).to_lowercase().contains("opencode.exe"),
        Err(_) => false,
    }
}

/// `tasklist` costs tens of milliseconds and used to run on every UI render, so the
/// answer is cached for a few seconds.
pub fn running_cached(app: &crate::App) -> bool {
    let mut cache = app.running_cache.lock().unwrap();
    if let Some((value, at)) = *cache {
        if at.elapsed() < std::time::Duration::from_secs(5) {
            return value;
        }
    }
    let value = opencode_running();
    *cache = Some((value, std::time::Instant::now()));
    value
}

fn read_node(path: &Path) -> Value {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<Value>(&strip_comments(&raw)).ok())
        .unwrap_or_else(|| json!({}))
}

/// `opencode.json` allows comments and trailing commas; be forgiving before parsing.
fn strip_comments(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut in_string = false;
    let mut escaped = false;
    let mut chars = raw.chars().peekable();
    while let Some(c) = chars.next() {
        if in_string {
            out.push(c);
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
            out.push(c);
            continue;
        }
        if c == '/' && chars.peek() == Some(&'/') {
            for next in chars.by_ref() {
                if next == '\n' {
                    out.push('\n');
                    break;
                }
            }
            continue;
        }
        out.push(c);
    }
    out
}

fn backup(path: &Path, dir: &Path) -> Option<PathBuf> {
    if !path.exists() {
        return None;
    }
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    let target = dir.join(format!("opencode.json.backup-{stamp}"));
    std::fs::copy(path, &target).ok()?;
    Some(target)
}

fn write(path: &Path, node: &Value) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string_pretty(node).map_err(|e| e.to_string())?;
    std::fs::write(path, text).map_err(|e| e.to_string())
}

pub fn default_models() -> Value {
    json!({
        "deepseek-v4.1-flash:free": { "name": "DeepSeek V4.1 Flash (free)" },
        "deepseek-v4-flash:free": { "name": "DeepSeek V4 Flash (free)" }
    })
}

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
fn merge_provider(node: &mut Value, id: &str, base_url: &str, api_key: &str, models: Value) {
    if !node["provider"][id].is_object() {
        node["provider"][id] = json!({});
    }
    let provider = &mut node["provider"][id];
    if provider["npm"].is_null() {
        provider["npm"] = json!("@ai-sdk/openai-compatible");
    }
    provider["name"] = json!("Token Hub");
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

/// Writes the `tokenharbor` provider (and `nvidia` when the base URL is the local pool).
pub fn set_provider(dir: &Path, base_url: &str, api_key: &str, model: &str) -> Result<PathBuf, String> {
    let path = config_path().ok_or("Не найден профиль пользователя")?;
    let mut node = read_node(&path);
    if !node.is_object() {
        node = json!({});
    }
    backup(&path, dir);
    if node.get("$schema").is_none() {
        node["$schema"] = json!("https://opencode.ai/config.json");
    }
    if !node["provider"].is_object() {
        node["provider"] = json!({});
    }
    merge_provider(&mut node, "tokenharbor", base_url, api_key, default_models());
    if let Some(root) = pool_root(base_url) {
        merge_provider(&mut node, "nvidia", &format!("{root}/nvidia/v1"), api_key, nvidia_models());
    }
    node["model"] = json!(if model.is_empty() { "tokenharbor/deepseek-v4.1-flash:free" } else { model });
    write(&path, &node)?;
    Ok(path)
}

/// Registers the memory MCP server in `opencode.json` and returns the config path.
pub fn ensure_memory(dir: &Path, exe: &Path, guide: &Path) -> Result<PathBuf, String> {
    let path = config_path().ok_or("Не найден профиль пользователя")?;
    let mut node = read_node(&path);
    if !node.is_object() {
        node = json!({});
    }
    let command = json!([exe.to_string_lossy(), "--mcp-memory"]);
    let already = node["mcp"]["tokenhub-memory"]["command"] == command
        && node["instructions"].as_array().map(|list| list.iter().any(|v| v.as_str() == Some(&guide.to_string_lossy()))).unwrap_or(false);
    if already {
        return Ok(path);
    }
    backup(&path, dir);
    if let Some(parent) = guide.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if !guide.exists() {
        let _ = std::fs::write(guide, MEMORY_GUIDE);
    }
    node["mcp"]["tokenhub-memory"] = json!({
        "type": "local",
        "command": [exe.to_string_lossy(), "--mcp-memory"],
        "enabled": true
    });
    let guide_text = guide.to_string_lossy().to_string();
    let list = node["instructions"].as_array_mut();
    match list {
        Some(items) => {
            if !items.iter().any(|v| v.as_str() == Some(guide_text.as_str())) {
                items.push(json!(guide_text));
            }
        }
        None => node["instructions"] = json!([guide_text]),
    }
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
    pub base_url: String,
    pub token_set: bool,
}

pub fn status(settings: &AppSettings, running: bool) -> OpenCodeStatus {
    OpenCodeStatus {
        running,
        exe_path: opencode_exe().map(|p| p.to_string_lossy().to_string()),
        config_path: config_path().map(|p| p.to_string_lossy().to_string()),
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
    for image in ["OpenCode.exe", "opencode-cli.exe", "opencode-pty.exe"] {
        let _ = output_hidden("taskkill", &["/IM", image, "/T", "/F"]);
    }
    std::thread::sleep(std::time::Duration::from_millis(1500));
    start()
}

pub fn open_path(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Err(format!("Не найдено: {}", path.display()));
    }
    hidden(Command::new("explorer")).arg(path).spawn().map(|_| ()).map_err(|e| e.to_string())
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

pub fn open_url(url: &str) -> Result<(), String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err("Ссылка должна начинаться с https://".into());
    }
    hidden(Command::new("cmd")).args(["/C", "start", "", trimmed]).spawn().map(|_| ()).map_err(|e| e.to_string())
}

pub fn open_terminal(dir: &Path) -> Result<(), String> {
    std::fs::create_dir_all(dir).ok();
    // The terminal must be visible, so this one is spawned normally on purpose.
    let wt = Command::new("wt.exe").args(["-d", &dir.to_string_lossy()]).spawn();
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
