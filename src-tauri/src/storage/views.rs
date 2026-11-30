use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::error::AppResult;
use crate::pg::layout::{Filter, Sort};
use crate::storage::json_list::JsonList;

/// A query on a table, with its column widths, saved under a name.
#[derive(Clone, Debug, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SavedView {
    pub id: String,
    pub connection_id: String,
    pub name: String,
    pub schema: String,
    pub table: String,
    #[serde(default)]
    pub widths: Vec<ColumnWidth>,
    /// Missing in views saved before views were SQL, whose layout is in the fields below. They
    /// are turned into SQL when the view is opened, and left empty once it is saved again.
    #[serde(default)]
    pub sql: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub filters: Vec<Filter>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sort: Option<Sort>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub expand: Vec<Vec<String>>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub hidden: Vec<ColumnRef>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub order: Vec<ColumnRef>,
    /// Foreign keys expanded on top of `sql` before expansions were joins in it.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sql_expand: Vec<Vec<String>>,
}

#[derive(Clone, Debug, Serialize, Deserialize, specta::Type)]
pub struct ColumnRef {
    pub column: String,
    /// Path of the expansion the column comes from, empty for the table's own columns.
    #[serde(default)]
    pub path: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, specta::Type)]
pub struct ColumnWidth {
    pub column: String,
    /// Path of the expansion the column comes from, empty for the table's own columns.
    #[serde(default)]
    pub path: Vec<String>,
    /// In pixels.
    pub width: u32,
}

pub struct ViewStore(JsonList<SavedView>);

impl ViewStore {
    pub fn new(config_dir: PathBuf) -> Self {
        Self(JsonList::new(config_dir.join("views.json")))
    }

    pub fn list(&self, connection_id: &str) -> AppResult<Vec<SavedView>> {
        let mut views: Vec<_> = self
            .0
            .list()?
            .into_iter()
            .filter(|v| v.connection_id == connection_id)
            .collect();
        views.sort_by_key(|v| v.name.to_lowercase());
        Ok(views)
    }

    pub fn upsert(&self, view: SavedView) -> AppResult<()> {
        self.0.update(|views| match views.iter_mut().find(|v| v.id == view.id) {
            Some(existing) => *existing = view,
            None => views.push(view),
        })
    }

    pub fn remove(&self, id: &str) -> AppResult<()> {
        self.0.update(|views| views.retain(|v| v.id != id))
    }

    pub fn remove_connection(&self, connection_id: &str) -> AppResult<()> {
        self.0.update(|views| views.retain(|v| v.connection_id != connection_id))
    }
}
