# AGENTS

This document tracks the guardrails that must always be followed while building Omne:

1. **Scope** – Omne is a Tauri-based desktop app (React + TypeScript frontend, Rust backend). Focus exclusively on managing runtime instances (processes, logs, visibility). Do not add AI, IDE behavior, plugin systems, or complex abstractions.
2. **UI Layout** – Sidebar lists runtimes and includes an “Add Project” button. The main panel shows tabs for Logs (default), URLs, Processes, and Git.
3. **Backend Commands** – Implement `start_project`, `stop_project`, `stream_logs` (event name `log`), and `get_status` in Rust. They manage spawning/stopping dev commands, capturing stdout/stderr, and reporting runtime state.
4. **Data Model** – Follow the `RuntimeInstance` type that includes status, logs, urls, processes, and git metadata.
5. **MVP Workflow** – Users can add projects (with command auto-detection), start/stop them, view live logs, switch between runtimes, and have runtimes persisted locally in JSON.
6. **Implementation Order** – Build in the sequence: UI shell → add project → start process → stream logs → stop process → multiple runtimes → persistence. Prioritize minimal working functionality over future-looking features.
7. **Documentation** – Record every technical decision, caveat, experiment (successful or failed), and troubleshooting note in `docs/plan` while designing, then move the finalized write-up into `docs/done` once the work ships. Nothing ships without being documented.

Keep this contract in mind for every change.
