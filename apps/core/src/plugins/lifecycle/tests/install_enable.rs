use super::*;

#[tokio::test]
async fn optional_audit_keeps_enable_available_and_requires_explicit_persisted_approval() {
    let _env = stub_grants_guard();
    let previous_stub = std::env::var(ENV_STUB_GRANTS).ok();
    std::env::remove_var(ENV_STUB_GRANTS);
    let allow_audit = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let handler_state = allow_audit.clone();
    let router = axum::Router::new().route("/v1/grants/validate", axum::routing::post(move |axum::Json(body): axum::Json<serde_json::Value>| {
        let allow_audit = handler_state.clone();
        async move {
            let requested: Vec<String> = serde_json::from_value(body["grants"].clone()).expect("requested grants");
            let (approved, denied): (Vec<_>, Vec<_>) = requested.into_iter().partition(|grant| grant != "usage:audit" || allow_audit.load(std::sync::atomic::Ordering::SeqCst));
            axum::Json(json!({ "all_approved": denied.is_empty(), "approved": approved, "denied": denied }))
        }
    }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("local policy broker");
    let base = format!(
        "http://{}",
        listener.local_addr().expect("listener address")
    );
    let server =
        tokio::spawn(async move { axum::serve(listener, router).await.expect("broker server") });
    let directory = tempfile::tempdir().expect("temporary store");
    let path = directory.path().join("plugins.db");
    let store = PluginStore::open_at(&path).expect("store");
    let mut manifest = crate::plugin_manifest::PluginManifestLoader::load_install_catalog()
        .into_iter()
        .find(|manifest| manifest.id == "@ryu/video-studio")
        .expect("actual Video Studio manifest");
    // The grant sets come from the shipped manifest itself.
    let shipped: serde_json::Value = serde_json::from_str(include_str!(
        "../../../../../../generated/ryu-runtime/apps-store/video-studio/manifest.json"
    ))
    .expect("Video Studio manifest JSON");
    let shipped_grants = |key: &str| -> Vec<String> {
        serde_json::from_value(shipped[key].clone()).expect("grant list")
    };
    assert_eq!(
        manifest.optional_permission_grants,
        shipped_grants("optional_permission_grants")
    );
    assert_eq!(
        manifest.permission_grants,
        shipped_grants("permission_grants")
    );
    assert!(manifest
        .optional_permission_grants
        .contains(&"usage:audit".to_owned()));
    assert!(!manifest
        .permission_grants
        .contains(&"usage:audit".to_owned()));
    // A Core-tier builtin runs its sidecar without requesting the grant
    // Gateway denies to apps (`may_run_sidecar`).
    assert!(!manifest
        .permission_grants
        .iter()
        .chain(&manifest.optional_permission_grants)
        .any(|grant| grant == "sidecar:process"));
    install_app(&store, &manifest).await.expect("install");
    let client = reqwest::Client::new();
    let enabled = enable_app(
        &store,
        &manifest,
        std::slice::from_ref(&manifest),
        &base,
        None,
        &client,
    )
    .await
    .expect("required permissions enable ordinary editing");
    assert!(enabled.target.enabled);
    assert!(!enabled
        .target
        .approved_grants
        .contains(&"usage:audit".to_owned()));
    let mut desired = enabled.target.approved_grants.clone();
    desired.push("usage:audit".to_owned());
    assert!(
        set_app_grants(&store, &manifest, &desired, &base, None, &client)
            .await
            .is_err()
    );
    assert!(
        store
            .get(&manifest.id)
            .await
            .expect("read")
            .expect("installed")
            .enabled
    );
    allow_audit.store(true, std::sync::atomic::Ordering::SeqCst);
    let approved = set_app_grants(&store, &manifest, &desired, &base, None, &client)
        .await
        .expect("explicit consent allowed by operator");
    assert!(approved.approved_grants.contains(&"usage:audit".to_owned()));
    drop(store);
    let store = PluginStore::open_at(&path).expect("restart store");
    assert!(store
        .get(&manifest.id)
        .await
        .expect("read")
        .expect("persisted app")
        .approved_grants
        .contains(&"usage:audit".to_owned()));
    manifest.version = "999.0.0".to_owned();
    manifest
        .optional_permission_grants
        .push("unapproved:extra".to_owned());
    let updated = update_app(&store, &manifest, None, false)
        .await
        .expect("update");
    assert!(updated.approved_grants.contains(&"usage:audit".to_owned()));
    assert!(!updated
        .approved_grants
        .contains(&"unapproved:extra".to_owned()));
    allow_audit.store(false, std::sync::atomic::Ordering::SeqCst);
    let enabled = enable_app(
        &store,
        &manifest,
        std::slice::from_ref(&manifest),
        &base,
        None,
        &client,
    )
    .await
    .expect("optional rejection cannot block re-enable");
    assert!(enabled.target.enabled);
    assert!(!enabled
        .target
        .approved_grants
        .contains(&"usage:audit".to_owned()));
    server.abort();
    match previous_stub {
        Some(value) => std::env::set_var(ENV_STUB_GRANTS, value),
        None => std::env::remove_var(ENV_STUB_GRANTS),
    }
}

// ── install ────────────────────────────────────────────────────────────────

#[tokio::test]
async fn altered_compiled_manifest_cannot_gain_builtin_provenance() {
    let original = crate::plugin_manifest::PluginManifestLoader::load_install_catalog()
        .into_iter()
        .next()
        .expect("compiled install catalog");
    let trusted = install_app(&store(), &original)
        .await
        .expect("compiled install");
    assert!(trusted.provenance.is_some());
    let mut changed = original;
    changed.permission_grants.push("hook:run-agent".to_owned());
    let untrusted = install_app(&store(), &changed)
        .await
        .expect("altered install");
    assert!(untrusted.provenance.is_none());
}

#[tokio::test]
async fn install_creates_disabled_record() {
    let s = store();
    let m = make_manifest("com.test.app", "1.0.0", vec![]);
    let rec = install_app(&s, &m).await.unwrap();
    assert_eq!(rec.id, "com.test.app");
    assert_eq!(rec.version, "1.0.0");
    assert!(!rec.enabled);
}

#[tokio::test]
async fn adopted_official_provenance_survives_reload_as_core() {
    let _guard = crate::plugins::builtins::VERIFIED_OFFICIAL_TEST_LOCK
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    use crate::plugin_manifest::PluginTier;
    use crate::plugins::builtins::tier_for_manifest;
    use crate::plugins::isolation::{
        manifest_sha256, PluginProvenance, OFFICIAL_MARKETPLACE_SOURCE_ID,
    };

    let s = store();
    let manifest = make_manifest("@ryu/__test-verified-official-lifecycle", "1.0.0", vec![]);
    s.insert(&manifest.id, &manifest.version).await.unwrap();

    let provenance = capture_provenance(
        &manifest,
        &PluginProvenance {
            source_id: Some(OFFICIAL_MARKETPLACE_SOURCE_ID.to_owned()),
            signature_verified: true,
            ..PluginProvenance::default()
        },
    );
    let record = s
        .set_provenance(&manifest.id, Some(&provenance))
        .await
        .unwrap()
        .unwrap();
    let digest = manifest_sha256(&manifest);

    assert_eq!(
        record
            .provenance
            .as_ref()
            .and_then(|p| p.manifest_sha256.as_deref()),
        Some(digest.as_str())
    );
    assert_eq!(tier_for_manifest(&manifest), PluginTier::Core);
    crate::plugins::builtins::clear_verified_official_digest(&manifest.id);
}

#[test]
fn legacy_official_provenance_is_backfilled_only_for_matching_verified_bytes() {
    use crate::plugins::isolation::{
        manifest_sha256, PluginProvenance, OFFICIAL_MARKETPLACE_SOURCE_ID,
    };

    let manifest = make_manifest("@ryu/social", "1.0.0", vec![]);
    let legacy = PluginProvenance {
        source_id: Some(OFFICIAL_MARKETPLACE_SOURCE_ID.to_owned()),
        signature_verified: true,
        ..PluginProvenance::default()
    };
    let backfilled = reverified_provenance(&manifest, &manifest, &legacy)
        .expect("matching signed official manifest should be backfilled");
    assert_eq!(backfilled.manifest_sha256, Some(manifest_sha256(&manifest)));

    let mut spoofed = manifest.clone();
    spoofed.name = "Spoofed Social".to_owned();
    assert!(
        reverified_provenance(&spoofed, &manifest, &legacy).is_none(),
        "changed on-disk bytes must not inherit official provenance"
    );

    let unsigned = PluginProvenance {
        signature_verified: false,
        ..legacy
    };
    assert!(
        reverified_provenance(&manifest, &manifest, &unsigned).is_none(),
        "unsigned legacy records must remain Community"
    );
}

#[tokio::test]
async fn install_rejects_invalid_semver() {
    let s = store();
    let m = make_manifest("com.test.app", "not-semver", vec![]);
    assert!(install_app(&s, &m).await.is_err());
}

// ── enable (stub mode) ─────────────────────────────────────────────────────

#[tokio::test]
async fn enable_in_stub_mode_allows_all_grants() {
    let _env = stub_grants_guard();
    let prev = std::env::var(super::ENV_STUB_GRANTS).ok();
    std::env::set_var(super::ENV_STUB_GRANTS, "1");

    let s = store();
    let m = make_manifest("com.test.app", "1.0.0", vec!["mcp:web_search"]);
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
    let rec = &out.target;
    assert!(rec.enabled);
    assert_eq!(rec.approved_grants, vec!["mcp:web_search"]);
    assert!(
        out.dependencies.is_empty(),
        "a plugin with no requires enables nothing else"
    );

    match prev {
        Some(v) => std::env::set_var(super::ENV_STUB_GRANTS, v),
        None => std::env::remove_var(super::ENV_STUB_GRANTS),
    }
}

#[tokio::test]
async fn enable_uninstalled_app_fails() {
    let _env = stub_grants_guard();
    let prev = std::env::var(super::ENV_STUB_GRANTS).ok();
    std::env::set_var(super::ENV_STUB_GRANTS, "1");

    let s = store();
    let m = make_manifest("com.test.app", "1.0.0", vec![]);
    let client = reqwest::Client::new();
    let result = enable_app(
        &s,
        &m,
        std::slice::from_ref(&m),
        "http://127.0.0.1:7981",
        None,
        &client,
    )
    .await;
    assert!(result.is_err(), "enable of uninstalled app should fail");

    match prev {
        Some(v) => std::env::set_var(super::ENV_STUB_GRANTS, v),
        None => std::env::remove_var(super::ENV_STUB_GRANTS),
    }
}

#[tokio::test]
async fn enable_refuses_a_revoked_plugin() {
    let _env = stub_grants_guard();
    let prev = std::env::var(super::ENV_STUB_GRANTS).ok();
    std::env::set_var(super::ENV_STUB_GRANTS, "1");

    let s = store();
    let m = make_manifest("com.test.revoked", "1.0.0", vec![]);
    install_app(&s, &m).await.unwrap();
    s.revoke("com.test.revoked", Some("1.0.0"), None)
        .await
        .unwrap();
    let client = reqwest::Client::new();
    let result = enable_app(
        &s,
        &m,
        std::slice::from_ref(&m),
        "http://127.0.0.1:7981",
        None,
        &client,
    )
    .await;
    let Err(EnableError::Other(error)) = result else {
        panic!("a revoked plugin must not enable");
    };
    assert!(error.to_string().contains("revoked"));
    assert!(
        !s.get_record("com.test.revoked")
            .await
            .unwrap()
            .unwrap()
            .enabled
    );

    match prev {
        Some(v) => std::env::set_var(super::ENV_STUB_GRANTS, v),
        None => std::env::remove_var(super::ENV_STUB_GRANTS),
    }
}
