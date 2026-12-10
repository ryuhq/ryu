use super::*;

/// The two protection tiers must not overlap.
///
/// `disable_app` checks mandatory FIRST, so an id in both sets can never yield
/// `DisableError::LoadBearing`. That would silently kill the whole softer tier:
/// the 409 response, its `code: "load_bearing"`, and the desktop's "disable
/// anyway?" prompt would all still be there, all unreachable. An overlap does
/// not break anything visibly — it just quietly deletes a feature — which is
/// exactly the kind of thing that needs a test rather than a comment.
#[test]
fn mandatory_and_load_bearing_are_disjoint() {
    for id in MANDATORY_PLUGINS {
        assert!(
            !is_load_bearing(id),
            "{id} is in BOTH tiers; the mandatory check runs first, so its \
                 load-bearing membership (and the force-override prompt built on it) \
                 is dead. Pick one."
        );
    }
}

/// Mandatory is the strictly stronger tier, so it must imply the weaker
/// protection. Without this, `is_uninstall_protected` could be narrowed and a
/// mandatory plugin would become uninstallable through the uninstall path even
/// though the disable path refuses it.
#[test]
fn mandatory_plugins_are_uninstall_protected() {
    for id in MANDATORY_PLUGINS {
        assert!(
            is_uninstall_protected(id),
            "{id} is mandatory but not uninstall-protected"
        );
    }
}

/// If this fails, the dependency system is unexercised against real code.
#[test]
fn meetings_declares_a_real_requires_edge_on_spaces() {
    let manifests = crate::plugin_manifest::PluginManifestLoader::load_builtins();

    let spaces = manifests
        .iter()
        .find(|m| m.id == SPACES_PLUGIN_ID)
        .expect("the Spaces fixture must be registered in BUILTIN_MANIFESTS");
    let meetings = manifests
        .iter()
        .find(|m| m.id == MEETINGS_PLUGIN_ID)
        .expect("the Meetings fixture must be registered in BUILTIN_MANIFESTS");

    let requires = meetings
        .requires
        .as_ref()
        .expect("Meetings must declare `requires`");
    let dep = requires
        .apps
        .iter()
        .find(|d| d.id == SPACES_PLUGIN_ID)
        .expect("Meetings must require Spaces");
    assert_eq!(dep.min_version.as_deref(), Some("0.1.14"));

    // The declared minimum is actually satisfiable by the Spaces we ship —
    // a `requires` that no shipped version can satisfy would fail-closed the
    // pre-installed seed forever.
    assert_eq!(spaces.version, "1.0.0");

    // It declares the grant its `spaces.fileNotes` kernel-capability call
    // requires (`spaces:docs`), the same grant the Whiteboard declares.
    assert!(meetings
        .permission_grants
        .contains(&"spaces:docs".to_owned()));
}

/// THE proof the dependency model works end-to-end against real code: Approvals
/// cannot be disabled out from under an enabled Healing, and the refusal NAMES
/// the blocker so a UI can say "Disable Healing first" (or offer a cascade)
/// without parsing a string.
///
/// This used to be written against Spaces←Meetings, which was the obvious pick
/// while Spaces was the most-depended-on app. Spaces is now
/// [`MANDATORY_PLUGINS`], so a disable of it is refused BEFORE the dependency
/// walk ever runs and the test could no longer reach the code it was testing.
/// Healing→Approvals is the same shape and equally real: a declared
/// `requires.apps` edge between two shipped, non-mandatory apps.
#[tokio::test]
async fn disabling_approvals_is_refused_while_healing_is_enabled() {
    use crate::plugins::graph::DependencyError;
    use crate::plugins::lifecycle::{disable_app, DisableError};
    use crate::plugins::PluginStore;

    let manifests = crate::plugin_manifest::PluginManifestLoader::load_builtins();
    let store = PluginStore::open_in_memory().unwrap();

    // Both enabled, as a fresh install's seed leaves them.
    for id in [APPROVALS_PLUGIN_ID, HEALING_PLUGIN_ID] {
        store.insert(id, "1.0.0").await.unwrap();
        store.set_enabled(id, &[]).await.unwrap();
    }

    // 1. REFUSED — and the error names the dependent.
    let err = disable_app(&store, APPROVALS_PLUGIN_ID, &manifests, false, false)
        .await
        .expect_err("disabling Approvals under an enabled Healing must be refused");
    match err {
        DisableError::Dependency(DependencyError::BlockedByDependents { plugin, dependents }) => {
            assert_eq!(plugin, APPROVALS_PLUGIN_ID);
            assert!(
                dependents.contains(&HEALING_PLUGIN_ID.to_owned()),
                "the refusal must name Healing, got {dependents:?}"
            );
        }
        other => panic!("expected BlockedByDependents, got {other:?}"),
    }

    // A refused disable changes NOTHING (it is not a partial disable).
    assert!(
        store
            .get(APPROVALS_PLUGIN_ID)
            .await
            .unwrap()
            .unwrap()
            .enabled
    );
    assert!(store.get(HEALING_PLUGIN_ID).await.unwrap().unwrap().enabled);

    // 2. Disable the dependent first, and Approvals disables cleanly.
    disable_app(&store, HEALING_PLUGIN_ID, &manifests, false, false)
        .await
        .expect("Healing has no dependents, so it disables freely");
    disable_app(&store, APPROVALS_PLUGIN_ID, &manifests, false, false)
        .await
        .expect("with Healing off, nothing blocks Approvals");

    assert!(
        !store
            .get(APPROVALS_PLUGIN_ID)
            .await
            .unwrap()
            .unwrap()
            .enabled
    );
    assert!(!store.get(HEALING_PLUGIN_ID).await.unwrap().unwrap().enabled);
}

