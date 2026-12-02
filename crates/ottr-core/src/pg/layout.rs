use serde::{Deserialize, Serialize};
use tokio_postgres::Client;

use crate::error::{AppError, AppResult};
use crate::pg::introspect::{table_columns, table_foreign_keys, ColumnInfo, ForeignKey};
use crate::pg::sql::{quote_ident, quote_literal};
use crate::storage::views::ColumnRef;

/// How views were saved before they were saved as SQL: filters, sort, expanded foreign keys and
/// column layout, which are now turned into the SQL they stand for when such a view is opened.
#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SavedLayout {
    pub filters: Vec<Filter>,
    pub sort: Option<Sort>,
    /// Foreign keys to expand, each as the path of foreign key names followed from the table.
    /// A path's parent comes before it.
    pub expand: Vec<Vec<String>>,
    pub hidden: Vec<ColumnRef>,
    /// Columns in the order they were arranged. Columns missing from it keep their place.
    pub order: Vec<ColumnRef>,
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

const BASE: &str = "t";

/// The table, or the row one of its foreign keys references, joined in.
struct Part {
    path: Vec<String>,
    alias: String,
    table: String,
    columns: Vec<ColumnInfo>,
    foreign_keys: Vec<ForeignKey>,
    /// The foreign key the part was joined through.
    joined_by: Option<ForeignKey>,
}

/// A shown column: the part it comes from and its position there.
#[derive(Clone, Copy, PartialEq)]
struct Shown {
    part: usize,
    column: usize,
}

/// Each expansion's columns come right after the last column of its foreign key, a sort on an
/// expanded column is followed by the table's primary key, and a foreign key references a unique
/// key, so expanding it with a LEFT JOIN never adds rows.
pub async fn layout_sql(
    client: &Client,
    schema: &str,
    table: &str,
    layout: &SavedLayout,
) -> AppResult<String> {
    let mut parts = vec![Part {
        path: Vec::new(),
        alias: BASE.to_owned(),
        table: table.to_owned(),
        columns: table_columns(client, schema, table).await?,
        foreign_keys: table_foreign_keys(client, schema, table).await?,
        joined_by: None,
    }];
    let mut joins = String::new();
    for (i, path) in layout.expand.iter().enumerate() {
        let unknown = || AppError::UnknownForeignKey(path.join(" → "));
        let (name, parent_path) = path.split_last().ok_or_else(unknown)?;
        let parent = parts.iter().position(|p| p.path == parent_path).ok_or_else(unknown)?;
        let foreign_key = parts[parent]
            .foreign_keys
            .iter()
            .find(|fk| &fk.name == name)
            .ok_or_else(unknown)?
            .clone();
        let from: Vec<String> = foreign_key
            .columns
            .iter()
            .map(|column| format!("{}.{}", parts[parent].alias, quote_ident(column)))
            .collect();
        let alias = format!("e{i}");
        joins.push_str(&expansion_join(&from, &alias, &foreign_key));
        let (schema, table) = (&foreign_key.referenced_schema, &foreign_key.referenced_table);
        parts.push(Part {
            path: path.clone(),
            alias,
            table: table.clone(),
            columns: table_columns(client, schema, table).await?,
            foreign_keys: table_foreign_keys(client, schema, table).await?,
            joined_by: Some(foreign_key),
        });
    }

    let column_ref = |name: &str, path: &[String]| {
        let part = parts
            .iter()
            .find(|p| p.path == path)
            .ok_or_else(|| AppError::UnknownForeignKey(path.join(" → ")))?;
        if part.columns.iter().any(|c| c.name == name) {
            Ok(format!("{}.{}", part.alias, quote_ident(name)))
        } else {
            Err(AppError::UnknownColumn(name.to_owned()))
        }
    };

    let conditions = layout
        .filters
        .iter()
        .map(|filter| Ok(filter_condition(&column_ref(&filter.column, &filter.path)?, filter)))
        .collect::<AppResult<Vec<_>>>()?;
    let where_clause = if conditions.is_empty() {
        String::new()
    } else {
        format!("\nWHERE {}", conditions.join("\n  AND "))
    };

    let sort_column = match &layout.sort {
        Some(sort) => Some(column_ref(&sort.column, &sort.path)?),
        None => None,
    };
    let mut order_by = Vec::new();
    if let (Some(sort), Some(column)) = (&layout.sort, &sort_column) {
        let direction = if sort.descending { "DESC" } else { "ASC" };
        order_by.push(format!("{column} {direction}"));
    }
    order_by.extend(
        parts[0]
            .columns
            .iter()
            .filter(|c| c.is_primary_key)
            .map(|c| format!("{BASE}.{}", quote_ident(&c.name)))
            .filter(|key| sort_column.as_ref() != Some(key)),
    );
    let order_clause = if order_by.is_empty() {
        String::new()
    } else {
        format!("\nORDER BY {}", order_by.join(", "))
    };

    let refs: Vec<(Vec<String>, String)> =
        layout.order.iter().map(|o| (o.path.clone(), o.column.clone())).collect();
    let is = |shown: &Shown, target: &(Vec<String>, String)| {
        let part = &parts[shown.part];
        part.path == target.0 && part.columns[shown.column].name == target.1
    };
    let select: Vec<String> = arrange(natural_order(&parts, 0), |s| {
        refs.iter().position(|r| is(s, r))
    })
    .into_iter()
    .filter(|s| {
        !layout.hidden.iter().any(|h| is(s, &(h.path.clone(), h.column.clone())))
    })
    .map(|s| {
        let part = &parts[s.part];
        let name = &part.columns[s.column].name;
        if s.part == 0 {
            format!("{BASE}.{}", quote_ident(name))
        } else {
            expansion_column(&part.alias, &part.table, name)
        }
    })
    .collect();

    Ok(format!(
        "SELECT\n  {}\nFROM {}.{} AS {BASE}{joins}{where_clause}{order_clause}",
        select.join(",\n  "),
        quote_ident(schema),
        quote_ident(table),
    ))
}

