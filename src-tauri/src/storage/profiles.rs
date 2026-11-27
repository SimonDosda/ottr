use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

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
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "lowercase")]
pub enum SslMode {
    Disable,
    Prefer,
    Require,
}

pub struct ProfileStore {
    path: PathBuf,
    lock: Mutex<()>,
}

impl ProfileStore {
    pub fn new(config_dir: PathBuf) -> Self {
        Self {
            path: config_dir.join("connections.json"),
            lock: Mutex::new(()),
        }
    }

    pub fn list(&self) -> AppResult<Vec<ConnectionProfile>> {
        let _guard = self.lock.lock().unwrap();
        self.read()
    }

    pub fn get(&self, id: &str) -> AppResult<ConnectionProfile> {
        self.list()?
            .into_iter()
            .find(|p| p.id == id)
            .ok_or_else(|| AppError::ConnectionNotFound(id.to_owned()))
    }

    pub fn upsert(&self, profile: ConnectionProfile) -> AppResult<()> {
        let _guard = self.lock.lock().unwrap();
        let mut profiles = self.read()?;
        match profiles.iter_mut().find(|p| p.id == profile.id) {
            Some(existing) => *existing = profile,
            None => profiles.push(profile),
        }
        self.write(&profiles)
    }

    pub fn remove(&self, id: &str) -> AppResult<()> {
        let _guard = self.lock.lock().unwrap();
        let mut profiles = self.read()?;
        profiles.retain(|p| p.id != id);
        self.write(&profiles)
    }

    fn read(&self) -> AppResult<Vec<ConnectionProfile>> {
        match fs::read(&self.path) {
            Ok(bytes) => Ok(serde_json::from_slice(&bytes)?),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
            Err(e) => Err(e.into()),
        }
    }

    fn write(&self, profiles: &[ConnectionProfile]) -> AppResult<()> {
        if let Some(dir) = self.path.parent() {
            fs::create_dir_all(dir)?;
        }
        let tmp = self.path.with_extension("json.tmp");
        fs::write(&tmp, serde_json::to_vec_pretty(profiles)?)?;
        fs::rename(&tmp, &self.path)?;
        Ok(())
    }
}
