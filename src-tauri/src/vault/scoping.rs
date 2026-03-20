use crate::vault::schema::{EncryptedEntry, SecretScope};

/// Check whether a secret entry is accessible from the given scope.
#[allow(dead_code)]
pub fn is_accessible(entry: &EncryptedEntry, scope: &SecretScope) -> bool {
    is_accessible_by_scope(&entry.metadata.scope, scope)
}

/// Check scope-level access without needing the full EncryptedEntry.
/// A secret is accessible if:
/// - Its workspace matches, AND
/// - It has no project restriction, OR its project matches.
#[allow(dead_code)]
pub fn is_accessible_by_scope(entry_scope: &SecretScope, request_scope: &SecretScope) -> bool {
    if entry_scope.workspace_id != request_scope.workspace_id {
        return false;
    }

    match (&entry_scope.project_id, &request_scope.project_id) {
        (None, _) => true,
        (Some(entry_proj), Some(req_proj)) => entry_proj == req_proj,
        (Some(_), None) => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault::schema::*;
    use chrono::Utc;
    use uuid::Uuid;

    fn make_entry(workspace: &str, project: Option<&str>) -> EncryptedEntry {
        EncryptedEntry {
            id: Uuid::new_v4(),
            metadata: EntryMetadata {
                name: "test".into(),
                scope: SecretScope {
                    workspace_id: workspace.into(),
                    project_id: project.map(String::from),
                },
                created_at: Utc::now(),
                updated_at: Utc::now(),
            },
            kem_ct: vec![],
            nonce: vec![],
            ciphertext: vec![],
        }
    }

    #[test]
    fn workspace_wide_accessible() {
        let entry = make_entry("ws1", None);
        let scope = SecretScope {
            workspace_id: "ws1".into(),
            project_id: Some("proj-a".into()),
        };
        assert!(is_accessible(&entry, &scope));
    }

    #[test]
    fn wrong_workspace_denied() {
        let entry = make_entry("ws1", None);
        let scope = SecretScope {
            workspace_id: "ws2".into(),
            project_id: None,
        };
        assert!(!is_accessible(&entry, &scope));
    }

    #[test]
    fn project_scoped_matching() {
        let entry = make_entry("ws1", Some("proj-a"));
        let scope = SecretScope {
            workspace_id: "ws1".into(),
            project_id: Some("proj-a".into()),
        };
        assert!(is_accessible(&entry, &scope));
    }

    #[test]
    fn project_scoped_no_project_denied() {
        let entry = make_entry("ws1", Some("proj-a"));
        let scope = SecretScope {
            workspace_id: "ws1".into(),
            project_id: None,
        };
        assert!(!is_accessible(&entry, &scope));
    }
}
