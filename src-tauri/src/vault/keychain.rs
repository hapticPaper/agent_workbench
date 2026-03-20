#[cfg(target_os = "macos")]
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};

use crate::error::AppError;

#[allow(dead_code)]
const SERVICE: &str = "agent-workbench";
const ACCOUNT: &str = "master-key-bio";
#[allow(dead_code)]
const LEGACY_ACCOUNT: &str = "master-key";

/// Store the master key in the OS keychain.
/// No biometric ACL — Touch ID gating is handled separately by `biometric::authenticate()`.
pub fn store_master_key(key: &[u8; 32]) -> Result<(), AppError> {
    log::info!("keychain: storing master key");
    let result = platform::store(key);
    match &result {
        Ok(()) => log::info!("keychain: store succeeded"),
        Err(e) => log::error!("keychain: store failed: {}", e),
    }
    result
}

/// Retrieve the master key from the OS keychain.
/// No prompts — caller must verify biometric auth first.
pub fn retrieve_master_key() -> Result<Option<[u8; 32]>, AppError> {
    log::info!("keychain: retrieving master key (account={})", ACCOUNT);
    let result = platform::retrieve();
    match &result {
        Ok(Some(_)) => log::info!("keychain: retrieval succeeded"),
        Ok(None) => log::info!("keychain: no key found"),
        Err(e) => log::error!("keychain: retrieval failed: {}", e),
    }
    result
}

/// Remove the master key from the OS keychain.
/// Clears both current and legacy entries. No prompt required.
pub fn clear_master_key() -> Result<(), AppError> {
    log::info!("keychain: clearing master key");
    platform::clear()
}

// ── macOS: Keychain via swift subprocess ──────────────────────────────

#[cfg(target_os = "macos")]
mod platform {
    use super::*;
    use std::process::Command;

    pub fn store(key: &[u8; 32]) -> Result<(), AppError> {
        let encoded = BASE64.encode(key);

        let script = format!(
            r#"
import Security
import Foundation

let service = "{service}"
let account = "{account}"
let legacyAccount = "{legacy_account}"
let keyData = Data(base64Encoded: "{encoded}")!

// Delete existing item (ignore errors)
let deleteQuery: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: service,
    kSecAttrAccount as String: account
]
SecItemDelete(deleteQuery as CFDictionary)

// Delete legacy item from old keyring crate (ignore errors)
let deleteLegacy: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: service,
    kSecAttrAccount as String: legacyAccount
]
SecItemDelete(deleteLegacy as CFDictionary)

// Store without biometric ACL — Touch ID is handled separately
let addQuery: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: service,
    kSecAttrAccount as String: account,
    kSecValueData as String: keyData,
    kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlock
]

let status = SecItemAdd(addQuery as CFDictionary, nil)
if status == errSecSuccess {{
    print("ok")
}} else {{
    print("error:\(status)")
}}
"#,
            service = SERVICE,
            account = ACCOUNT,
            legacy_account = LEGACY_ACCOUNT,
            encoded = encoded,
        );

        let output = run_swift(&script)?;

        match output.as_str() {
            "ok" => Ok(()),
            other => Err(AppError::Vault(format!(
                "Keychain store failed: {}",
                other
            ))),
        }
    }

    pub fn retrieve() -> Result<Option<[u8; 32]>, AppError> {
        let script = format!(
            r#"
import Security
import Foundation

let service = "{service}"
let account = "{account}"

let query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: service,
    kSecAttrAccount as String: account,
    kSecReturnData as String: true
]

var result: AnyObject?
let status = SecItemCopyMatching(query as CFDictionary, &result)

switch status {{
case errSecSuccess:
    if let data = result as? Data {{
        print(data.base64EncodedString())
    }} else {{
        print("error:no_data")
    }}
case errSecItemNotFound:
    print("not_found")
default:
    print("error:\(status)")
}}
"#,
            service = SERVICE,
            account = ACCOUNT,
        );

        let output = run_swift(&script)?;

        match output.as_str() {
            "not_found" => Ok(None),
            s if s.starts_with("error:") => Err(AppError::Vault(format!(
                "Keychain retrieval failed: {}",
                s
            ))),
            encoded => {
                let bytes = BASE64.decode(encoded).map_err(|e| {
                    AppError::Vault(format!("Failed to decode keychain value: {}", e))
                })?;

                if bytes.len() != 32 {
                    return Err(AppError::Vault(format!(
                        "Invalid key length in keychain: expected 32, got {}",
                        bytes.len()
                    )));
                }

                let mut key = [0u8; 32];
                key.copy_from_slice(&bytes);
                Ok(Some(key))
            }
        }
    }

    pub fn clear() -> Result<(), AppError> {
        let script = format!(
            r#"
import Security

let service = "{service}"
let account = "{account}"
let legacyAccount = "{legacy_account}"

let deleteQuery: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: service,
    kSecAttrAccount as String: account
]
SecItemDelete(deleteQuery as CFDictionary)

let deleteLegacy: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: service,
    kSecAttrAccount as String: legacyAccount
]
SecItemDelete(deleteLegacy as CFDictionary)

print("ok")
"#,
            service = SERVICE,
            account = ACCOUNT,
            legacy_account = LEGACY_ACCOUNT,
        );

        let output = run_swift(&script)?;

        match output.as_str() {
            "ok" => Ok(()),
            other => Err(AppError::Vault(format!(
                "Keychain clear failed: {}",
                other
            ))),
        }
    }

    fn run_swift(script: &str) -> Result<String, AppError> {
        let output = Command::new("swift")
            .args(["-e", script])
            .output()
            .map_err(|e| AppError::Vault(format!("Failed to invoke swift: {}", e)))?;

        if output.status.success() {
            Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
        } else {
            let stderr = String::from_utf8_lossy(&output.stderr);
            Err(AppError::Vault(format!(
                "Swift keychain helper failed: {}",
                stderr.trim()
            )))
        }
    }
}

// ── Non-macOS: no keychain support ───────────────────────────────────

#[cfg(not(target_os = "macos"))]
mod platform {
    use super::*;

    pub fn store(_key: &[u8; 32]) -> Result<(), AppError> {
        Ok(())
    }

    pub fn retrieve() -> Result<Option<[u8; 32]>, AppError> {
        Ok(None)
    }

    pub fn clear() -> Result<(), AppError> {
        Ok(())
    }
}
