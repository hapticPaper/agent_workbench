use crate::error::AppError;

/// Check whether biometric authentication (Touch ID) hardware is available.
pub fn is_available() -> bool {
    #[cfg(target_os = "macos")]
    {
        macos::is_available()
    }
    #[cfg(not(target_os = "macos"))]
    {
        false
    }
}

/// Prompt for Touch ID authentication. Returns true if the user authenticated.
pub fn authenticate() -> Result<bool, AppError> {
    #[cfg(target_os = "macos")]
    {
        macos::authenticate()
    }
    #[cfg(not(target_os = "macos"))]
    {
        Ok(false)
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use crate::error::AppError;
    use std::process::Command;

    pub fn is_available() -> bool {
        let script = r#"
import LocalAuthentication
let context = LAContext()
var error: NSError?
let available = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error)
print(available ? "yes" : "no")
"#;

        let output = Command::new("swift").args(["-e", script]).output();

        match output {
            Ok(out) => String::from_utf8_lossy(&out.stdout).trim() == "yes",
            Err(_) => false,
        }
    }

    pub fn authenticate() -> Result<bool, AppError> {
        let script = r#"
import LocalAuthentication
import Foundation

let context = LAContext()
let semaphore = DispatchSemaphore(value: 0)
var success = false

context.evaluatePolicy(
    .deviceOwnerAuthenticationWithBiometrics,
    localizedReason: "Unlock Agent Workbench vault"
) { result, error in
    success = result
    semaphore.signal()
}

semaphore.wait()
print(success ? "ok" : "cancelled")
"#;

        let output = Command::new("swift")
            .args(["-e", script])
            .output()
            .map_err(|e| AppError::Biometric(format!("Failed to invoke swift: {}", e)))?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(AppError::Biometric(format!(
                "Touch ID check failed: {}",
                stderr.trim()
            )));
        }

        let result = String::from_utf8_lossy(&output.stdout).trim().to_string();
        log::info!("biometric: authenticate result = {}", result);
        Ok(result == "ok")
    }
}
