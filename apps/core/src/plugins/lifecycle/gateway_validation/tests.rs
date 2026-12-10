//! Tests of the stub seam and of the Gateway answer parser, moved out of plugins/lifecycle.rs.

use super::*;

#[test]
fn administrative_audit_requires_explicit_validation_even_with_the_stub() {
    assert!(!stub_may_approve("usage:audit"));
    assert!(stub_may_approve("usage:read"));
}

/// Pins the arbitrary-code-execution set the release-build stub seam refuses.
///
/// Each of these grants ends in "a process the manifest chose gets executed", so
/// a shipped `RYU_STUB_GRANT_VALIDATION=1` that auto-approved any one of them
/// would be RCE. `mcp:server` was the door this test was written for: it was added
/// to gate manifest-declared MCP servers (which are spawned with the manifest's own
/// `command`/`args`) but was initially missed here, leaving the stub seam able to
/// approve it while it refused its two siblings.
#[test]
fn every_arbitrary_code_execution_grant_is_refused_by_the_release_stub() {
    for grant in [
        crate::sidecar::manifest_sidecar::GRANT_SIDECAR_PROCESS,
        crate::sidecar::external_runtime::GRANT_EXTERNAL_RUNTIME,
        crate::sidecar::mcp::GRANT_MCP_SERVER,
        crate::pi_config::app_extensions::GRANT_PI_EXTENSION,
    ] {
        assert!(
            is_arbitrary_code_execution_grant(grant),
            "'{grant}' spawns a manifest-chosen process, so the release-build stub \
                 seam must refuse it — add it to is_arbitrary_code_execution_grant"
        );
    }
}

/// The negative half: an ordinary data scope must NOT be swept into the refusal
/// set, or `RYU_STUB_GRANT_VALIDATION=1` would stop being a working test seam.
#[test]
fn ordinary_data_grants_are_not_treated_as_code_execution() {
    for grant in [
        "memory.read",
        "spaces.write",
        "model.chat",
        "tool:http-egress:api.exa.ai",
        "widget:render",
    ] {
        assert!(
            !is_arbitrary_code_execution_grant(grant),
            "'{grant}' does not spawn a process and must stay stub-approvable"
        );
    }
}

#[test]
fn grant_validation_requires_a_complete_partition_and_verdict() {
    let requested = vec!["a".to_owned(), "b".to_owned()];
    assert!(parse_grant_validation_response(
        &serde_json::json!({ "approved": ["a"], "denied": [], "all_approved": true }),
        &requested
    )
    .is_err());
    assert!(parse_grant_validation_response(
        &serde_json::json!({ "approved": ["a"], "denied": ["b"], "all_approved": false }),
        &requested
    )
    .is_ok());
}
