use super::*;

// ── update / semver ────────────────────────────────────────────────────────

#[tokio::test]
async fn update_same_version_is_noop() {
    let s = store();
    let m = make_manifest("com.test.app", "1.0.0", vec![]);
    install_app(&s, &m).await.unwrap();
    let rec = update_app(&s, &m, None, false).await.unwrap();
    assert_eq!(rec.version, "1.0.0");
}

#[tokio::test]
async fn update_newer_version_succeeds() {
    let s = store();
    install_app(&s, &make_manifest("com.test.app", "1.0.0", vec![]))
        .await
        .unwrap();
    let m2 = make_manifest("com.test.app", "2.0.0", vec![]);
    let rec = update_app(&s, &m2, None, false).await.unwrap();
    assert_eq!(rec.version, "2.0.0");
}

#[tokio::test]
async fn update_older_version_refused_without_force() {
    let s = store();
    install_app(&s, &make_manifest("com.test.app", "2.0.0", vec![]))
        .await
        .unwrap();
    let m_old = make_manifest("com.test.app", "1.0.0", vec![]);
    let result = update_app(&s, &m_old, None, false).await;
    assert!(
        matches!(result, Err(UpdateError::Downgrade { .. })),
        "should refuse downgrade without force"
    );
}

#[tokio::test]
async fn update_older_version_allowed_with_force() {
    let s = store();
    install_app(&s, &make_manifest("com.test.app", "2.0.0", vec![]))
        .await
        .unwrap();
    let m_old = make_manifest("com.test.app", "1.0.0", vec![]);
    let rec = update_app(&s, &m_old, None, true).await.unwrap();
    assert_eq!(rec.version, "1.0.0");
}

/// An update NEVER flips the enabled bit: a plugin installed-but-disabled stays
/// disabled across a version bump (the update must not silently activate it).
#[tokio::test]
async fn update_preserves_disabled_state() {
    let s = store();
    let m = make_manifest("com.test.app", "1.0.0", vec![]);
    install_app(&s, &m).await.unwrap(); // installed, NOT enabled
    let m2 = make_manifest("com.test.app", "2.0.0", vec![]);
    let rec = update_app(&s, &m2, None, false).await.unwrap();
    assert_eq!(rec.version, "2.0.0");
    assert!(
        !rec.enabled,
        "a disabled app must stay disabled across an update"
    );
    assert!(!s.get("com.test.app").await.unwrap().unwrap().enabled);
}

/// An update on an ENABLED plugin keeps it enabled and preserves its approved
/// grants (only the version + ui_code change).
#[tokio::test]
async fn update_preserves_enabled_state_and_grants() {
    let _stub = StubGrants::on();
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

    let m2 = make_manifest("com.test.app", "2.0.0", vec!["spaces:docs"]);
    let rec = update_app(&s, &m2, None, false).await.unwrap();
    assert_eq!(rec.version, "2.0.0");
    assert!(rec.enabled, "an enabled app stays enabled across an update");
    assert_eq!(rec.approved_grants, vec!["spaces:docs"]);
}

#[tokio::test]
async fn update_revokes_grants_removed_from_manifest() {
    let _stub = StubGrants::on();
    let s = store();
    let old = make_manifest("com.test.app", "1.0.0", vec!["spaces:docs"]);
    install_app(&s, &old).await.unwrap();
    let client = reqwest::Client::new();
    enable_app(
        &s,
        &old,
        std::slice::from_ref(&old),
        "http://127.0.0.1:7981",
        None,
        &client,
    )
    .await
    .unwrap();

    let updated = make_manifest("com.test.app", "2.0.0", vec![]);
    let record = update_app(&s, &updated, None, false).await.unwrap();
    assert!(record.enabled);
    assert!(record.approved_grants.is_empty());
}

