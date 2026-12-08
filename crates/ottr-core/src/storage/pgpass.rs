//! Passwords from the Postgres password file, which `psql` and every libpq client read: the file
//! in `PGPASSFILE`, or else `~/.pgpass`, or `%APPDATA%\postgresql\pgpass.conf` on Windows.
//!
//! See <https://www.postgresql.org/docs/current/libpq-pgpass.html>.

use std::path::PathBuf;

use crate::storage::profiles::ConnectionProfile;

/// The password for `profile` from the user's password file, if it has a line for it.
pub fn lookup(profile: &ConnectionProfile) -> Option<String> {
    let path = path()?;
    if !private(&path) {
        return None;
    }
    let text = std::fs::read_to_string(path).ok()?;
    find(&text, profile)
}

fn path() -> Option<PathBuf> {
    if let Some(file) = std::env::var_os("PGPASSFILE").filter(|f| !f.is_empty()) {
        return Some(file.into());
    }
    if cfg!(windows) {
        let appdata = std::env::var_os("APPDATA")?;
        Some(
            PathBuf::from(appdata)
                .join("postgresql")
                .join("pgpass.conf"),
        )
    } else {
        let home = std::env::var_os("HOME")?;
        Some(PathBuf::from(home).join(".pgpass"))
    }
}

/// Like libpq, ignore a file that the group or others can read on macOS and Linux.
#[cfg(unix)]
fn private(path: &std::path::Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(path).is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o077 == 0)
}

#[cfg(not(unix))]
fn private(path: &std::path::Path) -> bool {
    path.is_file()
}

/// The password of the first line matching the profile's host, port, database and user, where
/// `*` matches anything.
fn find(text: &str, profile: &ConnectionProfile) -> Option<String> {
    let wanted = [
        profile.host.clone(),
        profile.port.to_string(),
        profile.database.clone(),
        profile.user.clone(),
    ];
    text.lines()
        .map(|line| line.trim_end_matches('\r'))
        .filter(|line| !line.starts_with('#'))
        .filter_map(fields)
        .find(|fields| {
            fields[..4]
                .iter()
                .zip(&wanted)
                .all(|(field, value)| field == "*" || field == value)
        })
        .map(|mut fields| fields.swap_remove(4))
}

/// The five fields of a line, split on unescaped colons, with `\:` and `\\` unescaped. The
/// password is the rest of the line, colons included.
fn fields(line: &str) -> Option<Vec<String>> {
    let mut fields = vec![String::new()];
    let mut chars = line.chars();
    while let Some(c) = chars.next() {
        match c {
            '\\' => fields.last_mut()?.push(chars.next().unwrap_or('\\')),
            ':' if fields.len() < 5 => fields.push(String::new()),
            c => fields.last_mut()?.push(c),
        }
    }
    (fields.len() == 5).then_some(fields)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::profiles::{ConnectionColor, SslMode};

    fn profile(host: &str, port: u16, database: &str, user: &str) -> ConnectionProfile {
        ConnectionProfile {
            id: "id".into(),
            name: "name".into(),
            host: host.into(),
            port,
            database: database.into(),
            user: user.into(),
            ssl_mode: SslMode::Prefer,
            color: ConnectionColor::Blue,
            save_password: true,
        }
    }

    const FILE: &str = "\
# comment:with:five:colons:here
db.example.com:5432:shop:alice:alice's
db.example.com:*:*:alice:fallback
*:6543:*:*:pooler
weird\\:host:5432:a\\\\b:bob:pass:with\\:colons\r
too:few:fields
";

    #[test]
    fn finds_the_first_matching_line() {
        let find = |host, port, db, user| find(FILE, &profile(host, port, db, user));
        assert_eq!(
            find("db.example.com", 5432, "shop", "alice").as_deref(),
            Some("alice's")
        );
        assert_eq!(
            find("db.example.com", 5433, "shop", "alice").as_deref(),
            Some("fallback")
        );
        assert_eq!(find("other", 6543, "x", "y").as_deref(), Some("pooler"));
        assert_eq!(find("db.example.com", 5432, "shop", "carol"), None);
        assert_eq!(find("comment", 0, "five", "colons"), None);
    }

    #[test]
    fn unescapes_colons_and_backslashes() {
        assert_eq!(
            find(FILE, &profile("weird:host", 5432, "a\\b", "bob")).as_deref(),
            Some("pass:with:colons")
        );
    }
}
