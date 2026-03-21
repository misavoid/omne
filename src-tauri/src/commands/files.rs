use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::fs::{self, ReadDir};
use std::io::Read;
use std::path::{Path, PathBuf};

const DEFAULT_DEPTH: u8 = 2;
const MAX_CHILDREN: usize = 200;
const DEFAULT_PREVIEW_BYTES: usize = 64 * 1024;
const MIN_PREVIEW_BYTES: usize = 1024;
const MAX_PREVIEW_BYTES: usize = 256 * 1024;
const IGNORED_DIRS: [&str; 2] = ["node_modules", ".git"];

#[derive(Deserialize)]
pub struct ListFilesArgs {
    pub root: String,
    pub relative_to: String,
    pub depth: Option<u8>,
}

#[derive(Deserialize)]
pub struct ReadFileArgs {
    pub path: String,
    pub relative_to: String,
    pub max_bytes: Option<usize>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileNode {
    pub name: String,
    pub relative_path: String,
    #[serde(rename = "type")]
    pub node_type: FileNodeType,
    pub is_symlink: bool,
    pub truncated: bool,
    pub children: Option<Vec<FileNode>>,
}

#[derive(Serialize)]
#[serde(rename_all = "lowercase")]
pub enum FileNodeType {
    File,
    Directory,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FilePreview {
    pub relative_path: String,
    pub content: String,
    pub truncated: bool,
}

#[tauri::command]
pub async fn list_files(args: ListFilesArgs) -> Result<FileNode, String> {
    tauri::async_runtime::spawn_blocking(move || list_files_internal(args))
        .await
        .map_err(|err| err.to_string())?
}

#[tauri::command]
pub async fn read_file(args: ReadFileArgs) -> Result<FilePreview, String> {
    tauri::async_runtime::spawn_blocking(move || read_file_internal(args))
        .await
        .map_err(|err| err.to_string())?
}

fn list_files_internal(args: ListFilesArgs) -> Result<FileNode, String> {
    let base = canonicalize_existing(&args.relative_to)?;
    let root = resolve_with_base(&args.root, &base)?;
    if !root.exists() {
        return Err("Requested path does not exist".into());
    }
    let depth = args.depth.unwrap_or(DEFAULT_DEPTH);
    build_node(&root, &base, depth)
}

fn read_file_internal(args: ReadFileArgs) -> Result<FilePreview, String> {
    let base = canonicalize_existing(&args.relative_to)?;
    let target = resolve_with_base(&args.path, &base)?;
    if !target.exists() {
        return Err("File does not exist".into());
    }
    let metadata = fs::metadata(&target).map_err(|err| err.to_string())?;
    if metadata.is_dir() {
        return Err("Cannot preview a directory".into());
    }

    let max_bytes = args
        .max_bytes
        .map(|value| value.clamp(MIN_PREVIEW_BYTES, MAX_PREVIEW_BYTES))
        .unwrap_or(DEFAULT_PREVIEW_BYTES);

    let mut file = std::fs::File::open(&target).map_err(|err| err.to_string())?;
    let mut buffer = Vec::new();
    let mut handle = (&mut file).take(max_bytes as u64);
    handle
        .read_to_end(&mut buffer)
        .map_err(|err| err.to_string())?;

    if !std::str::from_utf8(&buffer).is_ok() {
        return Err("This file appears to be binary; preview is not supported.".into());
    }

    let content = String::from_utf8(buffer).map_err(|err| err.to_string())?;
    Ok(FilePreview {
        relative_path: relative_path(&target, &base),
        content,
        truncated: metadata.len() > max_bytes as u64,
    })
}

fn build_node(path: &Path, base: &Path, depth: u8) -> Result<FileNode, String> {
    let metadata = fs::symlink_metadata(path).map_err(|err| err.to_string())?;
    let is_dir = metadata.is_dir();
    let file_type = metadata.file_type();
    let is_symlink = file_type.is_symlink();

    let name = path
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string_lossy().to_string());

