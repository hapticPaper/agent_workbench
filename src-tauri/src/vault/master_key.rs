use argon2::{Argon2, Params, Version};
use rand::RngCore;
use zeroize::Zeroize;

use crate::error::AppError;
use crate::vault::schema::KdfParams;

/// A 32-byte master key that zeroizes on drop.
#[derive(Zeroize)]
#[zeroize(drop)]
pub struct MasterKey {
    bytes: [u8; 32],
}

impl MasterKey {
    pub fn from_bytes(bytes: [u8; 32]) -> Self {
        Self { bytes }
    }

    pub fn as_bytes(&self) -> &[u8; 32] {
        &self.bytes
    }
}

/// Generate a cryptographically random 32-byte salt.
pub fn generate_salt() -> Vec<u8> {
    let mut salt = vec![0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut salt);
    salt
}

/// Derive a 32-byte master key from a password using Argon2id.
pub fn derive_key(password: &[u8], salt: &[u8], params: &KdfParams) -> Result<MasterKey, AppError> {
    let argon_params = Params::new(
        params.memory_kib,
        params.iterations,
        params.parallelism,
        Some(32),
    )
    .map_err(|e| AppError::Vault(format!("Invalid KDF params: {}", e)))?;

    let argon2 = Argon2::new(argon2::Algorithm::Argon2id, Version::V0x13, argon_params);

    let mut key_bytes = [0u8; 32];
    argon2
        .hash_password_into(password, salt, &mut key_bytes)
        .map_err(|e| AppError::Vault(format!("Key derivation failed: {}", e)))?;

    Ok(MasterKey { bytes: key_bytes })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn derive_deterministic() {
        let password = b"test-password";
        let salt = generate_salt();
        let params = KdfParams {
            memory_kib: 1024, // smaller for tests
            iterations: 1,
            parallelism: 1,
        };

        let key1 = derive_key(password, &salt, &params).unwrap();
        let key2 = derive_key(password, &salt, &params).unwrap();
        assert_eq!(key1.as_bytes(), key2.as_bytes());
    }

    #[test]
    fn different_passwords_differ() {
        let salt = generate_salt();
        let params = KdfParams {
            memory_kib: 1024,
            iterations: 1,
            parallelism: 1,
        };

        let key1 = derive_key(b"password-a", &salt, &params).unwrap();
        let key2 = derive_key(b"password-b", &salt, &params).unwrap();
        assert_ne!(key1.as_bytes(), key2.as_bytes());
    }
}
