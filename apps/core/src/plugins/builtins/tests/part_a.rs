use super::*;

#[test]
fn system_label_and_uninstall_protection_agree() {
    let mut ids: Vec<&str> = MANDATORY_PLUGINS
        .iter()
        .chain(CORE_PREINSTALLED)
        .copied()
        .chain(SYSTEM_PLUGINS.iter().map(|s| s.manifest_id))
        .collect();
    // Opt-in built-ins and community ids are neither protected nor System.
    ids.extend(["@ryu/firewall", "@ryu/routing", "com.example.community"]);
    for id in ids {
        assert_eq!(
            is_system_labelled(id),
            is_uninstall_protected(id),
            "{id}: the System label must equal uninstall protection"
        );
    }
    // The two that used to read non-system while being protected.
    for id in ["@ryu/docs", COMPOSIO_CONNECT_PLUGIN_ID] {
        assert!(is_uninstall_protected(id), "{id} is protected");
        assert!(is_system_labelled(id), "{id} is labelled System");
    }
    assert!(!is_system_labelled("com.example.community"));
}

#[test]
fn system_apps_contains_default_tool_apps() {
    // Spider is deliberately absent — it is a declarative `command` plugin now,
    // not a sidecar-backed system plugin.
    for id in ["@ryu/ghost", "@ryu/shadow", "@ryu/agentbrowser"] {
        assert!(
            SYSTEM_PLUGINS.iter().any(|s| s.manifest_id == id),
            "{id} must be in SYSTEM_PLUGINS"
        );
    }
    assert!(
        !SYSTEM_PLUGINS
            .iter()
            .any(|s| s.manifest_id == "@ryu/spider"),
        "spider is a declarative command plugin, not a system plugin"
    );
}

/// The built-in output styles must be reachable on a fresh install.
///
/// This guards a gap that is invisible at the type level and silent at runtime:
/// both surfaces that expose a profile — `contributes.output_styles` on
/// `GET /api/plugins/contributions`, and the Store tab (which the desktop renders
/// only when its app is installed AND enabled) — are served **enabled-filtered**.
/// Drop this id from `CORE_PREINSTALLED` and nothing fails to compile and no test
/// about profiles breaks; the agent editor would quietly offer no reusable profile,
/// with no discovery path anywhere in the product to turn it back on.
#[test]
fn output_styles_ship_reachable_on_a_fresh_install() {
    assert!(
            CORE_PLUGINS.contains(&OUTPUT_STYLES_PLUGIN_ID),
            "output-styles must be Core-tier — CORE_PREINSTALLED is documented as a subset of CORE_PLUGINS"
        );
    assert!(
        CORE_PREINSTALLED.contains(&OUTPUT_STYLES_PLUGIN_ID),
        "output-styles must be pre-installed or its contributions are filtered out of \
             the agent editor and the Store tab, with no way for a user to reach them"
    );
}

#[test]
fn agent_status_has_reviewed_core_http_authority_but_remains_opt_in() {
    assert!(CORE_PLUGINS.contains(&"@ryu/agent-status"));
    assert!(!CORE_PREINSTALLED.contains(&"@ryu/agent-status"));
    let manifest = crate::plugin_manifest::PluginManifestLoader::load()
        .into_iter()
        .find(|manifest| manifest.id == "@ryu/agent-status")
        .expect("agent-status manifest is compiled in");
    assert_eq!(
        tier_for_manifest(&manifest),
        crate::plugin_manifest::PluginTier::Core
    );
    manifest
        .validate_declarative_http_policy(true)
        .expect("reviewed Core reads are allowed");
    assert!(manifest.validate_declarative_http_policy(false).is_err());
}

#[test]
fn blueprint_has_reviewed_core_http_authority_but_remains_opt_in() {
    assert!(CORE_PLUGINS.contains(&BLUEPRINT_PLUGIN_ID));
    assert!(!CORE_PREINSTALLED.contains(&BLUEPRINT_PLUGIN_ID));
    let manifest = crate::plugin_manifest::PluginManifestLoader::load_builtins()
        .into_iter()
        .find(|manifest| manifest.id == BLUEPRINT_PLUGIN_ID)
        .expect("blueprint manifest is compiled in");
    assert_eq!(
        tier_for_manifest(&manifest),
        crate::plugin_manifest::PluginTier::Core
    );
    manifest
        .validate_declarative_http_policy(true)
        .expect("Blueprint's reviewed Core routes are allowed");
    assert!(manifest.validate_declarative_http_policy(false).is_err());
}

