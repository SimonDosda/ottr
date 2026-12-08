use ottr_core::Backend;
use ottr_core::error::AppResult;
use ottr_core::pg::browse::{PageRequest, TablePage};
use ottr_core::pg::edit::{CellUpdate, ColumnCells, ColumnValue, KeyValue};
use ottr_core::pg::introspect::{TableColumn, TableInfo};
use ottr_core::pg::layout::SavedLayout;
use ottr_core::pg::sandbox::SandboxRun;
use ottr_core::pg::sql::TextRow;
use tauri::State;

#[tauri::command]
#[specta::specta]
pub async fn list_tables(
    backend: State<'_, Backend>,
    connection_id: String,
) -> AppResult<Vec<TableInfo>> {
    backend.list_tables(&connection_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn list_columns(
    backend: State<'_, Backend>,
    connection_id: String,
) -> AppResult<Vec<TableColumn>> {
    backend.list_columns(&connection_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn fetch_table_page(
    backend: State<'_, Backend>,
    connection_id: String,
    request: PageRequest,
) -> AppResult<TablePage> {
    backend.fetch_table_page(&connection_id, request).await
}

/// Runs any SQL, several statements included, and gives back what each one returned.
#[tauri::command]
#[specta::specta]
pub async fn run_sql(
    backend: State<'_, Backend>,
    connection_id: String,
    sql: String,
) -> AppResult<SandboxRun> {
    backend.run_sql(&connection_id, &sql).await
}

/// The SQL a view saved with a layout instead of SQL stands for.
#[tauri::command]
#[specta::specta]
pub async fn saved_layout_sql(
    backend: State<'_, Backend>,
    connection_id: String,
    schema: String,
    table: String,
    layout: SavedLayout,
) -> AppResult<String> {
    backend
        .saved_layout_sql(&connection_id, &schema, &table, layout)
        .await
}

#[tauri::command]
#[specta::specta]
pub async fn update_cell(
    backend: State<'_, Backend>,
    connection_id: String,
    schema: String,
    table: String,
    update: CellUpdate,
) -> AppResult<TextRow> {
    backend
        .update_cell(&connection_id, &schema, &table, update)
        .await
}

/// Sets every given cell to `value`, all in one transaction. Returns how many rows were updated.
#[tauri::command]
#[specta::specta]
pub async fn update_cells(
    backend: State<'_, Backend>,
    connection_id: String,
    cells: Vec<ColumnCells>,
    value: Option<String>,
) -> AppResult<u32> {
    backend.update_cells(&connection_id, cells, value).await
}

/// Returns how many rows were deleted, fewer when some were already gone.
#[tauri::command]
#[specta::specta]
pub async fn delete_rows(
    backend: State<'_, Backend>,
    connection_id: String,
    schema: String,
    table: String,
    keys: Vec<Vec<KeyValue>>,
) -> AppResult<u32> {
    backend.delete_rows(&connection_id, &schema, &table, keys).await
}

/// Columns left out get their default.
#[tauri::command]
#[specta::specta]
pub async fn insert_row(
    backend: State<'_, Backend>,
    connection_id: String,
    schema: String,
    table: String,
    values: Vec<ColumnValue>,
) -> AppResult<TextRow> {
    backend
        .insert_row(&connection_id, &schema, &table, values)
        .await
}