/// The opt-in escape hatch: one cascade disables the dependent *and* the
/// dependency, dependents-first, so nothing is ever left enabled against a
/// disabled dependency. Re-pointed off Spaces for the reason above.
#[tokio::test]
async fn cascading_disable_of_approvals_takes_healing_with_it() {
    use crate::plugins::lifecycle::disable_app;
    use crate::plugins::PluginStore;

    let manifests = crate::plugin_manifest::PluginManifestLoader::load_builtins();
    let store = PluginStore::open_in_memory().unwrap();
    for id in [APPROVALS_PLUGIN_ID, HEALING_PLUGIN_ID] {
        store.insert(id, "1.0.0").await.unwrap();
        store.set_enabled(id, &[]).await.unwrap();
    }

    let outcome = disable_app(&store, APPROVALS_PLUGIN_ID, &manifests, true, false)
        .await
        .expect("an explicit cascade is allowed");

    let order: Vec<&str> = outcome.disabled.iter().map(|r| r.id.as_str()).collect();
    assert_eq!(
        order,
        vec![HEALING_PLUGIN_ID, APPROVALS_PLUGIN_ID],
        "the dependent must be disabled BEFORE its dependency"
    );
    assert!(
        !store
            .get(APPROVALS_PLUGIN_ID)
            .await
            .unwrap()
            .unwrap()
            .enabled
    );
    assert!(!store.get(HEALING_PLUGIN_ID).await.unwrap().unwrap().enabled);
}

/// The real pre-installed set must be fully satisfiable — every pre-installed plugin's
/// `requires` is met from within the set, so nothing is fail-closed skipped, and
/// Spaces (a shared dependency that stays pre-installed) is seeded.
#[test]
fn real_preinstalled_set_is_fully_satisfiable() {
    let manifests = crate::plugin_manifest::PluginManifestLoader::load_builtins();
    let specs = crate::plugins::seed::preinstalled_specs();
    let (ordered, skipped) = crate::plugins::seed::seed_order(&specs, &manifests);

    assert!(
        skipped.is_empty(),
        "no pre-installed plugin may be unsatisfiable: {skipped:?}"
    );
    assert!(
        ordered.iter().any(|id| id == SPACES_PLUGIN_ID),
        "Spaces stays pre-installed and must be seeded, got {ordered:?}"
    );
}

/// Spaces stays pre-installed; Meetings is now OPT-IN (not pre-installed). A fresh seed
/// enables Spaces but must NOT **enable** Meetings — enabling it is a Store
/// action.
///
/// Meetings remains absent until the user explicitly installs it. Its compiled-in
/// companion bundle is attached by the install path, and nothing spawns from an
/// absent or disabled record.
#[tokio::test]
async fn the_real_seed_enables_spaces_but_leaves_meetings_optin() {
    use crate::plugins::PluginStore;

    let manifests = crate::plugin_manifest::PluginManifestLoader::load_builtins();
    let store = PluginStore::open_in_memory().unwrap();

    crate::plugins::seed::seed_preinstalled(&store, &manifests).await;

    let spaces = store
        .get(SPACES_PLUGIN_ID)
        .await
        .unwrap()
        .expect("the seed must install Spaces");
    assert!(spaces.enabled, "Spaces must be seeded ENABLED");

    // Meetings is opt-in, so the seed writes no record at all. Seeding Spaces must
    // not drag its dependent on with it.
    assert!(
        store
            .get(MEETINGS_PLUGIN_ID)
            .await
            .unwrap()
            .is_none_or(|record| !record.enabled),
        "Meetings is opt-in (not pre-installed) — the seed must not ENABLE it"
    );
}

