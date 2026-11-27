use tauri::State;

use crate::error::AppResult;
use crate::pg::browse::{self, Sort, TablePage};
use crate::pg::introspect::{self, TableInfo};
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
    sort: Option<Sort>,
    offset: u32,
    limit: u32,
) -> AppResult<TablePage> {
    let client = sessions.client(&connection_id)?;
    let limit = limit.clamp(1, MAX_PAGE_SIZE);
    browse::fetch_page(&client, &schema, &table, sort.as_ref(), offset, limit).await
}
