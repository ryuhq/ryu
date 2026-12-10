//! Install: the lifecycle record of a new app and the provenance captured with it.
// test-exempt: moved verbatim out of plugins/lifecycle.rs by the module split; covered by lifecycle/tests/install_enable.rs.

use super::*;

// ── Operations ────────────────────────────────────────────────────────────────

/// Install an app: create a new [`PluginRecord`] with `enabled = false`.
///
/// Fails if the app is already installed. Callers that want idempotent
/// install-or-update should call [`install_app`] then [`update_app`] on
/// `AlreadyExists`.
///
/// # Built-in companions get their compiled-in bundle here
///
/// A built-in that ships a companion frame carries it as a compiled-in `*_UI_HTML`
/// const. The old seed wrote that bundle onto a disabled lifecycle record for every
/// opt-in companion, so the Store listed leaf-feature apps as "Installed (off)" out
/// of the box and uninstalling one did not survive a reboot. The bundle now travels
/// with the explicit install operation instead.
///
/// Sourcing the bundle at INSTALL time removes that coupling: an app can now be
/// absent from a fresh store and still mount a real UI the moment the user installs
/// and enables it. Best-effort by construction — a
/// failed `set_ui_code` must not fail the install (the record is the install; the
/// bundle is back-fillable and the companion backfill fills it on the next
/// boot), and a manifest with no compiled-in bundle is the overwhelming common case
/// and takes the `None` branch. The marketplace install sink
/// (`persist_installed_plugin`) calls `set_ui_code` with its verified descriptor
/// bundle AFTER this, so an explicit bundle still wins.
pub async fn install_app(store: &PluginStore, manifest: &PluginManifest) -> Result<PluginRecord> {
    // A manifest compiled into this binary describes itself: it came from the
    // build, not from a catalog. Everything else that reaches this entry point
    // arrived without an observed source, and says so by passing `None` — which
    // reads as untrusted, not as trusted-by-default. The catalog install path
    // calls `install_app_with_provenance` with what it actually saw.
    let provenance = if crate::plugins::builtins::is_exact_compiled_manifest(manifest) {
        Some(crate::plugins::isolation::PluginProvenance::builtin())
    } else {
        None
    };
    install_app_with_provenance(store, manifest, provenance.as_ref()).await
}

/// Capture the manifest binding for provenance observed through a trusted
/// install path, and register official packages for manifest reloads.
pub(crate) fn capture_provenance(
    manifest: &PluginManifest,
    provenance: &crate::plugins::isolation::PluginProvenance,
) -> crate::plugins::isolation::PluginProvenance {
    let mut captured = provenance.clone();
    if captured.signature_verified {
        captured.manifest_sha256 = Some(crate::plugins::isolation::manifest_sha256(manifest));
    }
    crate::plugins::builtins::record_verified_official_package(manifest, &captured);
    captured
}

/// Backfill the manifest binding for a legacy official install only after the
/// catalog has re-verified the same manifest bytes. A provenance row without a
/// digest is intentionally insufficient on its own: the writable package on
/// disk may have been replaced since the row was written.
pub(crate) fn reverified_provenance(
    manifest: &PluginManifest,
    catalog_manifest: &PluginManifest,
    provenance: &crate::plugins::isolation::PluginProvenance,
) -> Option<crate::plugins::isolation::PluginProvenance> {
    if provenance.source_id.as_deref()
        != Some(crate::plugins::isolation::OFFICIAL_MARKETPLACE_SOURCE_ID)
        || !provenance.signature_verified
        || crate::plugins::isolation::manifest_sha256(manifest)
            != crate::plugins::isolation::manifest_sha256(catalog_manifest)
    {
        return None;
    }
    Some(capture_provenance(catalog_manifest, provenance))
}

/// Install `manifest`, recording where it came from.
///
/// The provenance is the input to [`crate::plugins::isolation`]'s trust
/// resolution, and it is captured HERE — at install — rather than consulted live
/// when a sidecar spawns. A local isolation decision must not depend on network
/// reachability, because a fetch that fails open is a bypass.
pub async fn install_app_with_provenance(
    store: &PluginStore,
    manifest: &PluginManifest,
    provenance: Option<&crate::plugins::isolation::PluginProvenance>,
) -> Result<PluginRecord> {
    let provenance = provenance.map(|p| capture_provenance(manifest, p));
    // The ACL vocabulary is assembled from installed manifests and cached, so a
    // change to the installed set must drop it — otherwise an app's newly
    // declared permission levels stay unknown until restart and every grant
    // naming one is rejected as an unknown permission.
    crate::acl::invalidate_vocabulary();

    // Validate semver before persisting (the loader validates it too, but we
    // re-check here so the endpoint never persists a bad version).
    semver::Version::parse(&manifest.version).map_err(|e| {
        anyhow::anyhow!(
            "manifest version '{}' is not valid semver: {e}",
            manifest.version
        )
    })?;

    let record = store
        .insert_with_provenance(&manifest.id, &manifest.version, provenance.as_ref())
        .await
        .map_err(|e| anyhow::anyhow!("install failed: {e}"))?;

    if let Some(ui_code) = crate::plugins::builtins::is_exact_compiled_manifest(manifest)
        .then(|| super::seed::compiled_in_ui_code(&manifest.id))
        .flatten()
    {
        match store.set_ui_code(&manifest.id, Some(ui_code)).await {
            Ok(_) => tracing::info!(
                "install '{}': attached its compiled-in companion bundle ({} bytes)",
                manifest.id,
                ui_code.len()
            ),
            Err(e) => tracing::warn!(
                "install '{}': attaching the compiled-in companion bundle failed: {e}. The app \
                 is installed; its UI will mount as \"no interface\" until the next boot's \
                 companion-ui back-fill repairs the record.",
                manifest.id
            ),
        }
    }

    Ok(record)
}
