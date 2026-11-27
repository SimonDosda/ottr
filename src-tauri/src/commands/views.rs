use tauri::State;

use crate::error::AppResult;
use crate::storage::views::{SavedView, ViewStore};

#[tauri::command]
#[specta::specta]
pub fn list_views(store: State<'_, ViewStore>, connection_id: String) -> AppResult<Vec<SavedView>> {
    store.list(&connection_id)
}

#[tauri::command]
#[specta::specta]
pub fn save_view(store: State<'_, ViewStore>, view: SavedView) -> AppResult<()> {
    store.upsert(view)
}

#[tauri::command]
#[specta::specta]
pub fn delete_view(store: State<'_, ViewStore>, id: String) -> AppResult<()> {
    store.remove(&id)
}
