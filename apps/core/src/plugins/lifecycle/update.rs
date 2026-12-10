//! Update: the semver gate, the store transition and the dependency closure of an update.
// test-exempt: moved verbatim out of plugins/lifecycle.rs by the module split; covered by lifecycle/tests/update_semver.rs.

use super::*;

/// Whether a requested update needs the store transition or is a no-op.
#[derive(Debug, PartialEq, Eq)]
pub enum UpdatePlan {
    /// The requested version equals the installed one: nothing to write.
    NoOp,
    /// The requested version is newer (or `force` allowed a downgrade): perform
    /// the version + `ui_code` transition.
    Proceed,
}

/// Decide whether an update from `installed_version` to `requested_version` may
/// proceed, WITHOUT touching the store.
///
/// The single semver gate shared by the store transition ([`update_app`]) and the
/// server handler's pre-mutation pre-check, so the downgrade rule and the
/// same-version no-op have exactly one definition. Refuses a downgrade
/// (new < installed) unless `force = true`.
pub fn plan_update(
    installed_version: &str,
    requested_version: &str,
    force: bool,
) -> Result<UpdatePlan, UpdateError> {
    let installed_ver = semver::Version::parse(installed_version).map_err(|e| {
        UpdateError::Other(anyhow::anyhow!(
            "installed version '{installed_version}' is not valid semver: {e}"
        ))
    })?;
    let new_ver = semver::Version::parse(requested_version).map_err(|e| {
        UpdateError::Other(anyhow::anyhow!(
            "new version '{requested_version}' is not valid semver: {e}"
        ))
    })?;

    if !force && new_ver < installed_ver {
        return Err(UpdateError::Downgrade {
            installed: installed_version.to_owned(),
            requested: requested_version.to_owned(),
        });
    }
    if new_ver == installed_ver {
        return Ok(UpdatePlan::NoOp);
    }
    Ok(UpdatePlan::Proceed)
}

/// Update an app to a new, **already-verified** manifest version, persisting the
/// new version AND its bundled `ui_code`.
///
/// # Security contract — the caller MUST have re-verified this manifest
///
/// This is the STORE half of an update; it performs no signature / `ui_code`
/// verification of its own. That verification lives in the catalog resolve path
/// the server handler drives (`resolve_plugin_from_catalog` → `install_descriptor`,
/// the SAME ed25519 signature + `ui_code_sha256` integrity checks that `install`
/// runs). Callers MUST pass only a `(manifest, ui_code)` pair
/// that path returned — never an unverified or merely-loaded manifest — so an
/// update can never swap in unverified code the way the old `set_version`-only
/// path could.
///
/// # What it does
///
/// - Refuses a downgrade (new < installed) unless `force = true` ([`plan_update`]).
/// - Same version: no-op, returns the current record (no write).
/// - Otherwise: one [`PluginStore::apply_update`] write commits the new version,
///   the grants reconciled against the new manifest, and the `ui_code` together,
///   so a failure or crash part-way cannot leave the new version recorded over
///   the old code (which would make every retry a same-version no-op). The
///   `enabled` bit is untouched, so a disabled app stays disabled and the update
///   never silently (re-)enables; approved grants survive unless the new manifest
///   no longer declares them. The `ui_code` is replaced with whatever the verified
///   descriptor carried (`None` for a manifest-only / unsigned version, which
///   correctly clears any stale bundled code).
///
/// Does NOT enable a disabled app; the caller runs [`enable_app`] afterwards if it
/// wants the new version active.
pub async fn update_app(
    store: &PluginStore,
    manifest: &PluginManifest,
    ui_code: Option<&str>,
    force: bool,
) -> Result<PluginRecord, UpdateError> {
    let record = store
        .get_record(&manifest.id)
        .await
        .map_err(UpdateError::Other)?
        .ok_or_else(|| {
            UpdateError::Other(anyhow::anyhow!("app '{}' is not installed", manifest.id))
        })?;

    match plan_update(&record.version, &manifest.version, force)? {
        UpdatePlan::NoOp => return Ok(record),
        UpdatePlan::Proceed => {}
    }

    // Reconcile persisted approvals against the new manifest: a removed
    // declaration revokes the old capability immediately. Grants are rewritten
    // only when something was revoked, as before.
    let reconciled_grants = manifest.approved_permission_grants(&record.approved_grants);
    let grants_update = (reconciled_grants.len() != record.approved_grants.len())
        .then_some(reconciled_grants.as_slice());
    store
        .apply_update(&manifest.id, &manifest.version, grants_update, ui_code)
        .await
        .map_err(UpdateError::Other)?
        .ok_or_else(|| {
            UpdateError::Other(anyhow::anyhow!(
                "app '{}' disappeared during update",
                manifest.id
            ))
        })
}

/// Plan which **new** dependencies an update must install.
///
/// Given the target's NEW manifest (`target`), the currently-installed manifests,
/// and the manifests freshly resolved from the catalog for the target's declared
/// dependencies (`fetched`), returns the dependency manifests to install in
/// topological order — the **target itself EXCLUDED** (an update is not a reinstall
/// of the target) and anything already installed subtracted.
///
/// It roots the closure at the NEW manifest by dropping the OLD target from the
/// installed set (so the resolver sees the NEW dependency edges, not the stale ones
/// the loaded manifest carried) and adding the NEW manifest to the fetched set, then
/// delegates all ordering / cycle / `min_version` decisions to the ONE resolver
/// ([`crate::plugins::catalog::plan_install_closure`]). A version bump that raises an
/// already-installed dependency's `min_version` beyond what is present surfaces as
/// that resolver's typed [`DependencyError::VersionMismatch`] (installed always wins
/// over fetched, so the update never silently downgrades a shared dependency).
pub fn plan_update_dep_closure(
    target: &PluginManifest,
    installed: &[PluginManifest],
    fetched: &[PluginManifest],
) -> Result<Vec<PluginManifest>, DependencyError> {
    let installed_minus_target: Vec<PluginManifest> = installed
        .iter()
        .filter(|m| m.id != target.id)
        .cloned()
        .collect();
    let mut fetched_plus_target: Vec<PluginManifest> = fetched.to_vec();
    fetched_plus_target.push(target.clone());

    let order = crate::plugins::catalog::plan_install_closure(
        &target.id,
        &installed_minus_target,
        &fetched_plus_target,
    )?;
    Ok(order.into_iter().filter(|m| m.id != target.id).collect())
}
