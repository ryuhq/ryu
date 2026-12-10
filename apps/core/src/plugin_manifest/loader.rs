//! Load passes of [`PluginManifestLoader`]: the compiled-in lists, the plugins
//! directory, the router snapshot, and the Agent Plugins translation in front of them.
//! The per-manifest gate, `parse_and_validate`, is in `loader_validate.rs`.
// test-exempt: moved verbatim out of plugin_manifest/mod.rs; its tests are in plugin_manifest/tests.rs.

use super::*;

impl PluginManifestLoader {
    /// Resolve the plugins scan directory.
    ///
    /// Resolution order:
    /// 1. `RYU_PLUGINS_DIR` if set.
    /// 2. `RYU_APPS_DIR` if set (legacy env var, still honoured).
    /// 3. `<data dir>/plugins`.
    pub fn plugins_dir() -> PathBuf {
        if let Some(p) = std::env::var_os("RYU_PLUGINS_DIR") {
            return PathBuf::from(p);
        }
        if let Some(p) = std::env::var_os("RYU_APPS_DIR") {
            return PathBuf::from(p);
        }
        ryu_sidecar_runtime::layout::plugins_dir(&crate::paths::ryu_dir())
    }

    /// Load all manifests: built-ins first, then user-installed. Returns only
    /// the manifests that pass semver and duplicate-id validation.
    ///
    /// **Compatible manifests only.** A plugin whose host floors this node does not
    /// meet is not in this list — which is precisely how the runtime is kept from
    /// ever activating one. Callers that need to SHOW those (the catalog) use
    /// [`Self::load_all`] and read the [`LoadedManifests::incompatible`] lane.
    pub fn load() -> Vec<PluginManifest> {
        Self::load_all().compatible
    }

    /// Load the manifests that are allowed to run in the active runtime.
    ///
    /// Runtime consumers receive explicit system manifests, Core-mandatory
    /// manifests, and packages present in the user's plugin directory. Official
    /// marketplace listings are catalog metadata, not runtime registrations.
    pub fn load_runtime() -> Vec<PluginManifest> {
        Self::load_runtime_from(&Self::plugins_dir())
    }

    pub(super) fn load_runtime_from(dir: &Path) -> Vec<PluginManifest> {
        let mut manifests = Vec::new();
        let mut seen_ids = HashSet::new();

        // System sidecars and mandatory in-process capabilities must exist before
        // marketplace materialization. In particular, Spaces is a Core-owned
        // fixture with no satellite package; excluding mandatory manifests here
        // leaves its route gate permanently disabled on a fresh node.
        for manifest in Self::load_builtins()
            .into_iter()
            .filter(|manifest| crate::plugins::builtins::is_runtime_builtin(&manifest.id))
        {
            seen_ids.insert(manifest.id.clone());
            manifests.push(manifest);
        }

        // Installed packages are parsed from disk and therefore take the
        // runtime slot for ordinary plugins, even when the catalog index still
        // contains a compiled copy for discovery.
        let Ok(entries) = std::fs::read_dir(&dir) else {
            return manifests;
        };
        // Filesystem order is not stable (NTFS is alphabetical, ext4 hash-based),
        // and a package's id names its directory; sort so which duplicate wins
        // never depends on the volume.
        let mut entries: Vec<_> = entries.flatten().collect();
        entries.sort_by_key(std::fs::DirEntry::file_name);
        for entry in entries {
            let Some(manifest_path) = MANIFEST_FILE_NAMES
                .iter()
                .map(|name| entry.path().join(name))
                .find(|path| path.exists())
            else {
                continue;
            };
            let Ok(raw) = std::fs::read_to_string(&manifest_path) else {
                tracing::warn!(
                    "could not read installed plugin manifest {}",
                    manifest_path.display()
                );
                continue;
            };
            let raw = match Self::translate_agent_plugin(&raw, &manifest_path) {
                Ok(raw) => raw,
                Err(error) => {
                    tracing::warn!(
                        "installed plugin {} skipped: {error}",
                        manifest_path.display()
                    );
                    continue;
                }
            };
            match Self::parse_and_validate(
                &raw,
                &manifest_path.to_string_lossy(),
                manifest_path.parent(),
                &mut seen_ids,
            ) {
                Ok(manifest) => manifests.push(manifest),
                Err(error) => tracing::warn!("installed plugin skipped: {error}"),
            }
        }
        manifests
    }

