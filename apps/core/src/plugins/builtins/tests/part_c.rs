use super::*;

// ── Load-bearing + uninstall-protection guards ────────────────────────────

#[test]
fn engines_is_load_bearing_and_default_swappables_are_not() {
    assert!(is_load_bearing("@ryu/engines"), "engines is load-bearing");
    assert!(is_load_bearing("@ryu/durable"), "durable is load-bearing");
    assert!(
        is_load_bearing(AGENTS_PLUGIN_ID),
        "agents is load-bearing (composer fetches the agent list on boot)"
    );
    // A freely-disableable Core plugin is NOT load-bearing.
    assert!(!is_load_bearing("@ryu/goal"));
    assert!(!is_load_bearing("@ryu/firewall"));
    assert!(!is_load_bearing("@example/research-assistant"));
}

/// The uninstall-protection predicate must cover the FULL resurrection set
/// (`is_preinstalled`), not just the 4 SYSTEM plugins. `goal` isolates the
/// `is_preinstalled` branch: pre-installed, NOT a system plugin, NOT load-bearing —
/// so a weak `is_system_plugin`-only predicate would wrongly allow uninstalling it,
/// and the seed would resurrect it on the next boot.
#[test]
fn uninstall_protection_covers_every_preinstalled_plugin_not_just_system_apps() {
    // A pre-installed, non-SYSTEM plugin is protected (the crux).
    assert!(
        !is_system_plugin("@ryu/goal"),
        "goal is not a SYSTEM plugin"
    );
    assert!(is_preinstalled("@ryu/goal"));
    assert!(
        is_uninstall_protected("@ryu/goal"),
        "a pre-installed plugin must be uninstall-protected or the seed resurrects it"
    );
    // The SYSTEM sidecar apps are protected too.
    for id in [
        "@ryu/ghost",
        "@ryu/shadow",
        "@ryu/spider",
        "@ryu/agentbrowser",
    ] {
        assert!(is_uninstall_protected(id), "{id} must be protected");
    }
    // engines/durable (pre-installed + load-bearing) are protected.
    assert!(is_uninstall_protected("@ryu/engines"));
    assert!(is_uninstall_protected("@ryu/durable"));
}

#[test]
fn opt_in_builtins_and_community_plugins_are_not_uninstall_protected() {
    // Opt-in built-ins are compiled-in but NOT pre-installed, so removing their
    // record cannot resurrect them — uninstall is allowed.
    for id in [
        "@ryu/firewall",
        "@ryu/routing",
        "@ryu/sandbox",
        "@ryu/predict",
    ] {
        assert!(
            !is_uninstall_protected(id),
            "{id} is opt-in (not pre-installed) and must be uninstallable"
        );
    }
    // A user-installed Community plugin is always uninstallable.
    assert!(!is_uninstall_protected("@example/research-assistant"));
}

