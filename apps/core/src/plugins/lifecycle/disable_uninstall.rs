//! Disable and uninstall, with the dependents refusal, the cascade and the two guards.
// test-exempt: moved verbatim out of plugins/lifecycle.rs by the module split; covered by lifecycle/tests/disable_grants.rs, dependencies.rs and uninstall.rs.

use super::*;

/// Disable an app: flip `enabled = false` and clear approved grants.
///
/// # Dependents
///
/// Disabling a plugin that other **enabled** plugins depend on would leave them
/// running against a missing dependency. So:
///
/// - `cascade = false` (**the default posture**): REFUSE, with the typed
///   [`DependencyError::BlockedByDependents`] naming the full transitive blast
///   radius, so a client can say "Disable Meetings, Whiteboard, Canvas first"
///   without parsing a string. Nothing is disabled.
/// - `cascade = true` (explicit opt-in): disable the dependents too, in
///   reverse-topological order (deepest dependent first, the target last), so a
///   plugin is never left enabled with a disabled dependency.
///
/// A plugin nothing depends on behaves identically either way: one record
/// disabled, exactly as before.
///
/// `all_manifests` is the full loaded manifest set; the dependent search is
/// filtered to the currently ENABLED plugins, so a merely-installed (disabled)
/// dependent never blocks a disable.
///
/// # Load-bearing guard
///
/// A **load-bearing** plugin (see
/// [`crate::plugins::builtins::LOAD_BEARING_PLUGINS`] — `engines`, `durable`) is
/// refused with [`DisableError::LoadBearing`] unless `force = true`. This is the
/// one guard on the "everything swappable" default: disabling the local chat
/// engine or the durable workflow engine breaks a core function every install
/// relies on, so it takes an explicit override. The check is on the **target**
/// only (the id the caller asked to disable), before anything is touched, so a
/// refused disable changes nothing.
/// Plan a disable without changing the plugin store or tearing down runtime
/// contributions. The returned records describe the records that would be
/// disabled, in the same reverse-topological order as a live disable.
pub async fn plan_disable_app(
    store: &PluginStore,
    id: &str,
    all_manifests: &[PluginManifest],
    cascade: bool,
    force: bool,
) -> Result<DisableOutcome, DisableError> {
    disable_app_inner(store, id, all_manifests, cascade, force, true).await
}

pub async fn disable_app(
    store: &PluginStore,
    id: &str,
    all_manifests: &[PluginManifest],
    cascade: bool,
    force: bool,
) -> Result<DisableOutcome, DisableError> {
    disable_app_inner(store, id, all_manifests, cascade, force, false).await
}

