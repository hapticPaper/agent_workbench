use std::process::Command;
use std::time::Instant;

use crate::error::AppError;
use crate::sandbox::manager::{SandboxBackend, SandboxConfig, SandboxResult};

/// Process-level isolation backend.
/// Spawns a child process with:
/// - Restricted environment (only explicitly allowed env vars)
/// - Configurable working directory
/// - Timeout enforcement
pub struct ProcessBackend;

impl SandboxBackend for ProcessBackend {
    fn name(&self) -> &str {
        "process"
    }

    fn is_available(&self) -> bool {
        true // always available
    }

    fn spawn(&self, config: &SandboxConfig) -> Result<SandboxResult, AppError> {
        let mut cmd = Command::new(&config.command);
        cmd.args(&config.args);

        // Clear inherited env, set only allowed vars
        cmd.env_clear();
        for (key, val) in &config.env {
            cmd.env(key, val);
        }

        // Inherit PATH so the command can be found
        if !config.env.contains_key("PATH") {
            if let Ok(path) = std::env::var("PATH") {
                cmd.env("PATH", path);
            }
        }

        if let Some(dir) = &config.working_dir {
            cmd.current_dir(dir);
        }

        cmd.stdout(std::process::Stdio::piped());
        cmd.stderr(std::process::Stdio::piped());

        let start = Instant::now();

        let mut child = cmd.spawn().map_err(|e| {
            AppError::Sandbox(format!("Failed to spawn process '{}': {}", config.command, e))
        })?;

        // Timeout handling
        let timeout = std::time::Duration::from_secs(config.timeout_secs);
        let result = match child.wait_timeout(timeout) {
            Ok(Some(status)) => {
                let elapsed = start.elapsed();
                let stdout = read_pipe(child.stdout.take());
                let stderr = read_pipe(child.stderr.take());

                Ok(SandboxResult {
                    exit_code: status.code(),
                    stdout,
                    stderr,
                    timed_out: false,
                    wall_time_ms: elapsed.as_millis() as u64,
                })
            }
            Ok(None) => {
                // Timed out — kill the process
                let _ = child.kill();
                let _ = child.wait();
                let elapsed = start.elapsed();
                let stdout = read_pipe(child.stdout.take());
                let stderr = read_pipe(child.stderr.take());

                Ok(SandboxResult {
                    exit_code: None,
                    stdout,
                    stderr,
                    timed_out: true,
                    wall_time_ms: elapsed.as_millis() as u64,
                })
            }
            Err(e) => Err(AppError::Sandbox(format!("Wait failed: {}", e))),
        };

        result
    }
}

#[allow(dead_code)]
fn read_pipe<R: std::io::Read>(pipe: Option<R>) -> String {
    match pipe {
        Some(mut pipe) => {
            let mut buf = String::new();
            let _ = pipe.read_to_string(&mut buf);
            buf
        }
        None => String::new(),
    }
}

// Trait for wait_timeout on Child — std doesn't have this, use manual implementation
#[allow(dead_code)]
trait WaitTimeout {
    fn wait_timeout(
        &mut self,
        timeout: std::time::Duration,
    ) -> Result<Option<std::process::ExitStatus>, std::io::Error>;
}

impl WaitTimeout for std::process::Child {
    fn wait_timeout(
        &mut self,
        timeout: std::time::Duration,
    ) -> Result<Option<std::process::ExitStatus>, std::io::Error> {
        let start = Instant::now();
        let poll_interval = std::time::Duration::from_millis(50);

        loop {
            match self.try_wait()? {
                Some(status) => return Ok(Some(status)),
                None => {
                    if start.elapsed() >= timeout {
                        return Ok(None);
                    }
                    std::thread::sleep(poll_interval);
                }
            }
        }
    }
}
