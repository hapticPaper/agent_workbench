use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::AppError;
use crate::vault::manager::VaultManager;
use crate::vault::schema::SecretScope;
use crate::vault::scoping;

/// What secrets a run needs — declared before execution.
#[allow(dead_code)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SecretManifest {
    pub entries: Vec<ManifestEntry>,
}

#[allow(dead_code)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ManifestEntry {
    /// The secret ID to inject.
    pub secret_id: Uuid,
    /// The environment variable name to inject as.
    pub env_var: String,
}

/// Result of evaluating a secret manifest against the vault.
#[allow(dead_code)]
#[derive(Debug, Serialize, Deserialize)]
pub struct InjectionResult {
    pub approved: Vec<String>,
    pub denied: Vec<InjectionDenial>,
    pub env_vars: HashMap<String, String>,
}

#[allow(dead_code)]
#[derive(Debug, Serialize, Deserialize)]
pub struct InjectionDenial {
    pub secret_id: String,
    pub env_var: String,
    pub reason: String,
}

/// Evaluate a secret manifest and produce env vars for approved secrets.
#[allow(dead_code)]
pub fn resolve_manifest(
    vault: &VaultManager,
    manifest: &SecretManifest,
    scope: &SecretScope,
) -> Result<InjectionResult, AppError> {
    let secrets = vault.list_secrets()?;
    let mut result = InjectionResult {
        approved: vec![],
        denied: vec![],
        env_vars: HashMap::new(),
    };

    for entry in &manifest.entries {
        // Find the secret
        let secret = match secrets.iter().find(|s| s.id == entry.secret_id) {
            Some(s) => s,
            None => {
                result.denied.push(InjectionDenial {
                    secret_id: entry.secret_id.to_string(),
                    env_var: entry.env_var.clone(),
                    reason: "Secret not found".into(),
                });
                continue;
            }
        };

        // Check scope access
        // Build a minimal EncryptedEntry for scoping check (we only need metadata)
        let accessible = scoping::is_accessible_by_scope(&secret.scope, scope);
        if !accessible {
            result.denied.push(InjectionDenial {
                secret_id: entry.secret_id.to_string(),
                env_var: entry.env_var.clone(),
                reason: format!(
                    "Secret '{}' not accessible from scope {:?}",
                    secret.name, scope
                ),
            });
            continue;
        }

        // Decrypt and inject
        let value_bytes = vault.get_secret_value(entry.secret_id)?;
        let value = String::from_utf8(value_bytes).map_err(|_| {
            AppError::Vault(format!(
                "Secret '{}' contains non-UTF8 data",
                secret.name
            ))
        })?;

        result.env_vars.insert(entry.env_var.clone(), value);
        result.approved.push(entry.env_var.clone());
    }

    Ok(result)
}
