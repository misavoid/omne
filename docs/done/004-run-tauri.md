# Plan 004 - Run Omne desktop app

## Why
- With Rust/cargo installed, we can now actually launch the Tauri dev app to satisfy the request.

## Steps
1. Source cargo env to ensure `cargo` is on PATH.
2. Run `npm run tauri dev` from project root.
3. Report whether the native window launched or any errors occurred.

## Outcome
- Command failed because Vite/Tauri dev server couldn't bind to port 1420 (`Port 1420 is already in use`). Need to free the port or change `devUrl` in `tauri.conf.json` before retrying.
