//! Enable: resolve the dependency graph, validate every grant through the Gateway, then flip.
// test-exempt: moved verbatim out of plugins/lifecycle.rs by the module split; covered by lifecycle/tests/install_enable.rs and lifecycle/tests/dependencies.rs.

use super::*;

/// Enable an app **and its dependencies**, in topological order.
///
/// `all_manifests` is the full set of loaded manifests (typically
/// `state.app_manifests`); this function filters it down to the *installed* set
/// itself, so a caller can never get that filter wrong.
///
/// # Order of operations (the safety contract): resolve → validate → flip
///
/// The whole call is **all-or-nothing**. Three phases, in this order, and no
/// phase starts until the one before it has succeeded for *every* plugin:
///
/// 1. **Resolve the whole graph.** A missing dependency, a version that is too
///    low, or a cycle fails here — before anything else happens.
/// 2. **Validate every plugin's grants through the Gateway**, target AND every
///    not-yet-enabled dependency, each against its *own* declared grants (an
///    auto-enabled dependency never inherits the target's approval — auto-enable
///    is a convenience, not a policy bypass). A denial or an unreachable Gateway
///    aborts here, with **zero** enabled bits flipped and **zero** grants
///    persisted.
/// 3. **Flip the enabled bits**, dependencies first in topological order, target
///    last. If a store write fails partway, every bit this call already flipped
///    is rolled back before returning.
///
/// Phase 2 is what makes the dominant failure mode safe: the target is enabled
/// LAST, so a one-pass "validate-then-flip-each" would leave every dependency
/// enabled-with-grants-persisted whenever the *target's* grants get denied — an
/// operation that reports failure but silently turned things on. It would also
/// desync from the caller, which only runs its activation side effects
/// (`activate_plugin`: runnable registration, policy flags, sidecars) on the `Ok`
/// path — so those dependencies would be enabled-but-dead until the next restart.
///
/// A plugin with no `requires` behaves exactly as before: one grant validation,
/// one `set_enabled`, and an [`EnableOutcome`] whose `dependencies` is empty.
///
/// Fails closed on Gateway errors — the app stays disabled with a clear error.
/// Plan an enable without changing the plugin store.
///
/// The plan runs the same dependency, capability, and Gateway-grant validation
/// as a live enable. The returned records are projected post-enable records;
/// callers must not treat them as persisted state.
pub async fn plan_enable_app(
    store: &PluginStore,
    manifest: &PluginManifest,
    all_manifests: &[PluginManifest],
    gateway_base_url: &str,
    gateway_token: Option<&str>,
    http_client: &reqwest::Client,
) -> Result<EnableOutcome, EnableError> {
    enable_app_inner(
        store,
        manifest,
        all_manifests,
        gateway_base_url,
        gateway_token,
        http_client,
        true,
    )
    .await
}

pub async fn enable_app(
    store: &PluginStore,
    manifest: &PluginManifest,
    all_manifests: &[PluginManifest],
    gateway_base_url: &str,
    gateway_token: Option<&str>,
    http_client: &reqwest::Client,
) -> Result<EnableOutcome, EnableError> {
    enable_app_inner(
        store,
        manifest,
        all_manifests,
        gateway_base_url,
        gateway_token,
        http_client,
        false,
    )
    .await
}

