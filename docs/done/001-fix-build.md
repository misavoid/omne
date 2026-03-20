# Plan 001 - Fix build + persistence

## Why
- `npm run build` currently fails because `@tauri-apps/plugin-opener` exports `openUrl` instead of `open`, and `@tauri-apps/api` does not ship the legacy `fs` module we tried to import.
- We also need a reliable way to persist runtimes via a JSON file without frontend filesystem access errors.

## Steps
1. Update URL-opening code (GitView + UrlsView) to use the `openUrl`/`openPath` helpers provided by `@tauri-apps/plugin-opener`.
2. Move persistence to the Rust side: create commands to load/save `runtimes.json` under the app config dir and wire frontend store calls to those commands.
3. Re-run `npm run build` locally (with sandbox permissions fixed) to verify the scaffold builds cleanly.
