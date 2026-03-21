use super::{
    AppState, LogPayload, ProcessSummary, RuntimeHandle, RuntimeStatus, RuntimeStatusKind,
    SharedChild,
};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::State;
use tokio::io::{AsyncBufReadExt, AsyncRead, BufReader};
use tokio::process::Command;

struct StartArgs {
    id: String,
    path: String,
    command: String,
}

#[tauri::command]
pub async fn start_project(
    state: State<'_, AppState>,
    id: String,
    path: String,
    command_text: String,
) -> Result<RuntimeStatus, String> {
    if command_text.trim().is_empty() {
        return Err("Command is required to start a runtime".into());
    }

    let payload = StartArgs {
        id,
        path,
        command: command_text,
    };

    let mut processes = state.processes.lock().await;
    if let Some(existing) = processes.get(&payload.id) {
        if existing.status == RuntimeStatusKind::Running {
            return Err("Runtime is already running".into());
        }
    }

    let mut command = build_shell_command(&payload.command);
    command
        .current_dir(PathBuf::from(&payload.path))
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());

    let mut child = command.spawn().map_err(|e| e.to_string())?;
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let pid = child.id();
    let shared_child: SharedChild = Arc::new(tokio::sync::Mutex::new(child));

    let entry = processes.entry(payload.id.clone()).or_insert_with(|| {
        RuntimeHandle::new(
            payload.id.clone(),
            PathBuf::from(&payload.path),
            payload.command.clone(),
        )
    });
    entry.path = PathBuf::from(&payload.path);
    entry.command = payload.command.clone();
    entry.status = RuntimeStatusKind::Running;
    entry.pid = pid;
    entry.child = Some(shared_child.clone());
    drop(processes);

    let runtime_id = payload.id.clone();
    spawn_reader(&runtime_id, "stdout", stdout, state.log_tx.clone());
    spawn_reader(&runtime_id, "stderr", stderr, state.log_tx.clone());
    spawn_waiter(
        runtime_id.clone(),
        shared_child.clone(),
        state.processes.clone(),
        state.log_tx.clone(),
    );

    let _ = state.log_tx.send(LogPayload::new(
        &runtime_id,
        "system",
        format!("Process started (pid {:?})", pid),
    ));

    Ok(RuntimeStatus::with_processes(
        runtime_id,
        RuntimeStatusKind::Running,
        pid,
        vec![ProcessSummary::runtime_from_command(
            &payload.command,
            &payload.path,
            RuntimeStatusKind::Running,
            pid,
        )],
    ))
}

fn spawn_reader<R>(
    runtime_id: &str,
    stream: &str,
    handle: Option<R>,
    tx: tokio::sync::broadcast::Sender<LogPayload>,
) where
    R: AsyncRead + Unpin + Send + 'static,
{
    if let Some(output) = handle {
        let runtime_id = runtime_id.to_string();
        let stream = stream.to_string();
        tauri::async_runtime::spawn(async move {
            let mut reader = BufReader::new(output).lines();
            while let Ok(Some(line)) = reader.next_line().await {
                let _ = tx.send(LogPayload::new(&runtime_id, &stream, line));
            }
        });
    }
}

fn spawn_waiter(
    runtime_id: String,
    child: SharedChild,
    processes: Arc<tokio::sync::Mutex<std::collections::HashMap<String, RuntimeHandle>>>,
    tx: tokio::sync::broadcast::Sender<LogPayload>,
) {
    tauri::async_runtime::spawn(async move {
        let wait_result = {
            let mut child = child.lock().await;
            child.wait().await
        };

        let mut processes = processes.lock().await;
        if let Some(handle) = processes.get_mut(&runtime_id) {
            handle.child = None;
            handle.pid = None;
            handle.status = if wait_result
                .as_ref()
                .map(|status| status.success())
                .unwrap_or(false)
            {
                RuntimeStatusKind::Stopped
            } else {
                RuntimeStatusKind::Error
            };
        }
        drop(processes);

        let message = match wait_result {
            Ok(status) => format!("Process exited with code {:?}", status.code()),
            Err(err) => format!("Process wait error: {err}"),
        };
        let stream_label = "system";
        let _ = tx.send(LogPayload::new(&runtime_id, stream_label, message));
    });
}

#[cfg(target_os = "windows")]
fn build_shell_command(cmd: &str) -> Command {
    let mut command = Command::new("cmd");
    command.arg("/C").arg(cmd);
    command
}

#[cfg(not(target_os = "windows"))]
fn build_shell_command(cmd: &str) -> Command {
    let mut command = Command::new("sh");
    command.arg("-c").arg(cmd);
    command
}
