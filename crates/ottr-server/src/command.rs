use ottr_core::Backend;
use ottr_core::error::AppResult;
use ottr_core::pg::browse::PageRequest;
use ottr_core::pg::edit::{CellUpdate, ColumnCells, ColumnValue, KeyValue};
use ottr_core::pg::layout::SavedLayout;
use ottr_core::storage::profiles::ConnectionProfile;
use ottr_core::storage::queries::SavedQuery;
use ottr_core::storage::views::SavedView;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// The desktop app's Tauri commands, under the same names and with the same arguments, so the
/// generated `bindings.ts` works unchanged.
#[derive(Deserialize)]
#[serde(tag = "cmd", content = "args", rename_all = "snake_case")]
pub enum Command {
    ListConnections,
    SaveConnection {
        profile: ConnectionProfile,
        password: Option<String>,
    },
    DeleteConnection {
        id: String,
    },
    TestConnection {
        profile: ConnectionProfile,
        password: Option<String>,
    },
    Connect {
        id: String,
        password: Option<String>,
    },
    Disconnect {
        id: String,
    },
    #[serde(rename_all = "camelCase")]
    ListTables {
        connection_id: String,
    },
    #[serde(rename_all = "camelCase")]
    ListColumns {
        connection_id: String,
    },
    #[serde(rename_all = "camelCase")]
    FetchTablePage {
        connection_id: String,
        request: PageRequest,
    },
    #[serde(rename_all = "camelCase")]
    RunSql {
        connection_id: String,
        sql: String,
    },
    #[serde(rename_all = "camelCase")]
    SavedLayoutSql {
        connection_id: String,
        schema: String,
        table: String,
        layout: SavedLayout,
    },
    #[serde(rename_all = "camelCase")]
    UpdateCell {
        connection_id: String,
        schema: String,
        table: String,
        update: CellUpdate,
    },
    #[serde(rename_all = "camelCase")]
    UpdateCells {
        connection_id: String,
        cells: Vec<ColumnCells>,
        value: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    DeleteRows {
        connection_id: String,
        schema: String,
        table: String,
        keys: Vec<Vec<KeyValue>>,
    },
    #[serde(rename_all = "camelCase")]
    InsertRow {
        connection_id: String,
        schema: String,
        table: String,
        values: Vec<ColumnValue>,
    },
    #[serde(rename_all = "camelCase")]
    ListViews {
        connection_id: String,
    },
    SaveView {
        view: SavedView,
    },
    DeleteView {
        id: String,
    },
    #[serde(rename_all = "camelCase")]
    ListQueries {
        connection_id: String,
    },
    SaveQuery {
        query: SavedQuery,
    },
    DeleteQuery {
        id: String,
    },
}

impl Command {
    pub async fn run(self, backend: &Backend) -> AppResult<Value> {
        match self {
            Command::ListConnections => json(backend.list_connections()?),
            Command::SaveConnection { profile, password } => {
                json(backend.save_connection(profile, password)?)
            }
            Command::DeleteConnection { id } => json(backend.delete_connection(&id)?),
            Command::TestConnection { profile, password } => {
                json(backend.test_connection(profile, password).await?)
            }
            Command::Connect { id, password } => json(backend.connect(id, password).await?),
            Command::Disconnect { id } => json(backend.disconnect(&id)),
            Command::ListTables { connection_id } => {
                json(backend.list_tables(&connection_id).await?)
            }
            Command::ListColumns { connection_id } => {
                json(backend.list_columns(&connection_id).await?)
            }
            Command::FetchTablePage {
                connection_id,
                request,
            } => json(backend.fetch_table_page(&connection_id, request).await?),
            Command::RunSql { connection_id, sql } => {
                json(backend.run_sql(&connection_id, &sql).await?)
            }
            Command::SavedLayoutSql {
                connection_id,
                schema,
                table,
                layout,
            } => json(
                backend
                    .saved_layout_sql(&connection_id, &schema, &table, layout)
                    .await?,
            ),
            Command::UpdateCell {
                connection_id,
                schema,
                table,
                update,
            } => json(
                backend
                    .update_cell(&connection_id, &schema, &table, update)
                    .await?,
            ),
            Command::UpdateCells {
                connection_id,
                cells,
                value,
            } => json(backend.update_cells(&connection_id, cells, value).await?),
            Command::DeleteRows {
                connection_id,
                schema,
                table,
                keys,
            } => json(
                backend
                    .delete_rows(&connection_id, &schema, &table, keys)
                    .await?,
            ),
            Command::InsertRow {
                connection_id,
                schema,
                table,
                values,
            } => json(
                backend
                    .insert_row(&connection_id, &schema, &table, values)
                    .await?,
            ),
            Command::ListViews { connection_id } => json(backend.list_views(&connection_id)?),
            Command::SaveView { view } => json(backend.save_view(view)?),
            Command::DeleteView { id } => json(backend.delete_view(&id)?),
            Command::ListQueries { connection_id } => {
                json(backend.list_queries(&connection_id)?)
            }
            Command::SaveQuery { query } => json(backend.save_query(query)?),
            Command::DeleteQuery { id } => json(backend.delete_query(&id)?),
        }
    }
}

fn json(value: impl Serialize) -> AppResult<Value> {
    Ok(serde_json::to_value(value)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(request: &str) -> Command {
        serde_json::from_str(request).unwrap()
    }

    #[test]
    fn reads_requests_as_bindings_send_them() {
        assert!(matches!(
            parse(r#"{"cmd": "list_connections"}"#),
            Command::ListConnections
        ));
        assert!(matches!(
            parse(r#"{"cmd": "list_tables", "args": {"connectionId": "c1"}}"#),
            Command::ListTables { connection_id } if connection_id == "c1"
        ));
        assert!(matches!(
            parse(r#"{"cmd": "connect", "args": {"id": "c1"}}"#),
            Command::Connect { id, password: None } if id == "c1"
        ));
    }
}
