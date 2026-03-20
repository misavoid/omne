# Plan 003 - Install Rust toolchain

## Why
- Tauri requires the Rust toolchain (`cargo`, `rustc`) but `npm run tauri dev` failed because `cargo` is missing.
- Installing via rustup ensures future builds/dev server launches succeed.

## Steps
1. Run the official rustup installer (`curl https://sh.rustup.rs -sSf | sh -s -- -y`) with escalated permissions.
2. Source the cargo env script or add `$HOME/.cargo/bin` to PATH for the current session.
3. Verify `cargo --version`.
