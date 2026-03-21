# Plan 006 - Canonicalize runtime paths & detect external npm tauri dev

## Why
- Runtimes added via `~/omne` or relative paths are stored verbatim, so the backend cannot match running processes whose cwd resolves to `/Users/.../omne`.
- When Omne fails to match, `get_status` reports "stopped", the Start button stays enabled, `start_project` errors with "already running", and the UI never streams logs from already-running commands.
- We need deterministic path handling plus a UX hint explaining why logs remain empty for processes started outside Omne.

## Current Behavior
1. `addRuntime` saves whatever path string the user typed; no canonicalization or validation beyond non-empty string.
2. `start_project` spawns the command using that raw path. If the command is already running elsewhere, we rely on `get_status`/`sysinfo` to attach, but matching fails whenever the stored path does not exactly equal the process cwd.
3. `RuntimeView`'s Start button only disables when `runtime.status === "running"`, so failing to detect the external process leaves the button clickable even though `start_project` then rejects.
4. `LogsView` only streams output from processes spawned by Omne; externally-started commands never emit logs, leaving the user without context.

## Proposed Changes
1. **New backend helper**: implement a `resolve_path` Tauri command that expands `~`, resolves symlinks, ensures the directory exists, and returns the canonical absolute path (based on `std::fs::canonicalize`). Include unit coverage for invalid paths and symlink handling.
2. **Frontend add-runtime flow**: call `resolve_path` inside `addRuntime` before persisting. If it rejects, show the dialog error and abort. Persist both the canonical path and the user-entered display path (if we want to show it later) but always send canonical path to the backend.
3. **Startup migration**: when `readPersistedRuntimes` loads entries, resolve each path via the new command; if the canonical path differs, overwrite the stored runtime (one-time migration) before setting store state and persisting again.
4. **Improved status detection**: update `get_status` so it compares canonical paths when scanning `sysinfo::System`. When it attaches to an already-running process, emit a `log` event like `[system] Detected running process pid 1234` so the frontend shows contextual history, and immediately flip the runtime + primary process status to `running` (keeping Start disabled).
5. **Logs UX cue**: in `LogsView` (or runtime header), detect `runtime.status === "running" && runtime.logs.length === 0` and show a non-dismissable notice such as "Log streaming only works for processes launched from Omne" to explain empty output.

## Testing / Validation
- Manual: add a runtime with `~/Documents/Code/omne`, start `npm run tauri dev` in a terminal, then open Omne. Confirm status automatically flips to running, Start button stays disabled, a system log entry appears, and the logs panel shows the notice about external processes.
- Rust: unit-test `resolve_path` (valid path, missing path, symlink) and a helper inside `status.rs` to ensure canonical comparison succeeds for equivalent paths.

## Risks & Open Questions
- Canonicalization may fail for network shares or when the path is inaccessible; plan to bubble the exact error message to the Add Project dialog.
- Should we persist both canonical and display paths? For now we can overwrite with canonical path globally; revisit if users complain about seeing expanded `~/`.
- External processes still will not stream stdout/stderr; long term we may need a pseudo-tail using `sysinfo`/OS APIs, but this plan documents the limitation.

## Implementation Notes
- Implemented a `resolve_path` Tauri command that expands `~`, validates directories, resolves symlinks, and returns the canonical absolute path. Unit tests cover valid, invalid, and symlink scenarios.
- `addRuntime` now calls `resolve_path` (and bubbles its exact error), ensuring we only persist canonical paths; the startup migration also reuses this command to rewrite any previously stored entries and rewrites the `runtimes.json` file when paths change.
- `get_status` canonicalizes stored paths up front, matches running processes by canonical cwd, hoists detected externals into `RuntimeHandle`s, and emits a `[system] Detected running process pid ...` log event so the UI refresh loop toggles the Start button off immediately.
- `get_status` also falls back to each process' `PWD` environment variable whenever the OS refuses to expose the cwd (macOS often strips it), so we can still match npm/bun dev servers that were launched outside Omne—even after projects change their dev ports in `tauri.conf.json`.
- Added multi-step detection heuristics (canonical path, token scoring, regex hints, and optional port probes) plus the opt-in `diagnose_processes` command so we can inspect candidate processes and surface detection metadata directly in the UI.
- Runtime detection now understands host build context (dev vs packaged) and compares runtime processes against generated path variants (project root, `src-tauri/target/<profile>`, and installed `.app` bundles), exposing the matched variant + host binary path in the Processes diagnostics panel.
- Runtime logs now surface a notice whenever a runtime is running with zero log lines, clarifying that Omne only streams logs for processes it launched.
- tightened runtime detection by collecting full process snapshots (cwd + cmd) with relaxed token matching, falling back to raw paths when canonicalization fails, and surfacing Codex helpers/background processes in the process list; also fixed the frontend invoke shape so `start_project`/`stop_project` accept direct `{ id, path, command }` payloads.
