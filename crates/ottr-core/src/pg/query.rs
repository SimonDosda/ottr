use serde::Serialize;
use tokio_postgres::error::ErrorPosition;
use tokio_postgres::Client;

use crate::error::{AppError, AppResult};
use crate::pg::browse::{Base, BASE};
use crate::pg::introspect::{ColumnInfo, ForeignKey};
use crate::pg::sql::quote_ident;

/// Wraps the query to describe it.
const DESCRIBE: &str = "SELECT * FROM (\n";
/// Wraps the query to read one page of it as a page's base, numbering its rows to keep its order.
/// Paging inside the wrapper lets Postgres stop the query early, where sorting on the numbers
/// outside would read all of its rows.
pub(crate) const SOURCE: &str = "(SELECT q.*, row_number() OVER () FROM (SELECT * FROM (\n";
const ROW: &str = "__row";

/// The table column a result column comes from, in a table with a primary key.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ColumnOrigin {
    pub schema: String,
    pub table: String,
    pub column: String,
    /// The table's primary key columns.
    pub primary_key: Vec<String>,
}

/// A query the user wrote, kept to locate Postgres' errors in their own text.
pub struct UserQuery {
    sql: String,
    /// `sql` without surrounding whitespace and trailing semicolons, as it is sent.
    query: String,
}

impl UserQuery {
    pub fn new(sql: &str) -> Self {
        Self {
            sql: sql.to_owned(),
            query: sql.trim().trim_end_matches(';').to_owned(),
        }
    }

    /// The text to send to Postgres.
    pub fn query(&self) -> &str {
        &self.query
    }

    /// `start` is the number of characters before the query in the text Postgres ran.
    pub fn locate_error(&self, error: AppError, start: usize) -> AppError {
        let AppError::Postgres(error) = error else {
            return error;
        };
        let location = error
            .as_db_error()
            .and_then(|db| db.position())
            .and_then(|position| match position {
                ErrorPosition::Original(position) => Some(*position as usize),
                ErrorPosition::Internal { .. } => None,
            })
            .and_then(|position| locate(&self.sql, &self.query, position, start));
        AppError::Query(error, location)
    }
}

/// Reads a query as a page's base. Preparing it first gives its columns and refuses anything but
/// a single statement, and Postgres rejects data-modifying statements inside a subquery.
///
/// Its columns are renamed by position, since a query can return the same name twice. Each
/// column that comes straight from a table column brings that table's foreign keys, as long as
/// all their columns are in the result under a name of their own.
pub(crate) async fn base(client: &Client, sql: &str, paging: &str) -> AppResult<Base> {
    let user = UserQuery::new(sql);
    let query = &user.query;
    let statement = client
        .prepare(&format!("{DESCRIBE}{query}\n) AS q"))
        .await
        .map_err(|e| user.locate_error(e.into(), DESCRIBE.chars().count()))?;
    let result = statement.columns();

    let oids: Vec<u32> = result.iter().map(|c| c.type_().oid()).collect();
    let data_types: Option<Vec<String>> = client
        .query_one(
            "SELECT array_agg(format_type(o, NULL) ORDER BY i)
             FROM unnest($1::oid[]) WITH ORDINALITY AS u(o, i)",
            &[&oids],
        )
        .await?
        .get(0);
    let columns: Vec<ColumnInfo> = result
        .iter()
        .zip(data_types.unwrap_or_default())
        .map(|(column, data_type)| ColumnInfo {
            name: column.name().to_owned(),
            data_type,
            is_primary_key: false,
            enum_values: None,
        })
        .collect();

    let origins: Vec<Option<(u32, i16)>> =
        result.iter().map(|c| c.table_oid().zip(c.column_id())).collect();
    let foreign_keys = query_foreign_keys(client, &columns, &origins).await?;
    let column_origins = column_origins(client, &origins).await?;

    let internal: Vec<String> = (0..columns.len()).map(|i| quote_ident(&format!("c{i}"))).collect();
    let names = internal
        .iter()
        .cloned()
        .chain([quote_ident(ROW)])
        .collect::<Vec<_>>()
        .join(", ");
    Ok(Base {
        exprs: internal.iter().map(|c| format!("{BASE}.{c}")).collect(),
        order: vec![format!("{BASE}.{}", quote_ident(ROW))],
        source: format!("{SOURCE}{query}\n) AS q\n{paging}) AS q) AS {BASE}({names})"),
        columns,
        foreign_keys,
        query: user,
        origins: column_origins,
    })
}

