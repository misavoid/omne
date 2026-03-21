use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use tokio::process::Child;
use tokio::sync::{broadcast, Mutex};

pub mod autodetect;
pub mod files;
pub mod git;
pub mod logs;
pub mod persistence;
pub mod start;
pub mod status;
pub mod stop;

pub type SharedChild = Arc<Mutex<Child>>;

#[derive(Clone)]
pub struct AppState {
    pub processes: Arc<Mutex<HashMap<String, RuntimeHandle>>>,
    pub log_tx: broadcast::Sender<LogPayload>,
}

impl Default for AppState {
    fn default() -> Self {
        let (log_tx, _) = broadcast::channel(500);
        Self {
            processes: Arc::new(Mutex::new(HashMap::new())),
            log_tx,
        }
    }
}

pub struct RuntimeHandle {
    pub id: String,
    pub path: PathBuf,
    pub command: String,
    pub status: RuntimeStatusKind,
    pub pid: Option<u32>,
    pub child: Option<SharedChild>,
}

impl RuntimeHandle {
    pub fn new(id: String, path: PathBuf, command: String) -> Self {
        Self {
            id,
            path,
            command,
            status: RuntimeStatusKind::Stopped,
            pid: None,
            child: None,
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum RuntimeStatusKind {
    Running,
    Stopped,
    Error,
}

impl RuntimeStatusKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            RuntimeStatusKind::Running => "running",
            RuntimeStatusKind::Stopped => "stopped",
            RuntimeStatusKind::Error => "error",
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogPayload {
    pub runtime_id: String,
    pub line: String,
    pub stream: String,
}

impl LogPayload {
    pub fn new(runtime_id: &str, stream: &str, line: impl Into<String>) -> Self {
        Self {
            runtime_id: runtime_id.to_string(),
            stream: stream.to_string(),
            line: line.into(),
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeStatus {
    pub id: String,
    pub status: String,
    pub pid: Option<u32>,
}

impl RuntimeStatus {
    pub fn from_handle(handle: &RuntimeHandle) -> Self {
        Self {
            id: handle.id.clone(),
            status: handle.status.as_str().to_string(),
            pid: handle.pid,
        }
    }

    pub fn stopped(id: String) -> Self {
        Self {
            id,
            status: RuntimeStatusKind::Stopped.as_str().to_string(),
            pid: None,
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredRuntime {
    pub id: String,
    pub name: String,
    pub path: String,
    pub command: String,
    pub urls: Vec<String>,
}
