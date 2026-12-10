//! The loader type and the outcomes of a load pass: compatible manifests, manifests
//! held back by a host floor, and the reasons a manifest is rejected.
// test-exempt: moved verbatim out of plugin_manifest/mod.rs; its tests are in plugin_manifest/tests.rs.

use super::*;

/// Loader that merges built-in manifests with user-installed ones from
/// `~/.ryu/plugins/*/manifest.json` (the path is overridable via `RYU_PLUGINS_DIR`,
/// or the legacy `RYU_APPS_DIR`; the legacy `plugin.json` and `ryu.json` file names
/// are also read).
///
/// # Validation
/// - A manifest whose `version` field is not valid semver is rejected with a logged
///   warning; all other manifests continue loading.
/// - A duplicate `id` (across built-ins and user manifests) is rejected with a
///   logged warning; the *first* manifest with that id wins.
/// - Any manifest that fails JSON parsing is skipped with a warning.
pub struct PluginManifestLoader;

/// A manifest that parsed and validated cleanly but whose declared **host floors**
/// (`engines`) this node does not satisfy.
///
/// ## Why the manifest is private
///
/// An incompatible plugin has to be VISIBLE (the marketplace must show it, greyed,
/// saying what it needs) without being LIVE. Those pull in opposite directions: the
/// moment an incompatible manifest reaches the runtime manifest list, every
/// consumer that iterates it picks the plugin up — hook dispatch, `app_contrib`,
/// `may_emit_event`, the contributions endpoint, sidecar spawn, `http.public_mount`,
/// `AppGate` registration. Auditing all of them to skip one flag is exactly the kind
/// of "one site missed it" bug this codebase already learned about with legacy id
/// canonicalization.
///
/// So the manifest is not exposed as a field. [`PluginManifestLoader::load`] still
/// returns `Vec<PluginManifest>` containing ONLY compatible manifests — every
/// existing runtime caller is unchanged and cannot see an incompatible plugin even
/// in principle. The catalog projection is the one consumer that wants it, and it
/// asks by name via [`IncompatibleManifest::for_catalog`].
#[derive(Debug, Clone)]
pub struct IncompatibleManifest {
    /// PRIVATE by design — see the type doc. Reach it via
    /// [`IncompatibleManifest::for_catalog`], which names its one legitimate use.
    pub(super) manifest: PluginManifest,
    /// Which floors are unsatisfied, and what is actually running.
    pub(super) verdict: CompatibilityVerdict,
    /// Where this manifest came from (`<built-in>` or a path), for diagnostics.
    pub(super) source: String,
}

impl IncompatibleManifest {
    /// The plugin id.
    pub fn id(&self) -> &str {
        &self.manifest.id
    }

    /// Why it is incompatible.
    pub fn verdict(&self) -> &CompatibilityVerdict {
        &self.verdict
    }

    /// Where it was loaded from.
    pub fn source(&self) -> &str {
        &self.source
    }

    /// The manifest, **for building a marketplace card only**.
    ///
    /// Named for its one legitimate caller so that any other use is obvious in
    /// review. Do NOT register hooks, routes, sidecars, contributions or public
    /// mounts from this — the plugin is not installable on this node, and anything
    /// it registers is a capability the user cannot see or govern.
    pub fn for_catalog(&self) -> &PluginManifest {
        &self.manifest
    }
}

/// The outcome of a load pass: the manifests that may run, and the ones that may
/// only be shown.
#[derive(Debug, Clone, Default)]
pub struct LoadedManifests {
    /// Manifests that passed every gate. This is what the runtime uses.
    pub compatible: Vec<PluginManifest>,
    /// Manifests held back by an unsatisfied host floor. Catalog-only.
    pub incompatible: Vec<IncompatibleManifest>,
}

/// Why a manifest did not make it into the runtime set.
///
/// Split so the loader can tell "this file is broken, drop it" (the historical
/// behaviour, still a warning) apart from "this plugin is fine but needs a newer
/// host", which is a first-class, user-facing state rather than a log line.
#[derive(Debug, Clone)]
pub enum ManifestRejection {
    /// Malformed, unparseable, duplicate, or otherwise invalid. Dropped entirely.
    Invalid(String),
    /// Well-formed, but this node does not meet its declared host floors.
    Incompatible(Box<IncompatibleManifest>),
}

/// Every pre-existing gate in `parse_and_validate` reports a `String`, and all of
/// them mean the same thing: this manifest is not usable. Converting here keeps
/// those call sites (and their `?`) untouched, so the only gate that had to learn
/// the new outcome is the host-floor one.
impl From<String> for ManifestRejection {
    fn from(msg: String) -> Self {
        ManifestRejection::Invalid(msg)
    }
}

impl std::fmt::Display for ManifestRejection {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ManifestRejection::Invalid(msg) => f.write_str(msg),
            ManifestRejection::Incompatible(inc) => {
                let unmet: Vec<String> = inc
                    .verdict
                    .unmet
                    .iter()
                    .filter(|u| u.is_blocking())
                    .map(|u| match u {
                        UnmetRequirement::TooOld {
                            surface,
                            required,
                            present,
                        } => format!(
                            "{} requires {required} but this node has {present}",
                            surface.engines_key()
                        ),
                        UnmetRequirement::InvalidRequirement {
                            surface, required, ..
                        } => format!(
                            "{} has an invalid requirement '{required}'",
                            surface.engines_key()
                        ),
                        UnmetRequirement::Unknown { surface, required } => {
                            format!(
                                "{} requires {required} (version unknown)",
                                surface.engines_key()
                            )
                        }
                        UnmetRequirement::HostApiTooOld {
                            required, present, ..
                        } => format!(
                            "host_api requires {required} but this node serves host API {present}"
                        ),
                    })
                    .collect();
                write!(
                    f,
                    "app '{}' is not compatible with this node: {} (source: {})",
                    inc.manifest.id,
                    unmet.join("; "),
                    inc.source
                )
            }
        }
    }
}

/// The host versions this node can actually vouch for.
///
/// Core knows its own version, and the Gateway's when it has been observed via
/// `/health`. Everything else — desktop, island, mobile, extension, web, and a
/// separately-installed CLI — is a distinct install that never reports in, so it is
/// deliberately absent rather than guessed. Absent means UNKNOWN, which
/// [`HostVersions::evaluate`] treats as advisory: see
/// [`UnmetRequirement::Unknown`].
///
/// Guessing here would be the dangerous choice. Core, Gateway, CLI and desktop do
/// ship from one release train, so stamping Core's version onto all four would
/// usually be right — and silently wrong exactly when it matters, for the stale
/// binary left behind by a partial update, which is the case a floor exists to
/// catch.
pub fn node_host_versions() -> HostVersions {
    let mut hosts = HostVersions::default().with(Surface::Core, core_version().to_string());
    if let Some(gw) = crate::sidecar::gateway::observed_gateway_version() {
        hosts = hosts.with(Surface::Gateway, gw);
    }
    hosts
}
