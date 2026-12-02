use std::fs;
use std::io::Write;
use std::marker::PhantomData;
use std::path::PathBuf;
use std::sync::Mutex;

use serde::de::DeserializeOwned;
use serde::Serialize;

use crate::error::AppResult;

/// A list of records kept in a JSON file only the user can read, replaced atomically on every
/// change.
pub struct JsonList<T> {
    path: PathBuf,
    lock: Mutex<()>,
    items: PhantomData<T>,
}

impl<T: Serialize + DeserializeOwned> JsonList<T> {
    pub fn new(path: PathBuf) -> Self {
        Self { path, lock: Mutex::new(()), items: PhantomData }
    }

    pub fn list(&self) -> AppResult<Vec<T>> {
        let _guard = self.lock.lock().unwrap();
        self.read()
    }

    pub fn update(&self, change: impl FnOnce(&mut Vec<T>)) -> AppResult<()> {
        let _guard = self.lock.lock().unwrap();
        let mut items = self.read()?;
        change(&mut items);
        self.write(&items)
    }

    fn read(&self) -> AppResult<Vec<T>> {
        match fs::read(&self.path) {
            Ok(bytes) => Ok(serde_json::from_slice(&bytes)?),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
            Err(e) => Err(e.into()),
        }
    }

    fn write(&self, items: &[T]) -> AppResult<()> {
        if let Some(dir) = self.path.parent() {
            fs::create_dir_all(dir)?;
        }
        let tmp = self.path.with_extension("json.tmp");
        let mut options = fs::OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        options.open(&tmp)?.write_all(&serde_json::to_vec_pretty(items)?)?;
        fs::rename(&tmp, &self.path)?;
        Ok(())
    }
}
