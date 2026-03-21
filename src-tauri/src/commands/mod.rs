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
pub mod paths;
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

#[derive(Clone, Copy, Serialize, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum ProcessSource {
    Runtime,
    Codex,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessSummary {
    pub name: String,
    pub pid: Option<u32>,
    pub cwd: Option<String>,
    pub command: Option<String>,
    pub source: ProcessSource,
    pub status: String,
}

impl ProcessSummary {
    pub fn runtime_from_handle(handle: &RuntimeHandle) -> Self {
        Self {
            name: handle.command.clone(),
            pid: handle.pid,
            cwd: Some(handle.path.to_string_lossy().to_string()),
            command: Some(handle.command.clone()),
            source: ProcessSource::Runtime,
            status: handle.status.as_str().to_string(),
        }
    }

    pub fn runtime_from_command(
        command: &str,
        cwd: &str,
        status: RuntimeStatusKind,
        pid: Option<u32>,
    ) -> Self {
        Self {
            name: command.to_string(),
            pid,
            cwd: Some(cwd.to_string()),
            command: Some(command.to_string()),
            source: ProcessSource::Runtime,
            status: status.as_str().to_string(),
        }
    }

    pub fn codex(
        name: impl Into<String>,
        pid: u32,
        cwd: Option<String>,
        command: Option<String>,
    ) -> Self {
        Self {
            name: name.into(),
            pid: Some(pid),
            cwd,
            command,
            source: ProcessSource::Codex,
            status: RuntimeStatusKind::Running.as_str().to_string(),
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
    pub processes: Vec<ProcessSummary>,
}

impl RuntimeStatus {
    pub fn from_handle(handle: &RuntimeHandle, extras: Vec<ProcessSummary>) -> Self {
        let mut processes = vec![ProcessSummary::runtime_from_handle(handle)];
        if !extras.is_empty() {
            processes.extend(extras);
        }
        Self::with_processes(handle.id.clone(), handle.status, handle.pid, processes)
    }

    pub fn with_processes(
        id: String,
        status: RuntimeStatusKind,
        pid: Option<u32>,
        processes: Vec<ProcessSummary>,
    ) -> Self {
        Self {
            id,
            status: status.as_str().to_string(),
            pid,
            processes,
        }
    }

    pub fn stopped(id: String) -> Self {
        Self::with_processes(id, RuntimeStatusKind::Stopped, None, Vec::new())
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
    pub git: Option<StoredGitState>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredGitState {
    pub branch: Option<String>,
    pub dirty: Option<bool>,
    pub remote_url: Option<String>,
    pub last_updated: Option<u64>,
    pub error: Option<git::GitError>,
}
