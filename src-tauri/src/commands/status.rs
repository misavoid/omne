use super::{
    persistence, AppState, RuntimeHandle, RuntimeStatus, RuntimeStatusKind, StoredRuntime,
};
use serde::Deserialize;
use std::collections::HashMap;
use std::path::PathBuf;
use sysinfo::System;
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
    let stored_by_id: HashMap<String, StoredRuntime> = stored
        .into_iter()
        .map(|runtime| (runtime.id.clone(), runtime))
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

    let mut status_map: HashMap<String, RuntimeStatus> = HashMap::new();
    let mut missing_ids = Vec::new();

    {
        let processes = state.processes.lock().await;
        for id in &requested_ids {
            if let Some(handle) = processes.get(id) {
                status_map.insert(id.clone(), RuntimeStatus::from_handle(handle));
            } else {
                missing_ids.push(id.clone());
            }
        }
    }

    let mut detected_handles: Vec<ExternalHandle> = Vec::new();

    if !missing_ids.is_empty() {
        let mut system = System::new();
        system.refresh_processes();

        for id in missing_ids {
            if let Some(runtime) = stored_by_id.get(&id) {
                if let Some(pid) = detect_external_process(runtime, &system) {
                    status_map.insert(
                        id.clone(),
                        RuntimeStatus {
                            id: id.clone(),
                            status: RuntimeStatusKind::Running.as_str().to_string(),
                            pid: Some(pid),
                        },
                    );
                    detected_handles.push(ExternalHandle {
                        id,
                        path: runtime.path.clone(),
                        command: runtime.command.clone(),
                        pid,
                    });
                } else {
                    status_map.insert(id.clone(), RuntimeStatus::stopped(id.clone()));
                }
            } else {
                status_map.insert(id.clone(), RuntimeStatus::stopped(id.clone()));
            }
        }
    }

    if !detected_handles.is_empty() {
        let mut processes = state.processes.lock().await;
        for handle in detected_handles {
            let entry = processes.entry(handle.id.clone()).or_insert_with(|| {
                RuntimeHandle::new(
                    handle.id.clone(),
                    PathBuf::from(&handle.path),
                    handle.command.clone(),
                )
            });
            entry.path = PathBuf::from(&handle.path);
            entry.command = handle.command;
            entry.status = RuntimeStatusKind::Running;
            entry.pid = Some(handle.pid);
            entry.child = None;
        }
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

struct ExternalHandle {
    id: String,
    path: String,
    command: String,
    pid: u32,
}

fn detect_external_process(runtime: &StoredRuntime, system: &System) -> Option<u32> {
    let runtime_path = PathBuf::from(&runtime.path);
    let tokens = tokenize_command(&runtime.command);
    if tokens.is_empty() {
        return None;
    }

    for process in system.processes().values() {
        let cwd = match process.cwd() {
            Some(path) => path,
            None => continue,
        };
        if !cwd.starts_with(&runtime_path) {
            continue;
        }

        let cmdline = process.cmd();
        if cmdline.is_empty() {
            continue;
        }
        let actual = cmdline.join(" ").to_lowercase();
        if tokens.iter().all(|token| actual.contains(token)) {
            return Some(process.pid().as_u32());
        }
    }

    None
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