/// Only columns of plain tables with a primary key, whose rows a cell edit can find.
async fn column_origins(
    client: &Client,
    origins: &[Option<(u32, i16)>],
) -> AppResult<Vec<Option<ColumnOrigin>>> {
    let (tables, columns): (Vec<u32>, Vec<i16>) = origins.iter().flatten().copied().unzip();
    let mut result = vec![None; origins.len()];
    if tables.is_empty() {
        return Ok(result);
    }
    let rows = client
        .query(
            "SELECT o.i::int,
                    n.nspname::text,
                    c.relname::text,
                    a.attname::text,
                    ARRAY(SELECT k.attname::text
                          FROM pg_index ix
                          CROSS JOIN unnest(ix.indkey) WITH ORDINALITY AS key(attnum, position)
                          JOIN pg_attribute k ON k.attrelid = ix.indrelid AND k.attnum = key.attnum
                          WHERE ix.indrelid = c.oid AND ix.indisprimary
                          ORDER BY key.position)
             FROM unnest($1::oid[], $2::int2[]) WITH ORDINALITY AS o(rel, attnum, i)
             JOIN pg_class c ON c.oid = o.rel AND c.relkind IN ('r', 'p')
             JOIN pg_namespace n ON n.oid = c.relnamespace
             JOIN pg_attribute a ON a.attrelid = o.rel AND a.attnum = o.attnum",
            &[&tables, &columns],
        )
        .await?;
    let positions: Vec<usize> =
        origins.iter().enumerate().filter(|(_, o)| o.is_some()).map(|(i, _)| i).collect();
    for row in rows {
        let primary_key: Vec<String> = row.get(4);
        if primary_key.is_empty() {
            continue;
        }
        let i: i32 = row.get(0);
        result[positions[i as usize - 1]] = Some(ColumnOrigin {
            schema: row.get(1),
            table: row.get(2),
            column: row.get(3),
            primary_key,
        });
    }
    Ok(result)
}

async fn query_foreign_keys(
    client: &Client,
    columns: &[ColumnInfo],
    origins: &[Option<(u32, i16)>],
) -> AppResult<Vec<ForeignKey>> {
    let mut tables: Vec<u32> = origins.iter().flatten().map(|(table, _)| *table).collect();
    tables.sort_unstable();
    tables.dedup();
    if tables.is_empty() {
        return Ok(Vec::new());
    }
    let rows = client
        .query(
            "SELECT c.conname::text,
                    c.conrelid,
                    c.conkey,
                    n.nspname::text,
                    r.relname::text,
                    ARRAY(SELECT a.attname::text
                          FROM unnest(c.confkey) WITH ORDINALITY AS k(attnum, position)
                          JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.attnum
                          ORDER BY k.position)
             FROM pg_constraint c
             JOIN pg_class r ON r.oid = c.confrelid
             JOIN pg_namespace n ON n.oid = r.relnamespace
             WHERE c.contype = 'f' AND c.conrelid = ANY($1)
             ORDER BY c.conname",
            &[&tables],
        )
        .await?;

    let unique = |i: usize| columns.iter().filter(|c| c.name == columns[i].name).count() == 1;
    let mut foreign_keys: Vec<ForeignKey> = Vec::new();
    for row in rows {
        let name: String = row.get(0);
        let table: u32 = row.get(1);
        let keys: Vec<i16> = row.get(2);
        let in_result: Option<Vec<String>> = keys
            .iter()
            .map(|key| {
                origins
                    .iter()
                    .position(|origin| *origin == Some((table, *key)))
                    .filter(|&i| unique(i))
                    .map(|i| columns[i].name.clone())
            })
            .collect();
        if let Some(fk_columns) = in_result {
            if !foreign_keys.iter().any(|fk| fk.name == name) {
                foreign_keys.push(ForeignKey {
                    name,
                    columns: fk_columns,
                    referenced_schema: row.get(3),
                    referenced_table: row.get(4),
                    referenced_columns: row.get(5),
                });
            }
        }
    }
    Ok(foreign_keys)
}

/// Turns Postgres' 1-based character position in the text it ran into a line and column of
/// `sql`, the text the user wrote. Positions outside their query give `None`.
fn locate(sql: &str, query: &str, position: usize, start: usize) -> Option<(usize, usize)> {
    let index = position.checked_sub(1 + start)?;
    if index > query.chars().count() {
        return None;
    }
    let leading = sql.chars().count() - sql.trim_start().chars().count();
    let before: String = sql.chars().take(leading + index).collect();
    let line = before.matches('\n').count() + 1;
    let column = before.chars().rev().take_while(|&c| c != '\n').count() + 1;
    Some((line, column))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn position_of(query: &str, needle: &str, start: usize) -> usize {
        start + query[..query.find(needle).unwrap()].chars().count() + 1
    }

    #[test]
    fn locates_errors_in_the_users_text() {
        let sql = "\n  SELECT id\n  FROM users\n  WHERE nmae = 'é';";
        let query = sql.trim().trim_end_matches(';');
        assert_eq!(locate(sql, query, position_of(query, "nmae", 16), 16), Some((4, 9)));
        assert_eq!(locate(sql, query, position_of(query, "SELECT", 40), 40), Some((2, 3)));
    }

    #[test]
    fn ignores_positions_outside_the_query() {
        let sql = "SELECT 1";
        assert_eq!(locate(sql, sql, 3, 16), None);
        assert_eq!(locate(sql, sql, 16 + sql.len() + 5, 16), None);
    }
}
