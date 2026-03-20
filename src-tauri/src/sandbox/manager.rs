use std::collections::HashMap;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use crate::error::AppError;
use crate::sandbox::escalation::IsolationLevel;

/// Result of a sandboxed process run.
#[allow(dead_code)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SandboxResult {
    pub exit_code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
    pub timed_out: bool,
    pub wall_time_ms: u64,
}

/// Configuration for a sandbox run.
#[allow(dead_code)]
#[derive(Debug, Clone)]
pub struct SandboxConfig {
    pub isolation: IsolationLevel,
    pub command: String,
    pub args: Vec<String>,
    pub working_dir: Option<String>,
    pub env: HashMap<String, String>,
    pub timeout_secs: u64,
}

/// Trait for sandbox isolation backends.
#[allow(dead_code)]
pub trait SandboxBackend: Send + Sync {
    fn name(&self) -> &str;
    fn is_available(&self) -> bool;
    fn spawn(&self, config: &SandboxConfig) -> Result<SandboxResult, AppError>;
}

/// Manages sandbox backends and dispatches runs to the appropriate one.
#[allow(dead_code)]
pub struct SandboxManager {
    backends: Mutex<Vec<(IsolationLevel, Box<dyn SandboxBackend>)>>,
}

#[allow(dead_code)]
impl SandboxManager {
    pub fn new() -> Self {
        Self {
            backends: Mutex::new(Vec::new()),
        }
    }

    /// Register a backend for a given isolation level.
    pub fn register(&self, level: IsolationLevel, backend: Box<dyn SandboxBackend>) {
        self.backends.lock().unwrap().push((level, backend));
    }

    /// Run a command in the sandbox at the requested isolation level.
    pub fn run(&self, config: &SandboxConfig) -> Result<SandboxResult, AppError> {
        let backends = self.backends.lock().unwrap();

        let backend = backends
            .iter()
            .find(|(level, b)| *level == config.isolation && b.is_available())
            .map(|(_, b)| b)
            .ok_or_else(|| {
                AppError::Sandbox(format!(
                    "No available backend for isolation level: {:?}",
                    config.isolation
                ))
            })?;

        log::info!(
            "[sandbox] Running '{}' with {:?} isolation via {}",
            config.command,
            config.isolation,
            backend.name()
        );

        backend.spawn(config)
    }

    /// List available isolation levels (backends that report available).
    pub fn available_levels(&self) -> Vec<IsolationLevel> {
        self.backends
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, b)| b.is_available())
            .map(|(level, _)| *level)
            .collect()
    }
}
