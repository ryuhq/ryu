//! Predicates over the membership lists of the built-in registry (`plugins/builtins.rs`),
//! namely tier, compiled-in provenance, the verified official package registry, and the
//! pre-installed, system, load-bearing, mandatory and uninstall-protected checks. The
//! lists themselves stay in `builtins.rs`, where the tools that read them by text look.
// test-exempt: moved verbatim out of plugins/builtins.rs; its tests are in builtins/tests/.

use super::*;

/// The [`crate::plugin_manifest::PluginTier`] of a plugin.
///
/// A reserved id is necessary but not sufficient for Core tier: manifests from
/// the user-writable plugin directory must not inherit Core privileges merely by
/// copying an official id. The bytes must also be compiled into Core. This keeps
/// the official id reservation while allowing runtime packages to load as
/// Community-tier plugins.
pub fn tier_for(manifest_id: &str) -> crate::plugin_manifest::PluginTier {
    if CORE_PLUGINS.contains(&manifest_id) && is_compiled_in_manifest(manifest_id) {
        crate::plugin_manifest::PluginTier::Core
    } else {
        crate::plugin_manifest::PluginTier::Community
    }
}

pub fn tier_for_manifest(
    manifest: &crate::plugin_manifest::PluginManifest,
) -> crate::plugin_manifest::PluginTier {
    // A manifest's id is not provenance. In particular, do not let a package
    // loaded from the user-writable plugin directory inherit the compiled
    // manifest's tier by copying its id. The exact embedded bytes or a
    // digest-bound verified marketplace install are the only manifest-aware
    // ways to earn Core tier here.
    if is_core_plugin_id(&manifest.id)
        && (is_exact_compiled_manifest(manifest) || is_verified_official_package(manifest))
    {
        crate::plugin_manifest::PluginTier::Core
    } else {
        crate::plugin_manifest::PluginTier::Community
    }
}

pub(super) fn is_core_plugin_id(manifest_id: &str) -> bool {
    if CORE_PLUGINS.contains(&manifest_id) {
        return true;
    }
    #[cfg(test)]
    {
        // Provenance tests need ids no other parallel in-memory PluginStore can
        // insert or clear in the process-global verified-digest registry.
        return manifest_id.starts_with("@ryu/__test-verified-official-");
    }
    #[cfg(not(test))]
    false
}

pub(crate) fn is_exact_compiled_manifest(
    manifest: &crate::plugin_manifest::PluginManifest,
) -> bool {
    if !is_compiled_in_manifest(&manifest.id) {
        return false;
    }
    // The comparison authority is compiled into this binary. Parse and hash it
    // once, rather than rebuilding the entire catalog for every row in a list.
    // Never cache the caller's verdict by id: its content may have changed.
    static DIGESTS: std::sync::OnceLock<std::collections::HashMap<String, String>> =
        std::sync::OnceLock::new();
    let digests = DIGESTS.get_or_init(|| {
        crate::plugin_manifest::PluginManifestLoader::load_builtins()
            .into_iter()
            .chain(crate::plugin_manifest::PluginManifestLoader::load_install_catalog())
            .map(|builtin| {
                let digest = crate::plugins::isolation::manifest_sha256_for_trust(&builtin);
                (builtin.id, digest)
            })
            .collect()
    });
    digests.get(&manifest.id).is_some_and(|expected| {
        expected == &crate::plugins::isolation::manifest_sha256_for_trust(manifest)
    })
}

pub(crate) fn record_verified_official_package(
    manifest: &crate::plugin_manifest::PluginManifest,
    provenance: &crate::plugins::isolation::PluginProvenance,
) {
    if !is_core_plugin_id(&manifest.id)
        || provenance.builtin
        || provenance.source_id.as_deref()
            != Some(crate::plugins::isolation::OFFICIAL_MARKETPLACE_SOURCE_ID)
        || !provenance.signature_verified
        || provenance.manifest_sha256.as_deref()
            != Some(&crate::plugins::isolation::manifest_sha256(manifest))
    {
        return;
    }
    VERIFIED_OFFICIAL_PACKAGES
        .get_or_init(Default::default)
        .lock()
        .expect("verified package registry lock poisoned")
        .insert(
            manifest.id.clone(),
            provenance.manifest_sha256.clone().unwrap(),
        );
}

