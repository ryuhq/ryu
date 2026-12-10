use super::*;

// ── dependencies (enable order / disable refusal / cascade) ────────────────

/// BACKWARD COMPAT: a plugin with no `requires` enables exactly as before —
/// one record, no dependencies. Every one of the 37 shipped manifests is this
/// case.
#[tokio::test]
async fn enable_without_requires_enables_only_the_target() {
    let _stub = StubGrants::on();
    let s = store();
    let m = make_manifest("com.test.solo", "1.0.0", vec![]);
    install_app(&s, &m).await.unwrap();

    let client = reqwest::Client::new();
    let out = enable_app(
        &s,
        &m,
        std::slice::from_ref(&m),
        "http://127.0.0.1:7981",
        None,
        &client,
    )
    .await
    .unwrap();

    assert!(out.dependencies.is_empty(), "no deps means none enabled");
    assert!(out.target.enabled);
    assert_eq!(out.in_enable_order().count(), 1);
}

/// The headline behaviour: enabling a plugin auto-enables its installed-but-
/// disabled dependency FIRST, then the target.
#[tokio::test]
async fn enable_auto_enables_disabled_dependency_in_topological_order() {
    let _stub = StubGrants::on();
    let s = store();
    let spaces = make_manifest("spaces", "1.0.0", vec![]);
    let meetings = make_dep_manifest("meetings", "1.0.0", &[("spaces", Some("1.0.0"))]);
    let all = vec![spaces.clone(), meetings.clone()];

    install_app(&s, &spaces).await.unwrap();
    install_app(&s, &meetings).await.unwrap();

    let client = reqwest::Client::new();
    let out = enable_app(&s, &meetings, &all, "http://127.0.0.1:7981", None, &client)
        .await
        .unwrap();

    // The dependency was enabled, before the target.
    let order: Vec<&str> = out.in_enable_order().map(|r| r.id.as_str()).collect();
    assert_eq!(order, vec!["spaces", "meetings"]);
    assert_eq!(out.target.id, "meetings");

    // Both are persisted enabled.
    assert!(s.get("spaces").await.unwrap().unwrap().enabled);
    assert!(s.get("meetings").await.unwrap().unwrap().enabled);
}

/// An ALREADY-enabled dependency is not re-enabled (no redundant work), but the
/// target still enables.
#[tokio::test]
async fn enable_skips_an_already_enabled_dependency() {
    let _stub = StubGrants::on();
    let s = store();
    let spaces = make_manifest("spaces", "1.0.0", vec![]);
    let meetings = make_dep_manifest("meetings", "1.0.0", &[("spaces", None)]);
    let all = vec![spaces.clone(), meetings.clone()];

    install_app(&s, &spaces).await.unwrap();
    install_app(&s, &meetings).await.unwrap();
    let client = reqwest::Client::new();
    enable_app(&s, &spaces, &all, "http://127.0.0.1:7981", None, &client)
        .await
        .unwrap();

    let out = enable_app(&s, &meetings, &all, "http://127.0.0.1:7981", None, &client)
        .await
        .unwrap();
    assert!(
        out.dependencies.is_empty(),
        "an already-enabled dep is not re-enabled"
    );
    assert_eq!(out.target.id, "meetings");
}

/// A dependency that is NOT INSTALLED fails the enable — and, critically,
/// enables NOTHING (the graph resolves before any bit flips).
#[tokio::test]
async fn enable_with_missing_dependency_enables_nothing() {
    let _stub = StubGrants::on();
    let s = store();
    let meetings = make_dep_manifest("meetings", "1.0.0", &[("spaces", None)]);
    // `spaces` manifest is loaded but never installed.
    let spaces = make_manifest("spaces", "1.0.0", vec![]);
    let all = vec![spaces, meetings.clone()];
    install_app(&s, &meetings).await.unwrap();

    let client = reqwest::Client::new();
    let err = enable_app(&s, &meetings, &all, "http://127.0.0.1:7981", None, &client)
        .await
        .unwrap_err();

    assert!(matches!(
        err,
        EnableError::Dependency(DependencyError::MissingDependency { .. })
    ));
    assert!(
        !s.get("meetings").await.unwrap().unwrap().enabled,
        "a failed dependency resolve must not partially enable the target"
    );
}

