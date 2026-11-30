use crate::error::AppResult;

pub fn get_password(connection_id: &str) -> AppResult<Option<String>> {
    backend::get(connection_id)
}

pub fn set_password(connection_id: &str, password: &str) -> AppResult<()> {
    if password.is_empty() {
        return delete_password(connection_id);
    }
    backend::set(connection_id, password)
}

pub fn delete_password(connection_id: &str) -> AppResult<()> {
    backend::delete(connection_id)
}

#[cfg(not(debug_assertions))]
use keychain as backend;

#[cfg(debug_assertions)]
use dev_store as backend;

#[cfg_attr(debug_assertions, allow(dead_code))]
mod keychain {
    use keyring::Entry;

    use crate::error::AppResult;

    #[cfg(not(test))]
    const SERVICE: &str = "dev.ottr.app";
    #[cfg(test)]
    const SERVICE: &str = "dev.ottr.app.test";

    pub fn get(connection_id: &str) -> AppResult<Option<String>> {
        match Entry::new(SERVICE, connection_id)?.get_password() {
            Ok(password) => Ok(Some(password)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(e.into()),
        }
    }

    pub fn set(connection_id: &str, password: &str) -> AppResult<()> {
        Ok(Entry::new(SERVICE, connection_id)?.set_password(password)?)
    }

    pub fn delete(connection_id: &str) -> AppResult<()> {
        match Entry::new(SERVICE, connection_id)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(e.into()),
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        #[ignore = "uses the OS keychain"]
        fn round_trips_through_the_os_keychain() {
            let id = format!("round-trip-{}", std::process::id());

            assert_eq!(get(&id).unwrap(), None);
            set(&id, "first").unwrap();
            assert_eq!(get(&id).unwrap().as_deref(), Some("first"));
            set(&id, "sécond 🔑").unwrap();
            assert_eq!(get(&id).unwrap().as_deref(), Some("sécond 🔑"));
            delete(&id).unwrap();
            assert_eq!(get(&id).unwrap(), None);
            delete(&id).unwrap();
        }
    }
}

/// Dev builds keep passwords in plain text under `target/` so rebuilds never hit Keychain prompts.
#[cfg(debug_assertions)]
mod dev_store {
    use std::path::PathBuf;
    use std::sync::LazyLock;

    use serde::{Deserialize, Serialize};

    use crate::error::AppResult;
    use crate::storage::json_list::JsonList;

    #[derive(Serialize, Deserialize)]
    struct Secret {
        connection_id: String,
        password: String,
    }

    static STORE: LazyLock<JsonList<Secret>> = LazyLock::new(|| {
        JsonList::new(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/dev-secrets.json"))
    });

    pub fn get(connection_id: &str) -> AppResult<Option<String>> {
        Ok(STORE
            .list()?
            .into_iter()
            .find(|s| s.connection_id == connection_id)
            .map(|s| s.password))
    }

    pub fn set(connection_id: &str, password: &str) -> AppResult<()> {
        STORE.update(|secrets| {
            secrets.retain(|s| s.connection_id != connection_id);
            secrets.push(Secret {
                connection_id: connection_id.to_owned(),
                password: password.to_owned(),
            });
        })
    }

    pub fn delete(connection_id: &str) -> AppResult<()> {
        STORE.update(|secrets| secrets.retain(|s| s.connection_id != connection_id))
    }
}
