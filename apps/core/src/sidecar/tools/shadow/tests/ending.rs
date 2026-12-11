//! How `start` and `stop` end a listener on Shadow's port that Core does not
//! trust and holds no handle of.
//!
//! One that proved the token but not the capture consent gate is asked to
//! stop, once, with the bearer it has just proved it holds. When it is still
//! up after that and Core has no record of its process, `start` and `stop`
//! fail with the text for a person. One that did not prove the token gets no
//! token and no request.

use super::gate::{with_shadow_env, TOKEN, UNGATED};
use super::*;
use crate::sidecar::tools::shadow::process::STOP_GRACE;

/// Runs `start` on a manager with no download center wired. The normal path
/// (binary check, spawn) begins by taking the download center and panics
/// without one. So that panic shows that `start` left the branch of the
/// running Shadow and went on to the normal path, and the test downloads and
/// spawns nothing. A return, or any other panic, is not "went on".
async fn start_goes_on_to_the_normal_path(manager: ShadowManager) -> bool {
    let Err(error) = tokio::spawn(async move { manager.start().await }).await else {
        return false;
    };
    let Ok(payload) = error.try_into_panic() else {
        return false;
    };
    let message = payload
        .downcast_ref::<String>()
        .map(String::as_str)
        .or_else(|| payload.downcast_ref::<&str>().copied())
        .unwrap_or_default();
    message.contains("download center not wired")
}

/// What `check_peer` says about the listener of `fake` right now.
async fn peer_of(fake: &FakeShadow) -> ShadowPeer {
    check_peer(&reqwest::Client::new(), &fake.base(), Some(TOKEN)).await
}

/// The reason `check_peer` gives for a fake that cannot prove the gate.
async fn ungated_reason(fake: &FakeShadow) -> &'static str {
    match peer_of(fake).await {
        ShadowPeer::Ungated(reason) => reason,
        peer => panic!("the fake is not ungated: {peer:?}"),
    }
}

/// The fake was asked to stop exactly once, and that request alone carried the
/// bearer. Nothing reached it on any other path.
fn assert_asked_to_stop_once(fake: &FakeShadow, case: &str) {
    assert_eq!(fake.stops.load(Ordering::SeqCst), 1, "{case}");
    assert_eq!(
        fake.authorizations(),
        vec![format!("Bearer {TOKEN}")],
        "{case}"
    );
    assert_eq!(fake.strays.load(Ordering::SeqCst), 0, "{case}");
}

/// The fake got no stop request, no bearer, and nothing on any other path.
/// The health challenges are all it was sent.
fn assert_got_no_request(fake: &FakeShadow, case: &str) {
    assert_eq!(fake.stops.load(Ordering::SeqCst), 0, "{case}");
    assert!(fake.authorizations().is_empty(), "{case}");
    assert_eq!(fake.strays.load(Ordering::SeqCst), 0, "{case}");
}

/// `message` is the error of `start` and `stop` for a Shadow without the gate
/// that is still up. It is the text a person gets from the API, so every word
/// of it is pinned here.
fn assert_says_to_quit_it(message: &str, port: u16, reason: &str) {
    assert_eq!(
        message,
        format!(
            "the Shadow on 127.0.0.1:{port} {reason}, and Core could not stop it. It may be recording without consent and must be quit. Core does not use it and does not send it the Shadow API token. Quit that Shadow process by hand, then start Shadow again"
        )
    );
    assert!(message.contains(UNGATED_RISK), "{message}");
    assert!(reason.contains("capture consent gate"), "{reason}");
}

#[tokio::test]
async fn start_asks_a_shadow_that_cannot_prove_the_gate_to_stop_once_and_goes_on() {
    // `Missing` is the health answer without the gate fields; the others are
    // wrong values. Each fake exits on `/stop`, as a Shadow does.
    for gate in UNGATED {
        let case = format!("{gate:?}");
        let fake = FakeShadow::spawn_with(FakeHealth::Proves(TOKEN), gate, true).await;
        let port = fake.port;
        with_shadow_env(async {
            let manager = ShadowManager::new().with_port(port);
            let adopted = Arc::clone(&manager.adopted_external);
            let alive = Arc::clone(&manager.external_alive);
            assert!(start_goes_on_to_the_normal_path(manager).await, "{case}");
            assert!(!adopted.load(Ordering::Relaxed), "{case}");
            assert!(!alive.load(Ordering::Relaxed), "{case}");
        })
        .await;
        // Core asked it to exit once, with the bearer it had proved it holds,
        // and sent it nothing else. It is gone.
        assert_asked_to_stop_once(&fake, &case);
        assert_eq!(peer_of(&fake).await, ShadowPeer::Absent, "{case}");
        fake.shut_down().await;
    }
}

