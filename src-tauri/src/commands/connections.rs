use tauri::State;

use crate::error::AppResult;
use crate::pg;
use crate::state::Sessions;
use crate::storage::profiles::{ConnectionProfile, ProfileStore};
use crate::storage::secrets::PasswordStore;
use crate::storage::views::ViewStore;

#[tauri::command]
#[specta::specta]
pub fn list_connections(store: State<'_, ProfileStore>) -> AppResult<Vec<ConnectionProfile>> {
    store.list()
}

/// `password: None` keeps the stored password, an empty string removes it.
#[tauri::command]
#[specta::specta]
pub fn save_connection(
    store: State<'_, ProfileStore>,
    passwords: State<'_, PasswordStore>,
    profile: ConnectionProfile,
    password: Option<String>,
) -> AppResult<()> {
    if let Some(password) = password {
        passwords.set(&profile.id, &password)?;
    }
    store.upsert(profile)
}

#[tauri::command]
#[specta::specta]
pub fn delete_connection(
    store: State<'_, ProfileStore>,
    views: State<'_, ViewStore>,
    passwords: State<'_, PasswordStore>,
    sessions: State<'_, Sessions>,
    id: String,
) -> AppResult<()> {
    sessions.remove(&id);
    views.remove_connection(&id)?;
    passwords.delete(&id)?;
    store.remove(&id)
}

#[tauri::command]
#[specta::specta]
pub async fn connect(
    store: State<'_, ProfileStore>,
    passwords: State<'_, PasswordStore>,
    sessions: State<'_, Sessions>,
    id: String,
) -> AppResult<()> {
    let profile = store.get(&id)?;
    let password = passwords.get(&id)?;
    let client = pg::connect(&profile, password.as_deref()).await?;
    sessions.insert(id, client);
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub fn disconnect(sessions: State<'_, Sessions>, id: String) {
    sessions.remove(&id);
}

/// Returns the server version. Falls back to the stored password when `password` is `None`.
#[tauri::command]
#[specta::specta]
pub async fn test_connection(
    passwords: State<'_, PasswordStore>,
    profile: ConnectionProfile,
    password: Option<String>,
) -> AppResult<String> {
    let password = match password {
        Some(password) => Some(password),
        None => passwords.get(&profile.id)?,
    };
    let client = pg::connect(&profile, password.as_deref()).await?;
    let row = client.query_one("SELECT version()", &[]).await?;
    Ok(row.get(0))
}
