use serde::{Deserialize, Serialize};
use std::io;
use std::path::Path;
use std::process::Command as StdCommand;

#[derive(Deserialize)]
pub struct GitArgs {
    pub path: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitState {
    pub branch: String,
    pub dirty: bool,
    pub remote_url: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum GitError {
    NotGitRepo,
    GitMissing,
    CommandFailed { stderr: String },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStateResponse {
    pub state: Option<GitState>,
    pub error: Option<GitError>,
}

#[tauri::command]
pub async fn git_state(args: GitArgs) -> Result<GitStateResponse, String> {
    let path = args.path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || collect_git_state(&path))
        .await
        .map_err(|err| err.to_string())?;

    match result {
        Ok(state) => Ok(GitStateResponse {
            state: Some(state),
            error: None,
        }),
        Err(error) => Ok(GitStateResponse {
            state: None,
            error: Some(error),
        }),
    }
}

fn collect_git_state(path: &str) -> Result<GitState, GitError> {
    if !Path::new(path).join(".git").exists() {
        return Err(GitError::NotGitRepo);
    }

    let branch = run_git_command(["rev-parse", "--abbrev-ref", "HEAD"], path)?;
    let porcelain = run_git_command(["status", "--porcelain"], path)?;
    let remote = run_git_command(["remote", "get-url", "origin"], path).ok();

    Ok(GitState {
        branch: branch.trim().to_string(),
        dirty: !porcelain.trim().is_empty(),
        remote_url: remote.map(|value| normalize_remote(value.trim())),
    })
}

fn run_git_command<const N: usize>(args: [&str; N], path: &str) -> Result<String, GitError> {
    StdCommand::new("git")
        .args(args)
        .current_dir(path)
        .output()
        .map_err(|err| {
            if err.kind() == io::ErrorKind::NotFound {
                GitError::GitMissing
            } else {
                GitError::CommandFailed {
                    stderr: err.to_string(),
                }
            }
        })
        .and_then(|output| {
            if output.status.success() {
                String::from_utf8(output.stdout).map_err(|err| GitError::CommandFailed {
                    stderr: err.to_string(),
                })
            } else {
                Err(GitError::CommandFailed {
                    stderr: String::from_utf8_lossy(&output.stderr).to_string(),
                })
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::tempdir;

    #[test]
    fn reports_not_git_repo_when_missing_metadata() {
        let dir = tempdir().unwrap();
        let path = dir.path().to_string_lossy().to_string();
        let result = collect_git_state(&path);
        assert!(matches!(result, Err(GitError::NotGitRepo)));
    }

    #[test]
    fn surfaces_command_failed_for_invalid_git_directory() {
        let dir = tempdir().unwrap();
        let git_dir = dir.path().join(".git");
        fs::create_dir_all(&git_dir).unwrap();

        let path = dir.path().to_string_lossy().to_string();
        let result = collect_git_state(&path);

        match result {
            Err(GitError::CommandFailed { stderr }) => {
                assert!(
                    stderr.contains("fatal"),
                    "expected stderr to include git failure message, got {stderr}"
                );
            }
            other => panic!("expected CommandFailed error, got {:?}", other),
        }
    }
}
