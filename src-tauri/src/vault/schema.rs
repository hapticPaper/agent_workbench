use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// Top-level vault file structure, serialized as CBOR.
#[derive(Debug, Serialize, Deserialize)]
pub struct VaultFile {
    pub header: VaultHeader,
    pub entries: Vec<EncryptedEntry>,
}

/// Vault metadata stored in cleartext alongside encrypted entries.
#[derive(Debug, Serialize, Deserialize)]
pub struct VaultHeader {
    pub version: u32,
    /// Salt for Argon2id key derivation (32 bytes).
    pub salt: Vec<u8>,
    /// Argon2id parameters used to derive the master key.
    pub kdf_params: KdfParams,
    /// ML-KEM-768 encapsulation (public) key — used to encrypt new secrets.
    pub ek: Vec<u8>,
    /// ML-KEM-768 decapsulation (private) key, AES-wrapped with the master key.
    pub wrapped_dk: WrappedKey,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// An AES-256-GCM wrapped blob (nonce + ciphertext).
#[derive(Debug, Serialize, Deserialize)]
pub struct WrappedKey {
    pub nonce: Vec<u8>,
    pub ciphertext: Vec<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct KdfParams {
    pub memory_kib: u32,
    pub iterations: u32,
    pub parallelism: u32,
}

impl Default for KdfParams {
    fn default() -> Self {
        Self {
            memory_kib: 65536, // 64 MiB
            iterations: 3,
            parallelism: 4,
        }
    }
}

/// A single secret entry encrypted with ML-KEM-768 + AES-256-GCM.
#[derive(Debug, Serialize, Deserialize)]
pub struct EncryptedEntry {
    pub id: Uuid,
    pub metadata: EntryMetadata,
    /// ML-KEM-768 ciphertext (1088 bytes) — encapsulates the per-entry shared secret.
    pub kem_ct: Vec<u8>,
    /// AES-256-GCM nonce (12 bytes).
    pub nonce: Vec<u8>,
    /// AES-256-GCM ciphertext (value + 16-byte auth tag).
    pub ciphertext: Vec<u8>,
}

/// Cleartext metadata for a secret entry — never contains the actual value.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EntryMetadata {
    pub name: String,
    pub scope: SecretScope,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SecretScope {
    pub workspace_id: String,
    pub project_id: Option<String>,
}

/// What the frontend sees — value is never included.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SecretInfo {
    pub id: Uuid,
    pub name: String,
    pub scope: SecretScope,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

impl From<&EncryptedEntry> for SecretInfo {
    fn from(entry: &EncryptedEntry) -> Self {
        Self {
            id: entry.id,
            name: entry.metadata.name.clone(),
            scope: entry.metadata.scope.clone(),
            created_at: entry.metadata.created_at,
            updated_at: entry.metadata.updated_at,
        }
    }
}
