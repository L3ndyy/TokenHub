#![cfg_attr(
    all(not(debug_assertions), target_os = "windows"),
    windows_subsystem = "windows"
)]

use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    Emitter, Manager,
};
use tokenhub::{build_app, commands, start_background};

/// Restores the main window whether it was hidden to the tray or minimized.
fn show_main(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// A second launch (pinned taskbar icon, Start menu) only brings the running window back.
/// Without this, every click started another pool and another tray icon; if "start minimized"
/// was on, the new window minimized itself and looked like nothing opened.
///
/// The running instance is found by process image path (not by a hardcoded window class or
/// title), so renaming the window or upgrading Tauri cannot break activation.
#[cfg(target_os = "windows")]
fn second_instance_activates_first() -> bool {
    use std::ffi::c_void;

    const ERROR_ALREADY_EXISTS: u32 = 183;
    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
    const SW_SHOW: i32 = 5;
    const SW_RESTORE: i32 = 9;

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateMutexW(attrs: *mut c_void, owner: i32, name: *const u16) -> *mut c_void;
        fn GetLastError() -> u32;
        fn OpenProcess(access: u32, inherit: i32, pid: u32) -> *mut c_void;
        fn QueryFullProcessImageNameW(
            process: *mut c_void,
            flags: u32,
            name: *mut u16,
            size: *mut u32,
        ) -> i32;
        fn CloseHandle(handle: *mut c_void) -> i32;
    }
    #[link(name = "user32")]
    extern "system" {
        fn EnumWindows(
            callback: unsafe extern "system" fn(*mut c_void, isize) -> i32,
            lparam: isize,
        ) -> i32;
        fn GetWindowThreadProcessId(hwnd: *mut c_void, pid: *mut u32) -> u32;
        fn GetWindowTextLengthW(hwnd: *mut c_void) -> i32;
        fn ShowWindow(hwnd: *mut c_void, cmd: i32) -> i32;
        fn IsIconic(hwnd: *mut c_void) -> i32;
        fn SetForegroundWindow(hwnd: *mut c_void) -> i32;
    }

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain(std::iter::once(0)).collect()
    }

    struct Search {
        exe: Option<String>,
        hwnd: *mut c_void,
    }

    unsafe extern "system" fn find_window(hwnd: *mut c_void, lparam: isize) -> i32 {
        let search = &mut *(lparam as *mut Search);
        if GetWindowTextLengthW(hwnd) == 0 {
            return 1;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid == 0 {
            return 1;
        }
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if process.is_null() {
            return 1;
        }
        let mut buffer = [0u16; 1024];
        let mut size = buffer.len() as u32;
        let ok = QueryFullProcessImageNameW(process, 0, buffer.as_mut_ptr(), &mut size);
        CloseHandle(process);
        if ok == 0 {
            return 1;
        }
        let path = String::from_utf16_lossy(&buffer[..size as usize]).to_lowercase();
        if search.exe.as_deref() == Some(path.as_str()) {
            search.hwnd = hwnd;
            return 0;
        }
        1
    }

    // Held until the process exits: Windows releases the mutex then.
    let _mutex = unsafe {
        CreateMutexW(
            std::ptr::null_mut(),
            0,
            wide("Local\\TokenHub.SingleInstance").as_ptr(),
        )
    };
    if unsafe { GetLastError() } != ERROR_ALREADY_EXISTS {
        return false;
    }
    let exe = std::env::current_exe()
        .ok()
        .map(|path| path.to_string_lossy().to_lowercase());
    for _ in 0..40 {
        let mut search = Search {
            exe: exe.clone(),
            hwnd: std::ptr::null_mut(),
        };
        unsafe {
            EnumWindows(find_window, &mut search as *mut Search as isize);
        }
        if !search.hwnd.is_null() {
            unsafe {
                ShowWindow(
                    search.hwnd,
                    if IsIconic(search.hwnd) != 0 {
                        SW_RESTORE
                    } else {
                        SW_SHOW
                    },
                );
                SetForegroundWindow(search.hwnd);
            }
            return true;
        }
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    // The first instance exists even if its window is not up yet: never start a second pool.
    true
}

fn main() {
    // `TokenHub.exe --mcp-memory` runs the stdio MCP server for OpenCode instead of the UI.
    if std::env::args().any(|arg| arg == "--mcp-memory") {
        tokenhub::memory::mcp::run(tokenhub::data_dir());
        return;
    }

    #[cfg(target_os = "windows")]
    if second_instance_activates_first() {
        return;
    }
    tokenhub::logs::install_panic_hook();

    tauri::Builder::default()
        .setup(|app| {
            let state = build_app();
            app.manage(state.clone());

            // Only the Run entry passes `--minimized` (and only when the user turned on "start
            // minimized"): a manual launch must always show the window.
            let from_logon = std::env::args().any(|arg| arg == "--minimized");
            if from_logon {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.minimize();
                }
            }
            // Older builds always wrote `--minimized` into the Run entry: keep it in sync with
            // the "start minimized" switch.
            {
                let (autostart, minimized) = {
                    let settings = state.settings.read().unwrap_or_else(|e| e.into_inner());
                    (settings.autostart, settings.start_minimized)
                };
                if autostart && tokenhub::autostart::enabled() {
                    if let Ok(exe) = std::env::current_exe() {
                        let _ = tokenhub::autostart::apply(true, minimized, &exe);
                    }
                }
            }

            // Item ids are explicit: `MenuItem::new` uses the label as the id, so the handler
            // below could never match "show" or "quit" and every tray action did nothing.
            let show_item = MenuItem::with_id(app, "show", "Показать", true, None::<&str>)?;
            let opencode_item =
                MenuItem::with_id(app, "opencode", "Открыть OpenCode", true, None::<&str>)?;
            let keys_item = MenuItem::with_id(app, "keys", "Резервные ключи", true, None::<&str>)?;
            let quit_item =
                MenuItem::with_id(app, "quit", "Выйти из приложения", true, None::<&str>)?;
            let menu =
                Menu::with_items(app, &[&show_item, &opencode_item, &keys_item, &quit_item])?;

            let mut tray = TrayIconBuilder::new();
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => show_main(app),
                    // The app lives in the tray, so the tray is the quick access panel.
                    "opencode" => {
                        let _ = tokenhub::opencode::start();
                    }
                    "keys" => {
                        show_main(app);
                        let _ = app.emit("navigate", "keys");
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    // Only the left button toggles the window: a right click is reserved for the
                    // menu, and reacting to it too meant the window jumped open and covered it.
                    if let tauri::tray::TrayIconEvent::Click {
                        button: tauri::tray::MouseButton::Left,
                        button_state: tauri::tray::MouseButtonState::Up,
                        ..
                    } = event
                    {
                        if let Some(window) = tray.app_handle().get_webview_window("main") {
                            // A minimized window still counts as visible: restore it instead of
                            // hiding it on the first tray click.
                            if window.is_visible().unwrap_or(false)
                                && !window.is_minimized().unwrap_or(false)
                            {
                                window.hide().ok();
                            } else {
                                show_main(tray.app_handle());
                            }
                        }
                    }
                })
                .build(app)?;

            start_background(state);
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the window keeps the app (and the pool) alive in the tray: that is what
            // makes "install and forget" work without a Windows service. Quit lives in the tray.
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            // Settings & app info
            commands::get_settings,
            commands::get_settings_error,
            commands::update_settings,
            commands::get_app_info,
            commands::get_usage,
            commands::reset_stats,
            commands::get_events,
            commands::check_updates,
            commands::install_update,
            commands::check_latency,
            commands::export_keys,
            commands::import_keys,
            commands::export_diagnostics,
            commands::collect_diagnostics,
            commands::autostart_enabled,
            // Proxy
            commands::get_proxy_status,
            commands::start_proxy,
            commands::restart_proxy,
            commands::stop_proxy,
            commands::check_proxy,
            commands::reset_cooldowns,
            // Keys
            commands::list_keys,
            commands::add_key,
            commands::update_key,
            commands::remove_key,
            commands::toggle_key,
            commands::reorder_keys,
            commands::check_key,
            commands::check_key_quota,
            commands::check_all_keys,
            commands::set_failover,
            commands::set_key_strategy,
            // Panel
            commands::get_panel,
            commands::panel_activate,
            commands::panel_sync,
            commands::panel_heartbeat,
            commands::panel_forget,
            // OpenCode
            commands::get_opencode_status,
            commands::apply_opencode_config,
            commands::open_opencode,
            commands::restart_opencode,
            commands::open_path,
            commands::reveal_path,
            commands::open_terminal,
            commands::open_url,
            commands::open_config_file,
            // Skills
            commands::list_skills,
            commands::install_skill,
            commands::import_skill_folder,
            commands::toggle_favorite_skill,
            commands::open_skills_folder,
            // Memory
            commands::list_memory,
            commands::save_memory,
            commands::delete_memory,
            commands::clear_memory,
            commands::memory_stats,
            commands::open_memory_file,
            // Legacy 1.13.x install
            commands::legacy_status,
            commands::remove_legacy,
        ])
        .run(tauri::generate_context!())
        .unwrap_or_else(|err| {
            tokenhub::logs::error(&tokenhub::data_dir(), "main", &err.to_string());
            std::process::exit(1);
        });
}
