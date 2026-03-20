use std::sync::Mutex;

use chrono::Utc;
use uuid::Uuid;

use crate::error::AppError;
use crate::vault::{crypto, keychain, master_key, storage};
use crate::vault::schema::*;

/// Internal state of an unlocked vault.
#[allow(dead_code)]
struct UnlockedState {
    master_key: master_key::MasterKey,
    /// ML-KEM-768 decapsulation (private) key bytes — for reading secrets.
    dk_bytes: Vec<u8>,
    vault: VaultFile,
}

/// Thread-safe vault manager that tracks lock/unlock state.
pub struct VaultManager {
    state: Mutex<Option<UnlockedState>>,
}

impl VaultManager {
    pub fn new() -> Self {
        Self {
            state: Mutex::new(None),
        }
    }

    /// Try to auto-unlock using a cached master key from the OS keychain.
    pub fn try_auto_unlock(&self) -> Result<bool, AppError> {
        if !storage::vault_exists()? {
            return Ok(false);
        }

        match keychain::retrieve_master_key()? {
            Some(key_bytes) => {
                let vault = storage::load_vault()?;
                let mk = master_key::MasterKey::from_bytes(key_bytes);

                // Unwrap the ML-KEM decapsulation key using the master key
                match crypto::aes_decrypt(
                    mk.as_bytes(),
                    &vault.header.wrapped_dk.nonce,
                    &vault.header.wrapped_dk.ciphertext,
                ) {
                    Ok(dk_bytes) => {
                        *self.state.lock().unwrap() = Some(UnlockedState {
                            master_key: mk,
                            dk_bytes,
                            vault,
                        });
                        Ok(true)
                    }
                    Err(_) => {
                        // Stale key in keychain — vault was recreated
                        keychain::clear_master_key()?;
                        Ok(false)
                    }
                }
            }
            None => Ok(false),
        }
    }

    /// Create a new vault with the given password.
    pub fn create(&self, password: &str) -> Result<(), AppError> {
        if storage::vault_exists()? {
            return Err(AppError::Vault("Vault already exists".into()));
        }

        let salt = master_key::generate_salt();
        let kdf_params = KdfParams::default();
        let mk = master_key::derive_key(password.as_bytes(), &salt, &kdf_params)?;

        // Generate ML-KEM-768 keypair
        let (dk_bytes, ek_bytes) = crypto::generate_kem_keypair();

        // Wrap the decapsulation key with the master key
        let (dk_nonce, dk_ct) = crypto::aes_encrypt(mk.as_bytes(), &dk_bytes)?;

        let now = Utc::now();
        let vault = VaultFile {
            header: VaultHeader {
                version: 1,
                salt,
                kdf_params,
                ek: ek_bytes,
                wrapped_dk: WrappedKey {
                    nonce: dk_nonce,
                    ciphertext: dk_ct,
                },
                created_at: now,
                updated_at: now,
            },
            entries: vec![],
        };

        storage::save_vault(&vault)?;
        keychain::store_master_key(mk.as_bytes())?;

        *self.state.lock().unwrap() = Some(UnlockedState {
            master_key: mk,
            dk_bytes,
            vault,
        });

        Ok(())
    }

    /// Unlock an existing vault with a password.
    pub fn unlock(&self, password: &str) -> Result<(), AppError> {
        let vault = storage::load_vault()?;
        let mk = master_key::derive_key(
            password.as_bytes(),
            &vault.header.salt,
            &vault.header.kdf_params,
        )?;

        // Unwrap the ML-KEM decapsulation key
        let dk_bytes = crypto::aes_decrypt(
            mk.as_bytes(),
            &vault.header.wrapped_dk.nonce,
            &vault.header.wrapped_dk.ciphertext,
        )?;

        // Validate by trying to decrypt the first entry (if any)
        if let Some(entry) = vault.entries.first() {
            crypto::kem_decrypt(&dk_bytes, &entry.kem_ct, &entry.nonce, &entry.ciphertext)?;
        }

        keychain::store_master_key(mk.as_bytes())?;

        *self.state.lock().unwrap() = Some(UnlockedState {
            master_key: mk,
            dk_bytes,
            vault,
        });

        Ok(())
    }

