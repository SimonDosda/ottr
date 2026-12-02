//! OTTR's backend for the VS Code extension. Reads one JSON request per line on stdin,
//! `{"id": 1, "cmd": "list_tables", "args": {"connectionId": "…"}}`, and answers each on stdout
//! with `{"id": 1, "ok": …}` or `{"id": 1, "error": "…"}`, in the order they finish.

mod command;

use std::sync::Arc;

use ottr_core::Backend;
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::mpsc;

use command::Command;

/// Shared with the desktop app, which keeps its data in Tauri's config directory for its
/// identifier.
const APP_IDENTIFIER: &str = "dev.ottr.app";

#[derive(Deserialize)]
struct Request {
    id: u64,
    #[serde(flatten)]
    command: Value,
}

#[tokio::main]
async fn main() {
    let config_dir = dirs::config_dir()
        .expect("no config directory for this user")
        .join(APP_IDENTIFIER);
    let backend = Arc::new(Backend::new(config_dir));
    let (responses, mut outbox) = mpsc::unbounded_channel::<Value>();

    let writer = tokio::spawn(async move {
        let mut stdout = tokio::io::stdout();
        while let Some(response) = outbox.recv().await {
            let mut line = response.to_string();
            line.push('\n');
            if stdout.write_all(line.as_bytes()).await.is_err() || stdout.flush().await.is_err() {
                break;
            }
        }
    });

    let mut lines = BufReader::new(tokio::io::stdin()).lines();
    while let Ok(Some(line)) = lines.next_line().await {
        let request: Request = match serde_json::from_str(&line) {
            Ok(request) => request,
            Err(e) => {
                eprintln!("Ignoring a request that is not valid: {e}");
                continue;
            }
        };
        let backend = backend.clone();
        let responses = responses.clone();
        tokio::spawn(async move {
            let response = match serde_json::from_value::<Command>(request.command) {
                Ok(command) => match command.run(&backend).await {
                    Ok(value) => json!({ "id": request.id, "ok": value }),
                    Err(error) => json!({ "id": request.id, "error": error }),
                },
                Err(e) => json!({ "id": request.id, "error": format!("Invalid request: {e}") }),
            };
            let _ = responses.send(response);
        });
    }

    drop(responses);
    let _ = writer.await;
}
