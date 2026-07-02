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
        // In dev: `bun run sidecar/index.ts` from the repo root.
        // In release: spawn the bundled standalone binary (built via
        // `bun build --compile`), which contains its own runtime — so the
        // app has no dependency on bun being installed on the user's box.
        let mut command = if cfg!(debug_assertions) {
            let bun_path = find_bun().unwrap_or_else(|| "bun".to_string());
            log::info!(
                "[sidecar] Spawning: {} run sidecar/index.ts (cwd: {:?})",
                bun_path,
                project_dir
            );
            let mut c = Command::new(&bun_path);
            c.args(["run", "sidecar/index.ts"]);
            c.current_dir(project_dir);
            c
        } else {
            // The compiled sidecar carries the platform executable suffix
            // (e.g. `sidecar.exe` on Windows, `sidecar` elsewhere). This must
            // match the bundle `resources` destination in tauri.bundle.conf.json.
            let bin_name = format!("sidecar{}", std::env::consts::EXE_SUFFIX);
            let bin_path = project_dir.join("sidecar").join(bin_name);
            log::info!(
                "[sidecar] Spawning bundled binary: {:?} (cwd: {:?})",
                bin_path,
                project_dir
            );
            let mut c = Command::new(&bin_path);
            c.current_dir(project_dir);
            c
        };

        let mut child = command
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

/// Locate the bun executable. GUI launches on macOS don't inherit the
/// shell's PATH, so we probe well-known install paths before giving up.
fn find_bun() -> Option<String> {
    if let Ok(p) = std::env::var("BUN_PATH") {
        if std::path::Path::new(&p).exists() {
            return Some(p);
        }
    }

    // ~/.bun/bin/bun (the official installer's default)
    if let Some(home) = std::env::var_os("HOME") {
        let user_bun = std::path::Path::new(&home)
            .join(".bun")
            .join("bin")
            .join("bun");
        if user_bun.exists() {
            return Some(user_bun.to_string_lossy().into_owned());
        }
    }

    let candidates = [
        "/opt/homebrew/bin/bun", // Apple Silicon homebrew
        "/usr/local/bin/bun",    // Intel homebrew, manual install
        "/usr/bin/bun",
    ];
    for c in candidates {
        if std::path::Path::new(c).exists() {
            return Some(c.to_string());
        }
    }
    None
}
