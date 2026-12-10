use super::*;

/// The third fact behind a working parser picker, and the one that actually
/// broke: every `document.parse` provider must be reported to a picker as
/// **servable**.
///
/// `document.parse` is served by Core calling the provider's sidecar route
/// (`crate::document_parse`), never by capability verbs, so all five manifests
/// declare zero `tools` — correctly. The desktop layer picker read only
/// `serves_verbs` and concluded the opposite: it disabled all five rows,
/// including the bound default, and labelled working backends "serves no verbs
/// yet", leaving the layer unswappable from the node dropdown while parsing
/// worked fine. Nothing failed, because the two halves (a capability with no
/// verbs; a picker that gates on verbs) were each individually defensible.
///
/// Asserted through [`describe_capabilities`] rather than on the manifests so it
/// covers the read model a client actually sees, and mirrors what
/// `ext_proxy::resolve_provider_route` requires — declaring a `route` with no
/// resolvable `sidecar` must NOT count, since that is the dead-end pick the
/// servability flags exist to keep a picker away from.
#[test]
fn every_document_parse_provider_is_reported_servable() {
    const CAP: &str = "document.parse";
    let manifests = crate::plugin_manifest::PluginManifestLoader::load_builtins();
    let described = crate::plugins::binding::describe_capabilities(
        &manifests,
        &manifests,
        &crate::plugins::binding::BindingConfig::default(),
    );
    let parse = described
        .iter()
        .find(|c| c.capability == CAP)
        .expect("document.parse must appear in the capability read model");

    assert!(
        !parse.providers.is_empty(),
        "the fixture set must enable at least one parser or this asserts nothing"
    );
    for p in &parse.providers {
        assert!(
            !p.serves_verbs,
            "'{}' declares capability verbs — if `document.parse` ever grows a verb \
                 facade, this test and the pickers' verb-count copy both need revisiting",
            p.id
        );
        assert!(
            p.serves_route,
            "'{}' must be reported route-servable: it has no verbs, so a picker that \
                 asks `serves_verbs || serves_route` would otherwise grey it out and the \
                 parser layer becomes unswappable. Check that its `provides[]` entry \
                 declares BOTH `sidecar` and `route`, and that the named sidecar exists \
                 on the manifest.",
            p.id
        );
    }

    // Keeps the loop above from passing vacuously. `serves_route` is computed, not
    // declared, and a predicate that returned `true` unconditionally would satisfy
    // every assertion here while re-opening the hole from the other side — letting
    // a picker offer a provider the broker cannot route to. `agentbrowser` is the
    // discriminating case: it serves `browser.control` by verbs with no `sidecar`
    // and no `route`, so it must come back verb-servable and route-UNservable.
    let browser = described
        .iter()
        .find(|c| c.capability == "browser.control")
        .expect("browser.control must appear in the capability read model");
    let agent = browser
        .providers
        .iter()
        .chain(browser.available.iter())
        .find(|p| p.id == "@ryu/agentbrowser")
        .expect("agentbrowser must be a registered browser.control provider");
    assert!(
        agent.serves_verbs && !agent.serves_route,
        "'{}' serves by verbs and declares no sidecar route — if this flips, \
             `serves_route` has stopped discriminating and the assertions above prove \
             nothing",
        agent.id
    );
}

