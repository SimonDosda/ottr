use serde::Serialize;
use tokio_postgres::Client;

use crate::error::AppResult;

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TableInfo {
    pub schema: String,
    pub name: String,
    pub kind: TableKind,
}

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum TableKind {
    Table,
    View,
    MaterializedView,
    ForeignTable,
}

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ColumnInfo {
    pub name: String,
    pub data_type: String,
    pub is_primary_key: bool,
    /// Labels of an enum column, in their declared order.
    pub enum_values: Option<Vec<String>>,
}

pub async fn list_tables(client: &Client) -> AppResult<Vec<TableInfo>> {
    let rows = client
        .query(
            "SELECT n.nspname, c.relname, c.relkind::text
             FROM pg_class c
             JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
               AND NOT c.relispartition
               AND n.nspname <> 'information_schema'
               AND n.nspname NOT LIKE 'pg\\_%'
             ORDER BY n.nspname, c.relname",
            &[],
        )
        .await?;

    Ok(rows
        .iter()
        .map(|row| TableInfo {
            schema: row.get(0),
            name: row.get(1),
            kind: match row.get::<_, &str>(2) {
                "v" => TableKind::View,
                "m" => TableKind::MaterializedView,
                "f" => TableKind::ForeignTable,
                _ => TableKind::Table,
            },
        })
        .collect())
}

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TableColumn {
    pub schema: String,
    pub table: String,
    pub name: String,
    pub data_type: String,
    pub is_primary_key: bool,
}

pub async fn list_columns(client: &Client) -> AppResult<Vec<TableColumn>> {
    let rows = client
        .query(
            "SELECT n.nspname, c.relname, a.attname::text, format_type(a.atttypid, a.atttypmod),
                    COALESCE(a.attnum = ANY(i.indkey::int2[]), false)
             FROM pg_attribute a
             JOIN pg_class c ON c.oid = a.attrelid
             JOIN pg_namespace n ON n.oid = c.relnamespace
             LEFT JOIN pg_index i ON i.indrelid = c.oid AND i.indisprimary
             WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
               AND NOT c.relispartition
               AND n.nspname <> 'information_schema'
               AND n.nspname NOT LIKE 'pg\\_%'
               AND a.attnum > 0
               AND NOT a.attisdropped
             ORDER BY n.nspname, c.relname, a.attnum",
            &[],
        )
        .await?;

    Ok(rows
        .iter()
        .map(|row| TableColumn {
            schema: row.get(0),
            table: row.get(1),
            name: row.get(2),
            data_type: row.get(3),
            is_primary_key: row.get(4),
        })
        .collect())
}

pub async fn table_columns(client: &Client, schema: &str, table: &str) -> AppResult<Vec<ColumnInfo>> {
    let rows = client
        .query(
            "SELECT a.attname::text,
                    format_type(a.atttypid, a.atttypmod),
                    COALESCE(a.attnum = ANY(i.indkey::int2[]), false),
                    (SELECT array_agg(e.enumlabel::text ORDER BY e.enumsortorder)
                     FROM pg_enum e
                     WHERE e.enumtypid = a.atttypid)
             FROM pg_attribute a
             LEFT JOIN pg_index i ON i.indrelid = a.attrelid AND i.indisprimary
             WHERE a.attrelid = format('%I.%I', $1::text, $2::text)::regclass
               AND a.attnum > 0
               AND NOT a.attisdropped
             ORDER BY a.attnum",
            &[&schema, &table],
        )
        .await?;

    Ok(rows
        .iter()
        .map(|row| ColumnInfo {
            name: row.get(0),
            data_type: row.get(1),
            is_primary_key: row.get(2),
            enum_values: row.get(3),
        })
        .collect())
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ForeignKey {
    pub name: String,
    pub columns: Vec<String>,
    pub referenced_schema: String,
    pub referenced_table: String,
    /// Paired with `columns` by position.
    pub referenced_columns: Vec<String>,
}

pub async fn table_foreign_keys(client: &Client, schema: &str, table: &str) -> AppResult<Vec<ForeignKey>> {
    let rows = client
        .query(
            "SELECT c.conname::text,
                    ARRAY(SELECT a.attname::text
                          FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, position)
                          JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
                          ORDER BY k.position),
                    n.nspname::text,
                    r.relname::text,
                    ARRAY(SELECT a.attname::text
                          FROM unnest(c.confkey) WITH ORDINALITY AS k(attnum, position)
                          JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.attnum
                          ORDER BY k.position)
             FROM pg_constraint c
             JOIN pg_class r ON r.oid = c.confrelid
             JOIN pg_namespace n ON n.oid = r.relnamespace
             WHERE c.contype = 'f'
               AND c.conrelid = format('%I.%I', $1::text, $2::text)::regclass
             ORDER BY c.conname",
            &[&schema, &table],
        )
        .await?;

    Ok(rows
        .iter()
        .map(|row| ForeignKey {
            name: row.get(0),
            columns: row.get(1),
            referenced_schema: row.get(2),
            referenced_table: row.get(3),
            referenced_columns: row.get(4),
        })
        .collect())
}
