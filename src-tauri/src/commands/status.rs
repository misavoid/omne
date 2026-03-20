use super::{AppState, RuntimeStatus};
use serde::Deserialize;
use tauri::State;

#[derive(Deserialize)]
pub struct StatusArgs {
    pub ids: Option<Vec<String>>,
}

#[tauri::command]
pub async fn get_status(
    state: State<'_, AppState>,
    args: StatusArgs,
) -> Result<Vec<RuntimeStatus>, String> {
    let processes = state.processes.lock().await;

    if let Some(ids) = args.ids {
        Ok(ids
            .into_iter()
            .map(|id| {
                processes
                    .get(&id)
                    .map(RuntimeStatus::from_handle)
                    .unwrap_or_else(|| RuntimeStatus::stopped(id))
            })
            .collect())
    } else {
        Ok(processes
            .values()
            .map(RuntimeStatus::from_handle)
            .collect())
    }
}
