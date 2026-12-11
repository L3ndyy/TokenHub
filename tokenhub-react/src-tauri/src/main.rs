#![cfg_attr(
    all(not(debug_assertions), target_os = "windows"),
    windows_subsystem = "windows"
)]

use tokenhub::{init_state, proxy, settings, keys, memory, skills};
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    Manager,
};

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            init_state(app)?;

            let show_item = MenuItem::new(app, "Показать", true, None::<&str>)?;
            let quit_item = MenuItem::new(app, "Выйти", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_item, &quit_item])?;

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
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let tauri::tray::TrayIconEvent::Click { .. } = event {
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

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // Proxy
            proxy::get_proxy_status,
            proxy::start_proxy_cmd,
            proxy::stop_proxy_cmd,
            proxy::check_proxy_cmd,
            proxy::get_keys,
            proxy::add_key_cmd,
            proxy::remove_key_cmd,
            proxy::toggle_key_cmd,
            proxy::set_failover_cmd,
            // Settings
            settings::get_settings,
            settings::update_settings,
            // Keys
            keys::get_keys_list,
            keys::add_key,
            keys::remove_key,
            keys::toggle_key,
            keys::set_failover,
            // Memory
            memory::get_memory_notes,
            memory::save_memory_note,
            memory::delete_memory_note,
            memory::search_memory,
            // Skills
            skills::get_skills,
            skills::install_skill,
            skills::update_skills,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
