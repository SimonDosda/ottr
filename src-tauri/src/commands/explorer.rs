use tauri::State;

use crate::error::AppResult;
use crate::pg::browse::{self, PageRequest, TablePage};
use crate::pg::edit::{self, CellUpdate};
use crate::pg::introspect::{self, TableInfo};
use crate::pg::query::{self, QueryPage};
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
pub async fn fetch_table_page(
    sessions: State<'_, Sessions>,
    connection_id: String,
    schema: String,
    table: String,
    mut request: PageRequest,
) -> AppResult<TablePage> {
    let client = sessions.client(&connection_id)?;
    request.limit = request.limit.clamp(1, MAX_PAGE_SIZE);
    browse::fetch_page(&client, &schema, &table, &request).await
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

#[tauri::command]
#[specta::specta]
pub async fn run_query(
    sessions: State<'_, Sessions>,
    connection_id: String,
    sql: String,
    offset: u32,
    limit: u32,
) -> AppResult<QueryPage> {
    let client = sessions.client(&connection_id)?;
    query::run_query(&client, &sql, offset, limit.clamp(1, MAX_PAGE_SIZE)).await
}
