use serde::Serialize;

#[allow(dead_code)]
#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("Vault error: {0}")]
    Vault(String),

    #[error("Biometric error: {0}")]
    Biometric(String),

    #[error("Sandbox error: {0}")]
    Sandbox(String),

    #[error("Guardian error: {0}")]
    Guardian(String),

    #[error("Sidecar error: {0}")]
    Sidecar(String),

    #[error("IO error: {0}")]
    Io(#[from] std::io::Error),

    #[error("Serialization error: {0}")]
    Serde(#[from] serde_json::Error),

    #[error("{0}")]
    Other(String),
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.serialize_str(&self.to_string())
    }
}
