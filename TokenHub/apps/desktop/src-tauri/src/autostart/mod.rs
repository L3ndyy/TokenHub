//! Autostart: teaches the Windows registry to launch TokenHub at logon.

use crate::opencode::{hidden, output_hidden};
use std::path::Path;
use std::process::Command;

const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
const VALUE_NAME: &str = "TokenHub";

/// Writes or removes the Run entry. `--minimized` (only when the user asked for it) makes the
/// app come up in the tray at logon; a manual launch never sees that flag.
pub fn apply(enabled: bool, minimized: bool, exe: &Path) -> Result<(), String> {
    if enabled {
        let value = if minimized {
            format!("\"{}\" --minimized", exe.display())
        } else {
            format!("\"{}\"", exe.display())
        };
        let output = hidden(Command::new("reg"))
            .args([
                "add", RUN_KEY, "/v", VALUE_NAME, "/t", "REG_SZ", "/d", &value, "/f",
            ])
            .output()
            .map_err(|e| e.to_string())?;
        if !output.status.success() {
            return Err("Не удалось включить автозапуск.".into());
        }
    } else {
        let _ = output_hidden("reg", &["delete", RUN_KEY, "/v", VALUE_NAME, "/f"]);
    }
    Ok(())
}

/// Whether the Run entry currently exists.
pub fn enabled() -> bool {
    match output_hidden("reg", &["query", RUN_KEY, "/v", VALUE_NAME]) {
        Ok(output) => output.status.success(),
        Err(_) => false,
    }
}
