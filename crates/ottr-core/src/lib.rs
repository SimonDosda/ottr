pub mod error;
pub mod pg;
mod state;
pub mod storage;

use std::path::PathBuf;

use error::AppResult;
use pg::browse::{self, PageRequest, TablePage};
use pg::edit::{self, CellUpdate, ColumnCells, ColumnValue, KeyValue};
use pg::introspect::{self, TableColumn, TableInfo};
use pg::layout::{self, SavedLayout};
use pg::sql::TextRow;
use state::Sessions;
use storage::profiles::{ConnectionProfile, ProfileStore};
use storage::secrets::PasswordStore;
use storage::views::{SavedView, ViewStore};

const MAX_PAGE_SIZE: u32 = 1000;

/// Everything the UI can ask for, whatever carries the request: Tauri commands in the desktop
/// app, JSON lines on stdin in the VS Code extension.
pub struct Backend {
    profiles: ProfileStore,
    passwords: PasswordStore,
    views: ViewStore,
    sessions: Sessions,
}

impl Backend {
    pub fn new(config_dir: PathBuf) -> Self {
        Self {
            profiles: ProfileStore::new(config_dir.clone()),
            passwords: PasswordStore::new(config_dir.clone()),
            views: ViewStore::new(config_dir),
            sessions: Sessions::default(),
        }
    }

    pub fn list_connections(&self) -> AppResult<Vec<ConnectionProfile>> {
        self.profiles.list()
    }

    /// `password: None` keeps the stored password, an empty string removes it.
    pub fn save_connection(
        &self,
        profile: ConnectionProfile,
        password: Option<String>,
    ) -> AppResult<()> {
        if let Some(password) = password {
            self.passwords.set(&profile.id, &password)?;
        }
        self.profiles.upsert(profile)
    }

    pub fn delete_connection(&self, id: &str) -> AppResult<()> {
        self.sessions.remove(id);
        self.views.remove_connection(id)?;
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

    pub async fn connect(&self, id: String) -> AppResult<()> {
        let profile = self.profiles.get(&id)?;
        let password = self.saved_password(&profile)?;
        let client = pg::connect(&profile, password.as_deref()).await?;
        self.sessions.insert(id, client);
        Ok(())
    }

    /// The password saved in OTTR, or else the one in the user's Postgres password file.
    fn saved_password(&self, profile: &ConnectionProfile) -> AppResult<Option<String>> {
        Ok(self
            .passwords
            .get(&profile.id)?
            .or_else(|| storage::pgpass::lookup(profile)))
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
}