async fn disable_app_inner(
    store: &PluginStore,
    id: &str,
    all_manifests: &[PluginManifest],
    cascade: bool,
    force: bool,
    dry_run: bool,
) -> Result<DisableOutcome, DisableError> {
    // RAW: same reason as `enable_app` — a disable must resolve dependents against
    // what the user actually has enabled, not against the Safe Mode mask.
    let records = store
        .list_all_records()
        .await
        .map_err(DisableError::Other)?;
    if !records.iter().any(|r| r.id == id) {
        return Err(DisableError::NotInstalled { id: id.to_owned() });
    }

    // Mandatory guard: required-for-Core plugins are refused outright. Deliberately
    // NOT behind `!force` — that is the whole difference between this tier and the
    // load-bearing one below, and a force flag that can switch off the retrieval or
    // execution plane is a foot-gun with no legitimate caller.
    if crate::plugins::builtins::is_mandatory(id) {
        return Err(DisableError::Mandatory { id: id.to_owned() });
    }

    // Load-bearing guard: refuse to disable a core subsystem unless forced. Checked
    // before any bit is flipped, so a refusal is never a partial disable.
    if !force && crate::plugins::builtins::is_load_bearing(id) {
        return Err(DisableError::LoadBearing { id: id.to_owned() });
    }

    // Only ENABLED plugins can block a disable — a disabled dependent is already
    // not running, so it has nothing to break.
    let enabled_ids: std::collections::HashSet<&str> = records
        .iter()
        .filter(|r| r.enabled)
        .map(|r| r.id.as_str())
        .collect();
    let enabled: Vec<PluginManifest> = all_manifests
        .iter()
        .filter(|m| enabled_ids.contains(m.id.as_str()))
        .cloned()
        .collect();

    // Lower capability edges over the ENABLED set so a consumer bound to `id`
    // (via `requires.capabilities`, not a hard `requires.apps`) counts as a
    // dependent and blocks/cascades the disable symmetrically with the enable path.
    // Every enabled consumer has a deterministic binding (single provider, or an
    // override — an ambiguous one could never have enabled), so this reconstructs
    // the exact consumer→provider edge chosen at enable time.
    let enabled = super::binding::lower_manifests(&enabled, &super::binding::active_config());

    let dependents = graph::dependents_of(id, &enabled);

    if !dependents.is_empty() && !cascade {
        return Err(DisableError::Dependency(
            DependencyError::BlockedByDependents {
                plugin: id.to_owned(),
                dependents,
            },
        ));
    }

    // Cascade: dependents first (deepest first), target last. With no dependents
    // this is just `[id]`, i.e. today's single-record disable.
    let order = if dependents.is_empty() {
        vec![id.to_owned()]
    } else {
        graph::resolve_disable_order(id, &enabled)
    };

    // Mandatory guard across the WHOLE resolved order, for the same reason the
    // load-bearing one below spans it: a cascade must not reach a required-for-Core
    // plugin as a collateral dependent. Unconditional, matching the root check —
    // otherwise `force` would let a cascade do what a direct disable cannot, which
    // is the exact bypass the unforceable tier exists to close. Reachable today:
    // `spaces` and `rag` DO sit on `requires` edges other apps declare.
    if let Some(mandatory) = order
        .iter()
        .find(|pid| crate::plugins::builtins::is_mandatory(pid))
    {
        return Err(DisableError::Mandatory {
            id: mandatory.clone(),
        });
    }

    // Load-bearing guard across the WHOLE resolved order, not just the root: a
    // cascade must not tear down a core subsystem pulled in as a collateral
    // dependent. Checked before any bit is flipped, so a refusal is never a partial
    // disable. Unreachable while `engines`/`durable` declare no `requires` edge (so
    // nothing depends on them), but the guard must not silently lapse if one ever
    // gains a dependency.
    if !force {
        if let Some(lb) = order
            .iter()
            .find(|pid| crate::plugins::builtins::is_load_bearing(pid))
        {
            return Err(DisableError::LoadBearing { id: lb.clone() });
        }
    }

    let mut disabled: Vec<PluginRecord> = Vec::new();
    for plugin_id in &order {
        let record = if dry_run {
            records
                .iter()
                .find(|record| record.id == *plugin_id)
                .cloned()
        } else {
            store
                .set_disabled(plugin_id)
                .await
                .map_err(DisableError::Other)?
        };
        match record {
            Some(r) => disabled.push(r),
            // A dependent that vanished between the list and the disable is not
            // fatal — the goal (it is not enabled) already holds.
            None if plugin_id != id => {
                tracing::warn!("plugin disable: dependent '{plugin_id}' is no longer installed");
            }
            None => {
                return Err(DisableError::NotInstalled { id: id.to_owned() });
            }
        }
    }

    Ok(DisableOutcome { disabled })
}

/// What an [`uninstall_app`] call disabled on its way to removing the record.
#[derive(Debug)]
pub struct UninstallOutcome {
    /// The plugin id whose lifecycle record was removed.
    pub removed: String,
    /// Records that were disabled (torn down) as part of the uninstall, in disable
    /// order (dependents first, the target last). Without `cascade` this is the
    /// target alone. The caller must run its per-plugin teardown for every record
    /// here (deactivate runnables, stop sidecars, flip policy flags) — the record
    /// removal is only the store row; the runtime side effects are the caller's.
    pub disabled: Vec<PluginRecord>,
}

