use std::path::PathBuf;

#[tauri::command]
pub fn resolve_path(path: String) -> Result<String, String> {
    let canonical = resolve_path_internal(path.trim())?;
    Ok(canonical.to_string_lossy().into_owned())
}

fn resolve_path_internal(input: &str) -> Result<PathBuf, String> {
    if input.is_empty() {
        return Err("Path is required.".into());
    }

    let expanded = expand_home(input)?;
    let metadata = expanded
        .metadata()
        .map_err(|err| format!("Failed to read path {}: {err}", expanded.display()))?;
    if !metadata.is_dir() {
        return Err(format!("Path must be a directory: {}", expanded.display()));
    }

    expanded
        .canonicalize()
        .map_err(|err| format!("Failed to resolve path {}: {err}", expanded.display()))
}

fn expand_home(input: &str) -> Result<PathBuf, String> {
    if input == "~" || input.starts_with("~/") {
        let home =
            dirs::home_dir().ok_or_else(|| "Unable to determine home directory.".to_string())?;
        if input == "~" {
            return Ok(home);
        }
        let stripped = input.trim_start_matches("~/");
        return Ok(home.join(stripped));
    }

    Ok(PathBuf::from(input))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;
    use tempfile::tempdir;

    #[test]
    fn resolves_existing_directory() {
        let temp = tempdir().unwrap();
        let resolved = resolve_path_internal(temp.path().to_str().unwrap()).unwrap();
        assert_eq!(resolved, temp.path().canonicalize().unwrap());
    }

    #[test]
    fn rejects_missing_directory() {
        let temp = tempdir().unwrap();
        let missing = temp.path().join("missing");
        let result = resolve_path_internal(missing.to_str().unwrap());
        assert!(result.is_err());
    }

    #[test]
    fn resolves_symlink_to_directory() {
        let temp = tempdir().unwrap();
        let target = temp.path().join("target");
        std::fs::create_dir_all(&target).unwrap();
        let link = temp.path().join("link");
        create_symlink(&target, &link).unwrap();

        let resolved = resolve_path_internal(link.to_str().unwrap()).unwrap();
        assert_eq!(resolved, target.canonicalize().unwrap());
    }

    #[cfg(unix)]
    fn create_symlink(target: &Path, link: &Path) -> std::io::Result<()> {
        std::os::unix::fs::symlink(target, link)
    }

    #[cfg(windows)]
    fn create_symlink(target: &Path, link: &Path) -> std::io::Result<()> {
        std::os::windows::fs::symlink_dir(target, link)
    }
}
