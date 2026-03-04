use aes_gcm::{
    aead::{Aead, KeyInit, OsRng},
    Aes256Gcm, AeadCore, Key, Nonce,
};
use ml_kem::{EncodedSizeUser, KemCore, MlKem768};
use ml_kem::kem::{Encapsulate, Decapsulate};

use crate::error::AppError;

const NONCE_LEN: usize = 12;

// --- Low-level AES-256-GCM (used as the DEM) ---

/// AES-256-GCM encrypt. Returns `(nonce, ciphertext+tag)`.
pub fn aes_encrypt(key: &[u8; 32], plaintext: &[u8]) -> Result<(Vec<u8>, Vec<u8>), AppError> {
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(key));
    let nonce = Aes256Gcm::generate_nonce(&mut OsRng);

    let ciphertext = cipher
        .encrypt(&nonce, plaintext)
        .map_err(|e| AppError::Vault(format!("AES encryption failed: {}", e)))?;

    Ok((nonce.to_vec(), ciphertext))
}

/// AES-256-GCM decrypt.
pub fn aes_decrypt(key: &[u8; 32], nonce: &[u8], ciphertext: &[u8]) -> Result<Vec<u8>, AppError> {
    if nonce.len() != NONCE_LEN {
        return Err(AppError::Vault(format!(
            "Invalid nonce length: expected {}, got {}",
            NONCE_LEN,
            nonce.len()
        )));
    }

    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(key));
    let nonce = Nonce::from_slice(nonce);

    cipher
        .decrypt(nonce, ciphertext)
        .map_err(|_| AppError::Vault("AES decryption failed — wrong key or corrupted data".into()))
}

// --- ML-KEM-768 key encapsulation ---

type Ek = <MlKem768 as KemCore>::EncapsulationKey;
type Dk = <MlKem768 as KemCore>::DecapsulationKey;

/// Generate an ML-KEM-768 keypair. Returns `(dk_bytes, ek_bytes)`.
pub fn generate_kem_keypair() -> (Vec<u8>, Vec<u8>) {
    let (dk, ek) = MlKem768::generate(&mut OsRng);
    (
        EncodedSizeUser::as_bytes(&dk).to_vec(),
        EncodedSizeUser::as_bytes(&ek).to_vec(),
    )
}

/// KEM-based encrypt: ML-KEM-768 encapsulate → AES-256-GCM encrypt.
/// Returns `(kem_ct, aes_nonce, aes_ciphertext)`.
pub fn kem_encrypt(
    ek_bytes: &[u8],
    plaintext: &[u8],
) -> Result<(Vec<u8>, Vec<u8>, Vec<u8>), AppError> {
    // Reconstruct encapsulation key from bytes
    let ek_encoded = ek_bytes.try_into().map_err(|_| {
        AppError::Vault(format!(
            "Invalid encapsulation key length: {}",
            ek_bytes.len()
        ))
    })?;
    let ek = Ek::from_bytes(ek_encoded);

    // Encapsulate → (KEM ciphertext, shared secret)
    let (kem_ct, shared_secret) = ek
        .encapsulate(&mut OsRng)
        .map_err(|_| AppError::Vault("ML-KEM encapsulation failed".into()))?;

    // Use the 32-byte shared secret as the AES-256-GCM key
    let mut aes_key = [0u8; 32];
    aes_key.copy_from_slice(shared_secret.as_slice());

    let (nonce, ciphertext) = aes_encrypt(&aes_key, plaintext)?;

    Ok((kem_ct.as_slice().to_vec(), nonce, ciphertext))
}

/// KEM-based decrypt: ML-KEM-768 decapsulate → AES-256-GCM decrypt.
pub fn kem_decrypt(
    dk_bytes: &[u8],
    kem_ct: &[u8],
    aes_nonce: &[u8],
    aes_ciphertext: &[u8],
) -> Result<Vec<u8>, AppError> {
    // Reconstruct decapsulation key from bytes
    let dk_encoded = dk_bytes.try_into().map_err(|_| {
        AppError::Vault(format!(
            "Invalid decapsulation key length: {}",
            dk_bytes.len()
        ))
    })?;
    let dk = Dk::from_bytes(dk_encoded);

    // Reconstruct KEM ciphertext
    let ct_encoded = kem_ct.try_into().map_err(|_| {
        AppError::Vault(format!(
            "Invalid KEM ciphertext length: {}",
            kem_ct.len()
        ))
    })?;

    // Decapsulate → shared secret
    let shared_secret = dk
        .decapsulate(ct_encoded)
        .map_err(|_| AppError::Vault("ML-KEM decapsulation failed".into()))?;

    let mut aes_key = [0u8; 32];
    aes_key.copy_from_slice(shared_secret.as_slice());

    aes_decrypt(&aes_key, aes_nonce, aes_ciphertext)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aes_round_trip() {
        let key = [42u8; 32];
        let plaintext = b"api-key-sk-abc123";
        let (nonce, ct) = aes_encrypt(&key, plaintext).unwrap();
        let decrypted = aes_decrypt(&key, &nonce, &ct).unwrap();
        assert_eq!(decrypted, plaintext);
    }

    #[test]
    fn aes_wrong_key_fails() {
        let key = [42u8; 32];
        let wrong_key = [99u8; 32];
        let (nonce, ct) = aes_encrypt(&key, b"secret").unwrap();
        assert!(aes_decrypt(&wrong_key, &nonce, &ct).is_err());
    }

    #[test]
    fn kem_round_trip() {
        let (dk, ek) = generate_kem_keypair();
        let plaintext = b"sk-ant-api03-supersecretkey";
        let (kem_ct, nonce, ct) = kem_encrypt(&ek, plaintext).unwrap();
        let decrypted = kem_decrypt(&dk, &kem_ct, &nonce, &ct).unwrap();
        assert_eq!(decrypted, plaintext);
    }

    #[test]
    fn kem_wrong_dk_fails() {
        let (_dk, ek) = generate_kem_keypair();
        let (wrong_dk, _) = generate_kem_keypair();
        let (kem_ct, nonce, ct) = kem_encrypt(&ek, b"secret").unwrap();
        assert!(kem_decrypt(&wrong_dk, &kem_ct, &nonce, &ct).is_err());
    }
}
