use super::{AppState, LogPayload, RuntimeStatus, RuntimeStatusKind};
use serde::Deserialize;
use tauri::State;

#[derive(Deserialize)]
pub struct StopArgs {
    pub id: String,
}

#[tauri::command]
pub async fn stop_project(
    state: State<'_, AppState>,
    args: StopArgs,
) -> Result<RuntimeStatus, String> {
    let (child, log_tx) = {
        let mut processes = state.processes.lock().await;
        let handle = processes
            .get_mut(&args.id)
            .ok_or_else(|| "Runtime not found".to_string())?;

        if handle.status != RuntimeStatusKind::Running {
            return Err("Runtime is not running".into());
        }

        let child = handle.child.take();
        handle.status = RuntimeStatusKind::Stopped;
        handle.pid = None;

        (child, state.log_tx.clone())
    };

    if let Some(child) = child {
        let mut child = child.lock().await;
        if let Err(err) = child.kill().await {
            let _ = log_tx.send(LogPayload::new(&args.id, "system", format!("Failed to stop process: {err}")));
            return Err("Failed to kill process".into());
        }
    }

    let _ = log_tx.send(LogPayload::new(
        &args.id,
        "system",
        "Process stop requested by user",
    ));

    Ok(RuntimeStatus::stopped(args.id))
}
