//! A running Shadow proves the capture consent gate or is not used. Core sends
//! the API token, and so the request to stop, only to a Shadow that proved the
//! gate. One that did not is ended as a process when Core has a record of it,
//! and reported when Core has none.

use super::*;

pub(super) const TOKEN: &str = "gate-test-token";

/// Every health answer that is not the marker with its proof.
const UNGATED: [FakeGate; 4] = [
    FakeGate::Missing,
    FakeGate::NoProof,
    FakeGate::PeerProofAsGate,
    FakeGate::OtherMarker,
];

/// Run `body` with the Shadow token set and Shadow's data dir pointed at an
/// empty temp dir, so the PID file reaper finds no record of a real Shadow.
/// The dir is named `shadow`, as the real one is, for tests that run beside
/// this one and look at the path.
pub(super) async fn with_shadow_env<F: std::future::Future<Output = ()>>(body: F) {
    let directory = tempfile::tempdir().unwrap();
    let data_dir = directory.path().join("shadow");
    with_env_token(TOKEN, async move {
        let previous = std::env::var_os("SHADOW_DATA_DIR");
        std::env::set_var("SHADOW_DATA_DIR", &data_dir);
        body.await;
        match previous {
            Some(value) => std::env::set_var("SHADOW_DATA_DIR", value),
            None => std::env::remove_var("SHADOW_DATA_DIR"),
        }
    })
    .await;
}

#[tokio::test]
async fn only_a_shadow_that_proves_the_gate_is_a_trusted_peer() {
    let client = reqwest::Client::new();
    let gated = FakeShadow::spawn_with(FakeHealth::Proves(TOKEN), FakeGate::Proves, false).await;
    assert_eq!(
        check_peer(&client, &gated.base(), Some(TOKEN)).await,
        ShadowPeer::Proven
    );
    gated.shut_down().await;
    for gate in UNGATED {
        let fake = FakeShadow::spawn_with(FakeHealth::Proves(TOKEN), gate, false).await;
        let peer = check_peer(&client, &fake.base(), Some(TOKEN)).await;
        assert!(matches!(peer, ShadowPeer::Ungated(_)), "{gate:?}: {peer:?}");
        assert!(!peer.is_trusted(), "{gate:?}");
        // Classifying it never sends the bearer.
        assert!(fake.authorizations().is_empty(), "{gate:?}");
        fake.shut_down().await;
    }
}

#[tokio::test]
async fn start_adopts_a_shadow_that_proves_the_gate() {
    let fake = FakeShadow::spawn_with(FakeHealth::Proves(TOKEN), FakeGate::Proves, true).await;
    let port = fake.port;
    with_shadow_env(async {
        let manager = ShadowManager::new().with_port(port);
        manager.start().await.unwrap();
        assert!(manager.adopted_external.load(Ordering::Relaxed));
        assert!(manager.external_alive.load(Ordering::Relaxed));
    })
    .await;
    // Adopted as it is: never asked to stop, never sent the bearer.
    assert_eq!(fake.stops.load(Ordering::SeqCst), 0);
    assert!(fake.authorizations().is_empty());
    fake.shut_down().await;
}

#[tokio::test]
async fn start_sends_no_request_to_a_shadow_that_cannot_prove_the_gate() {
    // `Missing` is the health answer without the gate fields; the others are
    // wrong values. Each fake would exit on `/stop`, so a request would show.
    for gate in UNGATED {
        let fake = FakeShadow::spawn_with(FakeHealth::Proves(TOKEN), gate, true).await;
        let port = fake.port;
        with_shadow_env(async {
            // No download center is wired, so going on to the spawn path
            // would panic. The start fails before that.
            let manager = ShadowManager::new().with_port(port);
            let error = manager.start().await.expect_err("must not adopt");
            let message = error.to_string();
            assert!(message.contains("Core could not stop it"), "{gate:?}");
            assert!(!manager.adopted_external.load(Ordering::Relaxed));
            assert!(!manager.external_alive.load(Ordering::Relaxed));
        })
        .await;
        // The data dir holds no record of its process, so Core could not end
        // it. It got no stop request and no bearer, and it is still up.
        assert_eq!(fake.stops.load(Ordering::SeqCst), 0, "{gate:?}");
        assert!(fake.authorizations().is_empty(), "{gate:?}");
        let peer = check_peer(&reqwest::Client::new(), &fake.base(), Some(TOKEN)).await;
        assert!(matches!(peer, ShadowPeer::Ungated(_)), "{gate:?}: {peer:?}");
        fake.shut_down().await;
    }
}

#[tokio::test]
async fn a_shadow_without_the_gate_that_core_cannot_end_is_never_used() {
    let fake = FakeShadow::spawn_with(FakeHealth::Proves(TOKEN), FakeGate::Missing, false).await;
    let port = fake.port;
    with_shadow_env(async {
        let manager = ShadowManager::new().with_port(port);
        let error = manager.start().await.expect_err("must not adopt");
        let message = error.to_string();
        assert!(message.contains("no capture consent gate"), "{message}");
        assert!(message.contains("Core could not stop it"), "{message}");
        // The start error is the text a person gets, so it says what the
        // state means and what to do.
        assert!(message.contains(UNGATED_RISK), "{message}");
        assert!(
            message.contains("does not send it the Shadow API token"),
            "{message}"
        );
        assert!(
            message.contains("Quit that Shadow process by hand"),
            "{message}"
        );
        assert!(!manager.adopted_external.load(Ordering::Relaxed));
        assert!(!manager.external_alive.load(Ordering::Relaxed));
        assert!(!manager.is_running());
        match manager.health_check().await {
            HealthStatus::Unhealthy(reason) => {
                assert!(reason.contains("no capture consent gate"), "{reason}");
            }
            _ => panic!("an ungated Shadow must be reported unhealthy"),
        }
    })
    .await;
    // Neither the start nor the health check sent it a request with the bearer.
    assert_eq!(fake.stops.load(Ordering::SeqCst), 0);
    assert!(fake.authorizations().is_empty());
    fake.shut_down().await;
}