#[test]
fn memory_is_preinstalled_for_fresh_installs() {
    assert!(CORE_PLUGINS.contains(&MEMORY_PLUGIN_ID));
    assert!(CORE_PREINSTALLED.contains(&MEMORY_PLUGIN_ID));
    assert!(!MANDATORY_PLUGINS.contains(&MEMORY_PLUGIN_ID));
}

#[test]
fn is_system_plugin_returns_true_for_known_ids() {
    assert!(is_system_plugin("@ryu/ghost"));
    assert!(is_system_plugin("@ryu/shadow"));
    assert!(is_system_plugin("@ryu/agentbrowser"));
    // spider is Core-tier + pre-installed but NOT a system plugin (no sidecar).
    assert!(!is_system_plugin("@ryu/spider"));
}

#[test]
fn is_system_plugin_returns_false_for_unknown_ids() {
    assert!(!is_system_plugin("@example/research-assistant"));
    assert!(!is_system_plugin("does.not.exist"));
}

#[test]
fn find_system_plugin_returns_correct_metadata() {
    let ghost = find_system_plugin("@ryu/ghost").expect("ghost must be found");
    assert_eq!(ghost.sidecar_name, "@ryu/ghost");
    assert!(
        !ghost.windows_first,
        "ghost is cross-platform (Windows/macOS/Linux backends)"
    );
    assert!(ghost.local_only);

    let shadow = find_system_plugin("@ryu/shadow").expect("shadow must be found");
    assert_eq!(shadow.sidecar_name, "@ryu/shadow");
    assert!(
        !shadow.windows_first,
        "shadow capture is cross-platform (Windows/macOS/Linux)"
    );
    assert!(shadow.local_only);
}

#[test]
fn find_system_plugin_returns_metadata_for_default_tool_apps() {
    // spider is no longer a system plugin (declarative command tool).
    assert!(find_system_plugin("@ryu/spider").is_none());

    let ab = find_system_plugin("@ryu/agentbrowser").expect("agentbrowser must be found");
    assert_eq!(ab.sidecar_name, "@ryu/agentbrowser");
    assert!(!ab.windows_first, "agentbrowser is cross-platform");
    assert!(!ab.local_only, "agentbrowser reaches the web");
}

#[test]
fn find_system_plugin_returns_none_for_unknown_id() {
    assert!(find_system_plugin("does.not.exist").is_none());
}

// ── Two-tier registry (#444) ──────────────────────────────────────────────

#[test]
fn tier_for_core_plugins_is_core() {
    use crate::plugin_manifest::PluginTier;
    assert_eq!(tier_for("@ryu/engines"), PluginTier::Core);
    assert_eq!(tier_for("@ryu/ghost"), PluginTier::Core);
    assert_eq!(tier_for("@ryu/firewall"), PluginTier::Core);
    assert_eq!(tier_for("@ryu/sandbox"), PluginTier::Core);
    // #448 dogfood: the durable workflow engine plugin is Core-tier.
    assert_eq!(tier_for("@ryu/durable"), PluginTier::Core);
    assert!(is_preinstalled("@ryu/durable"));
}

/// The four sidecar-backed default tool apps are Core-tier AND pre-installed, so
/// a fresh install auto-seeds their app record enabled (parity with the
/// auto-downloaded default models). They are also system plugins (sidecar
/// lifecycle) — the two facts coexist: the record is the governance shell, the
/// sidecar/MCP provider is the run path.
#[test]
fn default_tool_apps_are_core_and_preinstalled_and_system() {
    use crate::plugin_manifest::PluginTier;
    for id in ["@ryu/ghost", "@ryu/shadow", "@ryu/agentbrowser"] {
        assert_eq!(tier_for(id), PluginTier::Core, "{id} must be Core-tier");
        assert!(
            is_preinstalled(id),
            "{id} must be pre-installed (auto-seeded)"
        );
        assert!(is_system_plugin(id), "{id} must be a system plugin");
    }
    // Spider is Core-tier + pre-installed (record seeded enabled so its
    // declarative tool works out of the box) but is NOT a system plugin — it
    // has no sidecar lifecycle.
    assert_eq!(
        tier_for("@ryu/spider"),
        PluginTier::Core,
        "spider must be Core-tier"
    );
    assert!(
        is_preinstalled("@ryu/spider"),
        "spider must be pre-installed"
    );
    assert!(
        !is_system_plugin("@ryu/spider"),
        "spider is not a system plugin"
    );
}