/// The verified `ui_code` is persisted on the record, and a later version that
/// carries none clears the stale code.
#[tokio::test]
async fn update_persists_and_can_clear_ui_code() {
    let s = store();
    install_app(&s, &make_manifest("com.test.app", "1.0.0", vec![]))
        .await
        .unwrap();

    let m2 = make_manifest("com.test.app", "2.0.0", vec![]);
    update_app(&s, &m2, Some("export default {}"), false)
        .await
        .unwrap();
    assert_eq!(
        s.get_ui_code("com.test.app").await.unwrap().as_deref(),
        Some("export default {}"),
    );

    // A newer, manifest-only version (no ui_code) clears the stale bundle.
    let m3 = make_manifest("com.test.app", "3.0.0", vec![]);
    update_app(&s, &m3, None, false).await.unwrap();
    assert_eq!(s.get_ui_code("com.test.app").await.unwrap(), None);
}

/// Version, reconciled grants and ui_code land in one write: after an update
/// none of them is left at its old value, and `enabled` is untouched.
#[tokio::test]
async fn update_commits_version_grants_and_ui_code_together() {
    let _stub = StubGrants::on();
    let s = store();
    let old = make_manifest(
        "com.test.app",
        "1.0.0",
        vec!["spaces:docs", "mcp:web_search"],
    );
    install_app(&s, &old).await.unwrap();
    let client = reqwest::Client::new();
    enable_app(
        &s,
        &old,
        std::slice::from_ref(&old),
        "http://127.0.0.1:7981",
        None,
        &client,
    )
    .await
    .unwrap();
    s.set_ui_code("com.test.app", Some("OLD")).await.unwrap();
    let before = s.get("com.test.app").await.unwrap().unwrap();
    assert_eq!(
        before.approved_grants.len(),
        2,
        "both declared grants start approved"
    );

    let new = make_manifest("com.test.app", "2.0.0", vec!["spaces:docs"]);
    let returned = update_app(&s, &new, Some("NEW"), false).await.unwrap();
    assert_eq!(returned.version, "2.0.0");
    assert_eq!(returned.approved_grants, vec!["spaces:docs"]);
    assert!(returned.enabled, "an update never toggles enabled");

    let stored = s.get("com.test.app").await.unwrap().unwrap();
    assert_eq!(stored.version, "2.0.0");
    assert_eq!(stored.approved_grants, vec!["spaces:docs"]);
    assert!(stored.enabled);
    assert_eq!(
        s.get_ui_code("com.test.app").await.unwrap().as_deref(),
        Some("NEW")
    );
}

#[tokio::test]
async fn apply_update_reports_missing_record() {
    let s = store();
    let missing = s
        .apply_update("com.test.absent", "2.0.0", None, Some("NEW"))
        .await
        .unwrap();
    assert!(missing.is_none());
}

/// ATOMICITY: a refused update (here a downgrade without force — the analog of a
/// failed re-verify, both of which abort BEFORE any store write) leaves the
/// installed version AND its bundled ui_code exactly as they were.
#[tokio::test]
async fn refused_update_leaves_version_and_ui_code_intact() {
    let s = store();
    install_app(&s, &make_manifest("com.test.app", "2.0.0", vec![]))
        .await
        .unwrap();
    // Seed a known-good bundle for the installed version.
    s.set_ui_code("com.test.app", Some("GOOD")).await.unwrap();

    let m_old = make_manifest("com.test.app", "1.0.0", vec![]);
    let err = update_app(&s, &m_old, Some("EVIL"), false)
        .await
        .unwrap_err();
    assert!(matches!(err, UpdateError::Downgrade { .. }), "got {err:?}");

    // Nothing was mutated: old version, old (good) code.
    assert_eq!(
        s.get("com.test.app").await.unwrap().unwrap().version,
        "2.0.0"
    );
    assert_eq!(
        s.get_ui_code("com.test.app").await.unwrap().as_deref(),
        Some("GOOD"),
    );
}

#[test]
fn plan_update_classifies_noop_proceed_and_downgrade() {
    assert_eq!(
        plan_update("1.0.0", "1.0.0", false).unwrap(),
        UpdatePlan::NoOp
    );
    assert_eq!(
        plan_update("1.0.0", "2.0.0", false).unwrap(),
        UpdatePlan::Proceed
    );
    assert!(matches!(
        plan_update("2.0.0", "1.0.0", false),
        Err(UpdateError::Downgrade { .. })
    ));
    // Force allows the downgrade.
    assert_eq!(
        plan_update("2.0.0", "1.0.0", true).unwrap(),
        UpdatePlan::Proceed
    );
    // Invalid semver is a typed Other, never a panic.
    assert!(matches!(
        plan_update("not-semver", "1.0.0", false),
        Err(UpdateError::Other(_))
    ));
}

