# Plan 005 - Free dev port (and switch ports)

## Why
- `npm run tauri dev` kept failing with `Port 1420 is already in use`. Killing the stray `node` process freed it temporarily, but every attempt spawned another fast-failing dev server.
- To avoid fighting the macOS system service that reclaims port 1420, we now force both Tauri and Vite to use a new dev port so the desktop shell and frontend stay in sync.

## Decisions & Implementation
- Added `TAURI_DEV_SERVER_PORT`/`TAURI_DEV_HMR_PORT` handling in `vite.config.ts`, defaulting to port `1430`/`1431`. This keeps the config flexible if we need to override ports later.
- Updated `src-tauri/tauri.conf.json` `build.devUrl` to `http://localhost:1430` so the Rust shell preloads the matching port.
- Documented the `lsof -i tcp:<port>` sanity check in our runbook so we can quickly spot lingering listeners before launching dev.
- Prefer `bun run dev` (per existing scripts) because Bun starts Vite faster and mirrors `beforeDevCommand`. Cargo env does not need manual sourcing anymore since Bun handles the JS side only.

## What Failed
- Repeatedly killing the orphaned `node`/`vite` process on port 1420 only resolved the issue for a single run because launchd immediately respawned it. Relying on `kill -9` is brittle on macOS and creates a race condition with Tauri relaunches.

## Outcome
- `bun run tauri dev` now binds to 1430, the window launches reliably, and `lsof -i tcp:1430` stays clean when the process exits normally.
- If the new port is taken in the future, set `TAURI_DEV_SERVER_PORT`/`TAURI_DEV_HMR_PORT` before running dev and keep `tauri.conf.json` in sync with that choice.

## Follow-ups / Caveats
- Consider exposing the port choice in `.env` once we add config management, but keep 1430 baked in until that work is planned.
- Always record future port changes in `docs/plan` before editing configs so we have a breadcrumb trail for debugging networking issues.
