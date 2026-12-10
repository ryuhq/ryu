//! Package files of a manifest: reads that stay inside the package root, hydration
//! of `code_file` and output style files, the manifest file names on disk, and the
//! running Core version.
// test-exempt: moved verbatim out of plugin_manifest/mod.rs; its tests are in plugin_manifest/tests.rs.

use super::*;

/// Read a package-owned file after resolving symlinks and proving the resolved
/// target remains inside the package root. Lexical allowlists reject `..`, but a
/// symlink at an allowed path can still point anywhere on the author or node host.
pub(crate) fn read_contained_package_file(base: &Path, rel: &str) -> Result<String, String> {
    let canonical_base = std::fs::canonicalize(base)
        .map_err(|e| format!("{}: cannot resolve package root: {e}", base.display()))?;
    let joined = base.join(rel);
    let canonical_target =
        std::fs::canonicalize(&joined).map_err(|e| format!("{}: {e}", joined.display()))?;
    if !canonical_target.starts_with(&canonical_base) {
        return Err(format!(
            "{}: resolved target '{}' escapes package root '{}'",
            joined.display(),
            canonical_target.display(),
            canonical_base.display()
        ));
    }
    std::fs::read_to_string(&canonical_target)
        .map_err(|e| format!("{}: {e}", canonical_target.display()))
}

/// Resolve every path a manifest references into its inline wire form — `code_file`
/// → `code` and `output_styles[].file` → `source` — from the one source that can
/// actually hold the file for this manifest's provenance.
///
/// Two provenances, two sources, and the fork is not cosmetic:
///
/// - **`code_base: None` — a Core system plugin.** Its package directory does not
///   exist on the user's machine, so the small system-only code table supplies any
///   required bodies. Marketplace packages always use the on-disk branch.
/// - **`code_base: Some(dir)` — a manifest read off disk** (`~/.ryu/plugins/<id>/`,
///   a satellite checkout, a dev tree). Its files are right there next to it, so
///   they are read directly. [`validate_code_file_path`] /
///   [`validate_output_style_path`] constrain the lexical path, and
///   [`read_contained_package_file`] additionally rejects symlinks whose resolved
///   target escapes the plugin directory.
///
/// # Why both carriage paths run from ONE function
///
/// Not for brevity — for coverage. This is the single seam every manifest reaches
/// Core through (the loader below, `plugin_host`'s disk read, and `self_build`'s two
/// call sites), so a second sibling function would have to be threaded through all
/// four, and the one that got missed would leave a third-party plugin's styles
/// un-hydrated: `source` empty, `file` still set, and no error anywhere — the plugin
/// installs, enables, and contributes nothing.
pub fn hydrate_manifest_code_files(
    manifest: &mut PluginManifest,
    code_base: Option<&Path>,
) -> Result<(), String> {
    let plugin_id = manifest.id.clone();
    manifest.hydrate_code_files(|rel| match code_base {
        Some(dir) => read_contained_package_file(dir, rel),
        None => builtin_code::lookup(&plugin_id, rel)
            .map(str::to_owned)
            .ok_or_else(|| {
                format!(
                "built-in plugin '{plugin_id}' references '{rel}', which is not embedded — add \
                 an include_str! row for it to plugin_manifest::builtin_code::BUILTIN_CODE_FILES"
            )
            }),
    })?;
    manifest.hydrate_output_style_files(|rel| match code_base {
        Some(dir) => read_contained_package_file(dir, rel),
        None => builtin_code::lookup_output_style(&plugin_id, rel)
            .map(str::to_owned)
            .ok_or_else(|| {
                format!(
                    "built-in plugin '{plugin_id}' contributes output style file '{rel}', which \
                     is not embedded — add an include_str! row for it to \
                     plugin_manifest::builtin_code::BUILTIN_OUTPUT_STYLES"
                )
            }),
    })
}

