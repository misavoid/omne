mod commands;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context = tauri::generate_context!();
    let host_context = commands::HostContext::detect(context.config());
    let app_state = commands::AppState::new(host_context);

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(app_state)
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
        .run(context)
        .expect("error while running tauri application");
}
