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
    #[error("{0}")]
    Postgres(#[from] tokio_postgres::Error),
    #[error("TLS error: {0}")]
    Tls(#[from] native_tls::Error),
    #[error("Storage error: {0}")]
    Io(#[from] std::io::Error),
    #[error("Storage error: {0}")]
    Json(#[from] serde_json::Error),
}

pub type AppResult<T> = Result<T, AppError>;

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
