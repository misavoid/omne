use serde::Serialize;
use std::path::PathBuf;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectResult {
    pub command: Option<String>,
}

#[tauri::command]
pub fn detect_default_command(path: String) -> Result<Option<String>, String> {
    let root = PathBuf::from(path);
    if root.join("package.json").exists() {
        return Ok(Some("npm run dev".into()));
    }
    if root.join("docker-compose.yml").exists() {
        return Ok(Some("docker compose up".into()));
    }
    if root.join("manage.py").exists() {
        return Ok(Some("python manage.py runserver".into()));
    }
    Ok(None)
}
