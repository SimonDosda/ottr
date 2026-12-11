pub mod error;
pub mod pg;
mod state;
pub mod storage;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;

use error::AppError;

use error::AppResult;
use pg::browse::{self, PageRequest, TablePage};
use pg::edit::{self, CellUpdate, ColumnCells, ColumnValue, KeyValue};
use pg::introspect::{self, TableColumn, TableInfo};
use pg::layout::{self, SavedLayout};
use pg::sandbox::{self, SandboxRun};
use pg::sql::TextRow;
use state::Sessions;
use storage::profiles::{ConnectionProfile, ProfileStore};
use storage::secrets::PasswordStore;
use storage::queries::{QueryStore, SavedQuery};
use storage::views::{SavedView, ViewStore};

const MAX_PAGE_SIZE: u32 = 1000;

/// How a connection attempt went, when it didn't fail for another reason.
#[derive(Debug, PartialEq, serde::Serialize, specta::Type)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum ConnectOutcome {
    Connected,
    /// Postgres needs a password, or turned down the one OTTR had: ask for one.
    PasswordNeeded { message: String },
}

/// Everything the UI can ask for, whatever carries the request: Tauri commands in the desktop
/// app, JSON lines on stdin in the VS Code extension.
pub struct Backend {
    profiles: ProfileStore,
    passwords: PasswordStore,
    views: ViewStore,
    queries: QueryStore,
    sessions: Sessions,
    /// Passwords of connections that don't save theirs, until OTTR quits.
    remembered: Mutex<HashMap<String, String>>,
}

impl Backend {
    pub fn new(config_dir: PathBuf) -> Self {
        Self {
            profiles: ProfileStore::new(config_dir.clone()),
            passwords: PasswordStore::new(config_dir.clone()),
            views: ViewStore::new(config_dir.clone()),
            queries: QueryStore::new(config_dir),
            sessions: Sessions::default(),
            remembered: Mutex::default(),
        }
    }

    pub fn list_connections(&self) -> AppResult<Vec<ConnectionProfile>> {
        self.profiles.list()
    }

    /// `password: None` keeps the stored password, an empty string removes it. Without
    /// `save_password`, the password is only remembered until OTTR quits.
    pub fn save_connection(
        &self,
        profile: ConnectionProfile,
        password: Option<String>,
    ) -> AppResult<()> {
        if profile.save_password {
            // Turning saving on keeps the password typed in this session.
            let password = password.or_else(|| self.forget(&profile.id));
            if let Some(password) = password {
                self.passwords.set(&profile.id, &password)?;
            }
        } else {
            self.passwords.delete(&profile.id)?;
            if let Some(password) = password {
                self.remember(&profile.id, password);
            }
        }
        self.profiles.upsert(profile)
    }

    pub fn delete_connection(&self, id: &str) -> AppResult<()> {
        self.sessions.remove(id);
        self.forget(id);
        self.views.remove_connection(id)?;
        self.queries.remove_connection(id)?;
        self.passwords.delete(id)?;
        self.profiles.remove(id)
    }

    /// Returns the server version. Falls back to the saved password, then the Postgres password
    /// file, when `password` is `None`.
    pub async fn test_connection(
        &self,
        profile: ConnectionProfile,
        password: Option<String>,
    ) -> AppResult<String> {
        let password = match password {
            Some(password) => Some(password),
            None => self.saved_password(&profile)?,
        };
        let client = pg::connect(&profile, password.as_deref()).await?;
        let row = client.query_one("SELECT version()", &[]).await?;
        Ok(row.get(0))
    }

    /// Uses `password` when given, and saves or remembers it once it works. Otherwise uses the
    /// remembered, saved or `~/.pgpass` password, and asks for one when Postgres turns it down.
    pub async fn connect(&self, id: String, password: Option<String>) -> AppResult<ConnectOutcome> {
        let profile = self.profiles.get(&id)?;
        let typed = password.is_some();
        let password = match password {
            Some(password) => Some(password),
            None => self.saved_password(&profile)?,
        };
        let client = match pg::connect(&profile, password.as_deref()).await {
            Ok(client) => client,
            Err(AppError::Postgres(e)) if pg::needs_password(&e) => {
                let message = match password {
                    Some(_) => AppError::Postgres(e).to_string(),
                    None => "This server needs a password.".to_owned(),
                };
                return Ok(ConnectOutcome::PasswordNeeded { message });
            }
            Err(e) => return Err(e),
        };
        if let Some(password) = password.filter(|_| typed) {
            if profile.save_password {
                self.passwords.set(&id, &password)?;
            } else {
                self.remember(&id, password);
            }
        }
        self.sessions.insert(id, client);
        Ok(ConnectOutcome::Connected)
    }

    /// The password remembered for this session or saved in OTTR, or else the one in the user's
    /// Postgres password file.
    fn saved_password(&self, profile: &ConnectionProfile) -> AppResult<Option<String>> {
        if let Some(password) = self.remembered.lock().unwrap().get(&profile.id) {
            return Ok(Some(password.clone()));
        }
        Ok(self
            .passwords
            .get(&profile.id)?
            .or_else(|| storage::pgpass::lookup(profile)))
    }

