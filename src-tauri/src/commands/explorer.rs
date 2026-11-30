use tauri::State;

use crate::error::AppResult;
use crate::pg::browse::{self, PageRequest, TablePage};
use crate::pg::layout::{self, SavedLayout};
use crate::pg::edit::{self, CellUpdate};
use crate::pg::introspect::{self, TableColumn, TableInfo};
use crate::pg::sql::TextRow;
use crate::state::Sessions;

const MAX_PAGE_SIZE: u32 = 1000;

#[tauri::command]
#[specta::specta]
pub async fn list_tables(
    sessions: State<'_, Sessions>,
    connection_id: String,
) -> AppResult<Vec<TableInfo>> {
    let client = sessions.client(&connection_id)?;
    introspect::list_tables(&client).await
}

#[tauri::command]
#[specta::specta]
pub async fn list_columns(
    sessions: State<'_, Sessions>,
    connection_id: String,
) -> AppResult<Vec<TableColumn>> {
    let client = sessions.client(&connection_id)?;
    introspect::list_columns(&client).await
}

#[tauri::command]
#[specta::specta]
pub async fn fetch_table_page(
    sessions: State<'_, Sessions>,
    connection_id: String,
    mut request: PageRequest,
) -> AppResult<TablePage> {
    let client = sessions.client(&connection_id)?;
    request.limit = request.limit.clamp(1, MAX_PAGE_SIZE);
    browse::fetch_page(&client, &request).await
}

/// The SQL a view saved with a layout instead of SQL stands for.
#[tauri::command]
#[specta::specta]
pub async fn saved_layout_sql(
    sessions: State<'_, Sessions>,
    connection_id: String,
    schema: String,
    table: String,
    layout: SavedLayout,
) -> AppResult<String> {
    let client = sessions.client(&connection_id)?;
    layout::layout_sql(&client, &schema, &table, &layout).await
}

#[tauri::command]
#[specta::specta]
pub async fn update_cell(
    sessions: State<'_, Sessions>,
    connection_id: String,
    schema: String,
    table: String,
    update: CellUpdate,
) -> AppResult<TextRow> {
    let client = sessions.client(&connection_id)?;
    edit::update_cell(&client, &schema, &table, &update).await
}
