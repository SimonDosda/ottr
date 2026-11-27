use keyring::Entry;

use crate::error::AppResult;

const SERVICE: &str = "dev.tusk.app";

pub fn get_password(connection_id: &str) -> AppResult<Option<String>> {
    match Entry::new(SERVICE, connection_id)?.get_password() {
        Ok(password) => Ok(Some(password)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.into()),
    }
}

pub fn set_password(connection_id: &str, password: &str) -> AppResult<()> {
    if password.is_empty() {
        return delete_password(connection_id);
    }
    Ok(Entry::new(SERVICE, connection_id)?.set_password(password)?)
}

pub fn delete_password(connection_id: &str) -> AppResult<()> {
    match Entry::new(SERVICE, connection_id)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.into()),
    }
}
