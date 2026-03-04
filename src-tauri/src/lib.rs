mod audit;
mod commands;
mod error;
mod guardian;
mod sandbox;
mod sidecar;
mod vault;

use audit::logger::AuditLogger;
use guardian::monitor::GuardianMonitor;
use sandbox::escalation::IsolationLevel;
use sandbox::manager::SandboxManager;
use sandbox::process::ProcessBackend;
use sidecar::SidecarManager;
use tauri::Manager;
use vault::manager::VaultManager;

#[tauri::command]
async fn greet(name: &str) -> Result<String, String> {
    Ok(format!("Hello, {}! Agent Workbench is running.", name))
}

#[tauri::command]
async fn sidecar_call(
    method: String,
    params: Option<serde_json::Value>,
    sidecar: tauri::State<'_, SidecarManager>,
) -> Result<serde_json::Value, String> {
    sidecar.call(&method, params)
}

#[tauri::command]
async fn sidecar_status(
    sidecar: tauri::State<'_, SidecarManager>,
) -> Result<bool, String> {
    Ok(sidecar.is_running())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            // In dev mode, Tauri runs from src-tauri, so go up one level
            let project_dir = if cfg!(debug_assertions) {
                let cwd = std::env::current_dir().unwrap_or_default();
                if cwd.ends_with("src-tauri") {
                    cwd.parent().unwrap().to_path_buf()
                } else {
                    cwd
                }
            } else {
                app.path()
                    .resource_dir()
                    .unwrap_or_else(|_| std::path::PathBuf::from("."))
            };

            log::info!("Agent Workbench starting, project_dir: {:?}", project_dir);

            // Start sidecar (pass app handle so it can emit events to the frontend)
            let sidecar_manager = SidecarManager::new();
            match sidecar_manager.start(&project_dir, app.handle().clone()) {
                Ok(()) => log::info!("Sidecar started successfully"),
                Err(e) => log::error!("Failed to start sidecar: {}", e),
            }
            app.manage(sidecar_manager);

            // Initialize vault manager (starts locked — user unlocks via password or Touch ID)
            let vault_manager = VaultManager::new();
            app.manage(vault_manager);

            // Initialize audit logger
            match AuditLogger::new() {
                Ok(logger) => {
                    logger.log("app_started", serde_json::json!({}));
                    app.manage(logger);
                }
                Err(e) => log::error!("Failed to initialize audit logger: {}", e),
            }

            // Initialize sandbox manager with process backend
            let sandbox_manager = SandboxManager::new();
            sandbox_manager.register(IsolationLevel::Process, Box::new(ProcessBackend));
            app.manage(sandbox_manager);

            // Initialize guardian monitor
            let guardian_monitor = GuardianMonitor::new();
            app.manage(guardian_monitor);

            let window = app.get_webview_window("main").unwrap();
            log::info!(
                "Agent Workbench started, main window: {:?}",
                window.label()
            );

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            greet,
            sidecar_call,
            sidecar_status,
            commands::vault::vault_status,
            commands::vault::vault_create,
            commands::vault::vault_unlock,
            commands::vault::vault_lock,
            commands::vault::vault_list_secrets,
            commands::vault::vault_store_secret,
            commands::vault::vault_get_secret_value,
            commands::vault::vault_delete_secret,
            commands::biometric::biometric_available,
            commands::biometric::biometric_unlock,
            commands::sandbox::sandbox_status,
            commands::sandbox::guardian_evaluate,
            commands::sandbox::guardian_bind_run,
            commands::sandbox::guardian_unbind_run,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
