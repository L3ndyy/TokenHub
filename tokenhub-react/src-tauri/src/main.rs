#![cfg_attr(
    all(not(debug_assertions), target_os = "windows"),
    windows_subsystem = "windows"
)]

use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    Emitter,
    Manager,
};
use tokenhub::{build_app, commands, start_background};

fn main() {
    // `TokenHub.exe --mcp-memory` runs the stdio MCP server for OpenCode instead of the UI.
    if std::env::args().any(|arg| arg == "--mcp-memory") {
        tokenhub::memory::mcp::run(tokenhub::data_dir());
        return;
    }

    tauri::Builder::default()
        .setup(|app| {
            let state = build_app();
            app.manage(state.clone());

            // Start minimized when the user asked for it, or when Windows started us at logon
            // (the Run entry passes --minimized) so the pool keeps running with no window.
            let from_logon = std::env::args().any(|arg| arg == "--minimized");
            if from_logon || state.settings.read().unwrap().start_minimized {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.minimize();
                }
            }

            // Item ids are explicit: `MenuItem::new` uses the label as the id, so the handler
            // below could never match "show" or "quit" and every tray action did nothing.
            let show_item = MenuItem::with_id(app, "show", "Показать", true, None::<&str>)?;
            let opencode_item = MenuItem::with_id(app, "opencode", "Открыть OpenCode", true, None::<&str>)?;
            let keys_item = MenuItem::with_id(app, "keys", "Резервные ключи", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Выйти из приложения", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_item, &opencode_item, &keys_item, &quit_item])?;

            TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(window) = app.get_webview_window("main") {
                            window.show().ok();
                            window.set_focus().ok();
                        }
                    }
                    // The app lives in the tray, so the tray is the quick access panel.
                    "opencode" => {
                        let _ = tokenhub::opencode::start();
                    }
                    "keys" => {
                        if let Some(window) = app.get_webview_window("main") {
                            window.show().ok();
                            window.set_focus().ok();
                        }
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
                            if window.is_visible().unwrap_or(false) {
                                window.hide().ok();
                            } else {
                                window.show().ok();
                                window.set_focus().ok();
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
            commands::autostart_enabled,
            // Proxy
            commands::get_proxy_status,
            commands::start_proxy,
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
        .expect("error while running tauri application");
}