/// Parse a manifest read from a package directory on disk, hydrate it through
/// [`hydrate_manifest_code_files`], then run the full validation gate.
///
/// The on-disk twin of [`PluginManifest::parse_and_validate_with_code`] for callers
/// holding a package directory. Hand-rolling that call with a bare
/// `dir.join(rel)` resolver skips both the symlink containment of
/// [`read_contained_package_file`] (an `adapters/x.js` symlink would copy any
/// host file into the persisted manifest) and output-style hydration (a styled
/// package then fails validation on its residual `file`).
pub(crate) fn parse_package_manifest(
    raw: &str,
    package_dir: &Path,
) -> Result<PluginManifest, String> {
    let mut manifest: PluginManifest =
        serde_json::from_str(raw).map_err(|e| format!("JSON parse error: {e}"))?;
    hydrate_manifest_code_files(&mut manifest, Some(package_dir))?;
    manifest.validate()?;
    Ok(manifest)
}

/// The compiled-in source of a built-in plugin's `contributes.pi_extensions[].file`,
/// or `None` when nothing embeds that path.
///
/// The pi-extension half of [`hydrate_manifest_code_files`]'s built-in branch,
/// exposed as a lookup rather than a hydration step: a Pi extension is a file the
/// agent opens by path, so its bytes are needed exactly once, at the materializer
/// (`pi_config::app_extensions`), and never inside the manifest. See
/// [`PluginManifest::pi_extension_refs`] for why that asymmetry is deliberate.
pub fn builtin_pi_extension(plugin_id: &str, rel: &str) -> Option<&'static str> {
    builtin_code::lookup_pi_extension(plugin_id, rel)
}

/// The running Core version, as a parsed [`semver::Version`]. Authoritative
/// source for the `engines.ryu` version-pin gate. Derived from the crate version
/// (`CARGO_PKG_VERSION`), which is the single version of record for Core.
pub fn core_version() -> semver::Version {
    // `CARGO_PKG_VERSION` is always valid semver (Cargo enforces it), so this
    // parse never fails in practice; fall back to 0.0.0 defensively.
    semver::Version::parse(env!("CARGO_PKG_VERSION"))
        .unwrap_or_else(|_| semver::Version::new(0, 0, 0))
}

/// File names a plugin manifest may use on disk, in preference order. The new
/// canonical name is `manifest.json`; the previous `plugin.json` and the legacy
/// `ryu.json` are still read so that plugins installed before the rename keep
/// loading. First match wins, so a directory carrying both resolves to
/// `manifest.json`.
///
/// Shared with [`crate::runnable::self_build`] so there is exactly ONE copy of
/// this ordering inside Core.
pub(crate) const MANIFEST_FILE_NAMES: &[&str] = &["manifest.json", "plugin.json", "ryu.json"];

/// Resolve the **native** manifest in a plugin directory, skipping an Agent
/// Plugins spec `plugin.json`.
///
/// `plugin.json` is both the spec's manifest name (§5.1) and a legacy alias for
/// our own, so a plain first-match over [`MANIFEST_FILE_NAMES`] can hand a spec
/// file to a native `serde_json::from_str::<PluginManifest>` — which fails for
/// having no `id`/`runnables`. Every caller that wants a NATIVE manifest and does
/// not go through [`PluginManifestLoader::translate_agent_plugin`] must use this
/// instead of re-spelling the ordering.
///
/// The loader's own directory scan deliberately does NOT use this: it wants the
/// first match either way, and translates a spec file into native form.
#[must_use]
pub fn resolve_native_manifest_path(dir: &Path) -> Option<PathBuf> {
    MANIFEST_FILE_NAMES
        .iter()
        .map(|name| dir.join(name))
        .find(|candidate| {
            if !candidate.exists() {
                return false;
            }
            // Unreadable or unparseable: hand it back so the caller reports the
            // real error against this path rather than silently skipping it.
            std::fs::read_to_string(candidate)
                .map_or(true, |raw| !agent_plugin::is_agent_plugin_manifest(&raw))
        })
}

/// The canonical manifest file name — the ONE name every write/scaffold path
/// emits. Reads accept the legacy names via [`MANIFEST_FILE_NAMES`]; writes must
/// never re-introduce them, or the migration never completes.
pub const MANIFEST_FILE_NAME: &str = MANIFEST_FILE_NAMES[0];
