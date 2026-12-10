//! The Gateway grant validation call and its stub seam.

use super::*;

// ── Gateway grant validation ──────────────────────────────────────────────────

/// Call the Gateway's `/v1/grants/validate` to authorise the grants declared
/// in the manifest.
///
/// ## Stub mode
///
/// When `RYU_STUB_GRANT_VALIDATION=1` is set (or the Gateway endpoint does not
/// yet exist), this function returns an allow-all result. The stub is explicit
/// and logged so it is visible in tests and operator logs. This is the noted
/// seam: full Gateway-side storage is the Gateway's concern.
pub(in crate::plugins) async fn validate_grants_via_gateway(
    grants: &[String],
    app_id: &str,
    gateway_base_url: &str,
    gateway_token: Option<&str>,
    http_client: &reqwest::Client,
) -> Result<GrantValidationResult, EnableError> {
    // Empty grant list — nothing to validate, always allow.
    if grants.is_empty() {
        return Ok(GrantValidationResult {
            approved: vec![],
            denied: vec![],
            all_approved: true,
        });
    }

    // Stub mode: opt-in allow-all for environments where the Gateway endpoint
    // is not yet available. Always logged at WARN so it is visible. In a RELEASE
    // build the stub seam never approves an arbitrary-code-execution grant
    // (`sidecar:process`, `runtime:external`): a shipped/misconfigured
    // `RYU_STUB_GRANT_VALIDATION=1`
    // must not become unsandboxed node-sidecar RCE. Debug builds (the integration
    // harness) keep the full allow-all so node-sidecar spawn tests still exercise
    // the path.
    if is_stub_mode() {
        let (approved, denied): (Vec<String>, Vec<String>) =
            grants.iter().cloned().partition(|g| stub_may_approve(g));
        if !denied.is_empty() {
            tracing::warn!(
                app_id,
                denied = ?denied,
                "grant validation: stub mode refused arbitrary-code-execution grant(s) in a release build"
            );
        }
        tracing::warn!(
            app_id,
            grants = ?approved,
            "grant validation: RYU_STUB_GRANT_VALIDATION=1 — allowing grants without Gateway check (stub seam)"
        );
        let all_approved = denied.is_empty();
        return Ok(GrantValidationResult {
            approved,
            denied,
            all_approved,
        });
    }

    let url = format!(
        "{}/v1/grants/validate",
        gateway_base_url.trim_end_matches('/')
    );

    let body = json!({
        "app_id": app_id,
        "grants": grants,
    });

    let mut req = http_client
        .post(&url)
        .timeout(std::time::Duration::from_secs(5))
        .json(&body);
    if let Some(token) = gateway_token {
        req = req.bearer_auth(token);
    }

    let resp = req
        .send()
        .await
        .map_err(|e| EnableError::GatewayUnreachable {
            reason: e.to_string(),
        })?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body_text = resp.text().await.unwrap_or_default();
        return Err(EnableError::GatewayUnreachable {
            reason: format!("Gateway returned {status}: {body_text}"),
        });
    }

    let result: serde_json::Value =
        resp.json()
            .await
            .map_err(|e| EnableError::GatewayUnreachable {
                reason: format!("invalid JSON from Gateway: {e}"),
            })?;

    parse_grant_validation_response(&result, grants).map_err(|reason| {
        EnableError::GatewayUnreachable {
            reason: format!("invalid grant validation response: {reason}"),
        }
    })
}

fn parse_grant_validation_response(
    result: &serde_json::Value,
    requested: &[String],
) -> Result<GrantValidationResult, String> {
    let approved: Vec<String> = result
        .get("approved")
        .and_then(|value| serde_json::from_value(value.clone()).ok())
        .ok_or_else(|| "approved must be an array".to_owned())?;
    let denied: Vec<String> = result
        .get("denied")
        .and_then(|value| serde_json::from_value(value.clone()).ok())
        .ok_or_else(|| "denied must be an array".to_owned())?;
    let all_approved = result
        .get("all_approved")
        .and_then(serde_json::Value::as_bool)
        .ok_or_else(|| "all_approved must be a boolean".to_owned())?;

    let requested: std::collections::HashSet<&str> = requested.iter().map(String::as_str).collect();
    let mut seen = std::collections::HashSet::new();
    for grant in approved.iter().chain(denied.iter()) {
        if !requested.contains(grant.as_str()) || !seen.insert(grant.as_str()) {
            return Err("approved and denied must partition the requested grants".to_owned());
        }
    }
    if seen.len() != requested.len() || all_approved != denied.is_empty() {
        return Err("grant validation response does not cover every requested grant".to_owned());
    }

    Ok(GrantValidationResult {
        approved,
        denied,
        all_approved,
    })
}

fn is_stub_mode() -> bool {
    match std::env::var(ENV_STUB_GRANTS) {
        Ok(v) => matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes"),
        Err(_) => false,
    }
}

/// Whether the stub allow-all seam may auto-approve `grant`. In a RELEASE build it
/// refuses every arbitrary-code-execution grant — `sidecar:process` (download +
/// spawn an unsandboxed managed process from a manifest), `runtime:external`
/// (create a venv and `pip install` a manifest's declared packages), and
/// `mcp:server` (register a manifest-declared MCP server, which is spawned with
/// the manifest's own `command`/`args` on the next tool listing) — so a
/// misconfigured `RYU_STUB_GRANT_VALIDATION=1` cannot become RCE by any of them;
/// in a debug build (integration harness) every grant is allowed so node-sidecar
/// tests still spawn.
///
/// They are listed together deliberately: the Gateway's capability grammar
/// reserves the `sidecar`, `runtime` and `mcp` namespaces for the same reason, and
/// a stub seam that refused only some of them would be the softest door. Any FUTURE
/// grant that ends in "a process the manifest chose gets executed" belongs here too
/// — that is the membership rule for this list, not the specific three.
fn stub_may_approve(grant: &str) -> bool {
    grant != "usage:audit"
        && !(cfg!(not(debug_assertions)) && is_arbitrary_code_execution_grant(grant))
}

/// The membership rule behind [`stub_may_approve`], split out so it is testable on
/// its own. [`stub_may_approve`] itself cannot be meaningfully asserted from the test
/// suite: it is gated on `cfg!(not(debug_assertions))`, which is always false under
/// `cargo test`, so every grant looks approvable there and a test would pass whether
/// or not a grant is on this list. Testing the predicate directly is what actually
/// pins the set.
///
/// A grant belongs here when holding it means "a process of the manifest's own
/// choosing gets executed":
///   - `sidecar:process`  — download + spawn an unsandboxed managed process
///   - `runtime:external` — create a venv and `pip install` declared packages
///   - `mcp:server`       — register a manifest-declared MCP server, which is spawned
///                          with the manifest's `command`/`args` on the next tool listing
///   - `pi:extension`     — write a manifest-declared TypeScript file into the managed
///                          Pi's extensions dir, where the agent process loads it
///                          UNSANDBOXED on its next boot
fn is_arbitrary_code_execution_grant(grant: &str) -> bool {
    grant == crate::sidecar::manifest_sidecar::GRANT_SIDECAR_PROCESS
        || grant == crate::sidecar::external_runtime::GRANT_EXTERNAL_RUNTIME
        || grant == crate::sidecar::mcp::GRANT_MCP_SERVER
        || grant == crate::pi_config::app_extensions::GRANT_PI_EXTENSION
}

#[cfg(test)]
mod tests;
