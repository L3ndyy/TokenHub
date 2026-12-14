//! The 1.13.x WPF install: found and removed without touching `%APPDATA%\TokenHub`.
//!
//! The old build put a `TokenHub.exe` in `%LOCALAPPDATA%\Programs\TokenHub` and, optionally,
//! a `TokenHubPool` Windows service that holds port 8477. Both have to go, otherwise the new
//! app quietly binds the next free port while OpenCode keeps talking to the old proxy.

use crate::opencode::{hidden, output_hidden};
use serde::Serialize;
use std::path::PathBuf;
use std::process::Command;

const SERVICE: &str = "TokenHubPool";

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LegacyStatus {
    /// The old executable is still on disk.
    pub present: bool,
    /// The old pool service exists — it is the one that steals port 8477.
    pub service: bool,
    pub path: String,
}

fn legacy_dir() -> PathBuf {
    PathBuf::from(std::env::var("LOCALAPPDATA").unwrap_or_default())
        .join("Programs")
        .join("TokenHub")
}

fn service_dir() -> PathBuf {
    PathBuf::from(std::env::var("ProgramData").unwrap_or_default()).join("TokenHub")
}

pub fn service_present() -> bool {
    output_hidden("sc.exe", &["query", SERVICE])
        .map(|output| output.status.success())
        .unwrap_or(false)
}

pub fn status() -> LegacyStatus {
    let dir = legacy_dir();
    LegacyStatus {
        present: dir.join("TokenHub.exe").exists(),
        service: service_present(),
        path: dir.display().to_string(),
    }
}

/// Removes the old install. ASCII only: PowerShell 5.1 reads scripts without a BOM as ANSI,
/// and this one needs no Cyrillic.
const CLEANUP: &str = r#"
$ErrorActionPreference = 'SilentlyContinue'
$legacy = Join-Path $env:LOCALAPPDATA 'Programs\TokenHub'
Get-Process -Name TokenHub | Where-Object { $_.Path -like "$legacy*" } | Stop-Process -Force
Remove-Item (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\TokenHub.lnk') -Force
Remove-Item (Join-Path ([Environment]::GetFolderPath('Desktop')) 'TokenHub.lnk') -Force
$run = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
if ((Get-ItemProperty $run -Name TokenHub).TokenHub -like '*\Programs\TokenHub\*') {
  Remove-ItemProperty $run -Name TokenHub -Force
}
$entry = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\TokenHub'
if ((Get-ItemProperty $entry).InstallLocation -like '*\Programs\TokenHub*') {
  Remove-Item $entry -Recurse -Force
}
& sc.exe stop TokenHubPool | Out-Null
Start-Sleep -Milliseconds 700
& sc.exe delete TokenHubPool | Out-Null
Remove-Item (Join-Path $env:ProgramData 'TokenHub') -Recurse -Force
Remove-Item $legacy -Recurse -Force
"#;

fn run_script(encoded: &str, elevated: bool) -> Result<(), String> {
    if !elevated {
        hidden(Command::new("powershell.exe"))
            .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded])
            .output()
            .map_err(|err| err.to_string())?;
        return Ok(());
    }
    // The service outlives the user's rights, so one UAC prompt — and it is explained in the UI.
    let inner = format!(
        "Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -Wait -ArgumentList \
         '-NoProfile','-ExecutionPolicy','Bypass','-EncodedCommand','{encoded}'"
    );
    hidden(Command::new("powershell.exe"))
        .args(["-NoProfile", "-Command", &inner])
        .output()
        .map_err(|err| err.to_string())?;
    Ok(())
}

pub fn remove() -> Result<LegacyStatus, String> {
    let encoded = encode(CLEANUP);
    run_script(&encoded, false)?;
    if service_present() || service_dir().exists() {
        run_script(&encoded, true)?;
    }
    Ok(status())
}

/// `-EncodedCommand` wants base64 of the UTF-16LE script; a helper beats a new dependency.
fn encode(script: &str) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut bytes = Vec::with_capacity(script.len() * 2);
    for unit in script.encode_utf16() {
        bytes.push((unit & 0xff) as u8);
        bytes.push((unit >> 8) as u8);
    }
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let group = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let packed = ((group[0] as u32) << 16) | ((group[1] as u32) << 8) | group[2] as u32;
        out.push(ALPHABET[(packed >> 18) as usize & 63] as char);
        out.push(ALPHABET[(packed >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { ALPHABET[(packed >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { ALPHABET[packed as usize & 63] as char } else { '=' });
    }
    out
}
