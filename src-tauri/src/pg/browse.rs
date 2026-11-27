use serde::{Deserialize, Serialize};
use tokio_postgres::{Client, SimpleQueryMessage};

use crate::error::{AppError, AppResult};
use crate::pg::introspect::{table_columns, ColumnInfo};

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TablePage {
    pub columns: Vec<ColumnInfo>,
    pub rows: Vec<Vec<Option<String>>>,
    pub has_more: bool,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PageRequest {
    pub filters: Vec<Filter>,
    pub sort: Option<Sort>,
    pub offset: u32,
    pub limit: u32,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Sort {
    pub column: String,
    pub descending: bool,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Filter {
    pub column: String,
    pub operator: FilterOperator,
    pub value: String,
}

#[derive(Debug, Clone, Copy, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum FilterOperator {
    Equals,
    NotEquals,
    LessThan,
    LessOrEqual,
    GreaterThan,
    GreaterOrEqual,
    Contains,
    IsNull,
    IsNotNull,
}

/// Values come back in Postgres' text format (as psql shows them), so every type is displayable.
/// Primary key columns are appended to the sort so paging stays stable when sort values tie.
pub async fn fetch_page(
    client: &Client,
    schema: &str,
    table: &str,
    request: &PageRequest,
) -> AppResult<TablePage> {
    let columns = table_columns(client, schema, table).await?;
    let ensure_column = |name: &str| {
        if columns.iter().any(|c| c.name == name) {
            Ok(())
        } else {
            Err(AppError::UnknownColumn(name.to_owned()))
        }
    };

    let mut conditions = Vec::new();
    for filter in &request.filters {
        ensure_column(&filter.column)?;
        conditions.push(filter_condition(filter));
    }
    let where_clause = if conditions.is_empty() {
        String::new()
    } else {
        format!(" WHERE {}", conditions.join(" AND "))
    };

    let sort = request.sort.as_ref();
    let mut order_by = Vec::new();
    if let Some(sort) = sort {
        ensure_column(&sort.column)?;
        let direction = if sort.descending { "DESC" } else { "ASC" };
        order_by.push(format!("{} {direction}", quote_ident(&sort.column)));
    }
    order_by.extend(
        columns
            .iter()
            .filter(|c| c.is_primary_key && sort.is_none_or(|s| s.column != c.name))
            .map(|c| quote_ident(&c.name)),
    );
    let order_clause = if order_by.is_empty() {
        String::new()
    } else {
        format!(" ORDER BY {}", order_by.join(", "))
    };

    let sql = format!(
        "SELECT * FROM {}.{}{}{} LIMIT {} OFFSET {}",
        quote_ident(schema),
        quote_ident(table),
        where_clause,
        order_clause,
        request.limit + 1,
        request.offset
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

    let has_more = rows.len() > request.limit as usize;
    rows.truncate(request.limit as usize);

    Ok(TablePage { columns, rows, has_more })
}

/// Values are sent as untyped literals, so Postgres parses them with the column's own type
/// (e.g. `'42'` for an integer, `'2026-01-01'` for a date) and rejects invalid input.
fn filter_condition(filter: &Filter) -> String {
    use FilterOperator::*;

    let column = quote_ident(&filter.column);
    let compare = |op: &str| format!("{column} {op} {}", quote_literal(&filter.value));
    match filter.operator {
        Equals => compare("="),
        NotEquals => compare("IS DISTINCT FROM"),
        LessThan => compare("<"),
        LessOrEqual => compare("<="),
        GreaterThan => compare(">"),
        GreaterOrEqual => compare(">="),
        Contains => format!(
            "{column}::text ILIKE {}",
            quote_literal(&format!("%{}%", escape_like(&filter.value)))
        ),
        IsNull => format!("{column} IS NULL"),
        IsNotNull => format!("{column} IS NOT NULL"),
    }
}

fn quote_ident(ident: &str) -> String {
    format!("\"{}\"", ident.replace('"', "\"\""))
}

/// Same rules as Postgres' `quote_literal`, safe whatever `standard_conforming_strings` is set to.
fn quote_literal(value: &str) -> String {
    let escaped = value.replace('\'', "''");
    if value.contains('\\') {
        format!("E'{}'", escaped.replace('\\', "\\\\"))
    } else {
        format!("'{escaped}'")
    }
}

fn escape_like(value: &str) -> String {
    value
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn filter(column: &str, operator: FilterOperator, value: &str) -> Filter {
        Filter { column: column.into(), operator, value: value.into() }
    }

    #[test]
    fn quotes_literals() {
        assert_eq!(quote_literal("plain"), "'plain'");
        assert_eq!(quote_literal("it's"), "'it''s'");
        assert_eq!(quote_literal(r"a\'; DROP"), r"E'a\\''; DROP'");
    }

    #[test]
    fn builds_conditions() {
        use FilterOperator::*;
        assert_eq!(filter_condition(&filter("id", Equals, "42")), r#""id" = '42'"#);
        assert_eq!(
            filter_condition(&filter("na\"me", NotEquals, "x")),
            r#""na""me" IS DISTINCT FROM 'x'"#
        );
        assert_eq!(filter_condition(&filter("v", IsNull, "ignored")), r#""v" IS NULL"#);
    }

    #[test]
    fn contains_escapes_like_wildcards() {
        assert_eq!(
            filter_condition(&filter("email", FilterOperator::Contains, "50%_off")),
            r#""email"::text ILIKE E'%50\\%\\_off%'"#
        );
    }
}