/// Only real toolkits may be reported as toolkits.
///
/// The node dropdown's "Toolkits" list filtered on `selectable`, which is the
/// BINDER's tie-break flag: `plugins::binding::is_selectable` is a unanimity
/// check across a capability's providers, and unanimity over a set of one is
/// free. So four app-private capabilities — `news.crud`, `plan.review`,
/// `reasoning.check`, `tuition.crud` — appeared as swappable layers with a
/// single provider and nothing to swap to, purely because their manifests had
/// copied `"selectable": true` from a neighbour that needed it.
///
/// The manifests were cleaned up, but the shape of the mistake is what recurs:
/// the next app copies the same block. `toolkit` is COMPUTED for that reason,
/// and this test asserts the computation over the real built-in set rather than
/// re-asserting the manifests, so a manifest re-adding the flag cannot re-open
/// the hole.
///
/// ## What this test does NOT discriminate
///
/// Stated plainly so the green is not read as more than it is: over the shipped
/// manifests the predicate's two arms agree everywhere. Every facade capability
/// also has ≥2 providers (`browser.control` and `computer.control` are the
/// minimum, at two each), and every non-facade capability has exactly one. A
/// `toolkit` implemented as only the facade check, or as only the ≥2 count,
/// would pass this test unchanged. The ≥2 arm is proven separately against a
/// synthetic manifest set by
/// `plugins::binding::tests::two_providers_make_a_non_facade_capability_a_toolkit`.
#[test]
fn only_facade_or_multi_provider_capabilities_are_reported_as_toolkits() {
    /// Provided by exactly one app, for that app's own sidecar. None of these is
    /// a layer anyone picks a provider for.
    const APP_PRIVATE: &[&str] = &[
        "news.crud",
        "plan.review",
        "reasoning.check",
        "tuition.crud",
    ];

    let manifests = crate::plugin_manifest::PluginManifestLoader::load_builtins();
    let described = crate::plugins::binding::describe_capabilities(
        &manifests,
        &manifests,
        &crate::plugins::binding::BindingConfig::default(),
    );

    for cap in APP_PRIVATE {
        let row = described
            .iter()
            .find(|c| &c.capability == cap)
            .unwrap_or_else(|| {
                panic!(
                    "'{cap}' must still appear in the capability read model — this \
                         test asserts it is reported as a NON-toolkit, and a capability \
                         that vanished from BUILTIN_MANIFESTS would pass vacuously"
                )
            });
        assert!(
            !row.toolkit,
            "'{cap}' is one app's private wiring to its own sidecar and must not be \
                 offered as a swappable layer. If a second app has legitimately started \
                 providing it, this capability became a real toolkit and the entry \
                 belongs off this list — check `providers`/`available` before deleting it."
        );
    }

    let mut toolkits: Vec<&str> = Vec::new();
    for row in &described {
        if !row.toolkit {
            continue;
        }
        toolkits.push(row.capability.as_str());
        let provider_count = manifests
            .iter()
            .filter(|m| {
                m.provided_capabilities()
                    .iter()
                    .any(|p| p.capability == row.capability)
            })
            .count();
        let facade = row.capability == crate::document_parse::CAP_DOCUMENT_PARSE
            || crate::sidecar::mcp::capability_tools::verbs()
                .iter()
                .any(|v| v.capability == row.capability);
        assert!(
            facade || provider_count >= 2,
            "'{}' is reported as a toolkit with {provider_count} provider(s) and no \
                 host facade behind it. A toolkit has to be something a user can \
                 meaningfully re-point: either Core serves it (canonical verbs, or the \
                 document.parse route) so providers are interchangeable, or there are at \
                 least two of them.",
            row.capability
        );
    }

    // Keeps the loop above from passing vacuously — an `is_toolkit` stuck at
    // `false` would satisfy every assertion here and silently empty the picker.
    assert!(
        toolkits.contains(&"web.search") && toolkits.contains(&"document.parse"),
        "the real layers must survive the filter; got {toolkits:?}"
    );
}

#[test]
fn every_core_plugin_id_resolves_to_a_loaded_builtin_manifest() {
    let manifests = crate::plugin_manifest::PluginManifestLoader::load_builtins();
    for id in CORE_PLUGINS {
        assert!(
            manifests.iter().any(|m| &m.id == id),
            "Core-tier plugin '{id}' has no loaded built-in manifest — tier_for('{id}') \
                 claims Core but nothing backs it"
        );
    }
}

/// The INVERSE of the test directly above, and the one that was missing while
/// four shipped apps were silently broken.
///
/// `tier_for` derives tier from [`CORE_PLUGINS`] membership ALONE, and both
/// `sidecar::manifest_sidecar::may_run_sidecar` and
/// `sidecar::mcp::may_register_mcp_servers` auto-allow only at Core tier —
/// Community tier needs an approved `sidecar:process` / `mcp:server` grant, and
/// both live in a reserved namespace the Gateway DENIES at enable. So a built-in
/// manifest that declares a sidecar or an MCP server and is absent from
/// `CORE_PLUGINS` installs, enables, reports itself healthy — and its binary
/// never spawns while its MCP tools never appear, with no error anywhere.
///
/// `every_core_plugin_id_resolves_to_a_loaded_builtin_manifest` only checks
/// CORE_PLUGINS → manifest, so it cannot see that failure. `@ryu/reasoning`
/// shipped with it, then `@ryu/news`, `@ryu/tuition` and `@ryu/simulator` shipped
/// with it again; this test is what makes the fourth time impossible.
#[test]
fn every_builtin_manifest_with_a_process_is_core_tier() {
    /// Built-ins that declare a process and are Community-tier ON PURPOSE.
    /// Membership here is a decision, not a convenience: both are reference
    /// plugins whose whole point is to prove the third-party path works.
    const DELIBERATELY_COMMUNITY: &[&str] = &[
        // "the compression *service* is the plugin and Core only hosts the
        // gateway transform, so it is install-then-enable from the marketplace
        // exactly like a third-party compression plugin would be" — the
        // `CORE_PLUGINS` doc comment. Consequence, accepted: it declares a
        // `local` sidecar with EMPTY `permission_grants`, so at Community tier
        // its sidecar cannot spawn either. That is the same shape as the bug
        // this test guards; it is out of scope here and stays deliberate until
        // someone decides otherwise.
        "@ryu/headroom",
        // "the REFERENCE third-party MCP widget plugin (a dev template) …
        // deliberately OPT-IN" — its `BUILTIN_MANIFESTS` comment. A developer
        // installing the example is meant to walk the Community grant path,
        // which is precisely what it demonstrates.
        "@ryu/sample-widget",
    ];

    let manifests = crate::plugin_manifest::PluginManifestLoader::load_builtins();
    for m in &manifests {
        let declares_sidecar = !m.sidecars.is_empty();
        let declares_mcp = !m.mcp_servers.is_empty();
        if !(declares_sidecar || declares_mcp) || DELIBERATELY_COMMUNITY.contains(&m.id.as_str()) {
            continue;
        }
        let what = match (declares_sidecar, declares_mcp) {
            (true, true) => "a managed sidecar and `mcp_servers`",
            (true, false) => "a managed sidecar",
            _ => "`mcp_servers`",
        };
        assert!(
            CORE_PLUGINS.contains(&m.id.as_str()),
            "built-in manifest '{}' declares {what} but is absent from CORE_PLUGINS, so \
                 tier_for('{}') is Community and the Gateway denies the `sidecar:process` / \
                 `mcp:server` grant it would need — the app installs, enables and then \
                 silently never spawns. Add it to CORE_PLUGINS, or to \
                 DELIBERATELY_COMMUNITY with the reason it should stay opt-in.",
            m.id,
            m.id
        );
    }

    // Non-vacuous: the loop must actually have inspected the shipped
    // sidecar-owning apps, not skipped an empty or mis-parsed manifest set.
    for id in ["@ryu/news", "@ryu/tuition", "@ryu/simulator"] {
        let m = manifests
            .iter()
            .find(|m| m.id == id)
            .unwrap_or_else(|| panic!("built-in manifest `{id}` is not compiled in"));
        assert!(
            !m.sidecars.is_empty(),
            "{id} is only an interesting case while it declares a sidecar"
        );
    }
}

