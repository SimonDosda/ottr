use serde::{Deserialize, Serialize};
use tokio_postgres::Client;

use crate::error::{AppError, AppResult};
use crate::pg::introspect::{table_columns, table_foreign_keys, ColumnInfo, ForeignKey};
use crate::pg::query::{self, ColumnOrigin, UserQuery};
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
    /// The SQL expression of each value in a row, in row order.
    pub select: Vec<String>,
    /// The rest of the query: FROM, joins, conditions and order, without paging unless the page
    /// reads custom SQL, which is paged inside its FROM item.
    pub from: String,
    /// For custom SQL, the table column each of `columns` comes from, when its rows can be edited.
    /// Empty for a table.
    pub origins: Vec<Option<ColumnOrigin>>,
}

/// Columns of the row a foreign key references, joined into the page.
#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Expansion {
    pub path: Vec<String>,
    pub foreign_key: ForeignKey,
    pub columns: Vec<ColumnInfo>,
    /// Foreign keys of the referenced table, which can be expanded in turn.
    pub foreign_keys: Vec<ForeignKey>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PageRequest {
    pub filters: Vec<Filter>,
    pub sort: Option<Sort>,
    /// Foreign keys to expand, each as the path of foreign key names followed from the table.
    /// A path's parent must come before it.
    pub expand: Vec<Vec<String>>,
    /// A query the user wrote, read in place of the table. Its foreign keys can be expanded too.
    #[serde(default)]
    pub sql: Option<String>,
    pub offset: u32,
    pub limit: u32,
}

/// What a page reads its rows from: a table, or a query the user wrote.
pub(crate) struct Base {
    pub columns: Vec<ColumnInfo>,
    pub foreign_keys: Vec<ForeignKey>,
    /// The SQL expression of each of `columns`.
    pub exprs: Vec<String>,
    /// The FROM item, aliased `BASE`.
    pub source: String,
    /// The FROM item already reads only the page's rows.
    pub paged: bool,
    /// Keeps the order stable when sort values tie: the primary key, or the query's own order.
    pub order: Vec<String>,
    pub query: Option<UserQuery>,
    pub origins: Vec<Option<ColumnOrigin>>,
}

#[derive(Clone, Debug, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Sort {
    pub column: String,
    /// Path of the expansion the column comes from, empty for the table's own columns.
    #[serde(default)]
    pub path: Vec<String>,
    pub descending: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Filter {
    pub column: String,
    /// Path of the expansion the column comes from, empty for the table's own columns.
    #[serde(default)]
    pub path: Vec<String>,
    pub operator: FilterOperator,
    pub value: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, specta::Type)]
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

pub(crate) const BASE: &str = "t";

