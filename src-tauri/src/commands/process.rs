use std::path::{Path, PathBuf};
use sysinfo::{Process, ProcessRefreshKind, RefreshKind, System};

#[derive(Clone)]
pub struct ProcessEntry {
    pub pid: u32,
    pub cwd: Option<PathBuf>,
    pub canonical_cwd: Option<PathBuf>,
    pub pwd_env: Option<PathBuf>,
    pub command: Vec<String>,
    pub name: String,
    pub exe: Option<PathBuf>,
}

impl ProcessEntry {
    pub fn command_display(&self) -> Option<String> {
        if self.command.is_empty() {
            None
        } else {
            Some(self.command.join(" "))
        }
    }

    pub fn command_blob_lower(&self) -> Option<String> {
        self.command_display().map(|value| value.to_lowercase())
    }

    pub fn cwd_string(&self) -> Option<String> {
        self.cwd
            .as_ref()
            .map(|path| path.to_string_lossy().to_string())
    }

    pub fn cwd_string_lower(&self) -> Option<String> {
        self.cwd_string().map(|value| value.to_lowercase())
    }

    pub fn canonical_or_cwd(&self) -> Option<&PathBuf> {
        self.canonical_cwd
            .as_ref()
            .or_else(|| self.cwd.as_ref())
            .or_else(|| self.pwd_env.as_ref())
    }
}

pub fn snapshot_processes() -> Vec<ProcessEntry> {
    let mut system = System::new_with_specifics(
        RefreshKind::new().with_processes(ProcessRefreshKind::everything()),
    );
    system.refresh_processes();
    collect_process_entries(&system)
}

fn collect_process_entries(system: &System) -> Vec<ProcessEntry> {
    system
        .processes()
        .values()
        .map(ProcessEntry::from_process)
        .collect()
}

impl ProcessEntry {
    fn from_process(process: &Process) -> Self {
        let cwd = process.cwd().map(|path| path.to_path_buf());
        let pwd_env = pwd_from_environ(process.environ());
        let canonical_cwd = cwd
            .as_ref()
            .or(pwd_env.as_ref())
            .map(|path| canonicalize_process_cwd(path.as_path()));
        Self {
            pid: process.pid().as_u32(),
            cwd,
            canonical_cwd,
            pwd_env,
            command: process.cmd().iter().map(|part| part.to_string()).collect(),
            name: process.name().to_string(),
            exe: process.exe().map(|path| path.to_path_buf()),
        }
    }
}

fn canonicalize_process_cwd(path: &Path) -> PathBuf {
    path.canonicalize().unwrap_or_else(|_| path.to_path_buf())
}

fn pwd_from_environ(environ: &[String]) -> Option<PathBuf> {
    environ.iter().find_map(|entry| {
        if let Some(value) = entry.strip_prefix("PWD=") {
            if value.is_empty() {
                None
            } else {
                Some(PathBuf::from(value))
            }
        } else {
            None
        }
    })
}
