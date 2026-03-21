use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio::process::Child;
use tokio::sync::{broadcast, Mutex};

pub mod autodetect;
pub mod files;
pub mod git;
pub mod logs;
pub mod paths;
pub mod persistence;
pub mod process;
pub mod start;
pub mod status;
pub mod stop;

pub type SharedChild = Arc<Mutex<Child>>;

#[derive(Clone)]
pub struct AppState {
    pub processes: Arc<Mutex<HashMap<String, RuntimeHandle>>>,
    pub log_tx: broadcast::Sender<LogPayload>,
    pub process_cache: Arc<Mutex<ProcessCache>>,
    host_context: HostContext,
}

impl AppState {
    pub fn new(host_context: HostContext) -> Self {
        let (log_tx, _) = broadcast::channel(500);
        let state = Self {
            processes: Arc::new(Mutex::new(HashMap::new())),
            log_tx,
            process_cache: Arc::new(Mutex::new(ProcessCache::new())),
            host_context,
        };
        state.spawn_process_watcher();
        state
    }
}

impl AppState {
    fn spawn_process_watcher(&self) {
        let cache = self.process_cache.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                {
                    let snapshot = process::snapshot_processes();
                    let mut guard = cache.lock().await;
                    guard.entries = snapshot;
                    guard.last_updated = std::time::Instant::now();
                }
                tokio::time::sleep(std::time::Duration::from_secs(3)).await;
            }
        });
    }

    pub async fn process_entries(&self) -> Vec<process::ProcessEntry> {
        use std::time::Duration;
        let should_refresh = {
            let guard = self.process_cache.lock().await;
            guard.entries.is_empty() || guard.last_updated.elapsed() > Duration::from_secs(5)
        };
        if should_refresh {
            let snapshot = process::snapshot_processes();
            let mut guard = self.process_cache.lock().await;
            guard.entries = snapshot.clone();
            guard.last_updated = std::time::Instant::now();
            return snapshot;
        }
        let guard = self.process_cache.lock().await;
        guard.entries.clone()
    }

    pub fn host_context(&self) -> HostContext {
        self.host_context.clone()
    }
}

pub struct ProcessCache {
    pub entries: Vec<process::ProcessEntry>,
    pub last_updated: std::time::Instant,
}

impl ProcessCache {
    fn new() -> Self {
        Self {
            entries: Vec::new(),
            last_updated: std::time::Instant::now(),
        }
    }
}

#[derive(Clone)]
pub struct HostContext {
    pub mode: HostMode,
    pub binary_path: PathBuf,
    pub product_name: String,
}

#[derive(Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum HostMode {
    Dev,
    Packaged,
}

impl HostContext {
    pub fn detect(config: &tauri::Config) -> Self {
        let exe = std::env::current_exe().unwrap_or_else(|_| PathBuf::from("omne"));
        let canonical = exe.canonicalize().unwrap_or(exe);
        let mode = if path_contains(&canonical, "target/debug") {
            HostMode::Dev
        } else {
            HostMode::Packaged
        };
        let product_name = config
            .product_name
            .clone()
            .unwrap_or_else(|| "omne".to_string());
        Self {
            mode,
            binary_path: canonical,
            product_name,
        }
    }

    pub fn mode_key(&self) -> &'static str {
        match self.mode {
            HostMode::Dev => "dev",
            HostMode::Packaged => "packaged",
        }
    }

    pub fn bundle_name(&self) -> String {
        format!("{}.app", self.product_name)
    }

    pub fn binary_dir(&self) -> Option<PathBuf> {
        self.binary_path.parent().map(|path| path.to_path_buf())
    }

    pub fn bundle_root(&self) -> Option<PathBuf> {
        self.binary_path
            .parent()
            .and_then(|macos| macos.parent())
            .and_then(|contents| contents.parent())
            .map(|root| root.to_path_buf())
    }

    pub fn resources_dir(&self) -> Option<PathBuf> {
        self.binary_path
            .parent()
            .and_then(|macos| macos.parent())
            .map(|contents| contents.join("Resources"))
    }
}

fn path_contains(path: &Path, needle: &str) -> bool {
    match path.to_str() {
        Some(value) => value.contains(needle),
        None => false,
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
    pub detection: Option<DetectionInfoPayload>,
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
            detection: None,
        }
    }

    pub fn stopped(id: String) -> Self {
        Self::with_processes(id, RuntimeStatusKind::Stopped, None, Vec::new())
    }

    pub fn with_detection(mut self, detection: Option<DetectionInfoPayload>) -> Self {
        self.detection = detection;
        self
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectionInfoPayload {
    pub method: Option<String>,
    pub reason: Option<String>,
    pub matched_pid: Option<u32>,
    pub updated_at: i64,
    pub variant_label: Option<String>,
    pub variant_path: Option<String>,
    pub host_mode: Option<String>,
    pub host_binary_path: Option<String>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredRuntime {
    pub id: String,
    pub name: String,
    pub path: String,
    pub command: String,
    #[serde(default)]
    pub urls: Vec<String>,
    pub git: Option<StoredGitState>,
    pub canonical_path: Option<String>,
    #[serde(default)]
    pub detection_patterns: Vec<String>,
    pub dev_port: Option<u16>,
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
