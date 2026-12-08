mod commands;

use ottr_core::Backend;
use tauri::Manager;
use tauri_specta::{Builder, collect_commands};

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
        commands::explorer::run_sql,
        commands::explorer::saved_layout_sql,
        commands::explorer::update_cell,
        commands::explorer::update_cells,
        commands::explorer::delete_rows,
        commands::explorer::insert_row,
        commands::views::list_views,
        commands::views::save_view,
        commands::views::delete_view,
        commands::views::list_queries,
        commands::views::save_query,
        commands::views::delete_query,
    ]);

    #[cfg(debug_assertions)]
    builder
        .export(
            specta_typescript::Typescript::default(),
            "../src/bindings.ts",
        )
        .expect("failed to export TypeScript bindings");

    tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(builder.invoke_handler())
        .setup(|app| {
            app.manage(Backend::new(app.path().app_config_dir()?));
            // Tauri relaunches after an update with `open -g`, which leaves the app in the background
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_focus();
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
