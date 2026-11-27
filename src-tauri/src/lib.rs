mod commands;
mod error;
mod pg;
mod state;
mod storage;

use tauri::Manager;
use tauri_specta::{collect_commands, Builder};

use state::Sessions;
use storage::profiles::ProfileStore;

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
        commands::explorer::fetch_table_page,
        commands::explorer::update_cell,
    ]);

    #[cfg(debug_assertions)]
    builder
        .export(specta_typescript::Typescript::default(), "../src/bindings.ts")
        .expect("failed to export TypeScript bindings");

    tauri::Builder::default()
        .manage(Sessions::default())
        .invoke_handler(builder.invoke_handler())
        .setup(|app| {
            app.manage(ProfileStore::new(app.path().app_config_dir()?));
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
