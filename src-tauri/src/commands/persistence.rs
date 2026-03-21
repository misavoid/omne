use super::StoredRuntime;
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

const RUNTIMES_FILE: &str = "runtimes.json";

#[tauri::command]
pub fn load_runtimes(app: AppHandle) -> Result<Vec<StoredRuntime>, String> {
    let path = ensure_file_path(&app)?;
    if !path.exists() {
        return Ok(vec![]);
    }
    let data = fs::read(&path).map_err(|err| err.to_string())?;
    if data.is_empty() {
        return Ok(vec![]);
    }
    serde_json::from_slice(&data).map_err(|err| err.to_string())
}

#[tauri::command]
pub fn save_runtimes(app: AppHandle, runtimes: Vec<StoredRuntime>) -> Result<(), String> {
    let path = ensure_file_path(&app)?;
    let payload = serde_json::to_vec_pretty(&runtimes).map_err(|err| err.to_string())?;
    fs::write(path, payload).map_err(|err| err.to_string())
}

fn ensure_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let config_dir = app
        .path()
        .app_config_dir()
        .map_err(|err| err.to_string())?;
    fs::create_dir_all(&config_dir).map_err(|err| err.to_string())?;
    Ok(config_dir.join(RUNTIMES_FILE))
}
