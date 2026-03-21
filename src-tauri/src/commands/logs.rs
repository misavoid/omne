use super::AppState;
use tauri::{Emitter, State, Window};

#[tauri::command]
pub async fn stream_logs(
    window: Window,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let mut rx = state.log_tx.subscribe();
    tauri::async_runtime::spawn(async move {
        while let Ok(event) = rx.recv().await {
            let _ = window.emit("log", event);
        }
    });
    Ok(())
}
