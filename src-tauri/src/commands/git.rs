use serde::{Deserialize, Serialize};
use std::path::Path;
use std::process::Command as StdCommand;

#[derive(Deserialize)]
pub struct GitArgs {
    pub path: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitState {
    pub branch: String,
    pub dirty: bool,
    pub remote_url: Option<String>,
}

#[tauri::command]
pub async fn git_state(args: GitArgs) -> Result<GitState, String> {
    let path = args.path.clone();
    tauri::async_runtime::spawn_blocking(move || collect_git_state(&path))
        .await
        .map_err(|err| err.to_string())?
}

fn collect_git_state(path: &str) -> Result<GitState, String> {
    if !Path::new(path).join(".git").exists() {
        return Ok(GitState {
            branch: "not a repo".to_string(),
            dirty: false,
            remote_url: None,
        });
    }

    let branch = run_git_command(["rev-parse", "--abbrev-ref", "HEAD"], path)
        .unwrap_or_else(|_| "unknown".into());
    let porcelain = run_git_command(["status", "--porcelain"], path).unwrap_or_default();
    let remote = run_git_command(["remote", "get-url", "origin"], path).ok();

    Ok(GitState {
        branch: branch.trim().to_string(),
        dirty: !porcelain.trim().is_empty(),
        remote_url: remote.map(|value| normalize_remote(value.trim())),
    })
}

fn run_git_command<const N: usize>(args: [&str; N], path: &str) -> Result<String, String> {
    StdCommand::new("git")
        .args(args)
        .current_dir(path)
        .output()
        .map_err(|err| err.to_string())
        .and_then(|output| {
            if output.status.success() {
                String::from_utf8(output.stdout).map_err(|err| err.to_string())
            } else {
                Err(String::from_utf8_lossy(&output.stderr).to_string())
            }
        })
}

fn normalize_remote(remote: &str) -> String {
    if remote.starts_with("git@github.com:") {
        let repo = remote
            .trim_start_matches("git@github.com:")
            .trim_end_matches(".git");
        format!("https://github.com/{repo}")
    } else {
        remote.trim_end_matches(".git").to_string()
    }
}
