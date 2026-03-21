# Plan 009 - Surface Codex helper processes

## Why
- Users want to see Codex helper processes that belong to the linked project inside the Processes tab.
- Today we only track the primary command defined in the runtime; any Codex background workers are invisible, making debugging harder.

## Current Behavior
1. `RuntimeInstance.processes` is just `{ name, status }[]`, populated with a single entry derived from the configured command.
2. `get_status` returns only `id/status/pid` without per-process detail, so the frontend has no data to render additional entries.
3. `ProcessesView` assumes each row can start/stop, meaning we cannot easily show read-only external processes.

## Proposed Changes
1. **Backend process summaries**: extend `RuntimeStatus` to include `processes: Vec<ProcessSummary>` where each summary exposes `{ name, pid, cwd, command, source: "runtime" | "codex", status }`. Populate the primary process from the in-memory handle and append Codex matches detected via `sysinfo`.
2. **Codex detection heuristic**: while scanning `system.processes()`, include entries whose cwd is under the runtime path and whose `exe` or `cmd` string contains "codex" (case-insensitive). Tag them as `source: "codex"` and set `status` to `running`. Reuse existing canonical-path logic from Plan 006 to avoid duplicates.
3. **State + type updates**: update `RuntimeInstance.processes` type to carry `pid?: number`, `source: "runtime" | "codex"`, and `status: "running" | "stopped" | "error"`. When `refreshStatuses` resolves, overwrite `runtime.processes` with the backend payload while keeping UI-only metadata (e.g., expanded rows) elsewhere.
4. **ProcessesView UI**: render two sections: the primary controllable process at top (with Start/Stop buttons) and a "Background processes" list showing Codex entries as read-only rows (no buttons, show PID + command + source pill). Add empty-state text explaining that Omne only lists processes whose cwd matches the runtime path.
5. **Persistence/migration**: when persisting runtimes, store only the command metadata; processes array should remain derived from runtime state so we do not persist dynamic PIDs. Ensure store initialization seeds `processes` with the single controllable entry to maintain existing behavior until status refresh completes.

## Testing / Validation
- Rust: unit test for a helper (e.g., `filter_codex_processes`) that feeds fake process data and asserts only entries under the runtime path with "codex" in the command are returned.
- Vitest: snapshot or DOM test for `ProcessesView` verifying that background rows render without Start/Stop buttons and that empty state text appears when no Codex processes exist.
- Manual: link a project, launch Codex-driven commands whose cwd matches the project, open Omne, and confirm the Processes tab lists them with correct PID/source.

## Risks & Open Questions
- Heuristic may misclassify unrelated processes containing "codex" in their command line; consider adding a config toggle if false positives occur.
- Some Codex processes may run with a different cwd (e.g., /tmp). We may need to match via environment variables or child PID hierarchies later.
- Ensure the broadcast payload size (logs) stays reasonable when adding process lists to `RuntimeStatus` events.

## Implementation Notes (2026-03-21)
- `RuntimeStatus` now ships a `processes: Vec<ProcessSummary>` payload. The backend reuses the canonical path results from Plan 006 and snapshots `sysinfo::Process` structs before filtering. `filter_codex_processes` encapsulates the `"codex"` heuristic, excludes the controllable PID, and is unit-tested to guard regressions.
- The TypeScript store treats backend processes as ephemeral state. `mergeProcessesFromBackend` normalizes runtime vs. codex entries, while persistence routines continue to drop PID data. Local optimistic updates only touch the runtime-sourced entry.
- `ProcessesView` separates the controllable process from read-only Codex helpers, surfaces PID/command/source metadata, and provides an explanatory empty state. A Vitest DOM test covers rendering & button restrictions.
