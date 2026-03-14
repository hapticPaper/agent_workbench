use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};

struct SidecarWriter {
    child: Child,
    stdin: std::process::ChildStdin,
    next_id: u64,
}

/// Per-request response channel. The reader thread routes each response by ID.
type PendingMap = Arc<Mutex<HashMap<u64, mpsc::SyncSender<Result<serde_json::Value, String>>>>>;

pub struct SidecarManager {
    writer: Mutex<Option<SidecarWriter>>,
    /// Map of in-flight request IDs → their response channels.
    pending: PendingMap,
}

impl SidecarManager {
    pub fn new() -> Self {
        Self {
            writer: Mutex::new(None),
            pending: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn start(
        &self,
        project_dir: &std::path::Path,
        app_handle: AppHandle,
    ) -> Result<(), String> {
        // In dev mode: run from source via `bun run sidecar/index.ts`
        // In release mode: run the bundled sidecar.js from the resource directory
        let (script, working_dir) = if cfg!(debug_assertions) {
            ("sidecar/index.ts".to_string(), project_dir.to_path_buf())
        } else {
            let script_path = project_dir.join("sidecar").join("sidecar.js");
            (
                script_path.to_string_lossy().to_string(),
                project_dir.to_path_buf(),
            )
        };

        log::info!(
            "[sidecar] Spawning: bun run {} (cwd: {:?}, release: {})",
            script,
            working_dir,
            !cfg!(debug_assertions)
        );

        let mut child = Command::new("bun")
            .args(["run", &script])
            .current_dir(&working_dir)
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

        let pending = Arc::clone(&self.pending);

        // Spawn background reader thread — reads stdout continuously,
        // forwards notifications as Tauri events, routes responses to their caller.
        std::thread::spawn(move || {
            loop {
                let mut line = String::new();
                match reader.read_line(&mut line) {
                    Ok(0) => {
                        log::info!("[sidecar] stdout closed (process exited)");
                        // Fail all in-flight requests
                        let mut map = pending.lock().unwrap();
                        for (_, tx) in map.drain() {
                            let _ = tx.send(Err("Sidecar process exited".to_string()));
                        }
                        break;
                    }
                    Ok(_) => {
                        let trimmed = line.trim();
                        if trimmed.is_empty() {
                            continue;
                        }

                        match serde_json::from_str::<serde_json::Value>(trimmed) {
                            Ok(json) => {
                                if let Some(id) = json.get("id").and_then(|v| v.as_u64()) {
                                    // RPC response — route to the waiting call()
                                    let tx = pending.lock().unwrap().remove(&id);
                                    if let Some(tx) = tx {
                                        let result = if let Some(error) = json.get("error") {
                                            Err(format!("RPC error: {}", error))
                                        } else {
                                            Ok(json
                                                .get("result")
                                                .cloned()
                                                .unwrap_or(serde_json::Value::Null))
                                        };
                                        let _ = tx.send(result);
                                    } else {
                                        log::warn!(
                                            "[sidecar] Response for unknown id={}",
                                            id
                                        );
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
                        let mut map = pending.lock().unwrap();
                        for (_, tx) in map.drain() {
                            let _ = tx.send(Err(format!("Sidecar read error: {}", e)));
                        }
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

        Ok(())
    }

    pub fn call(
        &self,
        method: &str,
        params: Option<serde_json::Value>,
    ) -> Result<serde_json::Value, String> {
        // Create a one-shot channel for this request's response.
        let (tx, rx) = mpsc::sync_channel::<Result<serde_json::Value, String>>(1);

        // Register the channel and send the request (writer lock held briefly).
        {
            let mut guard = self.writer.lock().unwrap();
            let writer = guard
                .as_mut()
                .ok_or_else(|| "Sidecar not started".to_string())?;

            let req_id = writer.next_id;
            writer.next_id += 1;

            // Register before sending to avoid a race where the response arrives
            // before we've inserted into the map.
            self.pending.lock().unwrap().insert(req_id, tx);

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

        // Block until the reader thread routes our response.
        rx.recv()
            .map_err(|_| "Sidecar reader thread disconnected".to_string())?
    }

    pub fn is_running(&self) -> bool {
        self.writer.lock().unwrap().is_some()
    }

    pub fn stop(&self) {
        if let Some(mut writer) = self.writer.lock().unwrap().take() {
            let _ = writer.child.kill();
            let _ = writer.child.wait();
        }
        // Fail any remaining in-flight requests
        let mut map = self.pending.lock().unwrap();
        for (_, tx) in map.drain() {
            let _ = tx.send(Err("Sidecar stopped".to_string()));
        }
    }
}

impl Drop for SidecarManager {
    fn drop(&mut self) {
        self.stop();
    }
}