/// A dependency installed at too low a version fails the enable and enables
/// nothing.
#[tokio::test]
async fn enable_with_version_too_low_dependency_enables_nothing() {
    let _stub = StubGrants::on();
    let s = store();
    let spaces = make_manifest("spaces", "1.0.0", vec![]);
    let meetings = make_dep_manifest("meetings", "1.0.0", &[("spaces", Some("2.0.0"))]);
    let all = vec![spaces.clone(), meetings.clone()];
    install_app(&s, &spaces).await.unwrap();
    install_app(&s, &meetings).await.unwrap();

    let client = reqwest::Client::new();
    let err = enable_app(&s, &meetings, &all, "http://127.0.0.1:7981", None, &client)
        .await
        .unwrap_err();

    assert!(matches!(
        err,
        EnableError::Dependency(DependencyError::VersionMismatch { .. })
    ));
    assert!(!s.get("spaces").await.unwrap().unwrap().enabled);
    assert!(!s.get("meetings").await.unwrap().unwrap().enabled);
}

/// ATOMICITY (the dominant failure mode): the TARGET is enabled last, so its
/// grant check is the one most likely to fail. When it does, the dependencies
/// resolved for it must NOT be left enabled — the whole call flips nothing.
///
/// Regression test for the one-pass "validate-then-flip-each" loop, which
/// enabled `spaces` (grantless ⇒ trivially approved), then failed on
/// `meetings`' Gateway call and returned Err — leaving `spaces` enabled but
/// never activated (the handler only activates on the Ok path).
#[tokio::test]
async fn target_grant_failure_leaves_no_dependency_enabled() {
    let _no_stub = NoStubGrants::on();
    let s = store();
    // `spaces` declares NO grants ⇒ validation is a trivial local allow (no
    // Gateway call), so it is the plugin that WOULD have been flipped early.
    let spaces = make_manifest("spaces", "1.0.0", vec![]);
    // `meetings` declares a grant ⇒ its validation makes a real Gateway call,
    // which fails closed against this unroutable port.
    let meetings = PluginManifest {
        permission_grants: vec!["spaces:docs".to_owned()],
        ..make_dep_manifest("meetings", "1.0.0", &[("spaces", None)])
    };
    let all = vec![spaces.clone(), meetings.clone()];
    install_app(&s, &spaces).await.unwrap();
    install_app(&s, &meetings).await.unwrap();

    let client = reqwest::Client::new();
    // Port 1 is unroutable ⇒ GatewayUnreachable, i.e. fail-closed.
    let err = enable_app(&s, &meetings, &all, "http://127.0.0.1:1", None, &client)
        .await
        .unwrap_err();

    assert!(
        matches!(err, EnableError::GatewayUnreachable { .. }),
        "expected fail-closed on an unreachable Gateway, got {err:?}"
    );
    assert!(
        !s.get("spaces").await.unwrap().unwrap().enabled,
        "the dependency must NOT be left enabled when the target's grant check fails"
    );
    assert!(
        !s.get("meetings").await.unwrap().unwrap().enabled,
        "the target must not be enabled"
    );
    assert!(
        s.get("spaces")
            .await
            .unwrap()
            .unwrap()
            .approved_grants
            .is_empty(),
        "no grants may be persisted for a plugin the user never successfully enabled"
    );
}

