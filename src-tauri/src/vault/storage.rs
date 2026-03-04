use std::fs;
use std::path::{Path, PathBuf};

use crate::error::AppError;
use crate::vault::schema::VaultFile;

const VAULT_DIR: &str = ".agent-workbench";
const VAULT_FILENAME: &str = "vault.dat";

/// Resolve the vault file path: `~/.agent-workbench/vault.dat`.
pub fn vault_path() -> Result<PathBuf, AppError> {
    let home = dirs::home_dir().ok_or_else(|| AppError::Vault("Cannot determine home directory".into()))?;
    Ok(home.join(VAULT_DIR).join(VAULT_FILENAME))
}

/// Check if a vault file already exists on disk.
pub fn vault_exists() -> Result<bool, AppError> {
    Ok(vault_path()?.exists())
}

/// Write a `VaultFile` to disk as CBOR.
pub fn save_vault(vault: &VaultFile) -> Result<(), AppError> {
    let path = vault_path()?;

    // Ensure parent directory exists
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| AppError::Vault(format!("Failed to create vault directory: {}", e)))?;
    }

    // Write to a temp file and rename for atomic writes
    let tmp_path = path.with_extension("tmp");
    let file = fs::File::create(&tmp_path)
        .map_err(|e| AppError::Vault(format!("Failed to create vault file: {}", e)))?;

    ciborium::into_writer(vault, file)
        .map_err(|e| AppError::Vault(format!("Failed to serialize vault: {}", e)))?;

    fs::rename(&tmp_path, &path)
        .map_err(|e| AppError::Vault(format!("Failed to finalize vault file: {}", e)))?;

    Ok(())
}

/// Load a `VaultFile` from disk.
pub fn load_vault() -> Result<VaultFile, AppError> {
    let path = vault_path()?;
    load_vault_from(&path)
}

/// Load a `VaultFile` from a specific path (useful for testing).
pub fn load_vault_from(path: &Path) -> Result<VaultFile, AppError> {
    let file = fs::File::open(path)
        .map_err(|e| AppError::Vault(format!("Failed to open vault file: {}", e)))?;

    ciborium::from_reader(file)
        .map_err(|e| AppError::Vault(format!("Failed to deserialize vault: {}", e)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault::schema::*;
    use chrono::Utc;
    use std::io::Write;
    use tempfile::NamedTempFile;

    #[test]
    fn round_trip_vault_file() {
        let vault = VaultFile {
            header: VaultHeader {
                version: 1,
                salt: vec![1, 2, 3, 4],
                kdf_params: KdfParams::default(),
                ek: vec![0u8; 32], // placeholder for test
                wrapped_dk: WrappedKey {
                    nonce: vec![0u8; 12],
                    ciphertext: vec![0u8; 48],
                },
                created_at: Utc::now(),
                updated_at: Utc::now(),
            },
            entries: vec![],
        };

        // Write to temp file
        let tmp = NamedTempFile::new().unwrap();
        let path = tmp.path().to_owned();
        {
            let file = fs::File::create(&path).unwrap();
            ciborium::into_writer(&vault, file).unwrap();
        }

        // Read back
        let loaded = load_vault_from(&path).unwrap();
        assert_eq!(loaded.header.version, 1);
        assert_eq!(loaded.header.salt, vec![1, 2, 3, 4]);
        assert!(loaded.entries.is_empty());
    }
}
