use std::sync::Mutex;

use crate::audit::logger::AuditLogger;
use crate::error::AppError;
use crate::guardian::evaluator::{ActionEvent, EvaluationResult, GuardianDecision, RuleEvaluator};
use crate::sandbox::escalation::{EscalationReason, EscalationStateMachine, IsolationLevel};

/// The guardian monitor intercepts actions, evaluates them, logs decisions,
/// and triggers escalation when needed.
pub struct GuardianMonitor {
    evaluator: RuleEvaluator,
    escalation: Mutex<Option<EscalationStateMachine>>,
}

impl GuardianMonitor {
    pub fn new() -> Self {
        Self {
            evaluator: RuleEvaluator::new(),
            escalation: Mutex::new(None),
        }
    }

    /// Bind the monitor to a run's escalation state machine.
    pub fn bind_run(&self, initial_level: IsolationLevel) {
        *self.escalation.lock().unwrap() = Some(EscalationStateMachine::new(initial_level));
    }

    /// Unbind the current run (clear escalation state).
    pub fn unbind_run(&self) {
        *self.escalation.lock().unwrap() = None;
    }

    /// Evaluate an action and return the decision.
    /// If the decision is Escalate, the internal escalation state machine advances.
    pub fn intercept(
        &self,
        action: &ActionEvent,
        audit: Option<&AuditLogger>,
    ) -> Result<EvaluationResult, AppError> {
        let result = self.evaluator.evaluate(action);

        // Audit the evaluation
        if let Some(audit) = audit {
            audit.log(
                "guardian_evaluation",
                serde_json::json!({
                    "run_id": action.run_id,
                    "action_type": action.action_type,
                    "description": action.description,
                    "decision": format!("{:?}", result.decision),
                    "severity": format!("{:?}", result.severity),
                    "reason": result.reason,
                    "matched_rule": result.matched_rule,
                }),
            );
        }

        // Handle escalation
        if result.decision == GuardianDecision::Escalate {
            let mut guard = self.escalation.lock().unwrap();
            if let Some(sm) = guard.as_mut() {
                let target = next_level(sm.current());
                if let Some(target) = target {
                    let _ = sm.escalate(
                        target,
                        EscalationReason::GuardianFlag {
                            description: result.reason.clone(),
                        },
                    );

                    if let Some(audit) = audit {
                        audit.log(
                            "guardian_escalation",
                            serde_json::json!({
                                "run_id": action.run_id,
                                "to": format!("{:?}", target),
                                "reason": result.reason,
                            }),
                        );
                    }
                }
            }
        }

        Ok(result)
    }

    /// Get the current isolation level for the bound run.
    pub fn current_level(&self) -> Option<IsolationLevel> {
        self.escalation
            .lock()
            .unwrap()
            .as_ref()
            .map(|sm| sm.current())
    }
}

/// Get the next isolation level up, or None if already at max.
fn next_level(current: IsolationLevel) -> Option<IsolationLevel> {
    match current {
        IsolationLevel::Process => Some(IsolationLevel::Container),
        IsolationLevel::Container => Some(IsolationLevel::MicroVm),
        IsolationLevel::MicroVm => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_action(run_id: &str, description: &str) -> ActionEvent {
        ActionEvent {
            run_id: run_id.into(),
            action_type: "tool_call".into(),
            description: description.into(),
            target: None,
            parameters: serde_json::json!({}),
        }
    }

    #[test]
    fn intercept_allows_safe_action() {
        let monitor = GuardianMonitor::new();
        monitor.bind_run(IsolationLevel::Process);

        let result = monitor
            .intercept(&make_action("run-1", "read file: src/main.rs"), None)
            .unwrap();
        assert_eq!(result.decision, GuardianDecision::Allow);
        assert_eq!(monitor.current_level(), Some(IsolationLevel::Process));
    }

    #[test]
    fn intercept_blocks_dangerous_action() {
        let monitor = GuardianMonitor::new();
        monitor.bind_run(IsolationLevel::Process);

        let result = monitor
            .intercept(&make_action("run-1", "execute: rm -rf /"), None)
            .unwrap();
        assert_eq!(result.decision, GuardianDecision::Block);
    }

    #[test]
    fn intercept_escalates_and_advances_level() {
        let monitor = GuardianMonitor::new();
        monitor.bind_run(IsolationLevel::Process);

        let result = monitor
            .intercept(&make_action("run-1", "execute: sudo apt install"), None)
            .unwrap();
        assert_eq!(result.decision, GuardianDecision::Escalate);
        assert_eq!(monitor.current_level(), Some(IsolationLevel::Container));
    }

    #[test]
    fn unbind_clears_state() {
        let monitor = GuardianMonitor::new();
        monitor.bind_run(IsolationLevel::Process);
        assert!(monitor.current_level().is_some());

        monitor.unbind_run();
        assert!(monitor.current_level().is_none());
    }
}
