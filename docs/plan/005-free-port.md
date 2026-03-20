# Plan 005 - Free dev port (and switch ports)

## Why
- `npm run tauri dev` keeps failing with `Port 1420 is already in use`. Killing the stray `node` process frees it temporarily, but every attempt spawns another fast-failing dev server.
- To avoid fighting the system service that reclaims port 1420, use a new dev port and wire both Tauri and Vite to respect it.

## Steps
1. Update `vite.config.ts` to read `TAURI_DEV_SERVER_PORT` and `TAURI_DEV_HMR_PORT` so we can override the default port.
2. Change `src-tauri/tauri.conf.json` `build.devUrl` to a free port (e.g. 1430) to keep the desktop shell in sync.
3. Before running dev, verify the chosen port is free via `lsof -i tcp:<port>`; if a stray `node` process appears, kill it.
4. Re-run `npm run tauri dev` (after sourcing cargo env) to confirm the desktop window launches without port conflicts. If the port is still used, pick another (e.g. 1540) and repeat steps 1–3.