    /// An empty password forgets the remembered one.
    fn remember(&self, id: &str, password: String) {
        let mut remembered = self.remembered.lock().unwrap();
        if password.is_empty() {
            remembered.remove(id);
        } else {
            remembered.insert(id.to_owned(), password);
        }
    }

    fn forget(&self, id: &str) -> Option<String> {
        self.remembered.lock().unwrap().remove(id)
    }

    pub fn disconnect(&self, id: &str) {
        self.sessions.remove(id);
    }

    pub async fn list_tables(&self, connection_id: &str) -> AppResult<Vec<TableInfo>> {
        let client = self.sessions.client(connection_id)?;
        introspect::list_tables(&client).await
    }

    pub async fn list_columns(&self, connection_id: &str) -> AppResult<Vec<TableColumn>> {
        let client = self.sessions.client(connection_id)?;
        introspect::list_columns(&client).await
    }

    pub async fn fetch_table_page(
        &self,
        connection_id: &str,
        mut request: PageRequest,
    ) -> AppResult<TablePage> {
        let client = self.sessions.client(connection_id)?;
        request.limit = request.limit.clamp(1, MAX_PAGE_SIZE);
        browse::fetch_page(&client, &request).await
    }

    /// Runs any SQL, several statements included, and gives back what each one returned.
    pub async fn run_sql(&self, connection_id: &str, sql: &str) -> AppResult<SandboxRun> {
        let client = self.sessions.client(connection_id)?;
        sandbox::run(&client, sql).await
    }

    /// The SQL a view saved with a layout instead of SQL stands for.
    pub async fn saved_layout_sql(
        &self,
        connection_id: &str,
        schema: &str,
        table: &str,
        layout: SavedLayout,
    ) -> AppResult<String> {
        let client = self.sessions.client(connection_id)?;
        layout::layout_sql(&client, schema, table, &layout).await
    }

    pub async fn update_cell(
        &self,
        connection_id: &str,
        schema: &str,
        table: &str,
        update: CellUpdate,
    ) -> AppResult<TextRow> {
        let client = self.sessions.client(connection_id)?;
        edit::update_cell(&client, schema, table, &update).await
    }

    pub async fn update_cells(
        &self,
        connection_id: &str,
        cells: Vec<ColumnCells>,
        value: Option<String>,
    ) -> AppResult<u32> {
        let client = self.sessions.client(connection_id)?;
        edit::update_cells(&client, &cells, value.as_deref()).await
    }

    pub async fn delete_rows(
        &self,
        connection_id: &str,
        schema: &str,
        table: &str,
        keys: Vec<Vec<KeyValue>>,
    ) -> AppResult<u32> {
        let client = self.sessions.client(connection_id)?;
        edit::delete_rows(&client, schema, table, &keys).await
    }

    pub async fn insert_row(
        &self,
        connection_id: &str,
        schema: &str,
        table: &str,
        values: Vec<ColumnValue>,
    ) -> AppResult<TextRow> {
        let client = self.sessions.client(connection_id)?;
        edit::insert_row(&client, schema, table, &values).await
    }

    pub fn list_views(&self, connection_id: &str) -> AppResult<Vec<SavedView>> {
        self.views.list(connection_id)
    }

    pub fn save_view(&self, view: SavedView) -> AppResult<()> {
        self.views.upsert(view)
    }

    pub fn delete_view(&self, id: &str) -> AppResult<()> {
        self.views.remove(id)
    }

    pub fn list_queries(&self, connection_id: &str) -> AppResult<Vec<SavedQuery>> {
        self.queries.list(connection_id)
    }

    pub fn save_query(&self, query: SavedQuery) -> AppResult<()> {
        self.queries.upsert(query)
    }

    pub fn delete_query(&self, id: &str) -> AppResult<()> {
        self.queries.remove(id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use storage::profiles::{ConnectionColor, SslMode};

    fn profile(save_password: bool) -> ConnectionProfile {
        ConnectionProfile {
            id: "c".into(),
            name: "c".into(),
            host: "localhost".into(),
            port: 5432,
            database: "postgres".into(),
            user: "nobody-in-pgpass".into(),
            ssl_mode: SslMode::Disable,
            color: ConnectionColor::Blue,
            save_password,
        }
    }

    #[test]
    fn remembers_passwords_it_must_not_save() {
        let dir = std::env::temp_dir().join(format!("ottr-remember-{}", std::process::id()));
        let backend = Backend::new(dir.clone());
        let saved = || backend.passwords.get("c").unwrap();
        let known = |save| backend.saved_password(&profile(save)).unwrap();

        backend.save_connection(profile(true), Some("on disk".into())).unwrap();
        assert_eq!(saved().as_deref(), Some("on disk"));

        // Turning saving off deletes the saved password and keeps the typed one in memory.
        backend.save_connection(profile(false), Some("in memory".into())).unwrap();
        assert_eq!(saved(), None);
        assert_eq!(known(false).as_deref(), Some("in memory"));

        // Saving again without typing it keeps the remembered one, now on disk.
        backend.save_connection(profile(true), None).unwrap();
        assert_eq!(saved().as_deref(), Some("in memory"));
        assert!(backend.forget("c").is_none());

        backend.save_connection(profile(false), None).unwrap();
        assert_eq!(known(false), None);

        backend.delete_connection("c").unwrap();
        let _ = std::fs::remove_dir_all(dir);
    }
}
