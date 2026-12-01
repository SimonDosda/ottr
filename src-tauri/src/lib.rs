mod commands;
mod error;
mod pg;
mod state;
mod storage;

use tauri::Manager;
use tauri_specta::{collect_commands, Builder};

use state::Sessions;
use storage::profiles::ProfileStore;
use storage::secrets::PasswordStore;
use storage::views::ViewStore;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = Builder::<tauri::Wry>::new().commands(collect_commands![
        commands::connections::list_connections,
        commands::connections::save_connection,
        commands::connections::delete_connection,
        commands::connections::test_connection,
        commands::connections::connect,
        commands::connections::disconnect,
        commands::explorer::list_tables,
        commands::explorer::list_columns,
        commands::explorer::fetch_table_page,
        commands::explorer::saved_layout_sql,
        commands::explorer::update_cell,
        commands::views::list_views,
        commands::views::save_view,
        commands::views::delete_view,
    ]);

    #[cfg(debug_assertions)]
    builder
        .export(specta_typescript::Typescript::default(), "../src/bindings.ts")
        .expect("failed to export TypeScript bindings");

    tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .manage(Sessions::default())
        .invoke_handler(builder.invoke_handler())
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            app.manage(ProfileStore::new(config_dir.clone()));
            app.manage(PasswordStore::new(config_dir.clone()));
            app.manage(ViewStore::new(config_dir));
            // Tauri relaunches after an update with `open -g`, which leaves the app in the background
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_focus();
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
