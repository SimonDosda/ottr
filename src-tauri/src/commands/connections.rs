use ottr_core::Backend;
use ottr_core::error::AppResult;
use ottr_core::storage::profiles::ConnectionProfile;
use tauri::State;

#[tauri::command]
#[specta::specta]
pub fn list_connections(backend: State<'_, Backend>) -> AppResult<Vec<ConnectionProfile>> {
    backend.list_connections()
}

/// `password: None` keeps the stored password, an empty string removes it.
#[tauri::command]
#[specta::specta]
pub fn save_connection(
    backend: State<'_, Backend>,
    profile: ConnectionProfile,
    password: Option<String>,
) -> AppResult<()> {
    backend.save_connection(profile, password)
}

#[tauri::command]
#[specta::specta]
pub fn delete_connection(backend: State<'_, Backend>, id: String) -> AppResult<()> {
    backend.delete_connection(&id)
}

#[tauri::command]
#[specta::specta]
pub async fn connect(backend: State<'_, Backend>, id: String) -> AppResult<()> {
    backend.connect(id).await
}

#[tauri::command]
#[specta::specta]
pub fn disconnect(backend: State<'_, Backend>, id: String) {
    backend.disconnect(&id);
}

/// Returns the server version. Falls back to the stored password when `password` is `None`.
#[tauri::command]
#[specta::specta]
pub async fn test_connection(
    backend: State<'_, Backend>,
    profile: ConnectionProfile,
    password: Option<String>,
) -> AppResult<String> {
    backend.test_connection(profile, password).await
}
