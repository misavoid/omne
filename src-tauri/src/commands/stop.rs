use super::{AppState, LogPayload, RuntimeStatus, RuntimeStatusKind};
use serde::Deserialize;
use sysinfo::{Pid, Signal, System};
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
    let (child, external_pid, log_tx) = {
        let mut processes = state.processes.lock().await;
        let handle = processes
            .get_mut(&args.id)
            .ok_or_else(|| "Runtime not found".to_string())?;

        if handle.status != RuntimeStatusKind::Running {
            return Err("Runtime is not running".into());
        }

        let child = handle.child.take();
        let pid = handle.pid;
        handle.status = RuntimeStatusKind::Stopped;
        handle.pid = None;

        (child, pid, state.log_tx.clone())
    };

    if let Some(child) = child {
        let mut child = child.lock().await;
        if let Err(err) = child.kill().await {
            let _ = log_tx.send(LogPayload::new(
                &args.id,
                "system",
                format!("Failed to stop process: {err}"),
            ));
            return Err("Failed to kill process".into());
        }
    } else if let Some(pid) = external_pid {
        if let Err(err) = kill_process_by_pid(pid) {
            let _ = log_tx.send(LogPayload::new(
                &args.id,
                "system",
                format!("Failed to stop external process {pid}: {err}"),
            ));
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

fn kill_process_by_pid(pid: u32) -> Result<(), String> {
    let mut system = System::new();
    system.refresh_processes();
    let sys_pid = Pid::from_u32(pid);
    let process = system
        .process(sys_pid)
        .ok_or_else(|| "Process not found".to_string())?;

    let terminated = process.kill_with(Signal::Term).unwrap_or(false) || process.kill();

    if terminated {
        Ok(())
    } else {
        Err("Process did not terminate".into())
    }
}
