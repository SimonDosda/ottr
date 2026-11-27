use serde::Serialize;
use tokio_postgres::{Client, SimpleQueryMessage};

use crate::error::AppResult;
use crate::pg::introspect::{table_columns, ColumnInfo};

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TablePage {
    pub columns: Vec<ColumnInfo>,
    pub rows: Vec<Vec<Option<String>>>,
    pub has_more: bool,
}

/// Values come back in Postgres' text format (as psql shows them), so every type is displayable.
pub async fn fetch_page(
    client: &Client,
    schema: &str,
    table: &str,
    offset: u32,
    limit: u32,
) -> AppResult<TablePage> {
    let columns = table_columns(client, schema, table).await?;

    let order_by: Vec<String> = columns
        .iter()
        .filter(|c| c.is_primary_key)
        .map(|c| quote_ident(&c.name))
        .collect();
    let order_clause = if order_by.is_empty() {
        String::new()
    } else {
        format!(" ORDER BY {}", order_by.join(", "))
    };

    let sql = format!(
        "SELECT * FROM {}.{}{} LIMIT {} OFFSET {}",
        quote_ident(schema),
        quote_ident(table),
        order_clause,
        limit + 1,
        offset
    );

    let mut rows: Vec<Vec<Option<String>>> = client
        .simple_query(&sql)
        .await?
        .into_iter()
        .filter_map(|message| match message {
            SimpleQueryMessage::Row(row) => Some(
                (0..row.len())
                    .map(|i| row.get(i).map(str::to_owned))
                    .collect(),
            ),
            _ => None,
        })
        .collect();

    let has_more = rows.len() > limit as usize;
    rows.truncate(limit as usize);

    Ok(TablePage { columns, rows, has_more })
}

fn quote_ident(ident: &str) -> String {
    format!("\"{}\"", ident.replace('"', "\"\""))
}