/// Error returned when an uninstall is refused.
#[derive(Debug)]
pub enum UninstallError {
    /// The app is not installed.
    NotInstalled { id: String },
    /// The plugin may only be **disabled**, never uninstalled — it is a built-in
    /// system app or a pre-installed plugin whose manifest is compiled into the
    /// binary and would be resurrected by the startup seed on the next boot. See
    /// [`crate::plugins::builtins::is_uninstall_protected`].
    Protected { id: String },
    /// Enabled plugins depend on this one (the disable step refused). Carries the
    /// typed [`DependencyError::BlockedByDependents`] so a client can name the
    /// blockers or retry with `cascade = true` — identical to [`disable_app`].
    Dependency(DependencyError),
    /// A store error.
    Other(anyhow::Error),
}

impl std::fmt::Display for UninstallError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotInstalled { id } => write!(f, "app '{id}' is not installed"),
            Self::Protected { id } => write!(
                f,
                "app '{id}' is a built-in and can only be disabled, not uninstalled \
                 (its manifest ships in the binary and the startup seed would re-add it)"
            ),
            Self::Dependency(e) => write!(f, "{e}"),
            Self::Other(e) => write!(f, "{e}"),
        }
    }
}

impl From<anyhow::Error> for UninstallError {
    fn from(e: anyhow::Error) -> Self {
        Self::Other(e)
    }
}

/// Uninstall an app: **disable it (and, with `cascade`, its dependents), then
/// remove its lifecycle record.**
///
/// # Semantics — auto-disable-then-remove (not refuse-if-enabled)
///
/// Uninstalling first tears the plugin down through the exact same path a manual
/// disable takes, then deletes the record. This composes with [`disable_app`]
/// rather than duplicating it: the dependents refusal, the opt-in `cascade`, and
/// the reverse-topological teardown order all come from `disable_app`. An
/// already-disabled target passes through harmlessly (the disable is idempotent).
/// The alternative — refusing while enabled — was rejected so the caller does not
/// have to make two round-trips (disable, then uninstall) for the common case.
///
/// # Order of operations (a refused uninstall changes nothing)
///
/// 1. **Installed?** — else [`UninstallError::NotInstalled`].
/// 2. **Protected?** — a built-in / pre-installed plugin is refused with
///    [`UninstallError::Protected`] **before** anything is disabled or removed, so
///    a refusal never partially tears down the plugin. Built-ins can only be
///    disabled (their manifest is compiled in; the seed would resurrect a removed
///    pre-installed record — see [`crate::plugins::builtins::is_uninstall_protected`]).
/// 3. **Disable** the target + (with `cascade`) its dependents via [`disable_app`].
///    An enabled dependent without `cascade` refuses here with the typed
///    `BlockedByDependents`, mapped to [`UninstallError::Dependency`]. The load-
///    bearing plugins are all pre-installed, so they are already refused at step 2 and
///    never reach this disable (hence `force = false` is safe here).
/// 4. **Remove** the target's record via [`PluginStore::remove`]. Only the target
///    is removed; cascaded dependents are left installed-but-disabled (a user who
///    wants them gone uninstalls each explicitly, mirroring `disable_app`'s "only
///    the target is the subject" shape).
/// Plan an uninstall without changing the plugin store, scheduler, plugin
/// directory, or runtime contributions. The target and cascade checks are the
/// same as a live uninstall.
pub async fn plan_uninstall_app(
    store: &PluginStore,
    id: &str,
    all_manifests: &[PluginManifest],
    cascade: bool,
) -> Result<UninstallOutcome, UninstallError> {
    uninstall_app_inner(store, id, all_manifests, cascade, true).await
}

pub async fn uninstall_app(
    store: &PluginStore,
    id: &str,
    all_manifests: &[PluginManifest],
    cascade: bool,
) -> Result<UninstallOutcome, UninstallError> {
    uninstall_app_inner(store, id, all_manifests, cascade, false).await
}