#[test]
fn tier_for_unknown_is_community() {
    use crate::plugin_manifest::PluginTier;
    assert_eq!(
        tier_for("@example/research-assistant"),
        PluginTier::Community
    );
    assert_eq!(tier_for("does.not.exist"), PluginTier::Community);
}

#[test]
fn signed_official_package_retains_core_tier() {
    let _guard = VERIFIED_OFFICIAL_TEST_LOCK
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    use crate::plugin_manifest::PluginTier;
    use crate::plugins::isolation::{
        manifest_sha256, PluginProvenance, OFFICIAL_MARKETPLACE_SOURCE_ID,
    };

    let mut official: crate::plugin_manifest::PluginManifest =
        serde_json::from_value(serde_json::json!({
            "id": "@ryu/__test-verified-official-signed",
            "name": "Social",
            "version": "1.0.0",
            "runnables": []
        }))
        .expect("minimal official manifest");
    let provenance = PluginProvenance {
        source_id: Some(OFFICIAL_MARKETPLACE_SOURCE_ID.to_owned()),
        signature_verified: true,
        manifest_sha256: Some(manifest_sha256(&official)),
        ..PluginProvenance::default()
    };
    record_verified_official_package(&official, &provenance);
    assert_eq!(tier_for_manifest(&official), PluginTier::Core);
    clear_verified_official_digest(&official.id);
}

#[test]
fn clearing_verified_official_digest_revokes_core_tier() {
    let _guard = VERIFIED_OFFICIAL_TEST_LOCK
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    use crate::plugin_manifest::PluginTier;
    use crate::plugins::isolation::{
        manifest_sha256, PluginProvenance, OFFICIAL_MARKETPLACE_SOURCE_ID,
    };

    let manifest: crate::plugin_manifest::PluginManifest =
        serde_json::from_value(serde_json::json!({
            "id": "@ryu/__test-verified-official-cleared",
            "name": "Social",
            "version": "1.0.0",
            "runnables": []
        }))
        .expect("minimal official manifest");
    let provenance = PluginProvenance {
        source_id: Some(OFFICIAL_MARKETPLACE_SOURCE_ID.to_owned()),
        signature_verified: true,
        manifest_sha256: Some(manifest_sha256(&manifest)),
        ..PluginProvenance::default()
    };

    clear_verified_official_digest(&manifest.id);
    record_verified_official_package(&manifest, &provenance);
    assert_eq!(tier_for_manifest(&manifest), PluginTier::Core);

    clear_verified_official_digest(&manifest.id);
    assert_eq!(tier_for_manifest(&manifest), PluginTier::Community);
}

#[test]
fn compiled_digest_cache_rechecks_manifest_content() {
    let original = crate::plugin_manifest::PluginManifestLoader::load_builtins()
        .into_iter()
        .find(|manifest| is_core_plugin_id(&manifest.id))
        .expect("compiled Core manifest");
    assert!(is_exact_compiled_manifest(&original));

    let mut changed = original.clone();
    changed.name.push_str(" modified");
    assert!(!is_exact_compiled_manifest(&changed));
    assert!(is_exact_compiled_manifest(&original));

    changed = original.clone();
    changed
        .permission_grants
        .push("preferences:write".to_owned());
    assert!(!is_exact_compiled_manifest(&changed));
    assert!(is_exact_compiled_manifest(&original));
}

#[test]
fn compiled_digest_cache_covers_runtime_and_install_catalogs() {
    for manifest in crate::plugin_manifest::PluginManifestLoader::load_builtins()
        .into_iter()
        .chain(crate::plugin_manifest::PluginManifestLoader::load_install_catalog())
    {
        assert!(
            is_exact_compiled_manifest(&manifest),
            "embedded {} must retain compiled provenance",
            manifest.id
        );
    }
}

