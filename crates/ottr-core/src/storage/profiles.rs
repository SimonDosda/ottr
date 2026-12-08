use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};
use crate::storage::json_list::JsonList;

#[derive(Clone, Debug, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionProfile {
    pub id: String,
    pub name: String,
    pub host: String,
    pub port: u16,
    pub database: String,
    pub user: String,
    pub ssl_mode: SslMode,
    #[serde(default)]
    pub color: ConnectionColor,
    /// When false, the password is asked for when connecting and only kept in memory until OTTR
    /// quits.
    #[serde(default = "saves_password")]
    pub save_password: bool,
}

fn saves_password() -> bool {
    true
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "lowercase")]
pub enum ConnectionColor {
    #[default]
    Blue,
    Teal,
    Green,
    Yellow,
    Orange,
    Red,
    Pink,
    Purple,
    Gray,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "lowercase")]
pub enum SslMode {
    Disable,
    Prefer,
    Require,
}

pub struct ProfileStore(JsonList<ConnectionProfile>);

impl ProfileStore {
    pub fn new(config_dir: PathBuf) -> Self {
        Self(JsonList::new(config_dir.join("connections.json")))
    }

    pub fn list(&self) -> AppResult<Vec<ConnectionProfile>> {
        self.0.list()
    }

    pub fn get(&self, id: &str) -> AppResult<ConnectionProfile> {
        self.list()?
            .into_iter()
            .find(|p| p.id == id)
            .ok_or_else(|| AppError::ConnectionNotFound(id.to_owned()))
    }

    pub fn upsert(&self, profile: ConnectionProfile) -> AppResult<()> {
        self.0.update(|profiles| match profiles.iter_mut().find(|p| p.id == profile.id) {
            Some(existing) => *existing = profile,
            None => profiles.push(profile),
        })
    }

    pub fn remove(&self, id: &str) -> AppResult<()> {
        self.0.update(|profiles| profiles.retain(|p| p.id != id))
    }
}
