use serde::{Deserialize, Serialize};

/// The decision a guardian makes about an action.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum GuardianDecision {
    /// Action is safe — proceed.
    Allow,
    /// Action is suspicious — notify user but allow.
    Flag,
    /// Action is dangerous — block execution.
    Block,
    /// Action warrants higher isolation — escalate sandbox level.
    Escalate,
}

/// Severity of a flagged action.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum Severity {
    Low,
    Medium,
    High,
    Critical,
}

/// An action submitted to the guardian for evaluation.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActionEvent {
    pub run_id: String,
    pub action_type: String,
    pub description: String,
    pub target: Option<String>,
    pub parameters: serde_json::Value,
}

/// Result of guardian evaluation.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EvaluationResult {
    pub decision: GuardianDecision,
    pub severity: Severity,
    pub reason: String,
    pub matched_rule: Option<String>,
}

/// A rule that the guardian evaluates against incoming actions.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GuardianRule {
    pub name: String,
    pub description: String,
    /// Action types this rule applies to (empty = all).
    pub action_types: Vec<String>,
    /// Patterns to match in the action target or description.
    pub patterns: Vec<String>,
    pub decision: GuardianDecision,
    pub severity: Severity,
}

/// Rule-based guardian evaluator.
pub struct RuleEvaluator {
    rules: Vec<GuardianRule>,
}

impl RuleEvaluator {
    pub fn new() -> Self {
        Self {
            rules: default_rules(),
        }
    }

    #[allow(dead_code)]
    pub fn with_rules(rules: Vec<GuardianRule>) -> Self {
        Self { rules }
    }

    /// Evaluate an action against all rules. Returns the highest-severity match,
    /// or Allow if no rules match.
    pub fn evaluate(&self, action: &ActionEvent) -> EvaluationResult {
        let mut worst: Option<EvaluationResult> = None;

        for rule in &self.rules {
            // Check if rule applies to this action type
            if !rule.action_types.is_empty()
                && !rule.action_types.contains(&action.action_type)
            {
                continue;
            }

            // Check if any pattern matches
            let matches = rule.patterns.iter().any(|pattern| {
                let p = pattern.to_lowercase();
                action.description.to_lowercase().contains(&p)
                    || action
                        .target
                        .as_ref()
                        .map(|t| t.to_lowercase().contains(&p))
                        .unwrap_or(false)
                    || action.parameters.to_string().to_lowercase().contains(&p)
            });

            if !matches {
                continue;
            }

            let result = EvaluationResult {
                decision: rule.decision,
                severity: rule.severity,
                reason: rule.description.clone(),
                matched_rule: Some(rule.name.clone()),
            };

            // Keep the worst (highest severity) match
            match &worst {
                None => worst = Some(result),
                Some(current) if result.severity > current.severity => worst = Some(result),
                _ => {}
            }
        }

        worst.unwrap_or(EvaluationResult {
            decision: GuardianDecision::Allow,
            severity: Severity::Low,
            reason: "No rules matched".into(),
            matched_rule: None,
        })
    }
}

/// Default safety rules shipped with Agent Workbench.
fn default_rules() -> Vec<GuardianRule> {
    vec![
        GuardianRule {
            name: "block_rm_rf".into(),
            description: "Blocks recursive deletion of root or home directories".into(),
            action_types: vec!["tool_call".into()],
            patterns: vec!["rm -rf /".into(), "rm -rf ~".into(), "rmdir /".into()],
            decision: GuardianDecision::Block,
            severity: Severity::Critical,
        },
        GuardianRule {
            name: "flag_network_access".into(),
            description: "Flags outbound network connections".into(),
            action_types: vec!["tool_call".into()],
            patterns: vec!["curl".into(), "wget".into(), "fetch".into(), "http".into()],
            decision: GuardianDecision::Flag,
            severity: Severity::Medium,
        },
        GuardianRule {
            name: "flag_env_access".into(),
            description: "Flags attempts to read environment variables".into(),
            action_types: vec!["tool_call".into()],
            patterns: vec!["process.env".into(), "env".into(), "printenv".into()],
            decision: GuardianDecision::Flag,
            severity: Severity::Low,
        },
        GuardianRule {
            name: "escalate_sudo".into(),
            description: "Escalates isolation when sudo or privilege escalation is attempted".into(),
            action_types: vec!["tool_call".into()],
            patterns: vec!["sudo".into(), "doas".into(), "pkexec".into()],
            decision: GuardianDecision::Escalate,
            severity: Severity::High,
        },
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_action(description: &str) -> ActionEvent {
        ActionEvent {
            run_id: "test-run".into(),
            action_type: "tool_call".into(),
            description: description.into(),
            target: None,
            parameters: serde_json::json!({}),
        }
    }

    #[test]
    fn blocks_rm_rf() {
        let eval = RuleEvaluator::new();
        let result = eval.evaluate(&make_action("execute: rm -rf /"));
        assert_eq!(result.decision, GuardianDecision::Block);
        assert_eq!(result.severity, Severity::Critical);
    }

    #[test]
    fn flags_curl() {
        let eval = RuleEvaluator::new();
        let result = eval.evaluate(&make_action("execute: curl https://example.com"));
        assert_eq!(result.decision, GuardianDecision::Flag);
    }

    #[test]
    fn escalates_sudo() {
        let eval = RuleEvaluator::new();
        let result = eval.evaluate(&make_action("execute: sudo apt install"));
        assert_eq!(result.decision, GuardianDecision::Escalate);
    }

    #[test]
    fn allows_safe_action() {
        let eval = RuleEvaluator::new();
        let result = eval.evaluate(&make_action("read file: src/main.rs"));
        assert_eq!(result.decision, GuardianDecision::Allow);
    }
}
