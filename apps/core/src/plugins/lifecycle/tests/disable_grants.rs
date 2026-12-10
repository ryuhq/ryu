use super::*;

// ── disable ────────────────────────────────────────────────────────────────

#[tokio::test]
async fn disable_clears_state() {
    let _env = stub_grants_guard();
    let prev = std::env::var(super::ENV_STUB_GRANTS).ok();
    std::env::set_var(super::ENV_STUB_GRANTS, "1");

    let s = store();
    let m = make_manifest("com.test.app", "1.0.0", vec!["mcp:web_search"]);
    install_app(&s, &m).await.unwrap();
    let client = reqwest::Client::new();
    enable_app(
        &s,
        &m,
        std::slice::from_ref(&m),
        "http://127.0.0.1:7981",
        None,
        &client,
    )
    .await
    .unwrap();

    let out = disable_app(&s, "com.test.app", std::slice::from_ref(&m), false, false)
        .await
        .unwrap();
    let rec = out.target();
    assert!(!rec.enabled);
    assert!(rec.approved_grants.is_empty());

    match prev {
        Some(v) => std::env::set_var(super::ENV_STUB_GRANTS, v),
        None => std::env::remove_var(super::ENV_STUB_GRANTS),
    }
}

#[tokio::test]
async fn dry_run_plans_leave_plugin_state_unchanged() {
    let _stub = StubGrants::on();
    let store = store();
    let manifest = make_manifest("com.test.preview", "1.0.0", vec!["mcp:web_search"]);
    install_app(&store, &manifest).await.unwrap();
    let client = reqwest::Client::new();

    let enable = plan_enable_app(
        &store,
        &manifest,
        std::slice::from_ref(&manifest),
        "http://127.0.0.1:7981",
        None,
        &client,
    )
    .await
    .unwrap();
    assert!(enable.target.enabled);
    assert_eq!(
        store
            .get("com.test.preview")
            .await
            .unwrap()
            .unwrap()
            .enabled,
        false,
        "an enable plan must not flip the store bit"
    );

    enable_app(
        &store,
        &manifest,
        std::slice::from_ref(&manifest),
        "http://127.0.0.1:7981",
        None,
        &client,
    )
    .await
    .unwrap();
    let disable = plan_disable_app(
        &store,
        &manifest.id,
        std::slice::from_ref(&manifest),
        false,
        false,
    )
    .await
    .unwrap();
    assert_eq!(disable.target().id, manifest.id);
    assert!(
        store
            .get("com.test.preview")
            .await
            .unwrap()
            .unwrap()
            .enabled,
        "a disable plan must not clear the live enabled bit"
    );

    let uninstall =
        plan_uninstall_app(&store, &manifest.id, std::slice::from_ref(&manifest), false)
            .await
            .unwrap();
    assert_eq!(uninstall.removed, manifest.id);
    assert!(
        store.get("com.test.preview").await.unwrap().is_some(),
        "an uninstall plan must not remove the lifecycle row"
    );
}

// ── set_app_grants (per-grant revocation) ──────────────────────────────────

#[tokio::test]
async fn set_app_grants_narrows_approved_set() {
    let _env = stub_grants_guard();
    let prev = std::env::var(super::ENV_STUB_GRANTS).ok();
    std::env::set_var(super::ENV_STUB_GRANTS, "1");

    let s = store();
    let m = make_manifest(
        "com.test.app",
        "1.0.0",
        vec!["spaces:docs", "hook:side-model"],
    );
    install_app(&s, &m).await.unwrap();
    let client = reqwest::Client::new();
    enable_app(
        &s,
        &m,
        std::slice::from_ref(&m),
        "http://127.0.0.1:7981",
        None,
        &client,
    )
    .await
    .unwrap();

    // Revoke hook:side-model, keep spaces:docs — the app stays enabled.
    let rec = set_app_grants(
        &s,
        &m,
        &["spaces:docs".to_owned()],
        "http://127.0.0.1:7981",
        None,
        &client,
    )
    .await
    .unwrap();
    assert!(rec.enabled, "app stays enabled after revoking a grant");
    assert_eq!(rec.approved_grants, vec!["spaces:docs"]);

    match prev {
        Some(v) => std::env::set_var(super::ENV_STUB_GRANTS, v),
        None => std::env::remove_var(super::ENV_STUB_GRANTS),
    }
}

#[tokio::test]
async fn set_app_grants_rejects_undeclared_grant() {
    let _env = stub_grants_guard();
    let prev = std::env::var(super::ENV_STUB_GRANTS).ok();
    std::env::set_var(super::ENV_STUB_GRANTS, "1");

    let s = store();
    let m = make_manifest("com.test.app", "1.0.0", vec!["spaces:docs"]);
    install_app(&s, &m).await.unwrap();
    let client = reqwest::Client::new();
    enable_app(
        &s,
        &m,
        std::slice::from_ref(&m),
        "http://127.0.0.1:7981",
        None,
        &client,
    )
    .await
    .unwrap();

    // A grant the app never declared can never be approved (escalation guard).
    let res = set_app_grants(
        &s,
        &m,
        &["hook:run-agent".to_owned()],
        "http://127.0.0.1:7981",
        None,
        &client,
    )
    .await;
    assert!(
        matches!(res, Err(EnableError::Other(_))),
        "undeclared grant must be rejected"
    );

    match prev {
        Some(v) => std::env::set_var(super::ENV_STUB_GRANTS, v),
        None => std::env::remove_var(super::ENV_STUB_GRANTS),
    }
}

#[tokio::test]
async fn set_app_grants_rejects_disabled_app() {
    let _env = stub_grants_guard();
    let prev = std::env::var(super::ENV_STUB_GRANTS).ok();
    std::env::set_var(super::ENV_STUB_GRANTS, "1");

    let s = store();
    let m = make_manifest("com.test.app", "1.0.0", vec!["spaces:docs"]);
    install_app(&s, &m).await.unwrap(); // installed but NOT enabled
    let client = reqwest::Client::new();

    // Editing grants on a disabled app is refused — it must never set
    // enabled = 1 while skipping the first-enable Gateway gate (backdoor enable).
    let res = set_app_grants(
        &s,
        &m,
        &["spaces:docs".to_owned()],
        "http://127.0.0.1:7981",
        None,
        &client,
    )
    .await;
    assert!(
        matches!(res, Err(EnableError::Other(_))),
        "grant edit on a disabled app must be rejected"
    );
    let rec = s.get("com.test.app").await.unwrap().unwrap();
    assert!(!rec.enabled, "app must remain disabled");

    match prev {
        Some(v) => std::env::set_var(super::ENV_STUB_GRANTS, v),
        None => std::env::remove_var(super::ENV_STUB_GRANTS),
    }
}
