use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use tokio_postgres::Client;

use crate::error::{AppError, AppResult};

#[derive(Default)]
pub struct Sessions(Mutex<HashMap<String, Arc<Client>>>);

impl Sessions {
    pub fn insert(&self, connection_id: String, client: Client) {
        self.0.lock().unwrap().insert(connection_id, Arc::new(client));
    }

    pub fn remove(&self, connection_id: &str) {
        self.0.lock().unwrap().remove(connection_id);
    }

    pub fn client(&self, connection_id: &str) -> AppResult<Arc<Client>> {
        let mut sessions = self.0.lock().unwrap();
        match sessions.get(connection_id) {
            Some(client) if client.is_closed() => {
                sessions.remove(connection_id);
                Err(AppError::NotConnected)
            }
            Some(client) => Ok(client.clone()),
            None => Err(AppError::NotConnected),
        }
    }
}
