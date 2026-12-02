use ottr_core::Backend;
use ottr_core::error::AppResult;
use ottr_core::storage::views::SavedView;
use tauri::State;

#[tauri::command]
#[specta::specta]
pub fn list_views(backend: State<'_, Backend>, connection_id: String) -> AppResult<Vec<SavedView>> {
    backend.list_views(&connection_id)
}

#[tauri::command]
#[specta::specta]
pub fn save_view(backend: State<'_, Backend>, view: SavedView) -> AppResult<()> {
    backend.save_view(view)
}

#[tauri::command]
#[specta::specta]
pub fn delete_view(backend: State<'_, Backend>, id: String) -> AppResult<()> {
    backend.delete_view(&id)
}
