//! App lifecycle operations: install, enable, disable, update.
//!
//! Each operation maps to an HTTP handler in `server/mod.rs`.
//!
//! ## Core-vs-Gateway boundary (strict)
//!
//! - **Core** (this module): decides *what runs* (install/enable/disable/update
//!   state transitions, semver compare, persisting lifecycle state).
//! - **Gateway**: decides *what is allowed*. [`enable_app`] calls the Gateway's
//!   `/v1/grants/validate` for each declared grant in the manifest. Core stores
//!   the result but applies **no inline policy** — if the Gateway is unreachable
//!   the enable fails closed (app stays disabled) rather than silently allowing.
//!
//! ## Gateway stub
//!
//! The Gateway-side grant storage/registry is its own Gateway concern. Until the
//! Gateway endpoint is available it can be stubbed to allow-all by setting the
//! env var `RYU_STUB_GRANT_VALIDATION=1`. This keeps the seam explicit so
//! reviewers know exactly where the real Gateway call will land.

use anyhow::Result;
use serde_json::json;

use super::graph::{self, DependencyError};
use super::{GrantValidationResult, PluginRecord, PluginStore};
use crate::plugin_manifest::PluginManifest;

// The parts of this module. Each one starts with `use super::*;`, so the imports above and
// the names below reach it exactly as they reached the single file this module was.
mod disable_uninstall;
mod enable;
mod gateway_validation;
mod grants;
mod install;
#[cfg(test)]
mod tests;
mod update;

// `enable` and `disable_uninstall` name `super::binding`, `install` names `super::seed`.
use super::{binding, seed};

pub use disable_uninstall::{
    disable_app, plan_disable_app, plan_uninstall_app, uninstall_app, UninstallError,
    UninstallOutcome,
};
pub use enable::{enable_app, plan_enable_app};
pub(super) use gateway_validation::validate_grants_via_gateway;
pub use grants::set_app_grants;
pub(crate) use install::{capture_provenance, reverified_provenance};
pub use install::{install_app, install_app_with_provenance};
pub use update::{plan_update, plan_update_dep_closure, update_app, UpdatePlan};

/// Env var that stubs the Gateway grant-validation call to "allow all". Set to
/// `1` or `true` in environments where the Gateway is not yet available.
const ENV_STUB_GRANTS: &str = "RYU_STUB_GRANT_VALIDATION";

/// Error returned when an enable fails because the Gateway denied a grant, the
/// Gateway was unreachable (fail-closed), or the dependency graph could not be
/// satisfied.
#[derive(Debug)]
pub enum EnableError {
    /// The Gateway denied one or more grants. The app stays disabled.
    /// `plugin` names WHICH plugin was denied — it may be an auto-enabled
    /// dependency, not the plugin the user clicked.
    GrantsDenied { plugin: String, denied: Vec<String> },
    /// The Gateway was unreachable. The app stays disabled (fail-closed).
    GatewayUnreachable { reason: String },
    /// The dependency graph could not be satisfied (missing dep, version too
    /// low, cycle, …). Nothing was enabled — the graph resolves BEFORE any
    /// enabled bit is flipped, so this is never a partial enable.
    Dependency(DependencyError),
    /// A required **capability** could not be bound to a provider (none installed,
    /// ambiguous with no override, or a version floor unmet). `plugin` names which
    /// plugin in the enable order carried the unbindable requirement — nothing was
    /// enabled (bindings resolve BEFORE any bit is flipped).
    Binding {
        plugin: String,
        source: super::binding::BindingError,
    },
    /// A store or manifest error.
    Other(anyhow::Error),
}

impl std::fmt::Display for EnableError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::GrantsDenied { plugin, denied } => {
                write!(
                    f,
                    "Gateway denied grants for '{plugin}': {}",
                    denied.join(", ")
                )
            }
            Self::GatewayUnreachable { reason } => {
                write!(f, "Gateway unreachable (fail-closed): {reason}")
            }
            Self::Dependency(e) => write!(f, "{e}"),
            Self::Binding { plugin, source } => {
                write!(f, "capability binding failed for '{plugin}': {source}")
            }
            Self::Other(e) => write!(f, "{e}"),
        }
    }
}

impl From<anyhow::Error> for EnableError {
    fn from(e: anyhow::Error) -> Self {
        Self::Other(e)
    }
}

impl From<DependencyError> for EnableError {
    fn from(e: DependencyError) -> Self {
        Self::Dependency(e)
    }
}