async fn enable_app_inner(
    store: &PluginStore,
    manifest: &PluginManifest,
    all_manifests: &[PluginManifest],
    gateway_base_url: &str,
    gateway_token: Option<&str>,
    http_client: &reqwest::Client,
    dry_run: bool,
) -> Result<EnableOutcome, EnableError> {
    // The ACL vocabulary is assembled from installed manifests and cached, so a
    // change to the installed set must drop it — otherwise an app's newly
    // declared permission levels stay unknown until restart and every grant
    // naming one is rejected as an unknown permission.
    crate::acl::invalidate_vocabulary();

    // Check that the app is installed.
    let _record = store
        .get_record(&manifest.id)
        .await
        .map_err(EnableError::Other)?
        .ok_or_else(|| {
            EnableError::Other(anyhow::anyhow!("app '{}' is not installed", manifest.id))
        })?;

    // RAW records: the lifecycle edits the user's real choices, so it must see
    // them even while Safe Mode is masking them off for the runtime. Resolving a
    // dependency graph against the mask would read every dep as disabled and
    // cascade-enable the world.
    let records = store.list_all_records().await.map_err(EnableError::Other)?;

    // The graph resolves over the INSTALLED manifests (see `graph`'s module
    // contract): a declared dependency that is not installed must surface as
    // `MissingDependency`, not silently resolve against a merely-loaded manifest.
    let installed_ids: std::collections::HashSet<&str> =
        records.iter().map(|r| r.id.as_str()).collect();
    let mut installed: Vec<PluginManifest> = all_manifests
        .iter()
        .filter(|m| installed_ids.contains(m.id.as_str()))
        .cloned()
        .collect();
    // The manifest we were handed is authoritative for the target (and we just
    // confirmed it IS installed), so make sure the graph can see it even if the
    // caller's `all_manifests` snapshot does not carry it.
    if !installed.iter().any(|m| m.id == manifest.id) {
        installed.push(manifest.clone());
    }

    // ── Phase 1: resolve ──────────────────────────────────────────────────────
    // Resolve the full enable order BEFORE touching any enabled bit. Missing /
    // version-mismatched / cyclic dependencies all fail here, so a failed enable
    // never leaves the system half-enabled.
    //
    // Capability edges (`requires.capabilities`) are lowered to concrete app-id
    // edges against the installed set + active bindings FIRST, so the graph pulls
    // each bound provider into the enable order transitively (as an ordinary app
    // dep). Lowering silently skips an unbindable capability; the explicit refusal
    // is the binding-validation pass below, which surfaces the real cause
    // (Unprovided / Ambiguous / version) instead of a downstream MissingDependency.
    let binding_cfg = super::binding::active_config();
    let lowered = super::binding::lower_manifests(&installed, &binding_cfg);
    let order = graph::resolve_enable_order(&manifest.id, &lowered)?;

    // Capability governance gate. Bindings are validated over the POST-ENABLE
    // ENABLED set — every plugin that will be enabled after this call
    // (currently-enabled ∪ the enable order) — NOT the installed set. This is what
    // the broker sees at call time, and it catches BOTH failure modes:
    //   * the target or an auto-enabled dep whose capability is unbound/ambiguous;
    //   * a pre-existing enabled CONSUMER that THIS enable would render ambiguous
    //     (e.g. enabling a second `rag` provider) — the hole a target-only check
    //     misses. Refuse before any bit flips, naming the affected plugin.
    // Resolving over the enabled (not installed) set also avoids a false ambiguity
    // from a merely-installed-but-disabled second provider.
    let post_enabled_ids: std::collections::HashSet<&str> = order
        .iter()
        .map(String::as_str)
        .chain(records.iter().filter(|r| r.enabled).map(|r| r.id.as_str()))
        .collect();
    let post_enabled: Vec<PluginManifest> = installed
        .iter()
        .filter(|m| post_enabled_ids.contains(m.id.as_str()))
        .cloned()
        .collect();
    if let Some((plugin, source)) = super::binding::first_binding_error(&post_enabled, &binding_cfg)
    {
        return Err(EnableError::Binding { plugin, source });
    }

    // ── Phase 2: validate EVERY plugin's grants, flipping NOTHING ─────────────
    // The target is enabled last, so its denial is the most likely failure. If we
    // validated-and-flipped one plugin at a time, that denial would leave every
    // dependency enabled (with grants persisted) while the call reports failure.
    // Validate the whole order first; only an all-approved order proceeds.
    struct Pending {
        id: String,
        approved: Vec<String>,
        is_target: bool,
    }
    let mut pending: Vec<Pending> = Vec::new();

    for id in &order {
        let is_target = *id == manifest.id;

        // Skip dependencies that are already enabled — nothing to do, and no
        // reason to re-run their Gateway validation. The target is always
        // (re-)enabled, preserving the pre-dependency behaviour of this call.
        if !is_target && records.iter().any(|r| r.id == *id && r.enabled) {
            continue;
        }

        // A locally revoked plugin (or revoked installed version) never enables,
        // whether it is the target or an auto-enabled dependency.
        let installed_version = records
            .iter()
            .find(|r| r.id == *id)
            .map_or("", |r| r.version.as_str());
        if let Some(entry) = store
            .revocation_for(id, installed_version)
            .await
            .map_err(EnableError::Other)?
        {
            return Err(EnableError::Other(anyhow::anyhow!(
                "plugin '{id}' is revoked on this node ('{entry}'); remove the revocation \
                 before enabling it"
            )));
        }

        // The target uses the caller's manifest; a dependency uses its own.
        let dep_manifest: &PluginManifest = if is_target {
            manifest
        } else {
            installed
                .iter()
                .find(|m| m.id == *id)
                .ok_or_else(|| EnableError::Other(anyhow::anyhow!("manifest '{id}' disappeared")))?
        };

        // Every plugin — target OR auto-enabled dependency — goes through the
        // Gateway grant gate with its OWN declared grants. No inheritance, no
        // bypass.
        let validation = validate_grants_via_gateway(
            &dep_manifest.permission_grants,
            &dep_manifest.id,
            gateway_base_url,
            gateway_token,
            http_client,
        )
        .await?;

        if !validation.all_approved {
            // Nothing has been flipped yet — this is a clean abort.
            return Err(EnableError::GrantsDenied {
                plugin: dep_manifest.id.clone(),
                denied: validation.denied,
            });
        }

        let mut approved = validation.approved;
        if let Some(previous) = records.iter().find(|record| record.id == dep_manifest.id) {
            let mut optional: Vec<String> = dep_manifest
                .optional_permission_grants
                .iter()
                .filter(|grant| {
                    previous.approved_grants.contains(grant)
                        && !dep_manifest.permission_grants.contains(grant)
                })
                .cloned()
                .collect();
            optional.sort();
            optional.dedup();
            if !optional.is_empty() {
                // Only an existing explicit approval can be reconsidered here.
                // Optional denial/unavailability cannot block ordinary app enable.
                match validate_grants_via_gateway(
                    &optional,
                    &dep_manifest.id,
                    gateway_base_url,
                    gateway_token,
                    http_client,
                )
                .await
                {
                    Ok(optional_validation) => approved.extend(optional_validation.approved),
                    Err(error) => {
                        tracing::warn!(%error, "optional app permissions unavailable; leaving them off")
                    }
                }
            }
        }

        pending.push(Pending {
            id: dep_manifest.id.clone(),
            approved,
            is_target,
        });
    }

    // ── Phase 3: flip the bits, dependencies first, target last ───────────────
    // Every plugin here is resolved and Gateway-approved. Only a store failure
    // can still abort, and that rolls back whatever this call already flipped.
    let mut dependencies: Vec<PluginRecord> = Vec::new();
    let mut target: Option<PluginRecord> = None;
    let mut flipped: Vec<String> = Vec::new();

    for p in &pending {
        let result = if dry_run {
            match records.iter().find(|record| record.id == p.id).cloned() {
                Some(mut record) => {
                    record.enabled = true;
                    record.approved_grants = p.approved.clone();
                    Ok(Some(record))
                }
                None => Ok(None),
            }
        } else {
            store.set_enabled(&p.id, &p.approved).await
        };

        let record = match result {
            Ok(Some(record)) => record,
            Ok(None) => {
                if !dry_run {
                    rollback_enabled(store, &flipped).await;
                }
                return Err(EnableError::Other(anyhow::anyhow!(
                    "app '{}' disappeared during enable",
                    p.id
                )));
            }
            Err(e) => {
                if !dry_run {
                    rollback_enabled(store, &flipped).await;
                }
                return Err(EnableError::Other(e));
            }
        };

        flipped.push(p.id.clone());

        if p.is_target {
            target = Some(record);
        } else {
            dependencies.push(record);
        }
    }

    let target = target.ok_or_else(|| {
        EnableError::Other(anyhow::anyhow!(
            "app '{}' was not in its own enable order",
            manifest.id
        ))
    })?;

    Ok(EnableOutcome {
        dependencies,
        target,
    })
}

/// Undo the enabled bits an aborted [`enable_app`] already flipped, newest first.
///
/// Only reachable from a store failure in phase 3 (grant denials and Gateway
/// outages abort in phase 2, before anything is flipped). Best-effort: the store
/// is already misbehaving, so a failed rollback write is logged, not propagated —
/// the original error is what the caller needs to see.
async fn rollback_enabled(store: &PluginStore, flipped: &[String]) {
    for id in flipped.iter().rev() {
        if let Err(e) = store.set_disabled(id).await {
            tracing::error!(
                "plugin enable: rollback of '{id}' failed: {e}; it may be left enabled without \
                 having been activated"
            );
        }
    }
}
