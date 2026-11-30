use serde::{Serialize, Serializer};

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("Connection {0} not found")]
    ConnectionNotFound(String),
    #[error("Not connected")]
    NotConnected,
    #[error("Unknown column {0}")]
    UnknownColumn(String),
    #[error("Unknown foreign key {0}")]
    UnknownForeignKey(String),
    #[error("Rows can only be edited in tables with a primary key")]
    NoPrimaryKey,
    #[error("Row not found, it may have been changed or deleted. Reload the table.")]
    RowNotFound,
    #[error("Keychain error: {0}")]
    Keychain(#[from] keyring::Error),
    #[error("{}", describe_postgres(.0, None))]
    Postgres(#[from] tokio_postgres::Error),
    /// A Postgres error from a query the user wrote, located in their own text.
    #[error("{}", describe_postgres(.0, *.1))]
    Query(tokio_postgres::Error, Option<(usize, usize)>),
    #[error("TLS error: {0}")]
    Tls(#[from] native_tls::Error),
    #[error("Storage error: {0}")]
    Io(#[from] std::io::Error),
    #[error("Storage error: {0}")]
    Json(#[from] serde_json::Error),
}

pub type AppResult<T> = Result<T, AppError>;

/// Postgres' own message, which `tokio_postgres` reduces to "db error", with its detail and hint.
fn describe_postgres(error: &tokio_postgres::Error, location: Option<(usize, usize)>) -> String {
    let Some(db) = error.as_db_error() else {
        return error.to_string();
    };
    let mut text = db.message().to_owned();
    if let Some((line, column)) = location {
        text.push_str(&format!(" (line {line}, column {column})"));
    }
    if let Some(detail) = db.detail() {
        text.push_str(&format!("\nDetail: {detail}"));
    }
    if let Some(hint) = db.hint() {
        text.push_str(&format!("\nHint: {hint}"));
    }
    text
}

impl Serialize for AppError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.to_string())
    }
}

impl specta::Type for AppError {
    fn definition(types: &mut specta::Types) -> specta::datatype::DataType {
        String::definition(types)
    }
}
