use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::error::AppResult;
use crate::storage::json_list::JsonList;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SavedPassword {
    connection_id: String,
    password: String,
}

/// Passwords in plain text, in a file only the user can read, like `~/.pgpass`.
pub struct PasswordStore(JsonList<SavedPassword>);

impl PasswordStore {
    pub fn new(config_dir: PathBuf) -> Self {
        Self(JsonList::new(config_dir.join("passwords.json")))
    }

    pub fn get(&self, connection_id: &str) -> AppResult<Option<String>> {
        Ok(self
            .0
            .list()?
            .into_iter()
            .find(|s| s.connection_id == connection_id)
            .map(|s| s.password))
    }

    /// An empty password removes the saved one.
    pub fn set(&self, connection_id: &str, password: &str) -> AppResult<()> {
        self.0.update(|saved| {
            saved.retain(|s| s.connection_id != connection_id);
            if !password.is_empty() {
                saved.push(SavedPassword {
                    connection_id: connection_id.to_owned(),
                    password: password.to_owned(),
                });
            }
        })
    }

    pub fn delete(&self, connection_id: &str) -> AppResult<()> {
        self.set(connection_id, "")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_replaces_and_removes_passwords() {
        let dir = std::env::temp_dir().join(format!("ottr-passwords-{}", std::process::id()));
        let store = PasswordStore::new(dir.clone());

        assert_eq!(store.get("a").unwrap(), None);
        store.set("a", "first").unwrap();
        store.set("b", "other").unwrap();
        store.set("a", "sécond 🔑").unwrap();
        assert_eq!(store.get("a").unwrap().as_deref(), Some("sécond 🔑"));
        assert_eq!(store.get("b").unwrap().as_deref(), Some("other"));

        store.set("a", "").unwrap();
        assert_eq!(store.get("a").unwrap(), None);
        store.delete("b").unwrap();
        assert_eq!(store.get("b").unwrap(), None);

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(dir.join("passwords.json")).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }

        std::fs::remove_dir_all(dir).unwrap();
    }
}