#[test]
fn preinstalled_is_a_subset_of_core_and_opt_in_excluded() {
    // Every pre-installed plugin must be Core-tier.
    for id in CORE_PREINSTALLED {
        assert!(
            CORE_PLUGINS.contains(id),
            "pre-installed plugin '{id}' must be Core-tier"
        );
        assert!(is_preinstalled(id));
    }
    // Gateway/sandbox policy plugins are Core-tier but NOT pre-installed
    // (they change gateway/sandbox behaviour, so they stay opt-in).
    assert!(!is_preinstalled("@ryu/firewall"));
    assert!(!is_preinstalled("@ryu/routing"));
    assert!(!is_preinstalled("@ryu/sandbox"));
    assert!(!is_preinstalled("@ryu/headroom"));
    // Autocomplete is Core-tier but opt-in (sends text to a model).
    assert!(CORE_PLUGINS.contains(&"@ryu/predict"));
    assert!(!is_preinstalled("@ryu/predict"));
    // Dictation is Core-tier and pre-installed (Island surface, previously hardcoded).
    assert!(CORE_PLUGINS.contains(&"@ryu/dictation"));
    assert!(is_preinstalled("@ryu/dictation"));
    // Reactions are Core-tier and pre-installed so the built-in message-action
    // contribution is present on a fresh install while remaining disableable.
    assert!(CORE_PLUGINS.contains(&"@ryu/reactions"));
    assert!(is_preinstalled("@ryu/reactions"));
    // Side chats own the `/btw` command, persisted side-chat routes, and the
    // desktop context/sidebar affordances.
    assert!(CORE_PLUGINS.contains(&SIDE_CHATS_PLUGIN_ID));
    assert!(is_preinstalled(SIDE_CHATS_PLUGIN_ID));
    // Temporary chats own the desktop-only privacy/lifecycle behavior. Keep
    // this separate from `@ryu/ghost`, which is the computer-control plugin.
    assert!(CORE_PLUGINS.contains(&GHOST_CHATS_PLUGIN_ID));
    assert!(is_preinstalled(GHOST_CHATS_PLUGIN_ID));
    assert!(CORE_PLUGINS.contains(&EXPANDED_COMPOSER_PLUGIN_ID));
    assert!(is_preinstalled(EXPANDED_COMPOSER_PLUGIN_ID));
    // Session stats replace the former inference readout while remaining
    // disableable through the plugin-owned appearance preference.
    assert!(CORE_PLUGINS.contains(&STATS_PLUGIN_ID));
    assert!(is_preinstalled(STATS_PLUGIN_ID));
    // The Island companion is Core-tier but OPT-IN: no release auto-installs the
    // Electron bundle, so its record must never seed enabled (a fresh store has no
    // Island settings tab until the user installs the app from the Store).
    assert!(CORE_PLUGINS.contains(&"@ryu/island"));
    assert!(!is_preinstalled("@ryu/island"));
    // Places (opt-in sidecar + MCP app) stays Core-tier through a literal id;
    // `app_boundary_guard` forbids a new per-app id constant for it.
    assert!(CORE_PLUGINS.contains(&"@ryu/places"));
    assert_eq!(
        tier_for("@ryu/places"),
        crate::plugin_manifest::PluginTier::Core
    );
    assert!(!is_preinstalled("@ryu/places"));
    // Decks (opt-in sidecar app that opens local hardware) is the same shape.
    assert!(CORE_PLUGINS.contains(&"@ryu/decks"));
    assert_eq!(
        tier_for("@ryu/decks"),
        crate::plugin_manifest::PluginTier::Core
    );
    assert!(!is_preinstalled("@ryu/decks"));
}

// ── Registration integrity: every id in a membership list must exist ──────
//
// `plugins::seed::seed_order` SILENTLY DROPS a pre-installed spec whose manifest is
// not loaded ("no loaded manifest ⇒ nothing to seed"), so a typo in
// `CORE_PREINSTALLED` or a missing `include_str!` in `BUILTIN_MANIFESTS` never
// fails a test — the plugin just quietly never seeds. These guards close that
// gap by asserting every membership id resolves to a real, loaded built-in.

#[test]
fn every_core_preinstalled_id_resolves_to_a_loaded_builtin_manifest() {
    let manifests = crate::plugin_manifest::PluginManifestLoader::load_builtins();
    for id in CORE_PREINSTALLED {
        assert!(
            manifests.iter().any(|m| &m.id == id),
            "pre-installed plugin '{id}' has no loaded built-in manifest — seed_order \
                 would drop it silently (typo in CORE_PREINSTALLED or missing fixture in \
                 BUILTIN_MANIFESTS)"
        );
    }
}