#[test]
fn every_system_plugin_id_resolves_to_a_loaded_builtin_manifest() {
    let manifests = crate::plugin_manifest::PluginManifestLoader::load_builtins();
    for sys in SYSTEM_PLUGINS {
        assert!(
            manifests.iter().any(|m| m.id == sys.manifest_id),
            "SYSTEM_PLUGINS entry '{}' has no loaded built-in manifest",
            sys.manifest_id
        );
    }
}

#[test]
fn membership_lists_contain_no_duplicate_ids() {
    for (label, list) in [
        ("CORE_PLUGINS", CORE_PLUGINS),
        ("CORE_PREINSTALLED", CORE_PREINSTALLED),
    ] {
        let mut seen = std::collections::HashSet::new();
        for id in list {
            assert!(seen.insert(*id), "'{id}' appears more than once in {label}");
        }
    }
}

/// The Browser app is pre-installed only because the release ships an installable
/// sidecar asset for every desktop platform — single files on Linux/Windows and a
/// `process.bundles` app bundle on both macOS arches. If its manifest ever loses
/// a macOS bundle entry, the seeded record would bring back the permanent 502 on
/// the main desktop platform, so the pairing is pinned here. Uninstall-protection
/// still comes from `SYSTEM_PLUGINS`/`is_system_plugin`.
#[test]
fn browser_is_preinstalled_only_with_a_macos_bundle_for_every_desktop_arch() {
    assert!(CORE_PLUGINS.contains(&BROWSER_PLUGIN_ID));
    assert!(CORE_PREINSTALLED.contains(&BROWSER_PLUGIN_ID));
    assert!(is_preinstalled(BROWSER_PLUGIN_ID));
    assert!(is_system_plugin(BROWSER_PLUGIN_ID));
    assert!(is_uninstall_protected(BROWSER_PLUGIN_ID));

    let manifest: crate::plugin_manifest::PluginManifest = serde_json::from_str(include_str!(
        "../../../../../../generated/ryu-runtime/apps-store/browser/manifest.json"
    ))
    .expect("browser manifest parses");
    let sidecar = manifest
        .sidecars
        .iter()
        .find(|s| s.name == "browser")
        .expect("browser sidecar");
    crate::plugin_manifest::schema::validate_sidecar_spec(sidecar)
        .expect("browser sidecar validates");
    let crate::plugin_manifest::schema::SidecarProcess::Local(local) = &sidecar.process else {
        panic!("browser sidecar must stay a `local` process");
    };
    for platform in ["macos-aarch64", "macos-x86_64"] {
        let bundle = local
            .bundles
            .get(platform)
            .unwrap_or_else(|| panic!("no bundle for {platform}: macOS cannot run browser"));
        assert_eq!(bundle.format, "tar.gz");
        assert!(bundle.entrypoint.contains(".app/Contents/MacOS/"));
    }
}

#[test]
fn preinstalled_is_uninstall_protected_and_never_community() {
    use crate::plugin_manifest::PluginTier;
    for id in CORE_PREINSTALLED {
        assert!(
            is_uninstall_protected(id),
            "pre-installed '{id}' must be uninstall-protected (else the seed resurrects a \
                 record the user removed)"
        );
        assert_ne!(
            tier_for(id),
            PluginTier::Community,
            "pre-installed '{id}' must not be Community-tier"
        );
    }
}
