use serde::Deserialize;
use tokio_postgres::Client;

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
    text_rows(client, &sql)
        .await?
        .into_iter()
        .next()
        .ok_or(AppError::RowNotFound)
}

fn update_sql(
    schema: &str,
    table: &str,
    columns: &[ColumnInfo],
    update: &CellUpdate,
) -> AppResult<String> {
    if !columns.iter().any(|c| c.name == update.column) {
        return Err(AppError::UnknownColumn(update.column.clone()));
    }

    let mut primary_key: Vec<&str> = columns
        .iter()
        .filter(|c| c.is_primary_key)
        .map(|c| c.name.as_str())
        .collect();
    let mut key_columns: Vec<&str> = update.key.iter().map(|k| k.column.as_str()).collect();
    primary_key.sort_unstable();
    key_columns.sort_unstable();
    if primary_key.is_empty() || primary_key != key_columns {
        return Err(AppError::NoPrimaryKey);
    }

    let value = update.value.as_deref().map_or("NULL".to_owned(), quote_literal);
    let conditions: Vec<String> = update
        .key
        .iter()
        .map(|k| format!("{} = {}", quote_ident(&k.column), quote_literal(&k.value)))
        .collect();

    Ok(format!(
        "UPDATE {}.{} SET {} = {} WHERE {} RETURNING *",
        quote_ident(schema),
        quote_ident(table),
        quote_ident(&update.column),
        value,
        conditions.join(" AND ")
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
}