async fn uninstall_app_inner(
    store: &PluginStore,
    id: &str,
    all_manifests: &[PluginManifest],
    cascade: bool,
    dry_run: bool,
) -> Result<UninstallOutcome, UninstallError> {
    // The ACL vocabulary is assembled from installed manifests and cached, so a
    // change to the installed set must drop it — otherwise an app's newly
    // declared permission levels stay unknown until restart and every grant
    // naming one is rejected as an unknown permission.
    crate::acl::invalidate_vocabulary();

    // 1. Installed?
    let records = store
        .list_all_records()
        .await
        .map_err(UninstallError::Other)?;
    if !records.iter().any(|r| r.id == id) {
        return Err(UninstallError::NotInstalled { id: id.to_owned() });
    }

    // 2. Protected? Refuse built-in / pre-installed plugins BEFORE any teardown, so a
    // refused uninstall is never a partial one.
    if crate::plugins::builtins::is_uninstall_protected(id) {
        return Err(UninstallError::Protected { id: id.to_owned() });
    }

    // 3. Disable the target (+ dependents under cascade). Reuses disable_app for the
    // dependents refusal, cascade order, and idempotent teardown of the bits.
    // `force = false`: any load-bearing plugin is pre-installed and already refused at
    // step 2, so this can never be a forced disable of a core subsystem.
    let disabled = match disable_app_inner(store, id, all_manifests, cascade, false, dry_run).await
    {
        Ok(outcome) => outcome.disabled,
        Err(DisableError::NotInstalled { id }) => return Err(UninstallError::NotInstalled { id }),
        Err(DisableError::Dependency(e)) => return Err(UninstallError::Dependency(e)),
        // Unreachable in practice (load-bearing ⊂ pre-installed ⊂ protected), but map
        // it to Protected rather than panicking if the invariant ever changes.
        Err(DisableError::LoadBearing { id }) => return Err(UninstallError::Protected { id }),
        // Also unreachable (mandatory ⊂ pre-installed ⊂ protected, asserted by
        // `mandatory_plugins_are_all_preinstalled`), and mapped rather than panicked
        // on for the same reason.
        Err(DisableError::Mandatory { id }) => return Err(UninstallError::Protected { id }),
        Err(DisableError::Other(e)) => return Err(UninstallError::Other(e)),
    };

    if dry_run {
        return Ok(UninstallOutcome {
            removed: id.to_owned(),
            disabled,
        });
    }

    // 4. Remove the record (wires the previously-unused PluginStore::remove).
    store.remove(id).await.map_err(UninstallError::Other)?;

    // 5. Delete the scheduler jobs this App created.
    //
    // Disabling an App only PAUSES its automations (the tick loop resolves
    // `owner_app` and skips them), which is right — re-enabling should restore
    // what you had. Uninstalling is the stronger statement, and scheduler jobs
    // are files on disk that outlive the record: left behind, they would sit
    // dormant and then resurrect wholesale the day the App is installed again,
    // reinstating a schedule the user believed they had removed. Deleted after
    // the record so a failure here cannot leave an App half-uninstalled.
    //
    // This is the same shape as `workflow::triggers::delete_schedule_jobs` on
    // workflow delete: whoever owns the thing owns the jobs it spawned.
    remove_owned_scheduler_jobs(id);

    Ok(UninstallOutcome {
        removed: id.to_owned(),
        disabled,
    })
}

/// Delete every scheduled job stamped with `app_id` as its `owner_app`.
///
/// Best-effort and never fatal: the App is already uninstalled by the time this
/// runs, and a job that survives a failed delete is inert anyway — the tick loop
/// refuses to fire a job whose owning App has no record.
fn remove_owned_scheduler_jobs(app_id: &str) {
    for job in crate::scheduler::store::list_jobs() {
        if job.owner_app.as_deref() != Some(app_id) {
            continue;
        }
        match crate::scheduler::store::delete_job(&job.id) {
            Ok(_) => tracing::info!(
                "uninstall '{app_id}': removed its scheduled job '{}'",
                job.id
            ),
            Err(e) => tracing::warn!(
                "uninstall '{app_id}': could not remove scheduled job '{}': {e}",
                job.id
            ),
        }
    }
}
