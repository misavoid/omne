use super::{
    persistence, process::ProcessEntry, AppState, DetectionInfoPayload, HostContext, HostMode,
    LogPayload, ProcessSummary, RuntimeHandle, RuntimeStatus, RuntimeStatusKind, StoredRuntime,
};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, State};

const DIAGNOSTICS_ENV: &str = "OMNE_ENABLE_DIAGNOSTICS";
const TOKEN_MATCH_THRESHOLD: f32 = 0.75;

#[derive(Deserialize)]
pub struct StatusArgs {
    pub ids: Option<Vec<String>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeDiagnostics {
    pub id: String,
    pub detection: DetectionInfoPayload,
    pub candidates: Vec<DiagnosticsCandidate>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticsCandidate {
    pub pid: Option<u32>,
    pub strategy: String,
    pub score: Option<f32>,
    pub command: Option<String>,
    pub cwd: Option<String>,
    pub canonical_cwd: Option<String>,
    pub pwd_env: Option<String>,
    pub exe: Option<String>,
    pub matched: bool,
    pub reason: Option<String>,
    pub variant: Option<String>,
}

#[tauri::command]
pub async fn get_status(
    state: State<'_, AppState>,
    app: AppHandle,
    args: StatusArgs,
) -> Result<Vec<RuntimeStatus>, String> {
    let host_context = state.host_context();
    let stored = persistence::load_runtimes(app)?;
    let stored_by_id = build_runtime_descriptors(stored, &host_context);

    let mut requested_ids = args
        .ids
        .unwrap_or_else(|| stored_by_id.keys().cloned().collect::<Vec<_>>());

    if requested_ids.is_empty() {
        let processes = state.processes.lock().await;
        requested_ids = processes.keys().cloned().collect();
    }

    if requested_ids.is_empty() {
        return Ok(Vec::new());
    }

    let process_snapshot = state.process_entries().await;

    let mut status_map: HashMap<String, RuntimeStatus> = HashMap::new();
    let mut missing_ids = Vec::new();

    {
        let processes = state.processes.lock().await;
        for id in &requested_ids {
            if let Some(handle) = processes.get(id) {
                let mut status = RuntimeStatus::from_handle(handle, Vec::new());
                status.detection = Some(detection_payload_runtime_owned(handle.pid, &host_context));
                status_map.insert(id.clone(), status);
            } else {
                missing_ids.push(id.clone());
            }
        }
    }

    let mut detected_handles: Vec<(ExternalHandle, String, Option<String>)> = Vec::new();

    for id in missing_ids {
        if let Some(descriptor) = stored_by_id.get(&id) {
            let evaluation = evaluate_runtime(descriptor, &process_snapshot, &host_context);
            if let Some(handle) = evaluation.handle.clone() {
                let extras = filter_codex_processes(
                    &descriptor.canonical_path,
                    &process_snapshot,
                    Some(handle.pid),
                );
                let cwd_display = handle.cwd.to_string_lossy().to_string();
                let mut processes = vec![ProcessSummary::runtime_from_command(
                    &handle.command,
                    &cwd_display,
                    RuntimeStatusKind::Running,
                    Some(handle.pid),
                )];
                processes.extend(extras);
                let detection_payload = evaluation.detection_payload(&host_context);
                let status = RuntimeStatus::with_processes(
                    id.clone(),
                    RuntimeStatusKind::Running,
                    Some(handle.pid),
                    processes,
                )
                .with_detection(Some(detection_payload.clone()));
                status_map.insert(id.clone(), status);
                if let Some(method) = evaluation.method.clone() {
                    detected_handles.push((
                        handle,
                        method.label().to_string(),
                        evaluation.variant_label.clone(),
                    ));
                } else {
                    detected_handles.push((
                        handle,
                        "unknown".into(),
                        evaluation.variant_label.clone(),
                    ));
                }
            } else {
                let extras =
                    filter_codex_processes(&descriptor.canonical_path, &process_snapshot, None);
                let mut processes = vec![ProcessSummary::runtime_from_command(
                    &descriptor.runtime.command,
                    &descriptor.canonical_path.to_string_lossy(),
                    RuntimeStatusKind::Stopped,
                    None,
                )];
                processes.extend(extras);
                let detection_payload = evaluation.detection_payload(&host_context);
                let status = RuntimeStatus::with_processes(
                    id.clone(),
                    RuntimeStatusKind::Stopped,
                    None,
                    processes,
                )
                .with_detection(Some(detection_payload));
                status_map.insert(id.clone(), status);
            }
        } else {
            status_map.insert(id.clone(), RuntimeStatus::stopped(id));
        }
    }

    if !detected_handles.is_empty() {
        let mut processes = state.processes.lock().await;
        for (handle, _, _) in &detected_handles {
            let entry = processes.entry(handle.id.clone()).or_insert_with(|| {
                RuntimeHandle::new(
                    handle.id.clone(),
                    handle.canonical_path.clone(),
                    handle.command.clone(),
                )
            });
            entry.path = handle.canonical_path.clone();
            entry.command = handle.command.clone();
            entry.status = RuntimeStatusKind::Running;
            entry.pid = Some(handle.pid);
            entry.child = None;
        }
    }

    for (handle, method, variant) in &detected_handles {
        let _ = state.log_tx.send(LogPayload::new(
            &handle.id,
            "system",
            match variant {
                Some(label) => format!(
                    "Detected running process via {} (pid {}) [{}]",
                    method, handle.pid, label
                ),
                None => format!(
                    "Detected running process via {} (pid {})",
                    method, handle.pid
                ),
            },
        ));
    }

    Ok(requested_ids
        .into_iter()
        .map(|id| {
            status_map
                .remove(&id)
                .unwrap_or_else(|| RuntimeStatus::stopped(id))
        })
        .collect())
}

#[tauri::command]
pub async fn diagnose_processes(
    state: State<'_, AppState>,
    app: AppHandle,
    args: StatusArgs,
) -> Result<Vec<RuntimeDiagnostics>, String> {
    if !diagnostics_enabled() && !cfg!(debug_assertions) {
        return Err(
            "Diagnostics command disabled. Set OMNE_ENABLE_DIAGNOSTICS=1 to enable.".into(),
        );
    }

    let host_context = state.host_context();
    let stored = persistence::load_runtimes(app)?;
    let stored_by_id = build_runtime_descriptors(stored, &host_context);
    let target_ids = args
        .ids
        .unwrap_or_else(|| stored_by_id.keys().cloned().collect::<Vec<_>>());

    if target_ids.is_empty() {
        return Ok(Vec::new());
    }

    let process_snapshot = state.process_entries().await;
    let mut output = Vec::new();

    for id in target_ids {
        if let Some(descriptor) = stored_by_id.get(&id) {
            let evaluation = evaluate_runtime(descriptor, &process_snapshot, &host_context);
            output.push(RuntimeDiagnostics {
                id: descriptor.runtime.id.clone(),
                detection: evaluation.detection_payload(&host_context),
                candidates: evaluation.candidates.clone(),
            });
        }
    }

    Ok(output)
}

struct RuntimeDescriptor {
    runtime: StoredRuntime,
    canonical_path: PathBuf,
    regex_patterns: Vec<Regex>,
    dev_port: Option<u16>,
    matcher: CommandMatcher,
    path_variants: Vec<PathVariant>,
}

struct CommandMatcher {
    tokens: Vec<String>,
}

impl CommandMatcher {
    fn new(command: &str) -> Self {
        Self {
            tokens: tokenize_command(command),
        }
    }
}

#[derive(Clone)]
struct DetectionEvaluation {
    handle: Option<ExternalHandle>,
    method: Option<DetectionMethod>,
    reason: Option<String>,
    variant_label: Option<String>,
    variant_path: Option<String>,
    candidates: Vec<DiagnosticsCandidate>,
}

impl DetectionEvaluation {
    fn new() -> Self {
        Self {
            handle: None,
            method: None,
            reason: None,
            variant_label: None,
            variant_path: None,
            candidates: Vec::new(),
        }
    }

    fn detection_payload(&self, host: &HostContext) -> DetectionInfoPayload {
        DetectionInfoPayload {
            method: self
                .method
                .as_ref()
                .map(|method| method.state_key().to_string()),
            reason: self.reason.clone(),
            matched_pid: self.handle.as_ref().map(|handle| handle.pid),
            updated_at: now_ms(),
            variant_label: self.variant_label.clone(),
            variant_path: self.variant_path.clone(),
            host_mode: Some(host.mode_key().to_string()),
            host_binary_path: Some(host.binary_path.to_string_lossy().to_string()),
        }
    }
}

#[derive(Clone)]
enum DetectionMethod {
    RuntimeOwned,
    CanonicalPath,
    CommandTokens,
    RegexHint,
    PortProbe,
    Unknown,
}

impl DetectionMethod {
    fn label(&self) -> &str {
        match self {
            DetectionMethod::RuntimeOwned => "runtime",
            DetectionMethod::CanonicalPath => "canonical-path",
            DetectionMethod::CommandTokens => "command tokens",
            DetectionMethod::RegexHint => "regex hint",
            DetectionMethod::PortProbe => "port probe",
            DetectionMethod::Unknown => "unknown",
        }
    }

    fn state_key(&self) -> &str {
        match self {
            DetectionMethod::RuntimeOwned => "runtimeOwned",
            DetectionMethod::CanonicalPath => "canonicalPath",
            DetectionMethod::CommandTokens => "commandTokens",
            DetectionMethod::RegexHint => "regexHint",
            DetectionMethod::PortProbe => "portProbe",
            DetectionMethod::Unknown => "unknown",
        }
    }
}

#[derive(Clone)]
struct ExternalHandle {
    id: String,
    canonical_path: PathBuf,
    cwd: PathBuf,
    command: String,
    pid: u32,
}

#[derive(Clone)]
struct PathVariant {
    path: PathBuf,
    label: String,
}

impl PathVariant {
    fn new(path: PathBuf, label: impl Into<String>) -> Self {
        Self {
            path,
            label: label.into(),
        }
    }
}

fn build_runtime_descriptors(
    stored: Vec<StoredRuntime>,
    host: &HostContext,
) -> HashMap<String, RuntimeDescriptor> {
    stored
        .into_iter()
        .map(|runtime| {
            let canonical_path = runtime
                .canonical_path
                .as_ref()
                .map(PathBuf::from)
                .or_else(|| canonicalize_runtime_path(&runtime.path).ok())
                .unwrap_or_else(|| PathBuf::from(&runtime.path));
            let regex_patterns = runtime
                .detection_patterns
                .iter()
                .filter_map(|pattern| Regex::new(pattern).ok())
                .collect::<Vec<_>>();
            let path_variants = build_path_variants(&canonical_path, host);
            let descriptor = RuntimeDescriptor {
                canonical_path,
                regex_patterns,
                dev_port: runtime.dev_port,
                matcher: CommandMatcher::new(&runtime.command),
                path_variants,
                runtime,
            };
            (descriptor.runtime.id.clone(), descriptor)
        })
        .collect()
}

fn build_path_variants(root: &PathBuf, host: &HostContext) -> Vec<PathVariant> {
    let mut variants = Vec::new();
    variants.push(PathVariant::new(root.clone(), "Project root"));

    let target_base = root.join("src-tauri").join("target");
    for (profile, label) in [("debug", "Dev target"), ("release", "Release target")] {
        let profile_path = target_base.join(profile);
        variants.push(PathVariant::new(profile_path.clone(), label));
        let bundle = profile_path
            .join(host.bundle_name())
            .join("Contents")
            .join("MacOS");
        variants.push(PathVariant::new(
            bundle,
            format!("{} app bundle", capitalize(profile)),
        ));
    }

    if host.mode == HostMode::Packaged {
        if let Some(bundle_root) = host.bundle_root() {
            variants.push(PathVariant::new(bundle_root, "Installed app bundle"));
        }
        if let Some(resources) = host.resources_dir() {
            variants.push(PathVariant::new(
                resources.join("app"),
                "Installed resources/app",
            ));
        }
        if let Some(binary_dir) = host.binary_dir() {
            variants.push(PathVariant::new(binary_dir, "Installed binary dir"));
        }
    }

    variants
}

fn capitalize(input: &str) -> String {
    let mut chars = input.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
        None => String::new(),
    }
}

fn evaluate_runtime(
    descriptor: &RuntimeDescriptor,
    processes: &[ProcessEntry],
    host: &HostContext,
) -> DetectionEvaluation {
    let mut evaluation = DetectionEvaluation::new();

    let path_result = match_by_path(descriptor, processes);
    evaluation.candidates.extend(path_result.diagnostics);
    if let Some((handle, _candidate, variant)) = path_result.hit {
        evaluation.method = Some(DetectionMethod::CanonicalPath);
        evaluation.handle = Some(handle);
        evaluation.reason = Some(format!("Matched {}", variant.label));
        evaluation.variant_label = Some(variant.label.clone());
        evaluation.variant_path = Some(variant.path.to_string_lossy().to_string());
        return evaluation;
    }

    if let Some(token_result) = match_by_tokens(descriptor, processes) {
        if token_result.matched {
            evaluation.method = Some(DetectionMethod::CommandTokens);
            evaluation.handle = token_result.handle;
            evaluation.reason = Some("Command tokens matched".into());
            evaluation.candidates.push(token_result.candidate);
            return evaluation;
        } else {
            evaluation.candidates.push(token_result.candidate);
        }
    }

    if let Some((handle, candidate, pattern)) = match_by_regex(descriptor, processes) {
        evaluation.method = Some(DetectionMethod::RegexHint);
        evaluation.handle = Some(handle);
        evaluation.reason = Some(format!("Regex hint matched: {}", pattern));
        evaluation.candidates.push(candidate);
        return evaluation;
    }

    if let Some((handle, candidate)) = match_by_port_probe(descriptor, processes) {
        evaluation.method = Some(DetectionMethod::PortProbe);
        evaluation.handle = Some(handle);
        evaluation.reason = Some("Port probe matched".into());
        evaluation.candidates.push(candidate);
        return evaluation;
    }

    evaluation.method = Some(DetectionMethod::Unknown);
    evaluation.reason = Some(format!(
        "No matching process detected (host mode: {})",
        host.mode_key()
    ));
    evaluation
}

struct PathMatchResult {
    hit: Option<(ExternalHandle, DiagnosticsCandidate, PathVariant)>,
    diagnostics: Vec<DiagnosticsCandidate>,
}

fn match_by_path(descriptor: &RuntimeDescriptor, processes: &[ProcessEntry]) -> PathMatchResult {
    let mut diagnostics = Vec::new();
    for variant in &descriptor.path_variants {
        let target_path = normalize_path(&variant.path);
        let mut matched: Option<(ExternalHandle, DiagnosticsCandidate, PathVariant)> = None;
        for entry in processes {
            if entry_matches_variant(entry, &target_path) {
                let cwd = entry
                    .cwd
                    .clone()
                    .unwrap_or_else(|| descriptor.canonical_path.clone());
                let handle = ExternalHandle {
                    id: descriptor.runtime.id.clone(),
                    canonical_path: descriptor.canonical_path.clone(),
                    cwd: cwd.clone(),
                    command: descriptor.runtime.command.clone(),
                    pid: entry.pid,
                };
                let candidate = DiagnosticsCandidate {
                    pid: Some(entry.pid),
                    strategy: "pathVariant".into(),
                    score: Some(1.0),
                    command: entry.command_display(),
                    cwd: entry.cwd_string(),
                    canonical_cwd: entry
                        .canonical_cwd
                        .as_ref()
                        .map(|path| path.to_string_lossy().to_string()),
                    pwd_env: entry
                        .pwd_env
                        .as_ref()
                        .map(|path| path.to_string_lossy().to_string()),
                    exe: entry
                        .exe
                        .as_ref()
                        .map(|path| path.to_string_lossy().to_string()),
                    matched: true,
                    reason: Some(format!("Matched {}", variant.label)),
                    variant: Some(variant.label.clone()),
                };
                matched = Some((handle, candidate.clone(), variant.clone()));
                diagnostics.push(candidate);
                break;
            }
        }
        if let Some(result) = matched {
            return PathMatchResult {
                hit: Some(result),
                diagnostics,
            };
        } else {
            diagnostics.push(DiagnosticsCandidate {
                pid: None,
                strategy: "pathVariant".into(),
                score: None,
                command: None,
                cwd: Some(target_path.to_string_lossy().to_string()),
                canonical_cwd: None,
                pwd_env: None,
                exe: None,
                matched: false,
                reason: Some("No process matched this path".into()),
                variant: Some(variant.label.clone()),
            });
        }
    }
    PathMatchResult {
        hit: None,
        diagnostics,
    }
}

fn entry_matches_variant(entry: &ProcessEntry, variant: &Path) -> bool {
    let mut candidates = Vec::new();
    if let Some(path) = entry.canonical_cwd.as_ref() {
        candidates.push(path);
    }
    if let Some(path) = entry.cwd.as_ref() {
        candidates.push(path);
    }
    if let Some(path) = entry.pwd_env.as_ref() {
        candidates.push(path);
    }
    if let Some(path) = entry.exe.as_ref() {
        candidates.push(path);
    }

    candidates.into_iter().any(|path| path.starts_with(variant))
}

fn normalize_path(path: &PathBuf) -> PathBuf {
    path.canonicalize().unwrap_or_else(|_| path.clone())
}

struct TokenMatchResult {
    matched: bool,
    handle: Option<ExternalHandle>,
    candidate: DiagnosticsCandidate,
}

fn match_by_tokens(
    descriptor: &RuntimeDescriptor,
    processes: &[ProcessEntry],
) -> Option<TokenMatchResult> {
    if descriptor.matcher.tokens.is_empty() {
        return None;
    }
    let mut best: Option<TokenMatchResult> = None;
    for entry in processes {
        let blob = match entry.command_blob_lower() {
            Some(value) => value,
            None => continue,
        };
        let score = token_score(&descriptor.matcher.tokens, &blob);
        let candidate = DiagnosticsCandidate {
            pid: Some(entry.pid),
            strategy: "commandTokens".into(),
            score: Some(score),
            command: entry.command_display(),
            cwd: entry.cwd_string(),
            canonical_cwd: entry
                .canonical_cwd
                .as_ref()
                .map(|path| path.to_string_lossy().to_string()),
            pwd_env: entry
                .pwd_env
                .as_ref()
                .map(|path| path.to_string_lossy().to_string()),
            exe: entry
                .exe
                .as_ref()
                .map(|path| path.to_string_lossy().to_string()),
            matched: score >= TOKEN_MATCH_THRESHOLD,
            reason: None,
            variant: None,
        };

        let result = TokenMatchResult {
            matched: score >= TOKEN_MATCH_THRESHOLD,
            handle: if score >= TOKEN_MATCH_THRESHOLD {
                Some(ExternalHandle {
                    id: descriptor.runtime.id.clone(),
                    canonical_path: descriptor.canonical_path.clone(),
                    cwd: entry
                        .cwd
                        .clone()
                        .unwrap_or_else(|| descriptor.canonical_path.clone()),
                    command: descriptor.runtime.command.clone(),
                    pid: entry.pid,
                })
            } else {
                None
            },
            candidate,
        };

        match &best {
            Some(prev) if prev.candidate.score.unwrap_or(0.0) >= score => {}
            _ => best = Some(result),
        }
    }
    best
}

fn match_by_regex(
    descriptor: &RuntimeDescriptor,
    processes: &[ProcessEntry],
) -> Option<(ExternalHandle, DiagnosticsCandidate, String)> {
    if descriptor.regex_patterns.is_empty() {
        return None;
    }

    for entry in processes {
        let command_blob = entry.command_display().unwrap_or_default();
        let exe_blob = entry
            .exe
            .as_ref()
            .map(|path| path.to_string_lossy().to_string())
            .unwrap_or_default();
        for pattern in &descriptor.regex_patterns {
            let matches = pattern.is_match(&command_blob) || pattern.is_match(&exe_blob);
            if matches {
                let handle = ExternalHandle {
                    id: descriptor.runtime.id.clone(),
                    canonical_path: descriptor.canonical_path.clone(),
                    cwd: entry
                        .cwd
                        .clone()
                        .unwrap_or_else(|| descriptor.canonical_path.clone()),
                    command: descriptor.runtime.command.clone(),
                    pid: entry.pid,
                };
                let candidate = DiagnosticsCandidate {
                    pid: Some(entry.pid),
                    strategy: "regexHint".into(),
                    score: Some(1.0),
                    command: entry.command_display(),
                    cwd: entry.cwd_string(),
                    canonical_cwd: entry
                        .canonical_cwd
                        .as_ref()
                        .map(|path| path.to_string_lossy().to_string()),
                    pwd_env: entry
                        .pwd_env
                        .as_ref()
                        .map(|path| path.to_string_lossy().to_string()),
                    exe: entry
                        .exe
                        .as_ref()
                        .map(|path| path.to_string_lossy().to_string()),
                    matched: true,
                    reason: Some(format!("Matched regex {}", pattern.as_str())),
                    variant: None,
                };
                return Some((handle, candidate, pattern.as_str().to_string()));
            }
        }
    }
    None
}

fn match_by_port_probe(
    descriptor: &RuntimeDescriptor,
    processes: &[ProcessEntry],
) -> Option<(ExternalHandle, DiagnosticsCandidate)> {
    let port = descriptor.dev_port?;
    let pids = probe_port(port).ok()?;
    for pid in pids {
        if let Some(entry) = processes.iter().find(|process| process.pid == pid) {
            let handle = ExternalHandle {
                id: descriptor.runtime.id.clone(),
                canonical_path: descriptor.canonical_path.clone(),
                cwd: entry
                    .cwd
                    .clone()
                    .unwrap_or_else(|| descriptor.canonical_path.clone()),
                command: descriptor.runtime.command.clone(),
                pid,
            };
            let candidate = DiagnosticsCandidate {
                pid: Some(pid),
                strategy: "portProbe".into(),
                score: Some(1.0),
                command: entry.command_display(),
                cwd: entry.cwd_string(),
                canonical_cwd: entry
                    .canonical_cwd
                    .as_ref()
                    .map(|path| path.to_string_lossy().to_string()),
                pwd_env: entry
                    .pwd_env
                    .as_ref()
                    .map(|path| path.to_string_lossy().to_string()),
                exe: entry
                    .exe
                    .as_ref()
                    .map(|path| path.to_string_lossy().to_string()),
                matched: true,
                reason: Some(format!("Matched port {}", port)),
                variant: None,
            };
            return Some((handle, candidate));
        }
    }
    None
}

fn probe_port(port: u16) -> Result<Vec<u32>, String> {
    let output = Command::new("lsof")
        .args([
            "-n",
            "-P",
            &format!("-iTCP:{}", port),
            "-sTCP:LISTEN",
            "-Fp",
        ])
        .output()
        .map_err(|err| format!("Failed to run lsof: {err}"))?;
    if !output.status.success() {
        return Err("lsof exited with error".into());
    }
    let mut pids = Vec::new();
    for line in String::from_utf8_lossy(&output.stdout).lines() {
        if let Some(pid) = line.strip_prefix('p') {
            if let Ok(value) = pid.parse::<u32>() {
                pids.push(value);
            }
        }
    }
    Ok(pids)
}

fn filter_codex_processes(
    runtime_path: &Path,
    processes: &[ProcessEntry],
    skip_pid: Option<u32>,
) -> Vec<ProcessSummary> {
    processes
        .iter()
        .filter_map(|entry| {
            if Some(entry.pid) == skip_pid {
                return None;
            }
            let canonical = entry.canonical_or_cwd()?;
            if !canonical.starts_with(runtime_path) {
                return None;
            }
            if !process_contains_codex(entry) {
                return None;
            }
            Some(ProcessSummary::codex(
                entry.name.clone(),
                entry.pid,
                entry.cwd_string(),
                entry.command_display(),
            ))
        })
        .collect()
}

fn process_contains_codex(entry: &ProcessEntry) -> bool {
    let needle = "codex";
    entry
        .command_blob_lower()
        .map(|value| value.contains(needle))
        .unwrap_or(false)
        || entry
            .cwd_string_lower()
            .map(|value| value.contains(needle))
            .unwrap_or(false)
}

fn canonicalize_runtime_path(path: &str) -> std::io::Result<PathBuf> {
    PathBuf::from(path).canonicalize()
}

fn detection_payload_runtime_owned(pid: Option<u32>, host: &HostContext) -> DetectionInfoPayload {
    DetectionInfoPayload {
        method: Some(DetectionMethod::RuntimeOwned.state_key().to_string()),
        reason: Some("Managed by Omne".into()),
        matched_pid: pid,
        updated_at: now_ms(),
        variant_label: None,
        variant_path: None,
        host_mode: Some(host.mode_key().to_string()),
        host_binary_path: Some(host.binary_path.to_string_lossy().to_string()),
    }
}

fn token_score(tokens: &[String], blob: &str) -> f32 {
    if tokens.is_empty() {
        return 0.0;
    }
    let matched = tokens.iter().filter(|token| blob.contains(*token)).count();
    matched as f32 / tokens.len() as f32
}

fn tokenize_command(command: &str) -> Vec<String> {
    command
        .split_whitespace()
        .filter_map(|token| {
            let normalized = token.trim_matches(|c: char| !c.is_alphanumeric());
            if normalized.is_empty() {
                None
            } else {
                Some(normalized.to_lowercase())
            }
        })
        .collect()
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or_default()
}

fn diagnostics_enabled() -> bool {
    match std::env::var(DIAGNOSTICS_ENV) {
        Ok(value) => matches!(value.as_str(), "1" | "true" | "TRUE"),
        Err(_) => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::ProcessSource;
    use std::path::PathBuf;

    fn fake_entry(pid: u32, cwd: &str, command: &[&str], name: &str) -> ProcessEntry {
        ProcessEntry {
            pid,
            cwd: Some(PathBuf::from(cwd)),
            canonical_cwd: Some(PathBuf::from(cwd)),
            pwd_env: None,
            command: command.iter().map(|part| part.to_string()).collect(),
            name: name.to_string(),
            exe: None,
        }
    }

    #[test]
    fn filters_codex_processes_within_runtime_path() {
        let runtime_path = PathBuf::from("/Projects/demo");
        let entries = vec![
            fake_entry(
                100,
                "/Projects/demo/.codex",
                &["node", "codex-helper"],
                "node",
            ),
            fake_entry(
                200,
                "/Projects/demo/services",
                &["python", "CodexDaemon"],
                "python",
            ),
            fake_entry(
                300,
                "/Projects/demo/services",
                &["python", "worker"],
                "python",
            ),
            fake_entry(400, "/Projects/other", &["node", "codex-other"], "node"),
        ];

        let summaries = filter_codex_processes(&runtime_path, &entries, Some(100));
        assert_eq!(summaries.len(), 1);
        let summary = &summaries[0];
        assert_eq!(summary.pid, Some(200));
        assert_eq!(summary.command.as_deref(), Some("python CodexDaemon"));
        assert_eq!(summary.cwd.as_deref(), Some("/Projects/demo/services"));
        assert!(matches!(summary.source, ProcessSource::Codex));
    }

    #[test]
    fn token_score_matches_ratio() {
        let tokens = vec!["npm".into(), "run".into(), "dev".into()];
        let value = token_score(&tokens, "npm run tauri dev");
        assert!((value - 1.0).abs() < f32::EPSILON);
        let partial = token_score(&tokens, "npm test");
        assert!(partial < 1.0);
    }

    #[test]
    fn builds_dev_variants_for_runtime_path() {
        let host = HostContext {
            mode: HostMode::Dev,
            binary_path: PathBuf::from("/Users/alex/Code/omne/src-tauri/target/debug/omne"),
            product_name: "Omne".into(),
        };
        let root = PathBuf::from("/Users/alex/Code/omne");
        let variants = build_path_variants(&root, &host);
        assert!(variants
            .iter()
            .any(|variant| variant.path.ends_with("src-tauri/target/debug")));
    }

    #[test]
    fn builds_packaged_variants_when_host_is_packaged() {
        let host = HostContext {
            mode: HostMode::Packaged,
            binary_path: PathBuf::from("/Applications/Omne.app/Contents/MacOS/Omne"),
            product_name: "Omne".into(),
        };
        let root = PathBuf::from("/Users/alex/Code/omne");
        let variants = build_path_variants(&root, &host);
        assert!(variants.iter().any(|variant| variant
            .path
            .to_string_lossy()
            .contains("Applications/Omne.app")));
    }
}