/// The part's columns, each followed by the columns of the parts joined through it.
fn natural_order(parts: &[Part], part: usize) -> Vec<Shown> {
    let path = &parts[part].path;
    let position = |name: &String| parts[part].columns.iter().position(|c| &c.name == name);
    (0..parts[part].columns.len())
        .flat_map(|column| {
            let children = (0..parts.len()).filter(move |&child| {
                let child_path = &parts[child].path;
                child_path.len() == path.len() + 1
                    && child_path.starts_with(path)
                    && parts[child].joined_by.as_ref().and_then(|fk| {
                        fk.columns.iter().filter_map(position).max()
                    }) == Some(column)
            });
            std::iter::once(Shown { part, column })
                .chain(children.flat_map(|child| natural_order(parts, child)))
                .collect::<Vec<_>>()
        })
        .collect()
}

/// Ranked columns come first in rank order. The others, such as the columns of a foreign key
/// expanded after the order was saved, are placed right after the column they naturally follow.
fn arrange<T: Copy + PartialEq>(columns: Vec<T>, rank: impl Fn(&T) -> Option<usize>) -> Vec<T> {
    let mut result: Vec<T> = columns.iter().copied().filter(|c| rank(c).is_some()).collect();
    result.sort_by_key(|c| rank(c));
    for (i, column) in columns.iter().enumerate() {
        if rank(column).is_some() {
            continue;
        }
        let at = if i == 0 {
            0
        } else {
            result.iter().position(|c| *c == columns[i - 1]).map_or(result.len(), |p| p + 1)
        };
        result.insert(at, *column);
    }
    result
}

/// Named like the grid labelled it, so the query gives the same column names.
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

    fn column(name: &str) -> ColumnInfo {
        ColumnInfo {
            name: name.into(),
            data_type: "text".into(),
            is_primary_key: false,
            enum_values: None,
        }
    }

    fn foreign_key(name: &str, columns: &[&str]) -> ForeignKey {
        ForeignKey {
            name: name.into(),
            columns: columns.iter().map(|c| c.to_string()).collect(),
            referenced_schema: "s".into(),
            referenced_table: "r".into(),
            referenced_columns: vec!["id".into(); columns.len()],
        }
    }

    fn part(path: &[&str], columns: &[&str], joined_by: Option<ForeignKey>) -> Part {
        Part {
            path: path.iter().map(|p| p.to_string()).collect(),
            alias: "a".into(),
            table: "r".into(),
            columns: columns.iter().map(|c| column(c)).collect(),
            foreign_keys: vec![],
            joined_by,
        }
    }

    #[test]
    fn builds_conditions() {
        use FilterOperator::*;
        let condition = |f: Filter| filter_condition(&format!("t.{}", quote_ident(&f.column)), &f);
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

    #[test]
    fn places_expansions_after_their_key_and_nested_ones_after_theirs() {
        let parts = [
            part(&[], &["id", "a_id", "b_id", "name"], None),
            part(&["fk_b"], &["id", "c_id"], Some(foreign_key("fk_b", &["b_id"]))),
            part(&["fk_b", "fk_c"], &["id"], Some(foreign_key("fk_c", &["c_id"]))),
            part(&["fk_a"], &["id"], Some(foreign_key("fk_a", &["a_id"]))),
        ];
        let order: Vec<(usize, usize)> =
            natural_order(&parts, 0).iter().map(|s| (s.part, s.column)).collect();
        assert_eq!(order, [(0, 0), (0, 1), (3, 0), (0, 2), (1, 0), (1, 1), (2, 0), (0, 3)]);
    }

    #[test]
    fn arranges_ranked_columns_first_and_others_after_their_neighbour() {
        let rank = |c: &char| "db".find(*c);
        assert_eq!(arrange(vec!['a', 'b', 'c', 'd', 'e'], rank), ['a', 'd', 'e', 'b', 'c']);
    }
}
