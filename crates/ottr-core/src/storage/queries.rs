use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::error::AppResult;
use crate::storage::json_list::JsonList;

/// SQL written in a connection's sandbox, saved under a name.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SavedQuery {
    pub id: String,
    pub connection_id: String,
    pub name: String,
    pub sql: String,
}

pub struct QueryStore(JsonList<SavedQuery>);

impl QueryStore {
    pub fn new(config_dir: PathBuf) -> Self {
        Self(JsonList::new(config_dir.join("queries.json")))
    }

    pub fn list(&self, connection_id: &str) -> AppResult<Vec<SavedQuery>> {
        let mut queries: Vec<_> = self
            .0
            .list()?
            .into_iter()
            .filter(|q| q.connection_id == connection_id)
            .collect();
        queries.sort_by_key(|q| q.name.to_lowercase());
        Ok(queries)
    }

    pub fn upsert(&self, query: SavedQuery) -> AppResult<()> {
        self.0.update(
            |queries| match queries.iter_mut().find(|q| q.id == query.id) {
                Some(existing) => *existing = query,
                None => queries.push(query),
            },
        )
    }

    pub fn remove(&self, id: &str) -> AppResult<()> {
        self.0.update(|queries| queries.retain(|q| q.id != id))
    }

    pub fn remove_connection(&self, connection_id: &str) -> AppResult<()> {
        self.0
            .update(|queries| queries.retain(|q| q.connection_id != connection_id))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn query(id: &str, connection_id: &str, name: &str) -> SavedQuery {
        SavedQuery {
            id: id.to_owned(),
            connection_id: connection_id.to_owned(),
            name: name.to_owned(),
            sql: format!("SELECT '{name}'"),
        }
    }

    #[test]
    fn keeps_queries_per_connection_by_name() {
        let dir = std::env::temp_dir().join(format!("ottr-queries-{}", std::process::id()));
        let store = QueryStore::new(dir.clone());
        store.upsert(query("1", "a", "zeta")).unwrap();
        store.upsert(query("2", "a", "Alpha")).unwrap();
        store.upsert(query("3", "b", "other")).unwrap();
        store
            .upsert(SavedQuery {
                sql: "SELECT 2".to_owned(),
                ..query("1", "a", "zeta")
            })
            .unwrap();

        let names = |c: &str| {
            store
                .list(c)
                .unwrap()
                .into_iter()
                .map(|q| q.name)
                .collect::<Vec<_>>()
        };
        assert_eq!(names("a"), ["Alpha", "zeta"]);
        assert_eq!(store.list("a").unwrap()[1].sql, "SELECT 2");

        store.remove("2").unwrap();
        store.remove_connection("b").unwrap();
        assert_eq!(names("a"), ["zeta"]);
        assert!(names("b").is_empty());
        let _ = std::fs::remove_dir_all(dir);
    }
}