pub(crate) fn record_verified_official_digest(
    manifest_id: &str,
    provenance: &crate::plugins::isolation::PluginProvenance,
) {
    if !is_core_plugin_id(manifest_id)
        || provenance.builtin
        || provenance.source_id.as_deref()
            != Some(crate::plugins::isolation::OFFICIAL_MARKETPLACE_SOURCE_ID)
        || !provenance.signature_verified
    {
        return;
    }
    if let Some(digest) = &provenance.manifest_sha256 {
        VERIFIED_OFFICIAL_PACKAGES
            .get_or_init(Default::default)
            .lock()
            .expect("verified package registry lock poisoned")
            .insert(manifest_id.to_owned(), digest.clone());
    }
}

pub(crate) fn clear_verified_official_digest(manifest_id: &str) {
    if let Some(registry) = VERIFIED_OFFICIAL_PACKAGES.get() {
        registry
            .lock()
            .expect("verified package registry lock poisoned")
            .remove(manifest_id);
    }
}

fn is_verified_official_package(manifest: &crate::plugin_manifest::PluginManifest) -> bool {
    VERIFIED_OFFICIAL_PACKAGES
        .get_or_init(Default::default)
        .lock()
        .expect("verified package registry lock poisoned")
        .get(&manifest.id)
        .is_some_and(|digest| digest == &crate::plugins::isolation::manifest_sha256(manifest))
}

static VERIFIED_OFFICIAL_PACKAGES: std::sync::OnceLock<
    std::sync::Mutex<std::collections::HashMap<String, String>>,
> = std::sync::OnceLock::new();

#[cfg(test)]
pub(crate) static VERIFIED_OFFICIAL_TEST_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Whether a Core-tier plugin should be seeded enabled on first run.
pub fn is_preinstalled(manifest_id: &str) -> bool {
    CORE_PREINSTALLED.contains(&manifest_id)
}

/// Whether `manifest_id` names a manifest that ships **inside the binary**
/// (a `plugin_manifest/fixtures/*.manifest.json` registered with `include_str!`),
/// as opposed to one loaded from the user-writable `~/.ryu/plugins`.
///
/// This is a **provenance** question, not a privilege one, and it is deliberately
/// distinct from [`tier_for`]. Tier answers "how much may this plugin be trusted
/// with once the Gateway has vetted it" and drives the grant gates. Provenance
/// answers "did a human writing this repo author the bytes" — which is what matters
/// wherever a manifest field is consumed with no per-field approval record to check
/// against (see `tool_exec::may_read_env_secret`: there is no Gateway approval for
/// "may read env var X", so the only honest discriminator is where the manifest
/// came from). Several first-party plugins are Community-tier but compiled in
/// (`exa`, `rtk`, `@ryu/advisor`), so the two predicates genuinely differ.
///
/// Safe as an id comparison because the loader parses built-ins FIRST and
/// duplicate ids are rejected first-occurrence-wins ([`crate::plugin_manifest::PluginManifestLoader::load`]),
/// so a disk manifest can never take a compiled-in id. Computed once and cached —
/// the parse walks every embedded fixture.
pub fn is_compiled_in_manifest(manifest_id: &str) -> bool {
    static IDS: std::sync::OnceLock<std::collections::HashSet<String>> = std::sync::OnceLock::new();
    IDS.get_or_init(crate::plugin_manifest::compiled_manifest_ids)
        .contains(manifest_id)
}

/// Whether `manifest_id` is a **system plugin**: one of the [`SYSTEM_PLUGINS`]
/// whose real run path is a sidecar or MCP provider, with the plugin record acting
/// as the governed surface over it. System plugins are uninstall-protected (see
/// [`is_uninstall_protected`]) because removing the record would orphan a process
/// the seeder would then resurrect.
///
/// **Not a provenance check.** This was called `is_system_plugin`, which read as "ships
/// in the binary" and is a different, larger set — that question is
/// [`is_compiled_in_manifest`] (every [`BUILTIN_MANIFESTS`] entry). Nor is it a
/// trust tier ([`tier_for`]) or an enablement default ([`is_preinstalled`]). Four
/// independent predicates over four different sets; the old name collided with two
/// of them. See the App lifecycle docs for the full table.
pub fn is_system_plugin(manifest_id: &str) -> bool {
    SYSTEM_PLUGINS.iter().any(|s| s.manifest_id == manifest_id)
}