/// `scrapling` is the first Core-tier provider that is BOTH `mcp_servers`-backed
/// and opt-in, and that combination is only correct because of a non-obvious
/// constraint: `sidecar::mcp::may_register_mcp_servers` auto-allows a manifest's
/// declared MCP servers for Core-tier ONLY. Demoting it to Community would need
/// the approved `mcp:server` grant, which is off the Gateway's default allowlist
/// and in a reserved namespace — so a Community-tier scrapling registers nothing
/// and is dead on arrival, with no error anywhere to say so.
///
/// It must also stay OUT of `CORE_PREINSTALLED`: the MCP server is a BYO
/// `pip install "scrapling[ai]"`, so seeding it enabled would put a permanently
/// unavailable tool on every fresh install.
#[test]
fn scrapling_is_core_tier_and_opt_in_with_a_loadable_mcp_manifest() {
    assert_eq!(
        tier_for("@ryu/scrapling"),
        crate::plugin_manifest::PluginTier::Core,
        "scrapling must be Core-tier or its manifest-declared MCP server is never \
             registered and it owns no tools at all"
    );
    assert!(
        !is_preinstalled("@ryu/scrapling"),
        "scrapling must stay opt-in: its MCP server is a BYO pip install"
    );

    let manifests = crate::plugin_manifest::PluginManifestLoader::load_builtins();
    let manifest = manifests
        .iter()
        .find(|m| m.id == "@ryu/scrapling")
        .expect("scrapling fixture did not load");

    // The tools come from the MCP server, so empty `runnables` is correct here —
    // re-adding them would double-list every tool as an `app.<slug>` alias.
    assert!(manifest.runnables.is_empty());
    assert!(
        manifest.mcp_servers.contains_key("scrapling"),
        "the MCP server key IS the tool-id prefix: `tool_id(server, tool)` builds \
             `scrapling.get`, which is exactly what the capability binding names"
    );

    // Exactly one capability, and deliberately NOT `web.crawl`: only Scrapling's
    // Python `Spider` class follows links and MCP does not expose it. A partial
    // entry would join resolution for web.crawl and could win the pick away from
    // `spider`, silently killing a layer that works.
    let capabilities: Vec<&str> = manifest
        .provides
        .iter()
        .map(|p| p.capability.as_str())
        .collect();
    assert_eq!(capabilities, vec!["web.extract"]);

    let entry = &manifest.provides[0];
    // Selectability needs unanimity across a capability's providers, and `spider`
    // owns the `default` for web.extract — note `scrapling` sorts BEFORE `spider`,
    // so if that default were ever dropped the lexicographic fallback would elect
    // this provider instead.
    assert!(entry.selectable);
    assert!(!entry.default_provider);

    let binding = entry
        .tools
        .get("web.extract")
        .expect("no web.extract binding");
    assert_eq!(binding.tool, "scrapling.get");
    // An adapter, not a `response` map: `structuredContent.content` is an ARRAY of
    // chunks and the canonical `content` is a string, which the declarative mapper
    // cannot join. Running both would apply the mapping twice, so they are
    // mutually exclusive by construction.
    assert!(binding.adapter.is_some());
    assert!(binding.response.is_none());
    // The adapter path hard-errors without this grant.
    assert!(
        manifest
            .permission_grants
            .iter()
            .any(|g| g == crate::tool_exec::GRANT_TOOL_EXECUTE),
        "an adapter-mapped provider must hold tool:execute or every web.extract \
             call through it fails"
    );
}

/// zvec-grep is the semantic search companion to the exact-search ripgrep
/// plugin. It must stay Core-tier because its manifest-owned MCP server is a
/// local process, but opt-in because Node.js and a user-created workspace
/// index are prerequisites. The stdio bridge is upstream-owned and must stay
/// pinned so the package executed by `npx` is part of the reviewed contract.
#[test]
fn zvec_grep_is_core_tier_and_opt_in_with_a_pinned_stdio_mcp_manifest() {
    assert_eq!(
        tier_for("@ryu/zvec-grep"),
        crate::plugin_manifest::PluginTier::Core,
        "zvec-grep must be Core-tier or its manifest MCP server is never registered"
    );
    assert!(
        !is_preinstalled("@ryu/zvec-grep"),
        "zvec-grep must stay opt-in: it requires Node.js and an explicit index"
    );

    let manifests = crate::plugin_manifest::PluginManifestLoader::load_builtins();
    let manifest = manifests
        .iter()
        .find(|m| m.id == "@ryu/zvec-grep")
        .expect("zvec-grep fixture did not load");

    assert!(manifest.runnables.is_empty());
    assert_eq!(
        manifest
            .permission_grants
            .iter()
            .find(|grant| grant.starts_with("mcp:"))
            .map(String::as_str),
        Some("mcp:zvec_grep")
    );

    let server = manifest
        .mcp_servers
        .get("zvec_grep")
        .expect("zvec-grep must declare its MCP server");
    assert_eq!(server.command.as_deref(), Some("npx"));
    assert_eq!(
        server.args,
        vec!["-y", "@zvec/zvec-grep@0.2.1", "server", "--stdio"]
    );
}

