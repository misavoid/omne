# Repository Guidelines

## Guardrails and Scope
Omne is a Tauri desktop app whose only mission is to manage runtime instances. Uphold the following rules on every change: (1) keep the React + TypeScript UI focussed on runtimes—no AI agents, IDE tooling, or plugin systems; (2) retain the sidebar runtime list with an “Add Project” button and the Logs/URLs/Processes/Git tab set in the main panel; (3) maintain Rust commands `start_project`, `stop_project`, `stream_logs` (event `log`), and `get_status` for process control and stdout/stderr capture; (4) model data with `RuntimeInstance`, including status, logs, urls, processes, and git metadata; (5) deliver the MVP workflow of adding, auto-detecting, starting, stopping, and persisting projects with live log streaming; (6) build in the order UI shell → add project → start process → stream logs → stop process → multiple runtimes → persistence; (7) document every technical decision and troubleshooting note in `docs/plan`, then move the final write-up to `docs/done` when shipped.

## Project Structure & Module Organization
Frontend source lives in `src` (React components, hooks, and runtime UI), static assets in `public`, and build artifacts in `dist`. The Rust backend, commands, and Tauri config live in `src-tauri`. Working notes go in `docs/plan`, while shipped documentation belongs in `docs/done`. Keep runtime persistence or mock data inside `src/lib` (if introduced) rather than ad-hoc folders.

## Build, Test, and Development Commands
- `npm run dev` – launches Vite for rapid UI work.
- `npm run tauri dev` – spawns the full desktop shell (preferred before merging).
- `npm run build` – type-checks with `tsc` and produces a production Vite bundle.
- `npm run tauri build` – creates platform binaries; ensure docs are updated first.
- `npm run preview` – serves the build output for quick smoke checks.

## Coding Style & Naming Conventions
Use TypeScript, ES modules, and function components. Stick to 2-space indentation, camelCase for variables and functions, PascalCase for React components, and kebab-case file names (e.g., `runtime-sidebar.tsx`). Favor React hooks for state, centralize runtime models/types under `src/types`. Format Rust through `cargo fmt` (via Tauri) and keep commands in `src-tauri/src/commands.rs` small and composable.

## Testing Guidelines
Unit and component tests run with Vitest and Testing Library: `npm test`. Mirror file names (e.g., `runtime-panel.test.tsx`) and cover log streaming, runtime transitions, and command invocation boundaries. When backend behavior requires coverage, add Rust tests under `src-tauri/src` and run via `cargo test` (inside the Tauri workspace). Aim for meaningful assertions over raw coverage percentages but block merges if new logic lacks tests.

## Commit & Pull Request Guidelines
Follow conventional, imperative commit subjects (e.g., `Add runtime persistence JSON store`). Each PR description should summarize behavior changes, reference related runtime tickets, list manual verification steps (`npm run tauri dev`, `npm test`), and include screenshots for UI adjustments. Do not merge without updating `docs/plan`/`docs/done` and confirming guardrails remain intact.
