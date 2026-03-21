use super::{
    persistence, AppState, LogPayload, ProcessSummary, RuntimeHandle, RuntimeStatus,
    RuntimeStatusKind, StoredRuntime,
};
use serde::Deserialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use sysinfo::{Process, System};
use tauri::{AppHandle, State};

#[derive(Deserialize)]
pub struct StatusArgs {
    pub ids: Option<Vec<String>>,
}

#[tauri::command]
pub async fn get_status(
    state: State<'_, AppState>,
    app: AppHandle,
    args: StatusArgs,
) -> Result<Vec<RuntimeStatus>, String> {
    let stored = persistence::load_runtimes(app)?;
    let stored_by_id: HashMap<String, RuntimeDescriptor> = stored
        .into_iter()
        .map(|runtime| {
            let canonical_path = canonicalize_runtime_path(&runtime.path).ok();
            (
                runtime.id.clone(),
                RuntimeDescriptor {
                    runtime,
                    canonical_path,
                },
            )
        })
        .collect();

    let mut requested_ids = args
        .ids
        .unwrap_or_else(|| stored_by_id.keys().cloned().collect::<Vec<_>>());

    if requested_ids.is_empty() {
        let processes = state.processes.lock().await;
        requested_ids = processes.keys().cloned().collect();
    }

    if requested_ids.is_empty() {
        return Ok(Vec::new());
    }

    let process_snapshot = {
        let mut system = System::new();
        system.refresh_processes();
        collect_process_entries(&system)
    };

    let mut status_map: HashMap<String, RuntimeStatus> = HashMap::new();
    let mut missing_ids = Vec::new();

    {
        let processes = state.processes.lock().await;
        for id in &requested_ids {
            if let Some(handle) = processes.get(id) {
                let canonical_path = stored_by_id
                    .get(id)
                    .and_then(|descriptor| descriptor.canonical_path.clone())
                    .unwrap_or_else(|| canonicalize_process_cwd(handle.path.as_path()));
                let extras = filter_codex_processes(&canonical_path, &process_snapshot, handle.pid);
                status_map.insert(id.clone(), RuntimeStatus::from_handle(handle, extras));
            } else {
                missing_ids.push(id.clone());
            }
        }
    }

    let mut detected_handles: Vec<ExternalHandle> = Vec::new();

    for id in missing_ids {
        if let Some(descriptor) = stored_by_id.get(&id) {
            let display_path = descriptor
                .canonical_path
                .as_ref()
                .map(|path| path.to_string_lossy().to_string())
                .unwrap_or_else(|| descriptor.runtime.path.clone());

            if let Some(handle) = detect_external_process(descriptor, &process_snapshot) {
                let extras = descriptor
                    .canonical_path
                    .as_ref()
                    .map(|path| filter_codex_processes(path, &process_snapshot, Some(handle.pid)))
                    .unwrap_or_default();
                let cwd_display = handle.cwd.to_string_lossy().to_string();
                let mut processes = vec![ProcessSummary::runtime_from_command(
                    &handle.command,
                    &cwd_display,
                    RuntimeStatusKind::Running,
                    Some(handle.pid),
                )];
                processes.extend(extras);
                status_map.insert(
                    id.clone(),
                    RuntimeStatus::with_processes(
                        id.clone(),
                        RuntimeStatusKind::Running,
                        Some(handle.pid),
                        processes,
                    ),
                );
                detected_handles.push(handle);
            } else {
                let extras = descriptor
                    .canonical_path
                    .as_ref()
                    .map(|path| filter_codex_processes(path, &process_snapshot, None))
                    .unwrap_or_default();
                let mut processes = vec![ProcessSummary::runtime_from_command(
                    &descriptor.runtime.command,
                    &display_path,
                    RuntimeStatusKind::Stopped,
                    None,
                )];
                processes.extend(extras);
                status_map.insert(
                    id.clone(),
                    RuntimeStatus::with_processes(
                        id.clone(),
                        RuntimeStatusKind::Stopped,
                        None,
                        processes,
                    ),
                );
            }
        } else {
            status_map.insert(id.clone(), RuntimeStatus::stopped(id.clone()));
        }
    }

    if !detected_handles.is_empty() {
        let mut processes = state.processes.lock().await;
        for handle in &detected_handles {
            let entry = processes.entry(handle.id.clone()).or_insert_with(|| {
                RuntimeHandle::new(
                    handle.id.clone(),
                    handle.canonical_path.clone(),
                    handle.command.clone(),
                )
            });
            entry.path = handle.canonical_path.clone();
            entry.command = handle.command.clone();
            entry.status = RuntimeStatusKind::Running;
            entry.pid = Some(handle.pid);
            entry.child = None;
        }
    }

    for handle in &detected_handles {
        let _ = state.log_tx.send(LogPayload::new(
            &handle.id,
            "system",
            format!("Detected running process pid {}", handle.pid),
        ));
    }

    Ok(requested_ids
        .into_iter()
        .map(|id| {
            status_map
                .remove(&id)
                .unwrap_or_else(|| RuntimeStatus::stopped(id))
        })
        .collect())
}

struct RuntimeDescriptor {
    runtime: StoredRuntime,
    canonical_path: Option<PathBuf>,
}

struct ExternalHandle {
    id: String,
    canonical_path: PathBuf,
    cwd: PathBuf,
    command: String,
    pid: u32,
}

#[derive(Clone)]
struct ProcessEntry {
    pid: u32,
    cwd: Option<PathBuf>,
    canonical_cwd: Option<PathBuf>,
    command: Vec<String>,
    name: String,
}

