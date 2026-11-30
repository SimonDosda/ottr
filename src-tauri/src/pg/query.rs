use serde::Serialize;
use tokio_postgres::Client;

use crate::error::AppResult;
use crate::pg::introspect::ColumnInfo;
use crate::pg::sql::{text_rows, TextRow};

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct QueryPage {
    pub columns: Vec<ColumnInfo>,
    pub rows: Vec<TextRow>,
    pub has_more: bool,
}

/// Runs a query one page at a time by wrapping it in a subquery. Preparing it first gives the
/// column types and refuses anything but a single statement, and Postgres rejects data-modifying
/// statements inside a subquery.
pub async fn run_query(client: &Client, sql: &str, offset: u32, limit: u32) -> AppResult<QueryPage> {
    let query = sql.trim().trim_end_matches(';');
    let paged = format!("SELECT * FROM (\n{query}\n) AS q LIMIT {} OFFSET {offset}", limit + 1);

    let statement = client.prepare(&paged).await?;
    let oids: Vec<u32> = statement.columns().iter().map(|c| c.type_().oid()).collect();
    let data_types: Option<Vec<String>> = client
        .query_one(
            "SELECT array_agg(format_type(o, NULL) ORDER BY i)
             FROM unnest($1::oid[]) WITH ORDINALITY AS u(o, i)",
            &[&oids],
        )
        .await?
        .get(0);
    let columns = statement
        .columns()
        .iter()
        .zip(data_types.unwrap_or_default())
        .map(|(column, data_type)| ColumnInfo {
            name: column.name().to_owned(),
            data_type,
            is_primary_key: false,
            enum_values: None,
        })
        .collect();

    let mut rows = text_rows(client, &paged).await?;
    let has_more = rows.len() > limit as usize;
    rows.truncate(limit as usize);

    Ok(QueryPage { columns, rows, has_more })
}
