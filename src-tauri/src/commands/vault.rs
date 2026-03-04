use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::audit::logger::AuditLogger;
use crate::vault::manager::VaultManager;
use crate::vault::schema::{SecretInfo, SecretScope};

#[derive(Serialize)]
pub struct VaultStatus {
    pub exists: bool,
    pub unlocked: bool,
    pub biometric_available: bool,
}

#[tauri::command]
pub async fn vault_status(
    vault: tauri::State<'_, VaultManager>,
) -> Result<VaultStatus, String> {
    Ok(VaultStatus {
        exists: vault.vault_exists().map_err(|e| e.to_string())?,
        unlocked: vault.is_unlocked(),
        biometric_available: crate::vault::biometric::is_available(),
    })
}

#[tauri::command]
pub async fn vault_create(
    password: String,
    vault: tauri::State<'_, VaultManager>,
    audit: tauri::State<'_, AuditLogger>,
) -> Result<(), String> {
    vault.create(&password).map_err(|e| e.to_string())?;
    audit.log("vault_created", serde_json::json!({}));
    Ok(())
}

#[tauri::command]
pub async fn vault_unlock(
    password: String,
    vault: tauri::State<'_, VaultManager>,
    audit: tauri::State<'_, AuditLogger>,
) -> Result<(), String> {
    vault.unlock(&password).map_err(|e| e.to_string())?;
    audit.log("vault_unlocked", serde_json::json!({ "method": "password" }));
    Ok(())
}

#[tauri::command]
pub async fn vault_lock(
    vault: tauri::State<'_, VaultManager>,
    audit: tauri::State<'_, AuditLogger>,
) -> Result<(), String> {
    vault.lock().map_err(|e| e.to_string())?;
    audit.log("vault_locked", serde_json::json!({}));
    Ok(())
}

#[tauri::command]
pub async fn vault_list_secrets(
    vault: tauri::State<'_, VaultManager>,
) -> Result<Vec<SecretInfo>, String> {
    vault.list_secrets().map_err(|e| e.to_string())
}

#[derive(Deserialize)]
pub struct StoreSecretRequest {
    pub name: String,
    pub value: String,
    pub workspace_id: String,
    pub project_id: Option<String>,
}

#[tauri::command]
pub async fn vault_store_secret(
    request: StoreSecretRequest,
    vault: tauri::State<'_, VaultManager>,
    audit: tauri::State<'_, AuditLogger>,
) -> Result<String, String> {
    let scope = SecretScope {
        workspace_id: request.workspace_id,
        project_id: request.project_id,
    };

    let id = vault
        .store_secret(request.name.clone(), request.value.as_bytes(), scope)
        .map_err(|e| e.to_string())?;

    audit.log(
        "secret_stored",
        serde_json::json!({ "id": id.to_string(), "name": request.name }),
    );

    Ok(id.to_string())
}

#[tauri::command]
pub async fn vault_get_secret_value(
    id: String,
    vault: tauri::State<'_, VaultManager>,
    audit: tauri::State<'_, AuditLogger>,
) -> Result<String, String> {
    let uuid = Uuid::parse_str(&id).map_err(|e| format!("Invalid UUID: {}", e))?;
    let bytes = vault.get_secret_value(uuid).map_err(|e| e.to_string())?;
    let value = String::from_utf8(bytes).map_err(|e| format!("Secret is not valid UTF-8: {}", e))?;
    audit.log(
        "secret_accessed",
        serde_json::json!({ "id": id }),
    );
    Ok(value)
}

#[tauri::command]
pub async fn vault_delete_secret(
    id: String,
    vault: tauri::State<'_, VaultManager>,
    audit: tauri::State<'_, AuditLogger>,
) -> Result<(), String> {
    let uuid = Uuid::parse_str(&id).map_err(|e| format!("Invalid UUID: {}", e))?;
    vault.delete_secret(uuid).map_err(|e| e.to_string())?;
    audit.log("secret_deleted", serde_json::json!({ "id": id }));
    Ok(())
}
