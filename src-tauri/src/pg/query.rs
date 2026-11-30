use serde::Serialize;
use tokio_postgres::error::ErrorPosition;
use tokio_postgres::Client;

use crate::error::{AppError, AppResult};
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
    let paged = format!("{PREFIX}{query}\n) AS q LIMIT {} OFFSET {offset}", limit + 1);
    run_paged(client, &paged, limit).await.map_err(|e| match e {
        AppError::Postgres(error) => {
            let location = error
                .as_db_error()
                .and_then(|db| db.position())
                .and_then(|position| match position {
                    ErrorPosition::Original(position) => Some(*position as usize),
                    ErrorPosition::Internal { .. } => None,
                })
                .and_then(|position| locate(sql, query, position));
            AppError::Query(error, location)
        }
        e => e,
    })
}

const PREFIX: &str = "SELECT * FROM (\n";

/// Turns Postgres' 1-based character position in the paged query into a line and column of
/// `sql`, the text the user wrote. Positions outside their query, in the wrapper, give `None`.
fn locate(sql: &str, query: &str, position: usize) -> Option<(usize, usize)> {
    let index = position.checked_sub(1 + PREFIX.chars().count())?;
    if index > query.chars().count() {
        return None;
    }
    let leading = sql.chars().count() - sql.trim_start().chars().count();
    let before: String = sql.chars().take(leading + index).collect();
    let line = before.matches('\n').count() + 1;
    let column = before.chars().rev().take_while(|&c| c != '\n').count() + 1;
    Some((line, column))
}

async fn run_paged(client: &Client, paged: &str, limit: u32) -> AppResult<QueryPage> {
    let statement = client.prepare(paged).await?;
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

    let mut rows = text_rows(client, paged).await?;
    let has_more = rows.len() > limit as usize;
    rows.truncate(limit as usize);

    Ok(QueryPage { columns, rows, has_more })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn position_of(sql: &str, needle: &str) -> usize {
        let query = sql.trim().trim_end_matches(';');
        let index = query.find(needle).unwrap();
        PREFIX.chars().count() + query[..index].chars().count() + 1
    }

    #[test]
    fn locates_errors_in_the_users_text() {
        let sql = "\n  SELECT id\n  FROM users\n  WHERE nmae = 'é';";
        let query = sql.trim().trim_end_matches(';');
        assert_eq!(locate(sql, query, position_of(sql, "nmae")), Some((4, 9)));
        assert_eq!(locate(sql, query, position_of(sql, "SELECT")), Some((2, 3)));
    }

    #[test]
    fn ignores_positions_in_the_wrapper() {
        let sql = "SELECT 1";
        assert_eq!(locate(sql, sql, 3), None);
        assert_eq!(locate(sql, sql, PREFIX.chars().count() + sql.len() + 5), None);
    }
}