// ── Whiteboard + Canvas: the other two real Spaces dependents ─────────────

/// The Whiteboard and Canvas companions own Space documents (`spaces:docs`, the
/// grant `plugins::seed` persists for them so their sandboxed frames can call
/// `spaces.*` on the plugin bridge). That is the SAME real coupling Meetings has,
/// so they declare the same edge — otherwise a user could disable Spaces and leave
/// both enabled on top of a dead dependency, which is precisely the half-enabled
/// state `plugins::graph` exists to prevent, reachable from the Store's Switch.
#[test]
fn whiteboard_and_canvas_declare_their_real_spaces_dependency() {
    use crate::plugin_manifest::{CANVAS_PLUGIN_ID, WHITEBOARD_PLUGIN_ID};

    let manifests = crate::plugin_manifest::PluginManifestLoader::load_builtins();
    for id in [WHITEBOARD_PLUGIN_ID, CANVAS_PLUGIN_ID] {
        let m = manifests
            .iter()
            .find(|m| m.id == id)
            .unwrap_or_else(|| panic!("'{id}' must be a built-in"));

        // It really does own Space documents...
        assert!(
            m.permission_grants.contains(&"spaces:docs".to_owned()),
            "'{id}' must declare the spaces:docs grant it uses"
        );
        // ...so it must declare the dependency that protects it.
        assert!(
            m.dependencies().iter().any(|d| d.id == SPACES_PLUGIN_ID),
            "'{id}' holds spaces:docs, so it must require Spaces"
        );
    }
}

/// Spaces is MANDATORY, and no combination of flags gets past it.
///
/// This test used to assert the opposite — that disabling Spaces was refused
/// with a *dependents* list and that an explicit cascade was then allowed
/// through. That was the correct contract while Spaces was merely
/// widely-depended-on. It is now required for Core, so the interesting question
/// changed from "does the graph name the blockers?" (covered by
/// `disabling_approvals_is_refused_while_healing_is_enabled`) to "can ANY caller
/// get through?".
///
/// All four (cascade × force) combinations are checked, because each is a
/// distinct code path — the root guard, the resolved-order guard, and the two
/// `force` branches — and a bypass in any one of them is a bypass.
#[tokio::test]
async fn disabling_spaces_is_refused_however_it_is_asked() {
    use crate::plugin_manifest::{CANVAS_PLUGIN_ID, WHITEBOARD_PLUGIN_ID};
    use crate::plugins::lifecycle::{disable_app, DisableError};
    use crate::plugins::PluginStore;

    let manifests = crate::plugin_manifest::PluginManifestLoader::load_builtins();
    let store = PluginStore::open_in_memory().unwrap();

    let dependents = [MEETINGS_PLUGIN_ID, WHITEBOARD_PLUGIN_ID, CANVAS_PLUGIN_ID];
    for id in std::iter::once(SPACES_PLUGIN_ID).chain(dependents) {
        store.insert(id, "1.0.0").await.unwrap();
        store.set_enabled(id, &[]).await.unwrap();
    }

    for (cascade, force) in [(false, false), (true, false), (false, true), (true, true)] {
        let err = disable_app(&store, SPACES_PLUGIN_ID, &manifests, cascade, force)
            .await
            .expect_err("Spaces is mandatory and must never disable");
        assert!(
            matches!(err, DisableError::Mandatory { ref id } if id == SPACES_PLUGIN_ID),
            "cascade={cascade} force={force}: expected Mandatory, got {err:?}"
        );
    }

    // Nothing was disabled by any of them — a refusal is never a partial disable,
    // and in particular a cascade must not take the DEPENDENTS down on its way to
    // discovering that the target itself is untouchable.
    for id in std::iter::once(SPACES_PLUGIN_ID).chain(dependents) {
        assert!(store.get(id).await.unwrap().unwrap().enabled, "'{id}'");
    }
}