/// Error returned when a disable is refused.
#[derive(Debug)]
pub enum DisableError {
    /// The app is not installed.
    NotInstalled { id: String },
    /// The plugin is **mandatory** — required for Core, and refused with no `force`
    /// escape. Checked before [`Self::LoadBearing`] so the stronger, unforceable
    /// reason is the one reported for a plugin that is in both sets.
    /// See [`crate::plugins::builtins::MANDATORY_PLUGINS`].
    Mandatory { id: String },
    /// The plugin is **load-bearing** (a core subsystem depends on it, e.g.
    /// `engines`/`durable`) and `force` was not set. Disabling it would break a
    /// function every install relies on, so the guard refuses unless the caller
    /// explicitly forces it. See [`crate::plugins::builtins::LOAD_BEARING_PLUGINS`].
    LoadBearing { id: String },
    /// Other ENABLED plugins depend on this one. Carries the typed
    /// [`DependencyError::BlockedByDependents`] so a client can list the
    /// blockers (or offer a one-click cascade) without parsing a string.
    Dependency(DependencyError),
    /// A store error.
    Other(anyhow::Error),
}

impl std::fmt::Display for DisableError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotInstalled { id } => write!(f, "app '{id}' is not installed"),
            Self::Mandatory { id } => write!(
                f,
                "app '{id}' is required for Ryu to run and cannot be disabled or \
                 uninstalled. force=true does not override this."
            ),
            Self::LoadBearing { id } => write!(
                f,
                "app '{id}' is load-bearing and cannot be disabled without force; \
                 disabling it would break a core function (chat engine / durable \
                 workflow execution). Pass force=true to override."
            ),
            Self::Dependency(e) => write!(f, "{e}"),
            Self::Other(e) => write!(f, "{e}"),
        }
    }
}

impl From<anyhow::Error> for DisableError {
    fn from(e: anyhow::Error) -> Self {
        Self::Other(e)
    }
}

/// What an [`enable_app`] call actually turned on.
///
/// Enabling a plugin can enable its dependencies too (in topological order), so
/// the caller must run its per-plugin activation side effects — runnable
/// registration, policy flags, external runtime, sidecars — for **every** record
/// here, in [`EnableOutcome::in_enable_order`]. Flipping a dependency's enabled
/// bit without activating its runnables would leave a half-enabled plugin.
#[derive(Debug)]
pub struct EnableOutcome {
    /// Dependencies auto-enabled by this call, in topological order (a plugin's
    /// own dependencies always precede it). Empty in the common no-deps case and
    /// when every dependency was already enabled.
    pub dependencies: Vec<PluginRecord>,
    /// The plugin the caller asked to enable. Always enabled last.
    pub target: PluginRecord,
}

impl EnableOutcome {
    /// Every record enabled by this call, in the order it was enabled:
    /// dependencies first, target last.
    pub fn in_enable_order(&self) -> impl Iterator<Item = &PluginRecord> {
        self.dependencies
            .iter()
            .chain(std::iter::once(&self.target))
    }
}

/// What a [`disable_app`] call actually turned off.
#[derive(Debug)]
pub struct DisableOutcome {
    /// Records disabled by this call, in the order they were disabled:
    /// dependents first, the target last. Without `cascade` this is exactly one
    /// record (the target). The caller must run its per-plugin teardown for
    /// every record here.
    pub disabled: Vec<PluginRecord>,
}

impl DisableOutcome {
    /// The plugin the caller asked to disable (always the last one disabled).
    pub fn target(&self) -> &PluginRecord {
        self.disabled
            .last()
            .expect("a DisableOutcome always contains the target")
    }
}

/// Error returned when an update is refused due to a downgrade attempt.
#[derive(Debug)]
pub enum UpdateError {
    /// The new version is older than the installed version and `force = false`.
    Downgrade {
        installed: String,
        requested: String,
    },
    /// A store or semver error.
    Other(anyhow::Error),
}

impl std::fmt::Display for UpdateError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Downgrade {
                installed,
                requested,
            } => {
                write!(
                    f,
                    "refusing downgrade from {installed} to {requested}; \
                     pass force=true to override"
                )
            }
            Self::Other(e) => write!(f, "{e}"),
        }
    }
}

impl From<anyhow::Error> for UpdateError {
    fn from(e: anyhow::Error) -> Self {
        Self::Other(e)
    }
}
