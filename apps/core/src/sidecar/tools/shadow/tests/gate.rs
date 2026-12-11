//! A running Shadow proves the capture consent gate or is not used: it is not
//! adopted, it is not healthy, and the Shadow that Core spawned itself is not
//! asked to stop over HTTP. How `start` and `stop` end a Shadow that Core
//! holds no handle of is in `ending.rs`.

use super::*;

pub(super) const TOKEN: &str = "gate-test-token";

/// Every health answer that is not the marker with its proof.
pub(super) const UNGATED: [FakeGate; 4] = [
    FakeGate::Missing,
    FakeGate::NoProof,
    FakeGate::PeerProofAsGate,
    FakeGate::OtherMarker,
];

/// Run `body` with `token` as the Shadow token and Shadow's data dir pointed
/// at an empty temp dir, so the PID file reaper finds no record of a real
/// Shadow on the machine that runs the tests. The dir is named `shadow`, as
/// the real one is, for tests that run beside this one and look at the path.
pub(super) async fn with_token_and_empty_data_dir<F: std::future::Future<Output = ()>>(
    token: &str,
    body: F,
) {
    let directory = tempfile::tempdir().unwrap();
    let data_dir = directory.path().join("shadow");
    with_env_token(token, async move {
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

/// [`with_token_and_empty_data_dir`] with the token of the gate tests.
pub(super) async fn with_shadow_env<F: std::future::Future<Output = ()>>(body: F) {
    with_token_and_empty_data_dir(TOKEN, body).await;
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