/// A disable that would break an ENABLED dependent is REFUSED, and the typed
/// error names the blockers so the UI never string-parses.
#[tokio::test]
async fn disable_is_blocked_by_an_enabled_dependent() {
    let _stub = StubGrants::on();
    let s = store();
    let spaces = make_manifest("spaces", "1.0.0", vec![]);
    let meetings = make_dep_manifest("meetings", "1.0.0", &[("spaces", None)]);
    let all = vec![spaces.clone(), meetings.clone()];
    install_app(&s, &spaces).await.unwrap();
    install_app(&s, &meetings).await.unwrap();
    let client = reqwest::Client::new();
    enable_app(&s, &meetings, &all, "http://127.0.0.1:7981", None, &client)
        .await
        .unwrap();

    let err = disable_app(&s, "spaces", &all, false, false)
        .await
        .unwrap_err();
    let DisableError::Dependency(DependencyError::BlockedByDependents { plugin, dependents }) = err
    else {
        panic!("expected BlockedByDependents, got {err:?}");
    };
    assert_eq!(plugin, "spaces");
    assert_eq!(dependents, vec!["meetings"]);

    // Refused means REFUSED — spaces is still enabled.
    assert!(s.get("spaces").await.unwrap().unwrap().enabled);
}

/// Once the dependent is disabled, the dependency disables freely.
#[tokio::test]
async fn disable_is_allowed_once_the_dependent_is_disabled() {
    let _stub = StubGrants::on();
    let s = store();
    let spaces = make_manifest("spaces", "1.0.0", vec![]);
    let meetings = make_dep_manifest("meetings", "1.0.0", &[("spaces", None)]);
    let all = vec![spaces.clone(), meetings.clone()];
    install_app(&s, &spaces).await.unwrap();
    install_app(&s, &meetings).await.unwrap();
    let client = reqwest::Client::new();
    enable_app(&s, &meetings, &all, "http://127.0.0.1:7981", None, &client)
        .await
        .unwrap();

    // Disable the dependent first — now nothing depends on spaces.
    disable_app(&s, "meetings", &all, false, false)
        .await
        .unwrap();
    let out = disable_app(&s, "spaces", &all, false, false).await.unwrap();

    assert_eq!(out.disabled.len(), 1);
    assert_eq!(out.target().id, "spaces");
    assert!(!s.get("spaces").await.unwrap().unwrap().enabled);
}

/// The explicit opt-in cascade disables the dependents too, deepest first,
/// target last — so nothing is ever left enabled against a disabled dependency.
#[tokio::test]
async fn cascade_disable_takes_dependents_down_in_reverse_topological_order() {
    let _stub = StubGrants::on();
    let s = store();
    // canvas -> whiteboard -> spaces
    let spaces = make_manifest("spaces", "1.0.0", vec![]);
    let whiteboard = make_dep_manifest("whiteboard", "1.0.0", &[("spaces", None)]);
    let canvas = make_dep_manifest("canvas", "1.0.0", &[("whiteboard", None)]);
    let all = vec![spaces.clone(), whiteboard.clone(), canvas.clone()];
    for m in &all {
        install_app(&s, m).await.unwrap();
    }
    let client = reqwest::Client::new();
    // Enabling canvas pulls the whole chain up.
    enable_app(&s, &canvas, &all, "http://127.0.0.1:7981", None, &client)
        .await
        .unwrap();
    for id in ["spaces", "whiteboard", "canvas"] {
        assert!(
            s.get(id).await.unwrap().unwrap().enabled,
            "{id} should be on"
        );
    }

    let out = disable_app(&s, "spaces", &all, true, false).await.unwrap();

    let order: Vec<&str> = out.disabled.iter().map(|r| r.id.as_str()).collect();
    assert_eq!(
        order,
        vec!["canvas", "whiteboard", "spaces"],
        "dependents first (deepest first), target last"
    );
    for id in ["spaces", "whiteboard", "canvas"] {
        assert!(
            !s.get(id).await.unwrap().unwrap().enabled,
            "{id} should be off after the cascade"
        );
    }
}