/// Finds the [`SystemPlugin`] descriptor for `manifest_id`, if it is a system app.
pub fn find_system_plugin(manifest_id: &str) -> Option<&'static SystemPlugin> {
    SYSTEM_PLUGINS.iter().find(|s| s.manifest_id == manifest_id)
}

/// Whether disabling `manifest_id` needs an explicit force override because a core
/// subsystem depends on it. See [`LOAD_BEARING_PLUGINS`].
pub fn is_load_bearing(manifest_id: &str) -> bool {
    LOAD_BEARING_PLUGINS.contains(&manifest_id)
}

/// Whether `manifest_id` is required for Core and may never be disabled or
/// uninstalled, not even with `force`. See [`MANDATORY_PLUGINS`].
pub fn is_mandatory(manifest_id: &str) -> bool {
    MANDATORY_PLUGINS.contains(&manifest_id)
}

/// Whether a compiled manifest is part of the minimal production runtime.
///
/// This set is intentionally Core-owned. A manifest cannot opt itself into the
/// trusted runtime by declaring `mandatory: true`. Engines is included separately
/// because it is the provider behind the mandatory RAG → Spaces dependency chain,
/// while remaining user-disableable under the existing lifecycle policy.
pub fn is_runtime_builtin(manifest_id: &str) -> bool {
    is_system_plugin(manifest_id)
        || is_mandatory(manifest_id)
        || is_preinstalled(manifest_id)
        || manifest_id == ENGINES_PLUGIN_ID
}

/// Whether `manifest_id` may NOT be uninstalled (it can only be disabled).
///
/// A plugin is uninstall-protected when removing its lifecycle record would be
/// either meaningless or actively harmful:
///
/// - **It is a built-in system app** ([`is_system_plugin`], the sidecar-backed
///   ghost/shadow/spider/agentbrowser) — matching how `SystemAppCard` already
///   offers only enable/disable, never uninstall.
/// - **It is pre-installed** ([`is_preinstalled`]) — this is the real correctness crux.
///   A pre-installed plugin's manifest is compiled into the binary (`include_str!`),
///   and [`crate::plugins::seed::seed_preinstalled`] re-adds *exactly the
///   [`CORE_PREINSTALLED`] set* whenever a record is missing. So removing a
///   pre-installed record does not uninstall the plugin — it resurrects, enabled,
///   on the very next boot. `is_preinstalled` IS the resurrection set, so refusing
///   it is what actually prevents a "removed" plugin from coming back.
///
/// The two predicates are reused as-is (no parallel list): `is_system_plugin` is a
/// strict subset of `is_preinstalled` here, kept in the OR as a defensive,
/// self-documenting statement of intent.
///
/// Opt-in built-ins (firewall/routing/sandbox/predict/…) are deliberately NOT
/// protected: they are not pre-installed, so removing their record cannot resurrect
/// them — it simply returns them to the install-then-enable state they started in,
/// which is a coherent uninstall. User-installed Community plugins are never
/// protected.
pub fn is_uninstall_protected(manifest_id: &str) -> bool {
    is_mandatory(manifest_id) || is_system_plugin(manifest_id) || is_preinstalled(manifest_id)
}

/// Whether Desktop and the Store label `manifest_id` **System**. It is defined as
/// [`is_uninstall_protected`] — the very predicate the uninstall refuses on — so
/// the label and the protection cannot disagree (a plugin that cannot be removed
/// always reads System, and a System plugin is never removable).
/// `tools/core-plugin-policy.mjs` (`coreUninstallProtectedIds`) parses the same
/// three lists for the Marketplace index's `system` flag.
///
/// Distinct from the `built_in` projection, which is [`find_system_plugin`]: that
/// one picks the sidecar-managed card, not the label.
pub fn is_system_labelled(manifest_id: &str) -> bool {
    is_uninstall_protected(manifest_id)
}
