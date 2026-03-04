use serde::{Deserialize, Serialize};

use crate::audit::logger::AuditLogger;
use crate::guardian::evaluator::ActionEvent;
use crate::guardian::monitor::GuardianMonitor;
use crate::sandbox::escalation::IsolationLevel;
use crate::sandbox::manager::SandboxManager;

#[derive(Serialize)]
pub struct SandboxStatus {
    pub available_levels: Vec<String>,
}

#[tauri::command]
pub async fn sandbox_status(
    sandbox: tauri::State<'_, SandboxManager>,
) -> Result<SandboxStatus, String> {
    let levels = sandbox
        .available_levels()
        .iter()
        .map(|l| format!("{:?}", l))
        .collect();
    Ok(SandboxStatus {
        available_levels: levels,
    })
}

#[derive(Deserialize)]
pub struct GuardianEvalRequest {
    pub run_id: String,
    pub action_type: String,
    pub description: String,
    pub target: Option<String>,
    pub parameters: serde_json::Value,
}

#[derive(Serialize)]
pub struct GuardianEvalResponse {
    pub decision: String,
    pub severity: String,
    pub reason: String,
    pub matched_rule: Option<String>,
    pub current_isolation_level: Option<String>,
}

#[tauri::command]
pub async fn guardian_evaluate(
    request: GuardianEvalRequest,
    guardian: tauri::State<'_, GuardianMonitor>,
    audit: tauri::State<'_, AuditLogger>,
) -> Result<GuardianEvalResponse, String> {
    let action = ActionEvent {
        run_id: request.run_id,
        action_type: request.action_type,
        description: request.description,
        target: request.target,
        parameters: request.parameters,
    };

    let result = guardian
        .intercept(&action, Some(&audit))
        .map_err(|e| e.to_string())?;

    let current_level = guardian
        .current_level()
        .map(|l| format!("{:?}", l));

    Ok(GuardianEvalResponse {
        decision: format!("{:?}", result.decision),
        severity: format!("{:?}", result.severity),
        reason: result.reason,
        matched_rule: result.matched_rule,
        current_isolation_level: current_level,
    })
}

#[tauri::command]
pub async fn guardian_bind_run(
    isolation_level: String,
    guardian: tauri::State<'_, GuardianMonitor>,
) -> Result<(), String> {
    let level = parse_isolation_level(&isolation_level)?;
    guardian.bind_run(level);
    Ok(())
}

#[tauri::command]
pub async fn guardian_unbind_run(
    guardian: tauri::State<'_, GuardianMonitor>,
) -> Result<(), String> {
    guardian.unbind_run();
    Ok(())
}

fn parse_isolation_level(s: &str) -> Result<IsolationLevel, String> {
    match s.to_lowercase().as_str() {
        "process" => Ok(IsolationLevel::Process),
        "container" => Ok(IsolationLevel::Container),
        "microvm" | "micro_vm" => Ok(IsolationLevel::MicroVm),
        _ => Err(format!("Unknown isolation level: {}", s)),
    }
}
