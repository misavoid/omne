# Plan 002 - Launch desktop app

## Why
- Running `npm run dev` only serves the Vite frontend. The user wants a packaged desktop window via Tauri (`npm run tauri dev`).
- Need to ensure dev server uses an allowed port within sandbox or request escalated permissions.

## Steps
1. Run `npm run tauri dev` from the project root (may require escalated permissions due to Tauri's port binding and native dependencies).
2. Confirm the Tauri app boots successfully or capture/log any issues so we can resolve them.

## Outcome
- Attempted `npm run tauri dev` with escalated permissions.
- Command failed immediately because `cargo` is not installed in this environment (`failed to run 'cargo metadata'... No such file or directory`).
- The desktop app cannot run until Rust toolchain (cargo) is available.