#[tokio::test]
async fn start_reports_a_shadow_without_the_gate_that_ignores_the_stop_request() {
    for gate in UNGATED {
        let case = format!("{gate:?}");
        let fake = FakeShadow::spawn_with(FakeHealth::Proves(TOKEN), gate, false).await;
        let port = fake.port;
        let reason = ungated_reason(&fake).await;
        with_shadow_env(async {
            // No download center is wired, so going on to the spawn path
            // would panic. The start fails before that.
            let manager = ShadowManager::new().with_port(port);
            let error = manager.start().await.expect_err("must not adopt");
            assert_says_to_quit_it(&error.to_string(), port, reason);
            assert!(!manager.adopted_external.load(Ordering::Relaxed), "{case}");
            assert!(!manager.external_alive.load(Ordering::Relaxed), "{case}");
        })
        .await;
        // The data dir holds no record of its process, so Core could not end
        // it. It was asked once, and it is still up.
        assert_asked_to_stop_once(&fake, &case);
        let peer = peer_of(&fake).await;
        assert!(matches!(peer, ShadowPeer::Ungated(_)), "{case}: {peer:?}");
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
    // The start asked it once to stop. The health check sent it no request
    // with the bearer.
    assert_asked_to_stop_once(&fake, "Missing");
    fake.shut_down().await;
}

#[tokio::test]
async fn stop_asks_a_shadow_that_cannot_prove_the_gate_to_stop_once() {
    for gate in UNGATED {
        let case = format!("{gate:?}");
        let fake = FakeShadow::spawn_with(FakeHealth::Proves(TOKEN), gate, true).await;
        let port = fake.port;
        with_shadow_env(async {
            let manager = ShadowManager::new().with_port(port);
            if let Err(error) = manager.stop().await {
                panic!("{case}: it exited on the stop request, yet stop failed: {error:#}");
            }
            assert!(!manager.external_alive.load(Ordering::Relaxed), "{case}");
            assert!(!manager.is_running(), "{case}");
        })
        .await;
        assert_asked_to_stop_once(&fake, &case);
        assert_eq!(peer_of(&fake).await, ShadowPeer::Absent, "{case}");
        fake.shut_down().await;
    }
}

#[tokio::test]
async fn stop_reports_a_shadow_without_the_gate_that_ignores_the_stop_request() {
    for gate in UNGATED {
        let case = format!("{gate:?}");
        let fake = FakeShadow::spawn_with(FakeHealth::Proves(TOKEN), gate, false).await;
        let port = fake.port;
        let reason = ungated_reason(&fake).await;
        with_shadow_env(async {
            let manager = ShadowManager::new().with_port(port);
            let error = manager.stop().await.expect_err("it is still up");
            let message = error.to_string();
            // The same text as the start error.
            assert_says_to_quit_it(&message, port, reason);
            if matches!(gate, FakeGate::Missing) {
                assert!(message.contains("no capture consent gate"), "{message}");
            }
            assert!(
                message.contains("Quit that Shadow process by hand"),
                "{message}"
            );
            assert!(!manager.external_alive.load(Ordering::Relaxed), "{case}");
            assert!(!manager.is_running(), "{case}");
        })
        .await;
        assert_asked_to_stop_once(&fake, &case);
        let peer = peer_of(&fake).await;
        assert!(matches!(peer, ShadowPeer::Ungated(_)), "{case}: {peer:?}");
        fake.shut_down().await;
    }
}

#[tokio::test]
async fn a_listener_that_did_not_prove_the_token_gets_no_request_from_start_or_stop() {
    let unverified = [
        ("no proof", FakeHealth::NoProof),
        ("wrong proof", FakeHealth::WrongProof),
    ];
    for (case, health) in unverified {
        // It would exit on `/stop`, so a request would show.
        let fake = FakeShadow::spawn_with(health, FakeGate::Proves, true).await;
        let port = fake.port;
        with_shadow_env(async {
            let manager = ShadowManager::new().with_port(port);
            let error = manager.start().await.expect_err("must not adopt");
            let message = error.to_string();
            assert!(message.contains("will not adopt"), "{case}: {message}");
            if let Err(error) = manager.stop().await {
                panic!("{case}: the stop of an unverified listener failed: {error:#}");
            }
            assert!(!manager.adopted_external.load(Ordering::Relaxed), "{case}");
            assert!(!manager.external_alive.load(Ordering::Relaxed), "{case}");
        })
        .await;
        // The data dir holds no record of its process, so the PID file reaper
        // of `start` and of `stop` ended nothing. It is still up.
        assert_got_no_request(&fake, case);
        let peer = peer_of(&fake).await;
        assert!(
            matches!(peer, ShadowPeer::Unverified(_)),
            "{case}: {peer:?}"
        );
        fake.shut_down().await;
    }
}

/// Outside tests a Shadow without the gate has the whole stop grace to close
/// and seal its open segments before Core goes on to the PID file reaper.
#[test]
fn a_shadow_without_the_gate_gets_the_whole_stop_grace() {
    assert_eq!(ungated_stop_wait(false), STOP_GRACE);
    // The wait of the tests is shorter, never longer.
    assert!(ungated_stop_wait(true) < STOP_GRACE);
}
