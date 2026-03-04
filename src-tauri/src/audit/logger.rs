use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::Mutex;

use chrono::Utc;
use serde::Serialize;

use crate::error::AppError;

const AUDIT_DIR: &str = ".agent-workbench";
const AUDIT_FILENAME: &str = "audit.jsonl";

#[derive(Debug, Serialize)]
pub struct AuditEntry {
    pub timestamp: String,
    pub action: String,
    pub details: serde_json::Value,
}

/// Append-only audit logger writing JSONL to `~/.agent-workbench/audit.jsonl`.
pub struct AuditLogger {
    path: Mutex<PathBuf>,
}

impl AuditLogger {
    pub fn new() -> Result<Self, AppError> {
        let home =
            dirs::home_dir().ok_or_else(|| AppError::Other("Cannot determine home dir".into()))?;
        let dir = home.join(AUDIT_DIR);
        fs::create_dir_all(&dir)
            .map_err(|e| AppError::Other(format!("Failed to create audit dir: {}", e)))?;

        Ok(Self {
            path: Mutex::new(dir.join(AUDIT_FILENAME)),
        })
    }

    /// Append an audit event. This is fire-and-forget — errors are logged but not propagated
    /// to avoid blocking vault operations on audit failures.
    pub fn log(&self, action: &str, details: serde_json::Value) {
        let entry = AuditEntry {
            timestamp: Utc::now().to_rfc3339(),
            action: action.to_string(),
            details,
        };

        let path = self.path.lock().unwrap();
        match self.write_entry(&path, &entry) {
            Ok(()) => {}
            Err(e) => log::error!("Audit log write failed: {}", e),
        }
    }

    fn write_entry(&self, path: &PathBuf, entry: &AuditEntry) -> Result<(), AppError> {
        let line = serde_json::to_string(entry)
            .map_err(|e| AppError::Other(format!("Audit serialize error: {}", e)))?;

        let mut file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)
            .map_err(|e| AppError::Other(format!("Audit file open error: {}", e)))?;

        writeln!(file, "{}", line)
            .map_err(|e| AppError::Other(format!("Audit write error: {}", e)))?;

        Ok(())
    }
}