/// Values come back in Postgres' text format (as psql shows them), so every type is displayable.
/// Primary key columns are appended to the sort so paging stays stable when sort values tie.
/// A foreign key references a unique key, so expanding it with a LEFT JOIN never adds rows.
pub async fn fetch_page(
    client: &Client,
    schema: &str,
    table: &str,
    request: &PageRequest,
) -> AppResult<TablePage> {
    let paging = format!("LIMIT {} OFFSET {}", request.limit + 1, request.offset);
    let Base { columns, foreign_keys, exprs, source, paged, order, query, origins } =
        match &request.sql {
            Some(sql) => query::base(client, sql, &paging).await?,
            None => table_base(client, schema, table).await?,
        };
    let base_expr = |name: &str| {
        columns
            .iter()
            .position(|c| c.name == name)
            .map(|i| exprs[i].clone())
            .ok_or_else(|| AppError::UnknownColumn(name.to_owned()))
    };

    let mut select = exprs.clone();
    let mut joins = String::new();
    let mut expansions = Vec::new();
    for (i, path) in request.expand.iter().enumerate() {
        let unknown = || AppError::UnknownForeignKey(path.join(" → "));
        let (name, parent_path) = path.split_last().ok_or_else(unknown)?;
        let parent = if parent_path.is_empty() {
            None
        } else {
            Some(
                expansions
                    .iter()
                    .position(|e: &Expansion| e.path == parent_path)
                    .ok_or_else(unknown)?,
            )
        };
        let parent_keys = parent.map_or(&foreign_keys, |j| &expansions[j].foreign_keys);
        let foreign_key = parent_keys
            .iter()
            .find(|fk| &fk.name == name)
            .ok_or_else(unknown)?
            .clone();
        let from = foreign_key
            .columns
            .iter()
            .map(|column| match parent {
                None => base_expr(column),
                Some(j) => Ok(format!("{}.{}", expansion_alias(j), quote_ident(column))),
            })
            .collect::<AppResult<Vec<_>>>()?;

        let alias = expansion_alias(i);
        joins.push_str(&expansion_join(&from, &alias, &foreign_key));
        let (schema, table) = (&foreign_key.referenced_schema, &foreign_key.referenced_table);
        let expansion_columns = table_columns(client, schema, table).await?;
        select.extend(
            expansion_columns
                .iter()
                .map(|c| expansion_column(&alias, table, &c.name)),
        );
        expansions.push(Expansion {
            path: path.clone(),
            columns: expansion_columns,
            foreign_keys: table_foreign_keys(client, schema, table).await?,
            foreign_key,
        });
    }

    let column_ref = |name: &str, path: &[String]| {
        if path.is_empty() {
            return base_expr(name);
        }
        let i = expansions
            .iter()
            .position(|e| e.path == path)
            .ok_or_else(|| AppError::UnknownForeignKey(path.join(" → ")))?;
        if expansions[i].columns.iter().any(|c| c.name == name) {
            Ok(format!("{}.{}", expansion_alias(i), quote_ident(name)))
        } else {
            Err(AppError::UnknownColumn(name.to_owned()))
        }
    };

    let mut conditions = Vec::new();
    for filter in &request.filters {
        conditions.push(filter_condition(
            &column_ref(&filter.column, &filter.path)?,
            filter,
        ));
    }
    let where_clause = if conditions.is_empty() {
        String::new()
    } else {
        format!("\nWHERE {}", conditions.join("\n  AND "))
    };

    let sort_column = match &request.sort {
        Some(sort) => Some(column_ref(&sort.column, &sort.path)?),
        None => None,
    };
    let mut order_by = Vec::new();
    if let (Some(sort), Some(column)) = (&request.sort, &sort_column) {
        let direction = if sort.descending { "DESC" } else { "ASC" };
        order_by.push(format!("{column} {direction}"));
    }
    order_by.extend(order.into_iter().filter(|key| sort_column.as_ref() != Some(key)));
    let order_clause = if order_by.is_empty() {
        String::new()
    } else {
        format!("\nORDER BY {}", order_by.join(", "))
    };

    let from = format!("FROM {source}{joins}{where_clause}{order_clause}");
    let head = format!("SELECT {}\n", select.join(", "));
    let paging = if paged { String::new() } else { format!("\n{paging}") };
    let query_start = head.chars().count() + "FROM ".len() + query::SOURCE.chars().count();
    let mut rows = text_rows(client, &format!("{head}{from}{paging}"))
        .await
        .map_err(|e| match &query {
            Some(query) => query.locate_error(e, query_start),
            None => e,
        })?;

    let has_more = rows.len() > request.limit as usize;
    rows.truncate(request.limit as usize);

    Ok(TablePage { columns, foreign_keys, expansions, rows, has_more, select, from, origins })
}

async fn table_base(client: &Client, schema: &str, table: &str) -> AppResult<Base> {
    let columns = table_columns(client, schema, table).await?;
    Ok(Base {
        foreign_keys: table_foreign_keys(client, schema, table).await?,
        exprs: columns.iter().map(|c| base_column(&c.name)).collect(),
        order: columns
            .iter()
            .filter(|c| c.is_primary_key)
            .map(|c| base_column(&c.name))
            .collect(),
        source: format!("{}.{} AS {BASE}", quote_ident(schema), quote_ident(table)),
        paged: false,
        columns,
        query: None,
        origins: Vec::new(),
    })
}

fn expansion_alias(index: usize) -> String {
    format!("e{index}")
}

fn base_column(name: &str) -> String {
    format!("{BASE}.{}", quote_ident(name))
}

/// Named like the grid labels it, so running the query on its own gives the same column names.
fn expansion_column(alias: &str, table: &str, column: &str) -> String {
    format!(
        "{alias}.{} AS {}",
        quote_ident(column),
        quote_ident(&format!("{table}.{column}"))
    )
}

/// `from` holds the SQL of each of the foreign key's columns, in the row it is expanded from.
fn expansion_join(from: &[String], alias: &str, foreign_key: &ForeignKey) -> String {
    let on = from
        .iter()
        .zip(&foreign_key.referenced_columns)
        .map(|(column, referenced)| format!("{column} = {alias}.{}", quote_ident(referenced)))
        .collect::<Vec<_>>()
        .join(" AND ");
    format!(
        "\nLEFT JOIN {}.{} AS {alias} ON {on}",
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
        Filter { column: column.into(), path: vec![], operator, value: value.into() }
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
    fn names_expansion_columns_after_their_table() {
        assert_eq!(
            expansion_column("e0", "users", "na\"me"),
            r#"e0."na""me" AS "users.na""me""#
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
            expansion_join(&[r#"e0."a""#.into(), r#"e0."b""#.into()], "e1", &foreign_key),
            concat!("\n", r#"LEFT JOIN "s"."r" AS e1 ON e0."a" = e1."x" AND e0."b" = e1."y""#)
        );
    }
}
