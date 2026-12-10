//! The load-time gate every manifest passes, [`PluginManifestLoader::parse_and_validate`].
//! Its helpers are in `loader_helpers.rs`.
// test-exempt: moved verbatim out of plugin_manifest/mod.rs; its tests are in plugin_manifest/tests.rs.

use super::*;

impl PluginManifestLoader {
    /// Parse one manifest and run Core's full load-time gate over it.
    ///
    /// `code_base` is where this manifest's `code_file` references resolve from:
    /// `None` for a compiled-in built-in (they come from the embedded
    /// [`builtin_code`] table) and `Some(plugin_dir)` for a manifest read off disk.
    /// Hydration runs FIRST, before any other gate, so every later check — and every
    /// consumer — sees the runtime-ready form with `code` populated.
    pub(super) fn parse_and_validate(
        raw: &str,
        source: &str,
        code_base: Option<&Path>,
        seen_ids: &mut HashSet<String>,
    ) -> Result<PluginManifest, ManifestRejection> {
        let mut manifest: PluginManifest =
            serde_json::from_str(raw).map_err(|e| format!("JSON parse error: {e}"))?;

        validate_plugin_id(&manifest.id).map_err(|e| format!("{e} (source: {source})"))?;

        // Canonicalize a legacy id to its scoped form HERE — the single load
        // chokepoint — so nothing downstream needs alias awareness. `app_store`
        // lookups, hook dispatch, `may_emit_event`, the contributions endpoint and
        // every `manifests.iter().find(|m| m.id == ...)` then only ever compare
        // canonical ids. Sprinkling `canonical_plugin_id` at read sites instead is
        // how one site ends up missing it and silently resolving nothing.
        //
        // Deliberately AFTER validation: an id is validated in the exact form the
        // author wrote, so a malformed legacy id cannot be laundered by an alias.
        let canonical = canonical_plugin_id(&manifest.id);
        if canonical != manifest.id {
            tracing::debug!(
                legacy = %manifest.id,
                canonical,
                "plugin_manifest: canonicalized a legacy plugin id"
            );
            manifest.id = canonical.to_owned();
        }

        // Dependency edges name OTHER plugins, so they need the same treatment: a
        // manifest that says `requires.apps: [{ id: "@ryu/ghost" }]` must still resolve
        // after ghost became `@ryu/ghost`, or the dependency graph reports a missing
        // dependency and refuses to enable the plugin. Applies to third-party
        // manifests that will never be updated, which is the whole point of the map.
        canonicalize_dependency_ids(&mut manifest);

        hydrate_manifest_code_files(&mut manifest, code_base)
            .map_err(|e| format!("{e} (source: {source})"))?;

        if semver::Version::parse(&manifest.version).is_err() {
            return Err(format!(
                "app '{}' has invalid semver version '{}' (source: {source})",
                manifest.id, manifest.version
            )
            .into());
        }

        if !seen_ids.insert(manifest.id.clone()) {
            return Err(format!(
                "duplicate app id '{}' (source: {source}); first occurrence wins",
                manifest.id
            )
            .into());
        }

        // Host-floor gate: every requirement in `engines` must parse as semver, and
        // every floor for a surface whose version this node KNOWS must be satisfied.
        //
        // The two failures are deliberately different outcomes:
        //
        //   * an UNPARSEABLE requirement is a broken manifest — a hard `Invalid`,
        //     dropped exactly as before. There is nothing to show a user, and a
        //     requirement nobody can evaluate must never be treated as satisfied.
        //   * an UNSATISFIED floor is a well-formed plugin that this node is too old
        //     to run. That used to be a hard reject too, which made the plugin
        //     VANISH: no card, no explanation, no way for a user to learn that
        //     updating would bring it back. It now goes to the incompatible lane —
        //     shown in the marketplace with what it needs, refused at install.
        //
        // Only floors for OBSERVABLE surfaces can block; see `node_host_versions`.
        if let Some(engines) = &manifest.engines {
            let verdict = node_host_versions().evaluate(Some(engines));
            if let Some(bad) = verdict.unmet.iter().find_map(|u| match u {
                UnmetRequirement::InvalidRequirement {
                    surface,
                    required,
                    reason,
                } => Some((surface, required, reason)),
                _ => None,
            }) {
                let (surface, required, reason) = bad;
                // `host_api_unmet` tags its reason with the key it came from, since
                // the host API floor is reported against the Core surface.
                let key = if reason.starts_with("engines.host_api") {
                    "host_api"
                } else {
                    surface.engines_key()
                };
                return Err(ManifestRejection::Invalid(format!(
                    "app '{}' has an invalid engines.{key} requirement '{required}': {reason} \
                     (source: {source})",
                    manifest.id,
                )));
            }
            if !verdict.compatible {
                return Err(ManifestRejection::Incompatible(Box::new(
                    IncompatibleManifest {
                        manifest,
                        verdict,
                        source: source.to_owned(),
                    },
                )));
            }
        }

        // Dependency SHAPE gate (`requires.apps`). This is deliberately per-manifest
        // only — self-dependency, a malformed `min_version`, and duplicate edges are
        // all decidable from this manifest alone. Whether a declared dependency
        // EXISTS, is version-SATISFIABLE, and is ACYCLIC are cross-manifest
        // questions that this function structurally cannot answer (it sees one
        // manifest and a `seen_ids` set, never the other 36); those resolve later
        // against the full installed set in `crate::plugins::graph`.
        {
            let mut seen_deps: HashSet<&str> = HashSet::new();
            for dep in manifest.dependencies() {
                validate_plugin_id(&dep.id).map_err(|e| {
                    format!(
                        "app '{}' declares dependency with invalid id: {e} (source: {source})",
                        manifest.id
                    )
                })?;
                if dep.id == manifest.id {
                    return Err(format!(
                        "app '{}' cannot depend on itself (source: {source})",
                        manifest.id
                    )
                    .into());
                }
                if !seen_deps.insert(dep.id.as_str()) {
                    return Err(format!(
                        "app '{}' declares duplicate dependency '{}' (source: {source})",
                        manifest.id, dep.id
                    )
                    .into());
                }
                if let Some(min) = &dep.min_version {
                    parse_min_version(min).map_err(|e| {
                        format!(
                            "app '{}' dependency '{}': {e} (source: {source})",
                            manifest.id, dep.id
                        )
                    })?;
                }
            }
        }

        // Validate each Runnable's per-kind config contract.
        for entry in &manifest.runnables {
            validate_runnable(entry)
                .map_err(|e| format!("app '{}' (source: {source}): {e}", manifest.id))?;
            // The pre-rename backend name still loads (as `inline_js`); tell the
            // author so it gets renamed before the alias goes away.
            if schema::runnable_uses_legacy_inline_deno(entry) {
                warn_legacy_inline_deno_once(&manifest.id, &entry.id, source);
            }
        }

        // Validate each declared managed sidecar (name safety, health path, and
        // per-process-kind required fields). Duplicate local names would collide on
        // the same `<plugin_id>/<name>` manager key, so reject them at load.
        {
            let mut seen: HashSet<&str> = HashSet::new();
            for spec in &manifest.sidecars {
                crate::plugin_manifest::schema::validate_sidecar_spec(spec)
                    .map_err(|e| format!("app '{}' (source: {source}): {e}", manifest.id))?;
                if !seen.insert(spec.name.as_str()) {
                    return Err(format!(
                        "app '{}' declares duplicate sidecar name '{}' (source: {source})",
                        manifest.id, spec.name
                    )
                    .into());
                }
            }
        }

        // Manifest-level companion surface: anti-impersonation on the visible label
        // (same rule as the companion *runnable* config and the desktop route-title
        // gate) so a plugin's panel can never pose as first-party Ryu/system chrome.
        if let Some(companion) = &manifest.companion {
            if companion.label.trim().is_empty() {
                return Err(format!(
                    "app '{}' companion label must not be empty (source: {source})",
                    manifest.id
                )
                .into());
            }
            if crate::plugin_manifest::schema::label_impersonates_system_chrome(&companion.label) {
                return Err(format!(
                    "app '{}' companion label '{}' must not impersonate system chrome (must not contain 'ryu' or 'system') (source: {source})",
                    manifest.id, companion.label
                ).into());
            }
        }

        // Contribution cross-validation: every id referenced in `contributes`
        // must resolve to a runnable declared in this manifest (declare-by-id).
        if let Some(contributes) = &manifest.contributes {
            let runnable_ids: HashSet<&str> =
                manifest.runnables.iter().map(|r| r.id.as_str()).collect();
            for referenced in contributes.referenced_ids() {
                if !runnable_ids.contains(referenced) {
                    return Err(format!(
                        "app '{}' contributes unknown runnable id '{referenced}' (no matching entry in 'runnables') (source: {source})",
                        manifest.id
                    ).into());
                }
            }
        }

        // Universal declarative-HTTP gate. Provenance is not available at this
        // first load seam (the plugin store rehydrates it later), so ownership is
        // enforced at install + contributions serialization. What is decidable
        // here is still security-critical: safe Core-relative paths, known action
        // methods, and GET-only automatic sources.
        manifest
            .validate_declarative_http_policy(true)
            .map_err(|e| format!("{e} (source: {source})"))?;

        // Settings + tool-filter schema gate — the manifest equivalent of parsing a
        // config through a schema at import instead of trusting it at use.
        //
        // `settings_tabs` is stored as raw JSON so the contributions endpoint can tag
        // and forward each entry verbatim (see `Contributes::settings_tabs`), so it is
        // only ever held to `SettingsTabContribution` at a validation chokepoint —
        // and this is Core's, covering compiled-in built-ins and disk-loaded
        // third-party manifests alike because every manifest reaches Core through
        // this function. Without it a malformed tab travels all the way to the
        // desktop and is dropped by the renderer's defensive parser: the author sees
        // a settings screen with a missing row and no diagnostic anywhere. The rules
        // themselves live in the contract crate so the SDK/FFI path
        // (`PluginManifest::validate`) enforces exactly the same ones. A failure here
        // is a skipped manifest with a warn, same as every other gate above.
        if let Some(contributes) = &manifest.contributes {
            contributes
                .validate_settings_contributions()
                .map_err(|e| format!("app '{}': {e} (source: {source})", manifest.id))?;
            contributes
                .validate_companion_references(&manifest.runnables)
                .map_err(|e| format!("app '{}': {e} (source: {source})", manifest.id))?;

            // Output styles need their own line here for the reason this loader
            // re-runs individual gates rather than `PluginManifest::validate`:
            // hydration above already enforced exactly-one-of `source`/`file`, the
            // path allowlist and the size cap, but NOT the id alphabet or id
            // uniqueness. A duplicate id is the one that has to be caught at load —
            // two rows sharing one id collapse to a single entry in the merged
            // registry, so an agent's persisted profile reference silently resolves
            // to whichever happened to load last. Runs AFTER hydration on purpose: by now every
            // row is in the `source`-only wire form the check's second arm accepts.
            contributes
                .validate_output_styles()
                .map_err(|e| format!("app '{}': {e} (source: {source})", manifest.id))?;
            contributes
                .validate_backgrounds(&manifest.id)
                .map_err(|e| format!("app '{}': {e} (source: {source})", manifest.id))?;
            contributes
                .validate_avatar_contributions(&manifest.id)
                .map_err(|e| format!("app '{}': {e} (source: {source})", manifest.id))?;
        }

        // User-facing permission vocabulary gate. Repeated here rather than inherited
        // from `PluginManifest::validate` because this loader deliberately re-runs the
        // individual gates instead of the whole superset — the ids become grant
        // strings and API path segments, so a malformed one must never reach storage.
        validate_permission_levels(&manifest.permission_levels)
            .map_err(|e| format!("app '{}': {e} (source: {source})", manifest.id))?;
        validate_levels_stay_out_of_kernel(&manifest.permission_levels)
            .map_err(|e| format!("app '{}': {e} (source: {source})", manifest.id))?;

        // Browser cookies are stripped from proxy hops by default. A sidecar may
        // opt into only its own namespaced HttpOnly session cookies; validate this
        // at load so an unsafe declaration never reaches the forwarding path.
        ryu_kernel_contracts::manifest::validate_forwarded_cookie_names(
            &manifest.id,
            &manifest.sidecars,
        )
        .map_err(|e| format!("app '{}': {e} (source: {source})", manifest.id))?;

        // And the routes that CONSUME that vocabulary. Load-time rather than
        // call-time because a route naming an undeclared level is unsatisfiable: the
        // ext-proxy would refuse it on every request with the cause visible only in
        // whatever the resolver logs.
        validate_route_permissions(&manifest.sidecars, &manifest.permission_levels)
            .map_err(|e| format!("app '{}': {e} (source: {source})", manifest.id))?;

        Ok(manifest)
    }
}
