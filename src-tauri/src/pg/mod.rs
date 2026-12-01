pub mod browse;
pub mod edit;
pub mod introspect;
pub mod layout;
pub mod query;
pub mod sql;

use std::time::Duration;

use native_tls::TlsConnector;
use postgres_native_tls::MakeTlsConnector;
use tokio_postgres::config::SslMode as PgSslMode;
use tokio_postgres::{Client, Config};

use crate::error::AppResult;
use crate::storage::profiles::{ConnectionProfile, SslMode};

pub async fn connect(profile: &ConnectionProfile, password: Option<&str>) -> AppResult<Client> {
    let mut config = Config::new();
    config
        .host(&profile.host)
        .port(profile.port)
        .dbname(&profile.database)
        .user(&profile.user)
        .application_name("ottr")
        .connect_timeout(Duration::from_secs(10))
        .ssl_mode(match profile.ssl_mode {
            SslMode::Disable => PgSslMode::Disable,
            SslMode::Prefer => PgSslMode::Prefer,
            SslMode::Require => PgSslMode::Require,
        });
    if let Some(password) = password {
        config.password(password);
    }

    // Like libpq, prefer and require encrypt without verifying the server certificate.
    let tls = MakeTlsConnector::new(
        TlsConnector::builder()
            .danger_accept_invalid_certs(true)
            .danger_accept_invalid_hostnames(true)
            .build()?,
    );
    let (client, connection) = config.connect(tls).await?;
    tauri::async_runtime::spawn(connection);
    Ok(client)
}
