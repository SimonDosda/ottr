use std::pin::pin;
use std::time::Instant;

use futures_util::TryStreamExt;
use serde::Serialize;
use tokio_postgres::{Client, SimpleQueryMessage};

use crate::error::AppResult;
use crate::pg::query::UserQuery;
use crate::pg::sql::TextRow;

/// Rows kept of each statement's result. The rest are counted, not kept.
pub const MAX_SANDBOX_ROWS: usize = 1000;

/// What one statement of a sandbox run gave back.
#[derive(Debug, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct StatementResult {
    /// Names of the result's columns, `None` for a statement that returns no rows, like an
    /// UPDATE or a CREATE TABLE.
    pub columns: Option<Vec<String>>,
    /// At most `MAX_SANDBOX_ROWS`, in Postgres' text format.
    pub rows: Vec<TextRow>,
    /// Rows returned, or affected by an INSERT, UPDATE, DELETE, MERGE or COPY. Typed as a `u32` for
    /// TypeScript, where a number holds any count a table can reach.
    #[specta(type = u32)]
    pub row_count: u64,
}

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SandboxRun {
    /// One per statement, in the order they ran.
    pub results: Vec<StatementResult>,
    pub elapsed_ms: u32,
}

/// Runs whatever SQL the user wrote, as psql would: several statements are sent at once with the
/// simple query protocol, so Postgres runs them in one transaction unless they say otherwise, and
/// an error stops and rolls back the run.
pub async fn run(client: &Client, sql: &str) -> AppResult<SandboxRun> {
    let user = UserQuery::new(sql);
    let started = Instant::now();
    let mut results = Vec::new();
    let mut open: Option<StatementResult> = None;
    let run = async {
        let mut messages = pin!(client.simple_query_raw(user.query()).await?);
        while let Some(message) = messages.try_next().await? {
            match message {
                SimpleQueryMessage::RowDescription(columns) => {
                    open = Some(StatementResult {
                        columns: Some(columns.iter().map(|c| c.name().to_owned()).collect()),
                        rows: Vec::new(),
                        row_count: 0,
                    });
                }
                SimpleQueryMessage::Row(row) => {
                    if let Some(result) = open.as_mut()
                        && result.rows.len() < MAX_SANDBOX_ROWS
                    {
                        result.rows.push(
                            (0..row.len())
                                .map(|i| row.get(i).map(str::to_owned))
                                .collect(),
                        );
                    }
                }
                SimpleQueryMessage::CommandComplete(row_count) => {
                    let mut result = open.take().unwrap_or(StatementResult {
                        columns: None,
                        rows: Vec::new(),
                        row_count: 0,
                    });
                    result.row_count = row_count;
                    results.push(result);
                }
                _ => {}
            }
        }
        Ok::<_, tokio_postgres::Error>(())
    };
    run.await.map_err(|e| user.locate_error(e.into(), 0))?;
    Ok(SandboxRun {
        results,
        elapsed_ms: started.elapsed().as_millis().min(u32::MAX as u128) as u32,
    })
}