    /// [`Self::load`] plus the manifests held back by an unsatisfied host floor.
    ///
    /// Only the catalog projection should call this. Everything that RUNS a plugin
    /// wants `load()`, whose type makes the incompatible lane unreachable.
    pub fn load_all() -> LoadedManifests {
        let mut manifests: Vec<PluginManifest> = Vec::new();
        let mut incompatible: Vec<IncompatibleManifest> = Vec::new();
        let mut seen_ids: HashSet<String> = HashSet::new();

        // 1. Built-in manifests (compiled in).
        for &raw in BUILTIN_MANIFESTS {
            match Self::parse_and_validate(raw, "<built-in>", None, &mut seen_ids) {
                Ok(m) => manifests.push(m),
                Err(ManifestRejection::Incompatible(inc)) => {
                    tracing::info!(
                        plugin = %inc.id(),
                        "built-in held back: {}",
                        ManifestRejection::Incompatible(inc.clone())
                    );
                    incompatible.push(*inc);
                }
                Err(e) => tracing::warn!("built-in manifest skipped: {e}"),
            }
        }

        // 2. User-installed manifests from the plugins directory. Each plugin dir
        //    may carry `manifest.json` (preferred) or the legacy `plugin.json` /
        //    `ryu.json`.
        let dir = Self::plugins_dir();
        match std::fs::read_dir(&dir) {
            Ok(entries) => {
                // Sorted for the same reason as in `load_runtime_from`: the load
                // order must not be whatever the filesystem happens to return.
                let mut entries: Vec<_> = entries.flatten().collect();
                entries.sort_by_key(std::fs::DirEntry::file_name);
                for entry in entries {
                    let Some(manifest_path) = MANIFEST_FILE_NAMES
                        .iter()
                        .map(|name| entry.path().join(name))
                        .find(|p| p.exists())
                    else {
                        continue;
                    };
                    match std::fs::read_to_string(&manifest_path) {
                        Ok(raw) => {
                            // `plugin.json` is BOTH a legacy alias for our own
                            // manifest and the Agent Plugins spec's manifest name.
                            // A spec file declares the canonical agent-plugins.org
                            // `$schema`, which no native manifest has ever carried;
                            // translate it before the native parser sees a file with
                            // no `id`/`runnables` and rejects the plugin.
                            let raw = match Self::translate_agent_plugin(&raw, &manifest_path) {
                                Ok(translated) => translated,
                                Err(e) => {
                                    tracing::warn!(
                                        "agent plugin at {} skipped: {e}",
                                        manifest_path.display()
                                    );
                                    continue;
                                }
                            };
                            match Self::parse_and_validate(
                                &raw,
                                &manifest_path.to_string_lossy(),
                                manifest_path.parent(),
                                &mut seen_ids,
                            ) {
                                Ok(m) => manifests.push(m),
                                Err(ManifestRejection::Incompatible(inc)) => {
                                    tracing::info!(
                                        plugin = %inc.id(),
                                        "installed plugin held back: {}",
                                        ManifestRejection::Incompatible(inc.clone())
                                    );
                                    incompatible.push(*inc);
                                }
                                Err(e) => {
                                    tracing::warn!(
                                        "plugin manifest at {} skipped: {e}",
                                        manifest_path.display()
                                    );
                                }
                            }
                        }
                        Err(e) => {
                            tracing::warn!(
                                "could not read plugin manifest at {}: {e}",
                                manifest_path.display()
                            );
                        }
                    }
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                tracing::debug!(
                    "plugins directory {} does not exist; no user plugins loaded",
                    dir.display()
                );
            }
            Err(e) => {
                tracing::warn!("could not scan plugins directory {}: {e}", dir.display());
            }
        }

        LoadedManifests {
            compatible: manifests,
            incompatible,
        }
    }

    /// Parse the compiled Core system manifests, ignoring `~/.ryu/plugins`.
    ///
    /// Parse ONLY the compiled-in system manifests, synchronously and with no disk
    /// scan (unlike [`Self::load`], which also reads the user plugins directory). Two
    /// callers: hermetic built-in tests (a `load()`-based assertion would also depend
    /// on whatever the developer has installed locally), and router-build-time
    /// public-mount registration (which is built-in-only by design and must be sync).
    pub(crate) fn load_builtins() -> Vec<PluginManifest> {
        let mut seen_ids: HashSet<String> = HashSet::new();
        BUILTIN_MANIFESTS
            .iter()
            .filter_map(|raw| Self::parse_and_validate(raw, "<built-in>", None, &mut seen_ids).ok())
            .collect()
    }

    /// Parse every compiled manifest available to the local plugin Store.
    ///
    /// Runtime startup deliberately uses `load_builtins()` instead, so opt-in
    /// packages are not active or discoverable as installed until the user
    /// persists them through the normal lifecycle.
    pub(crate) fn load_install_catalog() -> Vec<PluginManifest> {
        let mut seen_ids: HashSet<String> = HashSet::new();
        CORE_RUNTIME_BUILTIN_MANIFESTS
            .iter()
            .chain(CORE_INSTALLABLE_BUILTIN_MANIFESTS.iter())
            .filter_map(|raw| {
                Self::parse_and_validate(raw, "<built-in install catalog>", None, &mut seen_ids)
                    .ok()
            })
            .collect()
    }

    /// Recover a missing source directory for an exact compiled install-catalog
    /// plugin. Third-party plugins still need to carry their package files or a
    /// source archive; this only projects first-party assets embedded in Core.
    pub(crate) fn materialize_builtin_plugin_source(
        package_root: &Path,
        source_path: &str,
    ) -> Result<bool, String> {
        builtin_plugin_assets::ensure_compiled_source(
            package_root,
            &Self::plugins_dir(),
            source_path,
        )
    }

    /// Parse the production runtime fixture set even in test builds. This keeps
    /// seed-order tests honest: the hermetic test catalog intentionally has more
    /// fixtures than a release Core binary, while pre-installed reachability
    /// depends on the smaller production set.
    #[cfg(test)]
    pub(crate) fn load_runtime_builtins_for_test() -> Vec<PluginManifest> {
        let mut seen_ids: HashSet<String> = HashSet::new();
        CORE_RUNTIME_BUILTIN_MANIFESTS
            .iter()
            .filter_map(|raw| Self::parse_and_validate(raw, "<built-in>", None, &mut seen_ids).ok())
            .collect()
    }

    /// Return only the Core-owned manifests from the compiled index.
    pub(crate) fn load_system_builtins() -> Vec<PluginManifest> {
        Self::load_builtins()
            .into_iter()
            .filter(|manifest| crate::plugins::builtins::is_system_plugin(&manifest.id))
            .collect()
    }

    /// Combine the manifests available before the HTTP listener starts.
    /// Installed/runtime manifests win over compiled declarations, except for
    /// `http.public_mount`: that Core route prefix is taken only from the compiled
    /// first-party manifest with the same id and is dropped for any other package
    /// (see [`public_mount_policy`]).
    /// Compiled first-party manifests that are opt-in still contribute their
    /// declared public mounts: the router is immutable after bind, while the
    /// enabled gate in the generic proxy keeps an uninstalled app's prefix inert.
    ///
    /// (A separate bootstrap manifest list used to feed this for Core's per-app
    /// loopback clients; it emptied with the last one, `healing_client.rs`, and was
    /// deleted, per `docs/app-boundary-extraction-plan.md` step 8.)
    pub(crate) fn for_router(installed: &[PluginManifest]) -> Vec<PluginManifest> {
        let compiled = Self::load_builtins();
        let mut manifests = installed.to_vec();
        // An installed package never chooses its own Core route prefix.
        public_mount_policy::restrict_installed_public_mounts(&mut manifests, &compiled);
        let mut seen_ids: HashSet<String> = installed.iter().map(|m| m.id.clone()).collect();
        // Public mounts are stable routes owned by compiled first-party manifests.
        // Include only manifests that declare one; ordinary opt-in built-ins remain
        // absent from the router snapshot, but an app such as Rooms must have its
        // guest prefix registered before a later runtime install can enable it.
        manifests.extend(
            compiled
                .into_iter()
                .filter(|manifest| {
                    manifest.sidecars.iter().any(|sidecar| {
                        sidecar
                            .http
                            .as_ref()
                            .is_some_and(|http| http.public_mount.is_some())
                    })
                })
                .filter(|manifest| seen_ids.insert(manifest.id.clone())),
        );
        manifests
    }

    /// Translate an Agent Plugins v1 manifest into the native form, or pass a
    /// native manifest through untouched.
    ///
    /// Import is deliberately a translation in FRONT of the normal loader rather
    /// than a second loader: everything Core enforces on a manifest — id
    /// validation, legacy-id canonicalization, semver, duplicate-id rejection —
    /// then applies to an imported plugin too, because it takes the identical
    /// path. See [`agent_plugin`] for the spec rules and the security posture.
    pub(super) fn translate_agent_plugin(raw: &str, path: &Path) -> Result<String, String> {
        if !agent_plugin::is_agent_plugin_manifest(raw) {
            return Ok(raw.to_string());
        }
        let dir = path
            .parent()
            .ok_or_else(|| "manifest has no parent directory".to_string())?;
        let imported = agent_plugin::import_manifest(dir, raw)?;
        for note in &imported.notes {
            // The spec requires a client to REPORT what it skipped or ignored
            // (§6.2, §7.2.2) rather than fail, so these are warnings by contract.
            tracing::warn!("agent plugin {}: {note}", path.display());
        }
        serde_json::to_string(&imported.manifest)
            .map_err(|e| format!("could not serialize translated manifest: {e}"))
    }
}