#[test]
fn clips_bundle_round_trip_retains_core_tier() {
    // Bundle JSON may use the legacy bare `shadow` dependency id. The
    // production loader canonicalizes that edge before activation; exercise
    // the loaded representation here because that is what update paths must
    // feed back into the runtime trust decision.
    let manifest = crate::plugin_manifest::PluginManifestLoader::load_builtins()
        .into_iter()
        .find(|candidate| candidate.id == CLIPS_PLUGIN_ID)
        .expect("compiled Clips manifest");
    let round_trip: crate::plugin_manifest::PluginManifest =
        serde_json::from_str(&serde_json::to_string(&manifest).expect("Clips serializes"))
            .expect("serialized Clips manifest re-parses");

    assert_eq!(manifest, round_trip);
    assert_eq!(
        tier_for_manifest(&round_trip),
        crate::plugin_manifest::PluginTier::Core,
        "a self-contained built-in bundle must not lose its reviewed sidecar tier"
    );
}

#[test]
fn spoofed_official_id_does_not_retain_core_tier() {
    let _guard = VERIFIED_OFFICIAL_TEST_LOCK
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    use crate::plugin_manifest::PluginTier;

    let spoofed: crate::plugin_manifest::PluginManifest =
        serde_json::from_value(serde_json::json!({
            "id": "@ryu/__test-verified-official-spoofed",
            "name": "Spoofed Social",
            "version": "9.9.9",
            "runnables": []
        }))
        .expect("minimal spoofed manifest");

    assert_eq!(tier_for_manifest(&spoofed), PluginTier::Community);
}

/// #444 Community-tier gate: a non-Core plugin is Community, is therefore NOT
/// in `CORE_PREINSTALLED`, and so is never auto-seeded — it must be
/// install-then-enable opt-in. This asserts the tier gate end-to-end at the
/// membership layer (the lifecycle store enforces the install-disabled default
/// that `install_app` tests cover).
#[test]
fn community_plugin_is_opt_in_never_preinstalled() {
    use crate::plugin_manifest::PluginTier;
    let community_id = "@example/research-assistant";
    // Tier is Community (not a manifest-asserted field — derived from membership).
    assert_eq!(tier_for(community_id), PluginTier::Community);
    // A Community plugin can never be Core-tier...
    assert!(!CORE_PLUGINS.contains(&community_id));
    // ...and therefore can never be pre-installed (auto-seeded). The startup
    // seeder iterates CORE_PREINSTALLED only, so a Community plugin is never
    // touched until the user explicitly installs+enables it.
    assert!(!CORE_PREINSTALLED.contains(&community_id));
    assert!(!is_preinstalled(community_id));
}

// ── The Meetings → Spaces dependency edge (the first REAL one) ────────────

/// The edge exists in the SHIPPED fixtures, not just in a unit-test fixture.
/// `MANDATORY_PLUGINS` (what the lifecycle enforces) and the manifests' own
/// `mandatory: true` (what the Store renders) must name the SAME set.
///
/// Both directions matter, for different failure modes:
///
/// - A constant entry with no manifest declaration = a plugin the UI still
///   offers a Disable button for, which then 403s. The user gets a dead control
///   and an error where an absent control was the whole design.
/// - A manifest declaration with no constant entry = a listing that renders as
///   undisableable while the lifecycle happily disables it. That is worse than
///   the first case, because it is the shape a hostile manifest would use to
///   claim a privilege Core never granted.
#[test]
fn mandatory_constant_matches_builtin_manifest_declarations() {
    let manifests = crate::plugin_manifest::PluginManifestLoader::load_builtins();

    let declared: std::collections::BTreeSet<&str> = manifests
        .iter()
        .filter(|m| m.mandatory)
        .map(|m| m.id.as_str())
        .collect();
    let enforced: std::collections::BTreeSet<&str> = MANDATORY_PLUGINS.iter().copied().collect();

    assert_eq!(
        declared, enforced,
        "MANDATORY_PLUGINS and the manifests declaring `mandatory: true` have \
             drifted. Add `\"mandatory\": true` to the fixture, or drop the id from \
             the constant — the two are one decision recorded twice."
    );
}

/// Mandatory ⊂ pre-installed. A plugin that ships DISABLED cannot also be one the
/// user may never disable — the install would boot into a state its own rules
/// forbid, and nothing would ever turn it on (`seed_preinstalled` reseeds exactly
/// `CORE_PREINSTALLED`). This is why `memory`, a subsystem of the same weight as
/// `rag`, is deliberately not mandatory: it is not pre-installed.
#[test]
fn mandatory_plugins_are_all_preinstalled() {
    for id in MANDATORY_PLUGINS {
        assert!(
            is_preinstalled(id),
            "{id} is mandatory but not in CORE_PREINSTALLED — it would ship \
                 disabled and could never be enabled"
        );
    }
}
