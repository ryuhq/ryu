use super::*;

// ── uninstall ──────────────────────────────────────────────────────────────

/// Uninstalling a dependency while an ENABLED dependent needs it is refused with
/// the SAME typed `BlockedByDependents` a disable uses — and removes nothing.
#[tokio::test]
async fn uninstall_is_refused_by_an_enabled_dependent() {
    let _stub = StubGrants::on();
    let s = store();
    let lib = make_manifest("com.test.lib", "1.0.0", vec![]);
    let app = make_dep_manifest("com.test.app", "1.0.0", &[("com.test.lib", None)]);
    let all = vec![lib.clone(), app.clone()];
    install_app(&s, &lib).await.unwrap();
    install_app(&s, &app).await.unwrap();
    let client = reqwest::Client::new();
    enable_app(&s, &app, &all, "http://127.0.0.1:7981", None, &client)
        .await
        .unwrap();

    let err = uninstall_app(&s, "com.test.lib", &all, false)
        .await
        .unwrap_err();
    let UninstallError::Dependency(DependencyError::BlockedByDependents { plugin, dependents }) =
        err
    else {
        panic!("expected BlockedByDependents, got {err:?}");
    };
    assert_eq!(plugin, "com.test.lib");
    assert_eq!(dependents, vec!["com.test.app"]);
    // A refused uninstall is never a partial one — the record survives.
    assert!(s.get("com.test.lib").await.unwrap().is_some());
}

/// The opt-in cascade disables the dependents (dependents first, target last)
/// and removes the target record. Cascaded dependents stay installed-but-disabled.
#[tokio::test]
async fn uninstall_cascade_disables_dependents_then_removes_the_target() {
    let _stub = StubGrants::on();
    let s = store();
    let lib = make_manifest("com.test.lib", "1.0.0", vec![]);
    let app = make_dep_manifest("com.test.app", "1.0.0", &[("com.test.lib", None)]);
    let all = vec![lib.clone(), app.clone()];
    install_app(&s, &lib).await.unwrap();
    install_app(&s, &app).await.unwrap();
    let client = reqwest::Client::new();
    enable_app(&s, &app, &all, "http://127.0.0.1:7981", None, &client)
        .await
        .unwrap();

    let out = uninstall_app(&s, "com.test.lib", &all, true).await.unwrap();
    assert_eq!(out.removed, "com.test.lib");
    let order: Vec<&str> = out.disabled.iter().map(|r| r.id.as_str()).collect();
    assert_eq!(
        order,
        vec!["com.test.app", "com.test.lib"],
        "dependents disabled first, target last"
    );
    // The target is gone; the dependent remains installed but disabled.
    assert!(s.get("com.test.lib").await.unwrap().is_none());
    assert!(!s.get("com.test.app").await.unwrap().unwrap().enabled);
}

/// Uninstalling a built-in is REFUSED so it can never be resurrected by the
/// startup seed. `goal` isolates the `is_preinstalled` branch: pre-installed, NOT a
/// SYSTEM plugin, NOT load-bearing — a weak `is_system_plugin`-only guard would wrongly
/// allow it and the seed would re-add it on the next boot.
#[tokio::test]
async fn uninstall_of_a_builtin_is_refused_so_it_never_resurrects() {
    let s = store();
    let m = make_manifest("@ryu/goal", "1.0.0", vec![]);
    install_app(&s, &m).await.unwrap();
    s.set_enabled("@ryu/goal", &[]).await.unwrap();

    let err = uninstall_app(&s, "@ryu/goal", std::slice::from_ref(&m), false)
        .await
        .unwrap_err();
    assert!(
        matches!(err, UninstallError::Protected { .. }),
        "got {err:?}"
    );
    // Untouched: refusing the uninstall is exactly what stops the seed re-adding it.
    assert!(s.get("@ryu/goal").await.unwrap().unwrap().enabled);
}

/// A Community plugin uninstalls cleanly and can be reinstalled — no tombstone,
/// a fresh disabled record.
#[tokio::test]
async fn uninstall_then_reinstall_of_a_community_plugin() {
    let s = store();
    let m = make_manifest("com.test.app", "1.0.0", vec![]);
    install_app(&s, &m).await.unwrap();

    let out = uninstall_app(&s, "com.test.app", std::slice::from_ref(&m), false)
        .await
        .unwrap();
    assert_eq!(out.removed, "com.test.app");
    assert!(
        s.get("com.test.app").await.unwrap().is_none(),
        "the record is removed"
    );

    // Reinstall mints a fresh disabled record (uninstall left no tombstone).
    let rec = install_app(&s, &m).await.unwrap();
    assert!(!rec.enabled);
    assert!(s.get("com.test.app").await.unwrap().is_some());
}

#[tokio::test]
async fn uninstall_of_an_uninstalled_plugin_is_not_installed() {
    let s = store();
    let err = uninstall_app(&s, "nope", &[], false).await.unwrap_err();
    assert!(matches!(err, UninstallError::NotInstalled { .. }));
}