/// The `document.parse` capability has FIVE providers, and the whole
/// "markitdown is the default parser" claim rests on two independent facts that
/// live in different files and are easy to break apart:
///
/// 1. exactly one provider carries `"default": true` — and it is `markitdown`,
///    not whichever id happens to sort first. `plugins::binding` resolves a
///    selectable capability as user override > sole provider > declared default >
///    **lexicographically-lowest provider id**, so zero defaults AND two defaults
///    both silently elect `@ryu/anydoc`. Nothing errors either way.
/// 2. `markitdown` is in [`CORE_PREINSTALLED`] — the flag only breaks ties among
///    ALREADY-ENABLED providers, it never installs anything, so without the seed
///    the capability has zero providers on a fresh install.
///
/// Asserted against the LOADED manifests (not the raw JSON) so it also covers the
/// serde mapping of the `default` key onto `ProvidesEntry::default_provider`.
/// `selectable` is checked on all five because it is a per-provider **veto**: one
/// provider omitting it makes `document.parse` non-swappable for everyone.
#[test]
fn exactly_one_document_parse_provider_is_default_and_it_is_markitdown() {
    const CAP: &str = "document.parse";
    let manifests = crate::plugin_manifest::PluginManifestLoader::load_builtins();

    let mut providers: Vec<(&str, bool, bool)> = Vec::new();
    for m in &manifests {
        for p in &m.provides {
            if p.capability == CAP {
                providers.push((m.id.as_str(), p.default_provider, p.selectable));
            }
        }
    }
    providers.sort_unstable();

    let ids: Vec<&str> = providers.iter().map(|(id, _, _)| *id).collect();
    assert_eq!(
        ids,
        vec![
            ANYDOC_PLUGIN_ID,
            DOCLING_PLUGIN_ID,
            MARKITDOWN_PLUGIN_ID,
            MINERU_PLUGIN_ID,
            UNSTRUCTURED_PLUGIN_ID,
        ],
        "all five parsing backends must be registered in BUILTIN_MANIFESTS"
    );

    let defaults: Vec<&str> = providers
        .iter()
        .filter(|(_, is_default, _)| *is_default)
        .map(|(id, _, _)| *id)
        .collect();
    assert_eq!(
        defaults,
        vec![MARKITDOWN_PLUGIN_ID],
        "EXACTLY ONE `document.parse` provider may declare `\"default\": true`, and it \
             must be markitdown. Zero defaults and two defaults both silently elect \
             '{DOCLING_PLUGIN_ID}' (lexicographically lowest) instead — a second \
             `\"default\": true` does not make that provider win, it re-runs the tiebreak."
    );

    for (id, _, selectable) in &providers {
        assert!(
            *selectable,
            "'{id}' must declare `selectable` — every provider of a capability has to \
                 agree, so one omission makes `document.parse` non-swappable for everyone"
        );
    }

    assert!(
        is_preinstalled(MARKITDOWN_PLUGIN_ID),
        "markitdown must be pre-installed: `\"default\": true` only breaks ties among \
             ENABLED providers, so without the seed `document.parse` has zero providers on \
             a fresh install and document_parse falls back to its text-only builtin floor"
    );
    for id in [
        ANYDOC_PLUGIN_ID,
        UNSTRUCTURED_PLUGIN_ID,
        DOCLING_PLUGIN_ID,
        MINERU_PLUGIN_ID,
    ] {
        assert!(
            CORE_PLUGINS.contains(&id),
            "'{id}' must be Core-tier so it is governed and enable-able from the Store"
        );
        assert!(
            !is_preinstalled(id),
            "'{id}' is an opt-in backend and must stay not pre-installed"
        );
        assert!(
            !is_load_bearing(id),
            "no parsing backend is load-bearing — the capability is swappable"
        );
    }
    assert!(
        !is_load_bearing(MARKITDOWN_PLUGIN_ID),
        "the default parser is still swappable: pre-installed, never load-bearing"
    );
}