/// A disabled dependent never blocks a disable — only ENABLED plugins can.
#[tokio::test]
async fn a_disabled_dependent_does_not_block() {
    let _stub = StubGrants::on();
    let s = store();
    let spaces = make_manifest("spaces", "1.0.0", vec![]);
    let meetings = make_dep_manifest("meetings", "1.0.0", &[("spaces", None)]);
    let all = vec![spaces.clone(), meetings.clone()];
    install_app(&s, &spaces).await.unwrap();
    install_app(&s, &meetings).await.unwrap(); // installed, never enabled
    let client = reqwest::Client::new();
    enable_app(&s, &spaces, &all, "http://127.0.0.1:7981", None, &client)
        .await
        .unwrap();

    // meetings is installed but disabled, so it cannot break.
    let out = disable_app(&s, "spaces", &all, false, false).await.unwrap();
    assert_eq!(out.target().id, "spaces");
}

#[tokio::test]
async fn disable_of_an_uninstalled_plugin_is_not_installed() {
    let s = store();
    let err = disable_app(&s, "nope", &[], false, false)
        .await
        .unwrap_err();
    assert!(matches!(err, DisableError::NotInstalled { .. }));
}

// ── load-bearing guard ─────────────────────────────────────────────────────

/// Disabling a load-bearing plugin (`engines`) is REFUSED without force, and a
/// refusal changes nothing. `force = true` is the explicit override.
#[tokio::test]
async fn disable_of_a_load_bearing_plugin_is_refused_without_force() {
    let s = store();
    // `engines` is load-bearing (the local chat engine every default agent uses).
    let m = make_manifest("@ryu/engines", "1.0.0", vec![]);
    install_app(&s, &m).await.unwrap();
    s.set_enabled("@ryu/engines", &[]).await.unwrap();

    let err = disable_app(&s, "@ryu/engines", std::slice::from_ref(&m), false, false)
        .await
        .unwrap_err();
    assert!(
        matches!(err, DisableError::LoadBearing { .. }),
        "got {err:?}"
    );
    // Refused means REFUSED — engines is still enabled.
    assert!(s.get("@ryu/engines").await.unwrap().unwrap().enabled);

    // The explicit force override goes through.
    let out = disable_app(&s, "@ryu/engines", std::slice::from_ref(&m), false, true)
        .await
        .unwrap();
    assert_eq!(out.target().id, "@ryu/engines");
    assert!(!s.get("@ryu/engines").await.unwrap().unwrap().enabled);
}

/// A cascade must not tear down a load-bearing plugin pulled in as a collateral
/// dependent. If `engines` (load-bearing) ever depends on some plugin `x`, a
/// `cascade=true` disable of `x` resolves an order containing `engines` — and
/// must refuse without `force`, not silently strip a core subsystem.
#[tokio::test]
async fn cascade_disable_refuses_when_a_dependent_is_load_bearing() {
    let s = store();
    let x = make_manifest("com.test.x", "1.0.0", vec![]);
    // `engines` depends on `x`, so disabling `x` cascades into `engines`.
    let engines = make_dep_manifest("@ryu/engines", "1.0.0", &[("com.test.x", None)]);
    let all = vec![x.clone(), engines.clone()];
    install_app(&s, &x).await.unwrap();
    install_app(&s, &engines).await.unwrap();
    s.set_enabled("com.test.x", &[]).await.unwrap();
    s.set_enabled("@ryu/engines", &[]).await.unwrap();

    let err = disable_app(&s, "com.test.x", &all, true, false)
        .await
        .unwrap_err();
    let DisableError::LoadBearing { id } = err else {
        panic!("expected LoadBearing, got {err:?}");
    };
    assert_eq!(id, "@ryu/engines");
    // Refused means REFUSED — nothing was flipped, engines still up.
    assert!(s.get("@ryu/engines").await.unwrap().unwrap().enabled);
    assert!(s.get("com.test.x").await.unwrap().unwrap().enabled);
}