    let mut node = FileNode {
        name,
        relative_path: relative_path(path, base),
        node_type: if is_dir {
            FileNodeType::Directory
        } else {
            FileNodeType::File
        },
        is_symlink,
        truncated: false,
        children: None,
    };

    if is_dir && depth > 0 && !is_symlink {
        let mut entries = collect_entries(path)?;
        sort_entries(&mut entries);

        let mut children = Vec::new();
        for entry in entries {
            if children.len() >= MAX_CHILDREN {
                node.truncated = true;
                break;
            }

            if should_skip(&entry) {
                continue;
            }

            let child_path = entry.path();
            children.push(build_node(&child_path, base, depth - 1)?);
        }

        node.children = Some(children);
    }

    Ok(node)
}

fn collect_entries(path: &Path) -> Result<Vec<fs::DirEntry>, String> {
    let read_dir: ReadDir = fs::read_dir(path).map_err(|err| err.to_string())?;
    let mut entries = Vec::new();
    for entry in read_dir {
        match entry {
            Ok(item) => entries.push(item),
            Err(err) => {
                return Err(err.to_string());
            }
        }
    }
    Ok(entries)
}

fn sort_entries(entries: &mut [fs::DirEntry]) {
    entries.sort_by(|a, b| {
        let a_dir = a.file_type().map(|ft| ft.is_dir()).unwrap_or(false);
        let b_dir = b.file_type().map(|ft| ft.is_dir()).unwrap_or(false);
        match (a_dir, b_dir) {
            (true, false) => Ordering::Less,
            (false, true) => Ordering::Greater,
            _ => a
                .file_name()
                .to_string_lossy()
                .cmp(&b.file_name().to_string_lossy()),
        }
    });
}

fn should_skip(entry: &fs::DirEntry) -> bool {
    let name = entry.file_name();
    let name_str = name.to_string_lossy();
    if IGNORED_DIRS.contains(&name_str.as_ref()) {
        if let Ok(file_type) = entry.file_type() {
            return file_type.is_dir();
        }
    }
    false
}

fn canonicalize_existing(path: &str) -> Result<PathBuf, String> {
    let path_buf = PathBuf::from(path);
    path_buf
        .canonicalize()
        .map_err(|err| format!("Failed to read path {path}: {err}"))
}

fn resolve_with_base(target: &str, base: &Path) -> Result<PathBuf, String> {
    let candidate = {
        let target_path = PathBuf::from(target);
        if target_path.is_absolute() {
            target_path
        } else {
            base.join(target_path)
        }
    };

    let canonical = candidate.canonicalize().map_err(|err| err.to_string())?;
    if !canonical.starts_with(base) {
        return Err("Requested path escapes the runtime directory".into());
    }
    Ok(canonical)
}

fn relative_path(path: &Path, base: &Path) -> String {
    match path.strip_prefix(base) {
        Ok(relative) if relative.components().count() > 0 => relative.to_string_lossy().to_string(),
        Ok(_) => ".".into(),
        Err(_) => path.to_string_lossy().to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use tempfile::tempdir;

    #[test]
    fn prevents_traversal_outside_base() {
        let temp = tempdir().unwrap();
        let base = temp.path().join("project");
        std::fs::create_dir_all(&base).unwrap();
        let external = temp.path().join("outside");
        std::fs::create_dir_all(&external).unwrap();

        let args = ListFilesArgs {
            root: external.to_string_lossy().to_string(),
            relative_to: base.to_string_lossy().to_string(),
            depth: Some(1),
        };

        let result = list_files_internal(args);
        assert!(result.is_err());
    }

    #[test]
    fn detects_binary_files() {
        let temp = tempdir().unwrap();
        let base = temp.path().join("project");
        std::fs::create_dir_all(&base).unwrap();
        let file_path = base.join("binary.dat");
        let mut file = std::fs::File::create(&file_path).unwrap();
        file.write_all(&[0, 159, 146, 150]).unwrap();

        let args = ReadFileArgs {
            path: "binary.dat".into(),
            relative_to: base.to_string_lossy().to_string(),
            max_bytes: Some(1024),
        };

        let result = read_file_internal(args);
        assert!(result.is_err());
    }
}
