use serde::{Deserialize, Serialize};
use tokio_postgres::Client;

use crate::error::{AppError, AppResult};
use crate::pg::introspect::{table_columns, table_foreign_keys, ColumnInfo, ForeignKey};
use crate::pg::sql::{quote_ident, quote_literal, text_rows, TextRow};

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TablePage {
    pub columns: Vec<ColumnInfo>,
    pub foreign_keys: Vec<ForeignKey>,
    pub expansions: Vec<Expansion>,
    /// The table's own values, followed by each expansion's values in order.
    pub rows: Vec<TextRow>,
    pub has_more: bool,
}

/// Columns of the row a foreign key references, joined into the page.
#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Expansion {
    pub foreign_key: String,
    pub columns: Vec<ColumnInfo>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PageRequest {
    pub filters: Vec<Filter>,
    pub sort: Option<Sort>,
    /// Names of the foreign keys to expand.
    pub expand: Vec<String>,
    pub offset: u32,
    pub limit: u32,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Sort {
    pub column: String,
    /// Set when the column comes from this expanded foreign key.
    pub foreign_key: Option<String>,
    pub descending: bool,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Filter {
    pub column: String,
    /// Set when the column comes from this expanded foreign key.
    pub foreign_key: Option<String>,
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

const BASE: &str = "t";

/// Values come back in Postgres' text format (as psql shows them), so every type is displayable.
/// Primary key columns are appended to the sort so paging stays stable when sort values tie.
/// A foreign key references a unique key, so expanding it with a LEFT JOIN never adds rows.
pub async fn fetch_page(
    client: &Client,
    schema: &str,
    table: &str,
    request: &PageRequest,
) -> AppResult<TablePage> {
    let columns = table_columns(client, schema, table).await?;
    let foreign_keys = table_foreign_keys(client, schema, table).await?;

    let mut selects = vec![format!("{BASE}.*")];
    let mut joins = String::new();
    let mut expansions = Vec::new();
    for (i, name) in request.expand.iter().enumerate() {
        let foreign_key = foreign_keys
            .iter()
            .find(|fk| &fk.name == name)
            .ok_or_else(|| AppError::UnknownForeignKey(name.clone()))?;
        let alias = expansion_alias(i);
        selects.push(format!("{alias}.*"));
        joins.push_str(&expansion_join(&alias, foreign_key));
        expansions.push(Expansion {
            foreign_key: name.clone(),
            columns: table_columns(
                client,
                &foreign_key.referenced_schema,
                &foreign_key.referenced_table,
            )
            .await?,
        });
    }

    let column_ref = |name: &str, foreign_key: Option<&String>| {
        let (alias, source) = match foreign_key {
            None => (BASE.to_owned(), &columns),
            Some(fk) => {
                let i = expansions
                    .iter()
                    .position(|e| &e.foreign_key == fk)
                    .ok_or_else(|| AppError::UnknownForeignKey(fk.clone()))?;
                (expansion_alias(i), &expansions[i].columns)
            }
        };
        if source.iter().any(|c| c.name == name) {
            Ok(format!("{alias}.{}", quote_ident(name)))
        } else {
            Err(AppError::UnknownColumn(name.to_owned()))
        }
    };

    let mut conditions = Vec::new();
    for filter in &request.filters {
        conditions.push(filter_condition(
            &column_ref(&filter.column, filter.foreign_key.as_ref())?,
            filter,
        ));
    }
    let where_clause = if conditions.is_empty() {
        String::new()
    } else {
        format!(" WHERE {}", conditions.join(" AND "))
    };

    let sort_column = match &request.sort {
        Some(sort) => Some(column_ref(&sort.column, sort.foreign_key.as_ref())?),
        None => None,
    };
    let mut order_by = Vec::new();
    if let (Some(sort), Some(column)) = (&request.sort, &sort_column) {
        let direction = if sort.descending { "DESC" } else { "ASC" };
        order_by.push(format!("{column} {direction}"));
    }
    order_by.extend(
        columns
            .iter()
            .filter(|c| c.is_primary_key)
            .map(|c| base_column(&c.name))
            .filter(|key| sort_column.as_ref() != Some(key)),
    );
    let order_clause = if order_by.is_empty() {
        String::new()
    } else {
        format!(" ORDER BY {}", order_by.join(", "))
    };

    let sql = format!(
        "SELECT {} FROM {}.{} AS {BASE}{}{}{} LIMIT {} OFFSET {}",
        selects.join(", "),
        quote_ident(schema),
        quote_ident(table),
        joins,
        where_clause,
        order_clause,
        request.limit + 1,
        request.offset
    );

    let mut rows = text_rows(client, &sql).await?;

    let has_more = rows.len() > request.limit as usize;
    rows.truncate(request.limit as usize);

    Ok(TablePage { columns, foreign_keys, expansions, rows, has_more })
}

fn expansion_alias(index: usize) -> String {
    format!("e{index}")
}

fn base_column(name: &str) -> String {
    format!("{BASE}.{}", quote_ident(name))
}

fn expansion_join(alias: &str, foreign_key: &ForeignKey) -> String {
    let on = foreign_key
        .columns
        .iter()
        .zip(&foreign_key.referenced_columns)
        .map(|(column, referenced)| format!("{} = {alias}.{}", base_column(column), quote_ident(referenced)))
        .collect::<Vec<_>>()
        .join(" AND ");
    format!(
        " LEFT JOIN {}.{} AS {alias} ON {on}",
        quote_ident(&foreign_key.referenced_schema),
        quote_ident(&foreign_key.referenced_table),
    )
}

/// Values are sent as untyped literals, so Postgres parses them with the column's own type
/// (e.g. `'42'` for an integer, `'2026-01-01'` for a date) and rejects invalid input.
fn filter_condition(column: &str, filter: &Filter) -> String {
    use FilterOperator::*;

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
        Filter { column: column.into(), foreign_key: None, operator, value: value.into() }
    }

    #[test]
    fn builds_conditions() {
        use FilterOperator::*;
        let condition = |f: Filter| filter_condition(&base_column(&f.column), &f);
        assert_eq!(condition(filter("id", Equals, "42")), r#"t."id" = '42'"#);
        assert_eq!(
            condition(filter("na\"me", NotEquals, "x")),
            r#"t."na""me" IS DISTINCT FROM 'x'"#
        );
        assert_eq!(condition(filter("v", IsNull, "ignored")), r#"t."v" IS NULL"#);
    }

    #[test]
    fn contains_escapes_like_wildcards() {
        assert_eq!(
            filter_condition(r#""email""#, &filter("email", FilterOperator::Contains, "50%_off")),
            r#""email"::text ILIKE E'%50\\%\\_off%'"#
        );
    }

    #[test]
    fn joins_expansion_on_every_key_column() {
        let foreign_key = ForeignKey {
            name: "fk".into(),
            columns: vec!["a".into(), "b".into()],
            referenced_schema: "s".into(),
            referenced_table: "r".into(),
            referenced_columns: vec!["x".into(), "y".into()],
        };
        assert_eq!(
            expansion_join("e0", &foreign_key),
            r#" LEFT JOIN "s"."r" AS e0 ON t."a" = e0."x" AND t."b" = e0."y""#
        );
    }
}
