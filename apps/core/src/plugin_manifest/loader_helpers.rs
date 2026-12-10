//! What the load-time gate in `loader_validate.rs` calls: the kernel permission rule,
//! the once-only deprecation warning, and the dependency id canonicalization.
// test-exempt: moved verbatim out of plugin_manifest/mod.rs; its tests are in plugin_manifest/tests.rs.

use super::*;

/// Refuse an app-owned permission level that implies a kernel key.
///
/// [`validate_permission_levels`] only requires an implied id to be declared in
/// the same manifest, and a manifest may declare a kernel key (`space.delete`,
/// `app.install`, …) to supply its label. Without this rule an installed app could
/// ship `myapp.use implies space.delete`, and every admin grant of `myapp.use` on
/// a space or the node ACL would also convey the kernel permission. A level whose
/// own id IS a kernel key is left alone: its edges are dropped by
/// [`crate::acl::vocabulary::build_vocabulary`], which also drops this edge as
/// defence in depth.
pub(super) fn validate_levels_stay_out_of_kernel(levels: &[PermissionLevel]) -> Result<(), String> {
    let kernel = crate::identity_verify::permissions::PERMISSIONS;
    for level in levels {
        if kernel.contains(&level.id.as_str()) {
            continue;
        }
        if let Some(implied) = level
            .implies
            .iter()
            .find(|implied| kernel.contains(&implied.as_str()))
        {
            return Err(format!(
                "permission level '{}' implies kernel permission '{implied}'; an app level may only imply levels the app owns",
                level.id
            ));
        }
    }
    Ok(())
}

/// Warn once per process for each tool runnable still declaring the deprecated
/// `inline_deno` backend name. The manifest set is re-read on many request paths
/// (`PluginManifestLoader::load`), so a per-load warning would repeat on every
/// one of them; the author needs to see it, not have it flood the log.
pub(super) fn warn_legacy_inline_deno_once(plugin: &str, runnable: &str, source: &str) {
    static WARNED: std::sync::OnceLock<std::sync::Mutex<HashSet<String>>> =
        std::sync::OnceLock::new();
    let first = WARNED
        .get_or_init(Default::default)
        .lock()
        .map(|mut warned| warned.insert(format!("{plugin}\u{0}{runnable}")))
        // A poisoned lock must not swallow the deprecation; warn again instead.
        .unwrap_or(true);
    if first {
        tracing::warn!(
            plugin,
            runnable,
            source,
            "plugin_manifest: tool backend 'inline_deno' is deprecated; rename it to 'inline_js'"
        );
    }
}

/// Rewrite every `requires.apps[].id` edge to its canonical plugin id
/// ([`canonical_plugin_id`]), so a dependency written with a legacy id
/// (`"ghost"`) resolves against the installed `@ryu/ghost`.
///
/// The local loader applies this to every manifest it reads; manifests fetched
/// from a catalog must go through it too, or the graph reports the legacy-named
/// dependency as missing and the install/update is refused.
pub fn canonicalize_dependency_ids(manifest: &mut PluginManifest) {
    if let Some(requires) = manifest.requires.as_mut() {
        for dep in &mut requires.apps {
            let canonical = canonical_plugin_id(&dep.id);
            if canonical != dep.id {
                dep.id = canonical.to_owned();
            }
        }
    }
}
