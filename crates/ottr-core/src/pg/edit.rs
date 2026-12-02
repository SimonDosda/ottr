use serde::Deserialize;
use tokio_postgres::{Client, SimpleQueryMessage};

use crate::error::{AppError, AppResult};
use crate::pg::introspect::{table_columns, ColumnInfo};
use crate::pg::sql::{quote_ident, quote_literal, text_rows, TextRow};

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CellUpdate {
    /// Primary key values of the row, in their text form.
    pub key: Vec<KeyValue>,
    pub column: String,
    pub value: Option<String>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct KeyValue {
    pub column: String,
    pub value: String,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ColumnValue {
    pub column: String,
    pub value: Option<String>,
}

/// Cells of one column, in the rows found by their full primary key.
#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ColumnCells {
    pub schema: String,
    pub table: String,
    pub column: String,
    pub keys: Vec<Vec<KeyValue>>,
}

/// The row is found by its full primary key, so at most one row changes.
/// Returns the updated row as Postgres stored it, in the same text form as table pages.
pub async fn update_cell(
    client: &Client,
    schema: &str,
    table: &str,
    update: &CellUpdate,
) -> AppResult<TextRow> {
    let columns = table_columns(client, schema, table).await?;
    let sql = update_sql(schema, table, &columns, update)?;
    first_row(client, &sql).await
}

/// Sets every given cell to `value`, all in one transaction. Returns how many rows were updated,
/// fewer when some were already gone.
pub async fn update_cells(
    client: &Client,
    cells: &[ColumnCells],
    value: Option<&str>,
) -> AppResult<u32> {
    let mut statements = Vec::new();
    for column in cells.iter().filter(|c| !c.keys.is_empty()) {
        let columns = table_columns(client, &column.schema, &column.table).await?;
        statements.push(update_cells_sql(&columns, column, value)?);
    }
    if statements.is_empty() {
        return Ok(0);
    }
    // Statements sent together in one simple query run as a single transaction.
    let updated: u64 = client
        .simple_query(&statements.join(";\n"))
        .await?
        .into_iter()
        .filter_map(|message| match message {
            SimpleQueryMessage::CommandComplete(rows) => Some(rows),
            _ => None,
        })
        .sum();
    Ok(updated as u32)
}

/// Each row is found by its full primary key, and all are deleted in one statement, so either
/// all of them or none are. Returns how many were deleted, fewer when some were already gone.
pub async fn delete_rows(
    client: &Client,
    schema: &str,
    table: &str,
    keys: &[Vec<KeyValue>],
) -> AppResult<u32> {
    if keys.is_empty() {
        return Ok(0);
    }
    let columns = table_columns(client, schema, table).await?;
    let sql = delete_sql(schema, table, &columns, keys)?;
    match text_rows(client, &sql).await?.len() {
        0 => Err(AppError::RowNotFound),
        deleted => Ok(deleted as u32),
    }
}

/// Columns left out get their default. Returns the inserted row as Postgres stored it.
pub async fn insert_row(
    client: &Client,
    schema: &str,
    table: &str,
    values: &[ColumnValue],
) -> AppResult<TextRow> {
    let columns = table_columns(client, schema, table).await?;
    let sql = insert_sql(schema, table, &columns, values)?;
    first_row(client, &sql).await
}

async fn first_row(client: &Client, sql: &str) -> AppResult<TextRow> {
    text_rows(client, sql)
        .await?
        .into_iter()
        .next()
        .ok_or(AppError::RowNotFound)
}

fn check_column(columns: &[ColumnInfo], name: &str) -> AppResult<()> {
    if columns.iter().any(|c| c.name == name) {
        Ok(())
    } else {
        Err(AppError::UnknownColumn(name.to_owned()))
    }
}

fn literal(value: Option<&str>) -> String {
    value.map_or("NULL".to_owned(), quote_literal)
}

fn qualified(schema: &str, table: &str) -> String {
    format!("{}.{}", quote_ident(schema), quote_ident(table))
}

/// The `WHERE` condition matching a row by its full primary key.
fn key_condition(columns: &[ColumnInfo], key: &[KeyValue]) -> AppResult<String> {
    let mut primary_key: Vec<&str> = columns
        .iter()
        .filter(|c| c.is_primary_key)
        .map(|c| c.name.as_str())
        .collect();
    let mut key_columns: Vec<&str> = key.iter().map(|k| k.column.as_str()).collect();
    primary_key.sort_unstable();
    key_columns.sort_unstable();
    if primary_key.is_empty() || primary_key != key_columns {
        return Err(AppError::NoPrimaryKey);
    }

    Ok(key
        .iter()
        .map(|k| format!("{} = {}", quote_ident(&k.column), quote_literal(&k.value)))
        .collect::<Vec<_>>()
        .join(" AND "))
}

/// Matches any of the rows, each by its full primary key.
fn keys_condition(columns: &[ColumnInfo], keys: &[Vec<KeyValue>]) -> AppResult<String> {
    Ok(keys
        .iter()
        .map(|key| key_condition(columns, key).map(|condition| format!("({condition})")))
        .collect::<AppResult<Vec<_>>>()?
        .join(" OR "))
}

fn update_sql(
    schema: &str,
    table: &str,
    columns: &[ColumnInfo],
    update: &CellUpdate,
) -> AppResult<String> {
    check_column(columns, &update.column)?;
    Ok(format!(
        "UPDATE {} SET {} = {} WHERE {} RETURNING *",
        qualified(schema, table),
        quote_ident(&update.column),
        literal(update.value.as_deref()),
        key_condition(columns, &update.key)?
    ))
}

fn delete_sql(
    schema: &str,
    table: &str,
    columns: &[ColumnInfo],
    keys: &[Vec<KeyValue>],
) -> AppResult<String> {
    Ok(format!(
        "DELETE FROM {} WHERE {} RETURNING 1",
        qualified(schema, table),
        keys_condition(columns, keys)?
    ))
}

fn update_cells_sql(
    columns: &[ColumnInfo],
    cells: &ColumnCells,
    value: Option<&str>,
) -> AppResult<String> {
    check_column(columns, &cells.column)?;
    Ok(format!(
        "UPDATE {} SET {} = {} WHERE {}",
        qualified(&cells.schema, &cells.table),
        quote_ident(&cells.column),
        literal(value),
        keys_condition(columns, &cells.keys)?
    ))
}

fn insert_sql(
    schema: &str,
    table: &str,
    columns: &[ColumnInfo],
    values: &[ColumnValue],
) -> AppResult<String> {
    if values.is_empty() {
        return Ok(format!("INSERT INTO {} DEFAULT VALUES RETURNING *", qualified(schema, table)));
    }
    for value in values {
        check_column(columns, &value.column)?;
    }
    let names: Vec<String> = values.iter().map(|v| quote_ident(&v.column)).collect();
    let literals: Vec<String> = values.iter().map(|v| literal(v.value.as_deref())).collect();
    Ok(format!(
        "INSERT INTO {} ({}) VALUES ({}) RETURNING *",
        qualified(schema, table),
        names.join(", "),
        literals.join(", ")
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn column(name: &str, is_primary_key: bool) -> ColumnInfo {
        ColumnInfo {
            name: name.into(),
            data_type: "text".into(),
            is_primary_key,
            enum_values: None,
        }
    }

    fn key(column: &str, value: &str) -> KeyValue {
        KeyValue { column: column.into(), value: value.into() }
    }

    fn update(key: Vec<KeyValue>, column: &str, value: Option<&str>) -> CellUpdate {
        CellUpdate { key, column: column.into(), value: value.map(Into::into) }
    }

    #[test]
    fn updates_by_composite_primary_key() {
        let columns = [column("a", true), column("b", true), column("name", false)];
        let sql = update_sql(
            "public",
            "t",
            &columns,
            &update(vec![key("b", "2"), key("a", "1")], "name", Some("it's")),
        )
        .unwrap();
        assert_eq!(
            sql,
            r#"UPDATE "public"."t" SET "name" = 'it''s' WHERE "b" = '2' AND "a" = '1' RETURNING *"#
        );
    }

    #[test]
    fn sets_null() {
        let columns = [column("id", true), column("name", false)];
        let sql = update_sql("s", "t", &columns, &update(vec![key("id", "1")], "name", None)).unwrap();
        assert_eq!(sql, r#"UPDATE "s"."t" SET "name" = NULL WHERE "id" = '1' RETURNING *"#);
    }

    #[test]
    fn requires_the_full_primary_key() {
        let columns = [column("a", true), column("b", true), column("name", false)];
        let partial = update(vec![key("a", "1")], "name", Some("x"));
        assert!(matches!(update_sql("s", "t", &columns, &partial), Err(AppError::NoPrimaryKey)));

        let not_key = update(vec![key("a", "1"), key("name", "x")], "name", Some("y"));
        assert!(matches!(update_sql("s", "t", &columns, &not_key), Err(AppError::NoPrimaryKey)));
    }

    #[test]
    fn rejects_tables_without_primary_key() {
        let columns = [column("name", false)];
        let request = update(vec![], "name", Some("x"));
        assert!(matches!(update_sql("s", "t", &columns, &request), Err(AppError::NoPrimaryKey)));
    }

    #[test]
    fn rejects_unknown_columns() {
        let columns = [column("id", true)];
        let request = update(vec![key("id", "1")], "nope", Some("x"));
        assert!(matches!(update_sql("s", "t", &columns, &request), Err(AppError::UnknownColumn(_))));
    }

    #[test]
    fn deletes_by_primary_key() {
        let columns = [column("id", true), column("name", false)];
        let sql = delete_sql("s", "t", &columns, &[vec![key("id", "1")]]).unwrap();
        assert_eq!(sql, r#"DELETE FROM "s"."t" WHERE ("id" = '1') RETURNING 1"#);

        let not_key = [vec![key("id", "1")], vec![key("name", "x")]];
        assert!(matches!(delete_sql("s", "t", &columns, &not_key), Err(AppError::NoPrimaryKey)));
    }

    #[test]
    fn deletes_several_rows_by_composite_key() {
        let columns = [column("a", true), column("b", true)];
        let keys = [vec![key("a", "1"), key("b", "2")], vec![key("a", "3"), key("b", "4")]];
        let sql = delete_sql("s", "t", &columns, &keys).unwrap();
        assert_eq!(
            sql,
            r#"DELETE FROM "s"."t" WHERE ("a" = '1' AND "b" = '2') OR ("a" = '3' AND "b" = '4') RETURNING 1"#
        );
    }

    #[test]
    fn updates_cells_of_several_rows() {
        let columns = [column("id", true), column("name", false)];
        let cells = ColumnCells {
            schema: "s".into(),
            table: "t".into(),
            column: "name".into(),
            keys: vec![vec![key("id", "1")], vec![key("id", "2")]],
        };
        let sql = update_cells_sql(&columns, &cells, Some("x")).unwrap();
        assert_eq!(
            sql,
            r#"UPDATE "s"."t" SET "name" = 'x' WHERE ("id" = '1') OR ("id" = '2')"#
        );
    }

    fn value(column: &str, value: Option<&str>) -> ColumnValue {
        ColumnValue { column: column.into(), value: value.map(Into::into) }
    }

    #[test]
    fn inserts_given_columns() {
        let columns = [column("id", true), column("name", false), column("note", false)];
        let sql =
            insert_sql("s", "t", &columns, &[value("name", Some("it's")), value("note", None)])
                .unwrap();
        assert_eq!(
            sql,
            r#"INSERT INTO "s"."t" ("name", "note") VALUES ('it''s', NULL) RETURNING *"#
        );
    }

    #[test]
    fn inserts_defaults_only() {
        let columns = [column("id", true)];
        let sql = insert_sql("s", "t", &columns, &[]).unwrap();
        assert_eq!(sql, r#"INSERT INTO "s"."t" DEFAULT VALUES RETURNING *"#);
    }

    #[test]
    fn rejects_inserting_unknown_columns() {
        let columns = [column("id", true)];
        let request = [value("nope", Some("x"))];
        assert!(matches!(insert_sql("s", "t", &columns, &request), Err(AppError::UnknownColumn(_))));
    }
}