/// The novel update-closure wrapper: a new version that adds a dependency plans
/// exactly that dependency to install — the target is excluded (it is an update,
/// not a reinstall), and the resolver still sees the NEW edges despite the OLD
/// target manifest being in `installed`.
#[test]
fn plan_update_dep_closure_installs_only_the_new_dependency() {
    // Installed: the OLD target (v1, no deps). New: v2 declaring a NEW dep.
    let old_app = make_manifest("app", "1.0.0", vec![]);
    let new_app = make_dep_manifest("app", "2.0.0", &[("newdep", None)]);
    let newdep = make_manifest("newdep", "1.0.0", vec![]);

    let installed = vec![old_app];
    let fetched = vec![newdep];
    let plan = plan_update_dep_closure(&new_app, &installed, &fetched).unwrap();

    let ids: Vec<&str> = plan.iter().map(|m| m.id.as_str()).collect();
    assert_eq!(
        ids,
        vec!["newdep"],
        "only the new dep is installed; target excluded"
    );
}

/// A dependency the new version declares that is ALREADY installed is not
/// re-installed, and the target is still excluded — so an update that only
/// depends on already-present plugins installs nothing.
#[test]
fn plan_update_dep_closure_excludes_installed_deps_and_the_target() {
    let old_app = make_manifest("app", "1.0.0", vec![]);
    let new_app = make_dep_manifest("app", "2.0.0", &[("existing", None)]);
    let existing = make_manifest("existing", "1.0.0", vec![]);

    // `existing` is installed, so it is neither fetched nor re-installed.
    let installed = vec![old_app, existing];
    let fetched: Vec<PluginManifest> = vec![];
    let plan = plan_update_dep_closure(&new_app, &installed, &fetched).unwrap();

    assert!(
        plan.is_empty(),
        "an already-satisfied dependency set installs nothing"
    );
}

/// The regression the server-side `fetched.is_empty()` short-circuit caused.
///
/// The commonest breaking update declares NO new dependency and merely RAISES the
/// `min_version` floor on one already installed. `fetched` is therefore empty —
/// and the caller used to return `Ok(vec![])` on that alone, before this planner
/// ever ran, so the under-version dependency was never detected and the update
/// proceeded. This asserts the planner does catch it, which is the guarantee the
/// caller must reach rather than short-circuit past.
#[test]
fn plan_update_dep_closure_catches_a_raised_floor_with_nothing_new_to_fetch() {
    // Installed: target v1 requiring dep >=1.0, and dep at 1.0.0.
    let old_app = make_dep_manifest("app", "1.0.0", &[("dep", Some("1.0.0"))]);
    let dep = make_manifest("dep", "1.0.0", vec![]);
    // New: target v2 raising the floor to 2.0.0 — dep is installed but too old.
    let new_app = make_dep_manifest("app", "2.0.0", &[("dep", Some("2.0.0"))]);

    let err = plan_update_dep_closure(&new_app, &[old_app, dep], &[])
        .expect_err("a raised floor on an installed dep must be refused");
    assert_eq!(err.code(), "version_mismatch");
    assert_eq!(
        err,
        DependencyError::VersionMismatch {
            plugin: "app".to_owned(),
            dependency: "dep".to_owned(),
            required: "2.0.0".to_owned(),
            installed: "1.0.0".to_owned(),
        }
    );
}

/// A version bump that adds NO dependencies plans an empty install (the target is
/// always excluded), so a pure code/version update touches no other plugin.
#[test]
fn plan_update_dep_closure_is_empty_for_a_depless_update() {
    let old_app = make_manifest("app", "1.0.0", vec![]);
    let new_app = make_manifest("app", "2.0.0", vec![]);
    let plan = plan_update_dep_closure(&new_app, &[old_app], &[]).unwrap();
    assert!(plan.is_empty());
}