/// A cascade must not reach a mandatory plugin as collateral either. Disabling
/// Meetings is fine; disabling Meetings *with a cascade that would sweep in its
/// Spaces dependency* is not — and the refusal must leave Meetings enabled too.
///
/// This is the guard that makes the unforceable tier actually hold: without the
/// order-wide check, `force` on some unrelated app would be a back door to
/// switching off the data plane.
#[tokio::test]
async fn a_cascade_cannot_reach_a_mandatory_plugin() {
    use crate::plugins::lifecycle::{disable_app, DisableError};
    use crate::plugins::PluginStore;

    let manifests = crate::plugin_manifest::PluginManifestLoader::load_builtins();
    let store = PluginStore::open_in_memory().unwrap();
    for id in [SPACES_PLUGIN_ID, MEETINGS_PLUGIN_ID] {
        store.insert(id, "1.0.0").await.unwrap();
        store.set_enabled(id, &[]).await.unwrap();
    }

    // Meetings alone disables fine — it is the DEPENDENT, and nothing depends on
    // it, so no mandatory plugin is in its resolved order.
    disable_app(&store, MEETINGS_PLUGIN_ID, &manifests, true, false)
        .await
        .expect("Meetings itself is not mandatory");
    store.set_enabled(MEETINGS_PLUGIN_ID, &[]).await.unwrap();

    // Going the other way — cascading FROM Spaces — is refused, with Meetings
    // left untouched.
    let err = disable_app(&store, SPACES_PLUGIN_ID, &manifests, true, true)
        .await
        .expect_err("a cascade from a mandatory root is still refused");
    assert!(matches!(err, DisableError::Mandatory { .. }), "{err:?}");
    assert!(
        store
            .get(MEETINGS_PLUGIN_ID)
            .await
            .unwrap()
            .unwrap()
            .enabled,
        "the refused cascade must not have disabled the dependent"
    );
}

/// THE silent-brick guard for the new edges.
///
/// `seed::seed_order` is fail-CLOSED: a pre-installed plugin whose `requires` cannot
/// be satisfied *from within the pre-installed set* is SKIPPED, not enabled. So the
/// moment Whiteboard/Canvas declare `requires: Spaces`, their appearing on a fresh
/// install depends on Spaces staying pre-installed. If that ever changes, both
/// companions go dark for 100% of users with nothing but a log line. This drives
/// the REAL seed over the REAL manifests and asserts the end state a user gets.
#[tokio::test]
async fn the_real_seed_enables_spaces_and_leaves_its_space_owning_apps_optin() {
    use crate::plugin_manifest::{CANVAS_PLUGIN_ID, WHITEBOARD_PLUGIN_ID};
    use crate::plugins::PluginStore;

    let manifests = crate::plugin_manifest::PluginManifestLoader::load_builtins();

    // Nothing may be skipped, and Spaces (still pre-installed) must be seeded.
    let specs = crate::plugins::seed::preinstalled_specs();
    let (ordered, skipped) = crate::plugins::seed::seed_order(&specs, &manifests);
    assert!(
        skipped.is_empty(),
        "no pre-installed plugin may be unsatisfiable: {skipped:?}"
    );
    assert!(
        ordered.iter().any(|id| id == SPACES_PLUGIN_ID),
        "Spaces must be seeded, got {ordered:?}"
    );

    // Spaces is enabled; its formerly pre-installed dependents (meetings/whiteboard/
    // canvas) are now opt-in, so the seed must not create records for them. Their
    // bundle comes from `lifecycle::install_app` when the user installs them.
    let store = PluginStore::open_in_memory().unwrap();
    crate::plugins::seed::seed_preinstalled(&store, &manifests).await;
    assert!(
        store
            .get(SPACES_PLUGIN_ID)
            .await
            .unwrap()
            .expect("the seed must install Spaces")
            .enabled,
        "Spaces must be seeded ENABLED"
    );
    for id in [MEETINGS_PLUGIN_ID, WHITEBOARD_PLUGIN_ID, CANVAS_PLUGIN_ID] {
        assert!(
            store.get(id).await.unwrap().is_none(),
            "'{id}' is opt-in — the seed must write no record for it, let alone \
                 an enabled one"
        );
    }
}
