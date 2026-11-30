use serde::{Deserialize, Serialize};
use tokio_postgres::Client;

use crate::error::AppResult;
use crate::pg::introspect::{ColumnInfo, ForeignKey};
use crate::pg::query::{self, ColumnOrigin, UserQuery};
use crate::pg::sql::{text_rows, TextRow};

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TablePage {
    pub columns: Vec<ColumnInfo>,
    /// Foreign keys whose columns are all in the result, which can be joined in.
    pub foreign_keys: Vec<ForeignKey>,
    pub rows: Vec<TextRow>,
    pub has_more: bool,
    /// The table column each of `columns` comes from, when its rows can be edited.
    pub origins: Vec<Option<ColumnOrigin>>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PageRequest {
    pub sql: String,
    pub offset: u32,
    pub limit: u32,
}

/// A query the user wrote, ready to read one page of.
pub(crate) struct Base {
    pub columns: Vec<ColumnInfo>,
    pub foreign_keys: Vec<ForeignKey>,
    /// The SQL expression of each of `columns`.
    pub exprs: Vec<String>,
    /// The FROM item, aliased `BASE`, which only reads the page's rows.
    pub source: String,
    /// Keeps the query's own order.
    pub order: Vec<String>,
    pub query: UserQuery,
    pub origins: Vec<Option<ColumnOrigin>>,
}

pub(crate) const BASE: &str = "t";

/// Values come back in Postgres' text format (as psql shows them), so every type is displayable.
pub async fn fetch_page(client: &Client, request: &PageRequest) -> AppResult<TablePage> {
    let paging = format!("LIMIT {} OFFSET {}", request.limit + 1, request.offset);
    let Base { columns, foreign_keys, exprs, source, order, query, origins } =
        query::base(client, &request.sql, &paging).await?;

    let head = format!("SELECT {}\n", exprs.join(", "));
    let query_start = head.chars().count() + "FROM ".len() + query::SOURCE.chars().count();
    let mut rows = text_rows(client, &format!("{head}FROM {source}\nORDER BY {}", order.join(", ")))
        .await
        .map_err(|e| query.locate_error(e, query_start))?;

    let has_more = rows.len() > request.limit as usize;
    rows.truncate(request.limit as usize);

    Ok(TablePage { columns, foreign_keys, rows, has_more, origins })
}