#[tokio::test]
async fn stop_sends_no_request_to_a_shadow_without_the_gate_and_says_to_quit_it() {
    // It would exit on `/stop`, so a request would show.
    let fake = FakeShadow::spawn_with(FakeHealth::Proves(TOKEN), FakeGate::Missing, true).await;
    let port = fake.port;
    with_shadow_env(async {
        let manager = ShadowManager::new().with_port(port);
        let error = manager.stop().await.expect_err("it is still up");
        let message = error.to_string();
        // The same text as the start error.
        assert!(message.contains("no capture consent gate"), "{message}");
        assert!(message.contains(UNGATED_RISK), "{message}");
        assert!(
            message.contains("Quit that Shadow process by hand"),
            "{message}"
        );
        assert!(!manager.external_alive.load(Ordering::Relaxed));
        assert!(!manager.is_running());
    })
    .await;
    assert_eq!(fake.stops.load(Ordering::SeqCst), 0);
    assert!(fake.authorizations().is_empty());
    fake.shut_down().await;
}

#[tokio::test]
async fn the_health_reason_of_a_shadow_without_the_gate_says_to_quit_it() {
    for gate in UNGATED {
        let fake = FakeShadow::spawn_with(FakeHealth::Proves(TOKEN), gate, false).await;
        let port = fake.port;
        with_shadow_env(async {
            let manager = ShadowManager::new().with_port(port);
            match manager.health_check().await {
                HealthStatus::Unhealthy(reason) => {
                    assert!(
                        reason.contains("may be recording without consent"),
                        "{gate:?}: {reason}"
                    );
                    assert!(reason.contains("must be quit"), "{gate:?}: {reason}");
                    assert!(reason.contains(UNGATED_RISK), "{gate:?}: {reason}");
                    assert!(
                        reason.contains(&format!("127.0.0.1:{port}")),
                        "{gate:?}: {reason}"
                    );
                }
                other => panic!("{gate:?}: a Shadow without the gate is unhealthy, got {other:?}"),
            }
        })
        .await;
        // The health check asked it for the two proofs and sent it nothing.
        assert_eq!(fake.stops.load(Ordering::SeqCst), 0, "{gate:?}");
        assert!(fake.authorizations().is_empty(), "{gate:?}");
        fake.shut_down().await;
    }
    // A listener that did not prove the token is not known to be a Shadow, so
    // its reason makes no statement about recording.
    let fake = FakeShadow::spawn(FakeHealth::NoProof).await;
    let port = fake.port;
    with_shadow_env(async {
        match ShadowManager::new().with_port(port).health_check().await {
            HealthStatus::Unhealthy(reason) => {
                assert!(!reason.contains("recording"), "{reason}");
            }
            other => panic!("an unverified listener is unhealthy, got {other:?}"),
        }
    })
    .await;
    fake.shut_down().await;
}

/// The stop request of a Shadow that Core spawned (the Windows way to end it)
/// carries the bearer. That a child of Core was started for the port does not
/// show who listens on it, so the request goes only to a listener that proved
/// the token and the gate. The function is the same on every platform, so
/// this test runs on every platform.
#[tokio::test]
async fn the_stop_request_of_a_spawned_shadow_goes_only_to_a_peer_that_proved_the_gate() {
    use crate::sidecar::tools::shadow::process::request_http_stop;

    // No proof of the token, and a proof made with another token.
    for health in [FakeHealth::NoProof, FakeHealth::WrongProof] {
        let fake = FakeShadow::spawn(health).await;
        let port = fake.port;
        with_shadow_env(async {
            assert!(!request_http_stop(port).await);
        })
        .await;
        assert_eq!(fake.stops.load(Ordering::SeqCst), 0);
        assert!(fake.authorizations().is_empty());
        fake.shut_down().await;
    }
    // The token is proved, the gate is not.
    for gate in UNGATED {
        let fake = FakeShadow::spawn_with(FakeHealth::Proves(TOKEN), gate, false).await;
        let port = fake.port;
        with_shadow_env(async {
            assert!(!request_http_stop(port).await, "{gate:?}");
        })
        .await;
        assert_eq!(fake.stops.load(Ordering::SeqCst), 0, "{gate:?}");
        assert!(fake.authorizations().is_empty(), "{gate:?}");
        fake.shut_down().await;
    }
    // Both are proved: asked once to stop, with the bearer.
    let fake = FakeShadow::spawn_with(FakeHealth::Proves(TOKEN), FakeGate::Proves, false).await;
    let port = fake.port;
    with_shadow_env(async {
        assert!(request_http_stop(port).await);
    })
    .await;
    assert_eq!(fake.stops.load(Ordering::SeqCst), 1);
    assert_eq!(fake.authorizations(), vec![format!("Bearer {TOKEN}")]);
    fake.shut_down().await;
}
