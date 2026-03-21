mod commands;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(commands::AppState::default())
        .invoke_handler(tauri::generate_handler![
            commands::start::start_project,
            commands::stop::stop_project,
            commands::logs::stream_logs,
            commands::status::get_status,
            commands::status::diagnose_processes,
            commands::git::git_state,
            commands::persistence::load_runtimes,
            commands::persistence::save_runtimes,
            commands::autodetect::detect_default_command,
            commands::files::list_files,
            commands::files::read_file,
            commands::paths::resolve_path,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