impl ProcessEntry {
    fn from_process(process: &Process) -> Self {
        let cwd = process.cwd().map(|path| path.to_path_buf());
        let canonical_cwd = cwd
            .as_ref()
            .map(|path| canonicalize_process_cwd(path.as_path()));
        Self {
            pid: process.pid().as_u32(),
            cwd,
            canonical_cwd,
            command: process.cmd().iter().map(|part| part.to_string()).collect(),
            name: process.name().to_string(),
        }
    }

    fn command_display(&self) -> Option<String> {
        if self.command.is_empty() {
            None
        } else {
            Some(self.command.join(" "))
        }
    }

    fn command_blob_lower(&self) -> Option<String> {
        self.command_display().map(|value| value.to_lowercase())
    }

    fn cwd_string(&self) -> Option<String> {
        self.cwd
            .as_ref()
            .map(|path| path.to_string_lossy().to_string())
    }

    fn cwd_string_lower(&self) -> Option<String> {
        self.cwd_string().map(|value| value.to_lowercase())
    }
}

fn collect_process_entries(system: &System) -> Vec<ProcessEntry> {
    system
        .processes()
        .values()
        .map(ProcessEntry::from_process)
        .collect()
}

fn detect_external_process(
    descriptor: &RuntimeDescriptor,
    processes: &[ProcessEntry],
) -> Option<ExternalHandle> {
    let runtime_path = descriptor.canonical_path.as_ref()?;
    let tokens = tokenize_command(&descriptor.runtime.command);
    if tokens.is_empty() {
        return None;
    }

    for process in processes {
        let canonical_cwd = match process.canonical_cwd.as_ref() {
            Some(path) => path,
            None => continue,
        };
        if !canonical_cwd.starts_with(runtime_path) {
            continue;
        }

        let actual = match process.command_blob_lower() {
            Some(value) => value,
            None => continue,
        };
        if tokens.iter().all(|token| actual.contains(token)) {
            let cwd_path = process.cwd.clone().unwrap_or_else(|| canonical_cwd.clone());
            return Some(ExternalHandle {
                id: descriptor.runtime.id.clone(),
                canonical_path: runtime_path.clone(),
                cwd: cwd_path,
                command: descriptor.runtime.command.clone(),
                pid: process.pid,
            });
        }
    }

    None
}

fn filter_codex_processes(
    runtime_path: &Path,
    processes: &[ProcessEntry],
    skip_pid: Option<u32>,
) -> Vec<ProcessSummary> {
    processes
        .iter()
        .filter_map(|entry| {
            if Some(entry.pid) == skip_pid {
                return None;
            }
            let canonical_cwd = entry.canonical_cwd.as_ref()?;
            if !canonical_cwd.starts_with(runtime_path) {
                return None;
            }
            if !process_contains_codex(entry) {
                return None;
            }
            Some(ProcessSummary::codex(
                entry.name.clone(),
                entry.pid,
                entry.cwd_string(),
                entry.command_display(),
            ))
        })
        .collect()
}

fn process_contains_codex(entry: &ProcessEntry) -> bool {
    let needle = "codex";
    entry
        .command_blob_lower()
        .map(|value| value.contains(needle))
        .unwrap_or(false)
        || entry
            .cwd_string_lower()
            .map(|value| value.contains(needle))
            .unwrap_or(false)
}

fn canonicalize_runtime_path(path: &str) -> std::io::Result<PathBuf> {
    PathBuf::from(path).canonicalize()
}

fn canonicalize_process_cwd(path: &Path) -> PathBuf {
    path.canonicalize().unwrap_or_else(|_| path.to_path_buf())
}

fn tokenize_command(command: &str) -> Vec<String> {
    command
        .split_whitespace()
        .filter_map(|token| {
            let normalized = token.trim_matches(|c: char| !c.is_alphanumeric());
            if normalized.is_empty() {
                None
            } else {
                Some(normalized.to_lowercase())
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::ProcessSource;

    fn fake_entry(pid: u32, cwd: &str, command: &[&str], name: &str) -> ProcessEntry {
        ProcessEntry {
            pid,
            cwd: Some(PathBuf::from(cwd)),
            canonical_cwd: Some(PathBuf::from(cwd)),
            command: command.iter().map(|part| part.to_string()).collect(),
            name: name.to_string(),
        }
    }

    #[test]
    fn filters_codex_processes_within_runtime_path() {
        let runtime_path = PathBuf::from("/Projects/demo");
        let entries = vec![
            fake_entry(
                100,
                "/Projects/demo/.codex",
                &["node", "codex-helper"],
                "node",
            ),
            fake_entry(
                200,
                "/Projects/demo/services",
                &["python", "CodexDaemon"],
                "python",
            ),
            fake_entry(
                300,
                "/Projects/demo/services",
                &["python", "worker"],
                "python",
            ),
            fake_entry(400, "/Projects/other", &["node", "codex-other"], "node"),
        ];

        let summaries = filter_codex_processes(&runtime_path, &entries, Some(100));
        assert_eq!(summaries.len(), 1);
        let summary = &summaries[0];
        assert_eq!(summary.pid, Some(200));
        assert_eq!(summary.command.as_deref(), Some("python CodexDaemon"));
        assert_eq!(summary.cwd.as_deref(), Some("/Projects/demo/services"));
        assert!(matches!(summary.source, ProcessSource::Codex));
    }
}