    /// Lock the vault — clears the in-memory key only.
    /// The keychain entry (protected by biometric ACL) is preserved so
    /// Touch ID can re-unlock without a password.
    pub fn lock(&self) -> Result<(), AppError> {
        *self.state.lock().unwrap() = None;
        Ok(())
    }

    /// Fully reset biometric unlock — clears the keychain entry so the user
    /// must enter their password next time.
    #[allow(dead_code)]
    pub fn clear_biometric(&self) -> Result<(), AppError> {
        keychain::clear_master_key()
    }

    pub fn is_unlocked(&self) -> bool {
        self.state.lock().unwrap().is_some()
    }

    pub fn vault_exists(&self) -> Result<bool, AppError> {
        storage::vault_exists()
    }

    /// List all secrets (metadata only, no values).
    pub fn list_secrets(&self) -> Result<Vec<SecretInfo>, AppError> {
        let guard = self.state.lock().unwrap();
        let state = guard
            .as_ref()
            .ok_or_else(|| AppError::Vault("Vault is locked".into()))?;

        Ok(state.vault.entries.iter().map(SecretInfo::from).collect())
    }

    /// Store a new secret. Returns the generated ID.
    pub fn store_secret(
        &self,
        name: String,
        value: &[u8],
        scope: SecretScope,
    ) -> Result<Uuid, AppError> {
        let mut guard = self.state.lock().unwrap();
        let state = guard
            .as_mut()
            .ok_or_else(|| AppError::Vault("Vault is locked".into()))?;

        // Encrypt with ML-KEM: encapsulate → shared secret → AES
        let (kem_ct, nonce, ciphertext) =
            crypto::kem_encrypt(&state.vault.header.ek, value)?;

        let now = Utc::now();
        let id = Uuid::new_v4();
        state.vault.entries.push(EncryptedEntry {
            id,
            metadata: EntryMetadata {
                name,
                scope,
                created_at: now,
                updated_at: now,
            },
            kem_ct,
            nonce,
            ciphertext,
        });

        state.vault.header.updated_at = now;
        storage::save_vault(&state.vault)?;

        Ok(id)
    }

    /// Retrieve a secret's decrypted value by ID.
    pub fn get_secret_value(&self, id: Uuid) -> Result<Vec<u8>, AppError> {
        let guard = self.state.lock().unwrap();
        let state = guard
            .as_ref()
            .ok_or_else(|| AppError::Vault("Vault is locked".into()))?;

        let entry = state
            .vault
            .entries
            .iter()
            .find(|e| e.id == id)
            .ok_or_else(|| AppError::Vault(format!("Secret not found: {}", id)))?;

        crypto::kem_decrypt(&state.dk_bytes, &entry.kem_ct, &entry.nonce, &entry.ciphertext)
    }

    /// Delete a secret by ID.
    pub fn delete_secret(&self, id: Uuid) -> Result<(), AppError> {
        let mut guard = self.state.lock().unwrap();
        let state = guard
            .as_mut()
            .ok_or_else(|| AppError::Vault("Vault is locked".into()))?;

        let before = state.vault.entries.len();
        state.vault.entries.retain(|e| e.id != id);

        if state.vault.entries.len() == before {
            return Err(AppError::Vault(format!("Secret not found: {}", id)));
        }

        state.vault.header.updated_at = Utc::now();
        storage::save_vault(&state.vault)?;

        Ok(())
    }

    /// Update an existing secret's value.
    #[allow(dead_code)]
    pub fn update_secret(&self, id: Uuid, new_value: &[u8]) -> Result<(), AppError> {
        let mut guard = self.state.lock().unwrap();
        let state = guard
            .as_mut()
            .ok_or_else(|| AppError::Vault("Vault is locked".into()))?;

        let entry = state
            .vault
            .entries
            .iter_mut()
            .find(|e| e.id == id)
            .ok_or_else(|| AppError::Vault(format!("Secret not found: {}", id)))?;

        // Re-encrypt with fresh KEM encapsulation
        let (kem_ct, nonce, ciphertext) =
            crypto::kem_encrypt(&state.vault.header.ek, new_value)?;
        entry.kem_ct = kem_ct;
        entry.nonce = nonce;
        entry.ciphertext = ciphertext;
        entry.metadata.updated_at = Utc::now();

        state.vault.header.updated_at = Utc::now();
        storage::save_vault(&state.vault)?;

        Ok(())
    }
}
