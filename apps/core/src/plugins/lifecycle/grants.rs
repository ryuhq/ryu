//! Per-grant revocation on an app that is already enabled.
// test-exempt: moved verbatim out of plugins/lifecycle.rs by the module split; covered by lifecycle/tests/disable_grants.rs.

use super::*;

/// Set an ALREADY-ENABLED app's approved grants to an explicit subset — the
/// backend for per-grant revocation (a user turning off "use AI models" without
/// disabling the whole app). The desired set is re-validated through the Gateway
/// exactly like [`enable_app`], so:
///   - **Escalation is impossible**: every desired grant must be one the manifest
///     DECLARED (a client can't approve a grant the app never asked for), and the
///     Gateway still gets the final say (restoring a previously-denied grant stays
///     denied). Narrowing is always safe; widening back within the declared set
///     goes through the same policy gate.
///   - **No backdoor enable**: refuses unless the app is already enabled, so this
///     never bypasses the Gateway validation `enable_app` performs on first enable.
/// An empty `desired` is valid — the app stays enabled but every capability call
/// is denied (revoke-all without uninstalling).
pub async fn set_app_grants(
    store: &PluginStore,
    manifest: &PluginManifest,
    desired: &[String],
    gateway_base_url: &str,
    gateway_token: Option<&str>,
    http_client: &reqwest::Client,
) -> Result<PluginRecord, EnableError> {
    let record = store
        .get_record(&manifest.id)
        .await
        .map_err(EnableError::Other)?
        .ok_or_else(|| {
            EnableError::Other(anyhow::anyhow!("app '{}' is not installed", manifest.id))
        })?;
    // Security: only an already-enabled app may have its grants edited. Using this
    // on a disabled app would set `enabled = 1` while skipping the first-enable
    // Gateway gate — a backdoor enable. Force the caller through `enable_app` first.
    if !record.enabled {
        return Err(EnableError::Other(anyhow::anyhow!(
            "app '{}' must be enabled before its grants can be edited",
            manifest.id
        )));
    }
    // Escalation guard: every desired grant must be one the app DECLARED in its
    // manifest. A grant outside the declared set can never be approved here.
    let declared: std::collections::HashSet<&str> = manifest
        .permission_grants
        .iter()
        .chain(&manifest.optional_permission_grants)
        .map(String::as_str)
        .collect();
    for grant in desired {
        if !declared.contains(grant.as_str()) {
            return Err(EnableError::Other(anyhow::anyhow!(
                "grant '{grant}' is not declared by app '{}'",
                manifest.id
            )));
        }
    }
    // Re-validate the desired subset through the Gateway (same gate as enable), so
    // re-adding a grant the Gateway would deny stays denied. Narrowing passes
    // trivially. Fail-closed on an unreachable Gateway.
    let validation = validate_grants_via_gateway(
        desired,
        &manifest.id,
        gateway_base_url,
        gateway_token,
        http_client,
    )
    .await?;
    if !validation.all_approved {
        return Err(EnableError::GrantsDenied {
            plugin: manifest.id.clone(),
            denied: validation.denied,
        });
    }
    store
        .set_enabled(&manifest.id, &validation.approved)
        .await
        .map_err(EnableError::Other)?
        .ok_or_else(|| {
            EnableError::Other(anyhow::anyhow!(
                "app '{}' disappeared during grant update",
                manifest.id
            ))
        })
}
