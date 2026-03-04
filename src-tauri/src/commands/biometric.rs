use crate::audit::logger::AuditLogger;
use crate::vault::biometric;
use crate::vault::manager::VaultManager;

#[tauri::command]
pub async fn biometric_available() -> Result<bool, String> {
    Ok(biometric::is_available())
}

#[tauri::command]
pub async fn biometric_unlock(
    vault: tauri::State<'_, VaultManager>,
    audit: tauri::State<'_, AuditLogger>,
) -> Result<bool, String> {
    // Step 1: Touch ID prompt via LAContext
    let authenticated = biometric::authenticate().map_err(|e| e.to_string())?;
    if !authenticated {
        return Ok(false);
    }

    // Step 2: Read cached master key from keychain (no prompt — no biometric ACL)
    let unlocked = vault.try_auto_unlock().map_err(|e| e.to_string())?;

    if unlocked {
        audit.log(
            "vault_unlocked",
            serde_json::json!({ "method": "biometric" }),
        );
    }

    Ok(unlocked)
}
