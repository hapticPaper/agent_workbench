use serde::{Deserialize, Serialize};

use crate::error::AppError;

/// Isolation levels ordered by increasing restriction.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub enum IsolationLevel {
    /// Child process with restricted env and filesystem controls.
    Process,
    /// Docker/Podman container with resource limits and network policy.
    Container,
    /// MicroVM (Firecracker/Cloud Hypervisor) — maximum isolation.
    MicroVm,
}

/// Reason for an escalation event.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EscalationEvent {
    pub from: IsolationLevel,
    pub to: IsolationLevel,
    pub reason: EscalationReason,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum EscalationReason {
    /// User explicitly requested a higher isolation level.
    UserRequest,
    /// Guardian flagged risky behavior and escalated.
    GuardianFlag { description: String },
    /// Policy rule triggered automatic escalation.
    PolicyRule { rule: String },
}

/// State machine for isolation level transitions.
/// Only allows escalation (up), never de-escalation during a run.
pub struct EscalationStateMachine {
    current: IsolationLevel,
    history: Vec<EscalationEvent>,
}

impl EscalationStateMachine {
    pub fn new(initial: IsolationLevel) -> Self {
        Self {
            current: initial,
            history: vec![],
        }
    }

    pub fn current(&self) -> IsolationLevel {
        self.current
    }

    #[allow(dead_code)]
    pub fn history(&self) -> &[EscalationEvent] {
        &self.history
    }

    /// Attempt to escalate to a higher isolation level.
    /// Returns `Ok(true)` if escalated, `Ok(false)` if already at or above target.
    /// Returns `Err` if attempting to de-escalate.
    pub fn escalate(
        &mut self,
        target: IsolationLevel,
        reason: EscalationReason,
    ) -> Result<bool, AppError> {
        if target < self.current {
            return Err(AppError::Sandbox(format!(
                "Cannot de-escalate from {:?} to {:?}",
                self.current, target
            )));
        }

        if target == self.current {
            return Ok(false); // already at this level
        }

        let event = EscalationEvent {
            from: self.current,
            to: target,
            reason,
        };

        log::info!(
            "[escalation] {:?} → {:?}: {:?}",
            event.from,
            event.to,
            event.reason
        );

        self.current = target;
        self.history.push(event);
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn escalation_up_works() {
        let mut sm = EscalationStateMachine::new(IsolationLevel::Process);
        assert_eq!(sm.current(), IsolationLevel::Process);

        let escalated = sm
            .escalate(IsolationLevel::Container, EscalationReason::UserRequest)
            .unwrap();
        assert!(escalated);
        assert_eq!(sm.current(), IsolationLevel::Container);
        assert_eq!(sm.history().len(), 1);
    }

    #[test]
    fn escalation_same_level_noop() {
        let mut sm = EscalationStateMachine::new(IsolationLevel::Container);
        let escalated = sm
            .escalate(IsolationLevel::Container, EscalationReason::UserRequest)
            .unwrap();
        assert!(!escalated);
        assert!(sm.history().is_empty());
    }

    #[test]
    fn de_escalation_fails() {
        let mut sm = EscalationStateMachine::new(IsolationLevel::Container);
        let result = sm.escalate(IsolationLevel::Process, EscalationReason::UserRequest);
        assert!(result.is_err());
    }

    #[test]
    fn multi_step_escalation() {
        let mut sm = EscalationStateMachine::new(IsolationLevel::Process);
        sm.escalate(
            IsolationLevel::Container,
            EscalationReason::GuardianFlag {
                description: "Suspicious file access".into(),
            },
        )
        .unwrap();
        sm.escalate(
            IsolationLevel::MicroVm,
            EscalationReason::PolicyRule {
                rule: "max_tool_calls_exceeded".into(),
            },
        )
        .unwrap();
        assert_eq!(sm.current(), IsolationLevel::MicroVm);
        assert_eq!(sm.history().len(), 2);
    }
}
