use std::io::{BufRead, BufReader, Write};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter};

/// A line read from the sidecar's stdout, classified by the reader thread.
enum SidecarLine {
    /// JSON-RPC response (has "id" field).
    Response(serde_json::Value),
    /// Reader thread exited (sidecar process ended or stdout closed).
    Closed,
}

struct SidecarWriter {
    child: Child,
    stdin: std::process::ChildStdin,
    next_id: u64,
}

pub struct SidecarManager {
    writer: Mutex<Option<SidecarWriter>>,
    /// Receives RPC responses from the background reader thread.
    response_rx: Mutex<Option<mpsc::Receiver<SidecarLine>>>,
}

impl SidecarManager {
    pub fn new() -> Self {
        Self {
            writer: Mutex::new(None),
            response_rx: Mutex::new(None),
        }
    }

    pub fn start(
        &self,
        project_dir: &std::path::Path,
        app_handle: AppHandle,
    ) -> Result<(), String> {
        let mut child = Command::new("bun")
            .args(["run", "sidecar/index.ts"])
            .current_dir(project_dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Failed to spawn sidecar: {}", e))?;

        let stdin = child.stdin.take().ok_or("Failed to get stdin")?;
        let stdout = child.stdout.take().ok_or("Failed to get stdout")?;
        let mut reader = BufReader::new(stdout);

        // Spawn a thread to log stderr
        if let Some(stderr) = child.stderr.take() {
            std::thread::spawn(move || {
                let reader = BufReader::new(stderr);
                for line in reader.lines() {
                    if let Ok(line) = line {
                        log::info!("[sidecar:stderr] {}", line);
                    }
                }
            });
        }

        // Read the initial "sidecar:ready" notification synchronously
        let mut ready_line = String::new();
        reader
            .read_line(&mut ready_line)
            .map_err(|e| format!("Failed to read ready signal: {}", e))?;
        log::info!("[sidecar] Ready signal: {}", ready_line.trim());

        // Set up channel for RPC responses
        let (response_tx, response_rx) = mpsc::channel::<SidecarLine>();

        // Spawn background reader thread — reads stdout continuously,
        // forwards notifications as Tauri events, routes responses to channel.
        std::thread::spawn(move || {
            loop {
                let mut line = String::new();
                match reader.read_line(&mut line) {
                    Ok(0) => {
                        log::info!("[sidecar] stdout closed (process exited)");
                        let _ = response_tx.send(SidecarLine::Closed);
                        break;
                    }
                    Ok(_) => {
                        let trimmed = line.trim();
                        if trimmed.is_empty() {
                            continue;
                        }

                        match serde_json::from_str::<serde_json::Value>(trimmed) {
                            Ok(json) => {
                                if json.get("id").is_some() {
                                    // RPC response — send to waiting call()
                                    if response_tx
                                        .send(SidecarLine::Response(json))
                                        .is_err()
                                    {
                                        break;
                                    }
                                } else if let Some(method) =
                                    json.get("method").and_then(|m| m.as_str())
                                {
                                    // JSON-RPC notification — forward as Tauri event
                                    let event_name = format!("sidecar::{}", method);
                                    let params = json
                                        .get("params")
                                        .cloned()
                                        .unwrap_or(serde_json::Value::Null);
                                    if let Err(e) = app_handle.emit(&event_name, params) {
                                        log::error!(
                                            "[sidecar] Failed to emit event {}: {}",
                                            event_name,
                                            e
                                        );
                                    }
                                } else {
                                    log::warn!(
                                        "[sidecar] Unrecognized message: {}",
                                        trimmed
                                    );
                                }
                            }
                            Err(e) => {
                                log::warn!(
                                    "[sidecar] Non-JSON line: {} ({})",
                                    trimmed,
                                    e
                                );
                            }
                        }
                    }
                    Err(e) => {
                        log::error!("[sidecar] Read error: {}", e);
                        let _ = response_tx.send(SidecarLine::Closed);
                        break;
                    }
                }
            }
        });

        *self.writer.lock().unwrap() = Some(SidecarWriter {
            child,
            stdin,
            next_id: 1,
        });
        *self.response_rx.lock().unwrap() = Some(response_rx);

        Ok(())
    }

    pub fn call(
        &self,
        method: &str,
        params: Option<serde_json::Value>,
    ) -> Result<serde_json::Value, String> {
        // Send the request (hold writer lock briefly)
        {
            let mut guard = self.writer.lock().unwrap();
            let writer = guard
                .as_mut()
                .ok_or_else(|| "Sidecar not started".to_string())?;

            let req_id = writer.next_id;
            writer.next_id += 1;

            let request = serde_json::json!({
                "jsonrpc": "2.0",
                "id": req_id,
                "method": method,
                "params": params.unwrap_or(serde_json::Value::Null),
            });

            let request_str = serde_json::to_string(&request)
                .map_err(|e| format!("Serialize error: {}", e))?;

            writer
                .stdin
                .write_all(format!("{}\n", request_str).as_bytes())
                .map_err(|e| format!("Write error: {}", e))?;

            writer
                .stdin
                .flush()
                .map_err(|e| format!("Flush error: {}", e))?;
        }

        // Wait for the response from the reader thread
        let rx_guard = self.response_rx.lock().unwrap();
        let rx = rx_guard
            .as_ref()
            .ok_or_else(|| "Sidecar not started".to_string())?;

        loop {
            match rx.recv() {
                Ok(SidecarLine::Response(response)) => {
                    if let Some(error) = response.get("error") {
                        return Err(format!("RPC error: {}", error));
                    }

                    return Ok(response
                        .get("result")
                        .cloned()
                        .unwrap_or(serde_json::Value::Null));
                }
                Ok(SidecarLine::Closed) => {
                    return Err("Sidecar process exited".to_string());
                }
                Err(_) => {
                    return Err("Sidecar reader thread disconnected".to_string());
                }
            }
        }
    }

    pub fn is_running(&self) -> bool {
        self.writer.lock().unwrap().is_some()
    }

    pub fn stop(&self) {
        if let Some(mut writer) = self.writer.lock().unwrap().take() {
            let _ = writer.child.kill();
            let _ = writer.child.wait();
        }
        *self.response_rx.lock().unwrap() = None;
    }
}

impl Drop for SidecarManager {
    fn drop(&mut self) {
        self.stop();
    }
}
