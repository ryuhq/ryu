//! The Shadow child Core spawns is trusted only after it proved the token and
//! the capture consent gate over HTTP. Being Core's own child, owning the
//! listener, and the gate marker in the binary file earn no trust.
//!
//! The child in these tests is this test binary, started again to serve the
//! fake Shadow on a port (see [`served_as_the_child`]). So a live process that
//! the test spawned owns the listener, as it does when Core spawns Shadow.

use std::time::{Duration, Instant};

use super::gate::{with_shadow_env, TOKEN};
use super::*;
use crate::sidecar::download_manager::VersionStore;
use crate::sidecar::tools::shadow::process::STOP_GRACE;

/// Set for the child only: `<port>:<mode>`, the port it serves and how it
/// answers `/health`.
const CHILD_ENV: &str = "RYU_TEST_SHADOW_CHILD";

/// The child reports the gate marker and answers no challenge.
const MODE_NO_ANSWER: &str = "no-answer";

/// The child proves the token, but not the gate.
const MODE_UNGATED: &str = "ungated";

/// The child proves the token, but not the gate, and ignores `/stop`.
const MODE_UNGATED_IGNORES_STOP: &str = "ungated-ignores-stop";

/// The child proves the token and the gate.
const MODE_GATED: &str = "gated";

/// How long the child may take to start and answer `/health`.
const CHILD_READY_WAIT: Duration = Duration::from_secs(60);

/// The child ends on its own after this long, should nobody stop it.
const CHILD_LIFETIME: Duration = Duration::from_secs(180);

/// A Shadow child in its process slot, as `start` holds it.
type Slot = Arc<Mutex<Option<ShadowProcess>>>;

/// In the child process: serve the fake Shadow that [`CHILD_ENV`] names until
/// it is asked to stop (one mode ignores that) or ended, then return true. In
/// the test process: return false.
async fn served_as_the_child() -> bool {
    let Ok(spec) = std::env::var(CHILD_ENV) else {
        return false;
    };
    let (port, mode) = spec.split_once(':').expect("<port>:<mode>");
    let (health, gate, exits_on_stop) = match mode {
        MODE_NO_ANSWER => (FakeHealth::NoProof, FakeGate::NoProof, true),
        MODE_UNGATED => (FakeHealth::Proves(TOKEN), FakeGate::Missing, true),
        MODE_UNGATED_IGNORES_STOP => (FakeHealth::Proves(TOKEN), FakeGate::Missing, false),
        MODE_GATED => (FakeHealth::Proves(TOKEN), FakeGate::Proves, true),
        other => panic!("unknown child mode {other}"),
    };
    FakeShadow::spawn_on(port.parse().expect("a port"), health, gate, exits_on_stop)
        .await
        .serve_until_stopped(CHILD_LIFETIME)
        .await;
    true
}

/// Start this test binary again as the Shadow child of the test named `test`,
/// answering as `mode` says, and put it into a process slot the way `start`
/// does. Returns once the child answers `/health`.
async fn spawn_child(test: &str, mode: &str) -> (u16, Slot) {
    let (port, slot, _pid) = spawn_child_with_pid(test, mode).await;
    (port, slot)
}

/// [`spawn_child`], with the process id of the child as well.
async fn spawn_child_with_pid(test: &str, mode: &str) -> (u16, Slot, u32) {
    // A free port: bind one, read its number, release it for the child.
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let binary = std::env::current_exe().unwrap();
    // Test names carry the module path without the crate name.
    let module = module_path!().split_once("::").map_or("", |(_, path)| path);
    let child = tokio::process::Command::new(&binary)
        .args(["--exact", &format!("{module}::{test}"), "--nocapture"])
        .env(CHILD_ENV, format!("{port}:{mode}"))
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        // Should the test fail before it stops the child.
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    let pid = child.id().expect("a child that was just spawned has an id");
    let mut shadow = ShadowProcess::new(binary, port);
    shadow.adopt_for_test(child);
    let slot = Arc::new(Mutex::new(Some(shadow)));
    let client = reqwest::Client::new();
    let health = format!("{}/health", local_base_url(port));
    let deadline = Instant::now() + CHILD_READY_WAIT;
    loop {
        let answered = client
            .get(&health)
            .send()
            .await
            .is_ok_and(|response| response.status().is_success());
        if answered {
            break;
        }
        let alive = slot
            .lock()
            .unwrap()
            .as_mut()
            .is_some_and(ShadowProcess::is_running);
        assert!(alive, "the child exited before it answered /health");
        assert!(
            Instant::now() < deadline,
            "the child did not answer /health"
        );
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    (port, slot, pid)
}

/// Stop the child the way `start` stops one that failed the wait.
async fn stop_child(slot: &Slot) {
    let child = slot.lock().unwrap().take();
    if let Some(mut child) = child {
        child.stop().await.unwrap();
    }
}

/// [`stop_child`] for a child that did not prove the token and the gate. It
/// gets no stop request, because that request carries the token. On Windows
/// the request is the only gentle way to end a child, so nothing would end
/// this one during the stop wait and Core ends it through its handle at once.
async fn stop_unproven_child(slot: &Slot) {
    let started = Instant::now();
    stop_child(slot).await;
    let elapsed = started.elapsed();
    assert!(elapsed < STOP_GRACE, "the stop waited {elapsed:?}");
}

/// Run `body` with the Shadow token and data dir of the gate tests, and with
/// this thread's version store in a temp dir that records a Shadow install.
async fn with_install_record<F: std::future::Future<Output = ()>>(body: F) {
    let state = tempfile::tempdir().unwrap();
    let _pin = crate::sidecar::active_engine::test_state::pin(state.path());
    VersionStore::record_persisted("shadow", "1.2.3", "checksum").unwrap();
    assert!(install_recorded());
    with_shadow_env(body).await;
}

fn install_recorded() -> bool {
    VersionStore::load().installed_version("shadow").is_some()
}

/// Trust has one rule. The match below has no wildcard arm on purpose: a new
/// peer class does not compile here until this test says whether that class
/// proved the gate.
#[test]
fn only_a_peer_that_proved_the_gate_is_trusted() {
    for peer in [
        ShadowPeer::Proven,
        ShadowPeer::Ungated("reason"),
        ShadowPeer::Unverified("reason"),
        ShadowPeer::Absent,
    ] {
        let proved_the_gate = match peer {
            ShadowPeer::Proven => true,
            ShadowPeer::Ungated(_) | ShadowPeer::Unverified(_) | ShadowPeer::Absent => false,
        };
        assert_eq!(peer.is_trusted(), proved_the_gate, "{peer:?}");
    }
}

#[tokio::test]
async fn a_spawned_child_that_answers_no_challenge_is_not_trusted() {
    if served_as_the_child().await {
        return;
    }
    with_install_record(async {
        let (port, slot) = spawn_child(
            "a_spawned_child_that_answers_no_challenge_is_not_trusted",
            MODE_NO_ANSWER,
        )
        .await;
        let client = reqwest::Client::new();
        // Core's own live child owns the listener, and that earns it nothing.
        let peer = check_peer(&client, &local_base_url(port), Some(TOKEN)).await;
        assert!(matches!(peer, ShadowPeer::Unverified(_)), "{peer:?}");
        assert!(!peer.is_trusted());
        let error = wait_for_verified_child(&client, port, &slot)
            .await
            .expect_err("a child that gives no proof must fail the start wait");
        let message = error.to_string();
        assert!(
            message.contains("did not answer the peer challenge"),
            "{message}"
        );
        assert!(
            message.contains("will not send it the API token"),
            "{message}"
        );
        // The install record is dropped, so the next start downloads Shadow.
        assert!(!install_recorded());
        stop_unproven_child(&slot).await;
    })
    .await;
}

#[tokio::test]
async fn a_spawned_child_that_cannot_prove_the_gate_is_not_trusted() {
    if served_as_the_child().await {
        return;
    }
    with_install_record(async {
        let (port, slot) = spawn_child(
            "a_spawned_child_that_cannot_prove_the_gate_is_not_trusted",
            MODE_UNGATED,
        )
        .await;
        let client = reqwest::Client::new();
        let peer = check_peer(&client, &local_base_url(port), Some(TOKEN)).await;
        assert!(matches!(peer, ShadowPeer::Ungated(_)), "{peer:?}");
        assert!(!peer.is_trusted());
        let error = wait_for_verified_child(&client, port, &slot)
            .await
            .expect_err("a child that cannot prove the gate must fail the start wait");
        let message = error.to_string();
        assert!(message.contains("no capture consent gate"), "{message}");
        assert!(message.contains("Core will not use it"), "{message}");
        assert!(!install_recorded());
        stop_unproven_child(&slot).await;
    })
    .await;
}

#[tokio::test]
async fn a_spawned_child_that_proves_the_gate_passes_the_start_wait() {
    if served_as_the_child().await {
        return;
    }
    with_install_record(async {
        let (port, slot) = spawn_child(
            "a_spawned_child_that_proves_the_gate_passes_the_start_wait",
            MODE_GATED,
        )
        .await;
        let client = reqwest::Client::new();
        assert_eq!(
            check_peer(&client, &local_base_url(port), Some(TOKEN)).await,
            ShadowPeer::Proven
        );
        wait_for_verified_child(&client, port, &slot)
            .await
            .expect("a child that proved the token and the gate passes the start wait");
        // Its install record stays.
        assert!(install_recorded());
        stop_child(&slot).await;
    })
    .await;
}

/// A Shadow without the gate that ignores the stop request is ended as a
/// process. The record an earlier Core leaves behind is the PID file in
/// Shadow's data dir, and the reaper signals that process only while it still
/// runs the binary the caller names. Here that binary is this test binary,
/// which the child runs.
#[tokio::test]
async fn a_shadow_without_the_gate_that_an_earlier_core_recorded_is_ended_as_a_process() {
    if served_as_the_child().await {
        return;
    }
    with_shadow_env(async {
        let (port, slot, pid) = spawn_child_with_pid(
            "a_shadow_without_the_gate_that_an_earlier_core_recorded_is_ended_as_a_process",
            MODE_UNGATED_IGNORES_STOP,
        )
        .await;
        let client = reqwest::Client::new();
        let peer = check_peer(&client, &local_base_url(port), Some(TOKEN)).await;
        assert!(matches!(peer, ShadowPeer::Ungated(_)), "{peer:?}");
        // What a Core leaves behind when it ends without stopping its Shadow.
        let record = data_dir().join("shadow.pid");
        std::fs::create_dir_all(data_dir()).unwrap();
        std::fs::write(&record, pid.to_string()).unwrap();
        let binary = std::env::current_exe().unwrap();
        // The stop request comes first and changes nothing here. The reaper
        // is the second step.
        assert!(
            stop_ungated(&client, port, &binary).await,
            "the Shadow without the gate still holds the port"
        );
        assert!(!record.exists());
        assert_eq!(
            check_peer(&client, &local_base_url(port), Some(TOKEN)).await,
            ShadowPeer::Absent
        );
        // The child has ended. This collects it.
        stop_child(&slot).await;
    })
    .await;
}

/// `stop` sends a listener that did not prove the token nothing and runs the
/// PID file reaper, as `start` does. Without a record of its process the
/// child stays up, and it would have exited on `/stop`, so no such request
/// reached it. With the record an earlier Core leaves behind it is ended as a
/// process.
#[tokio::test]
async fn stop_ends_an_unverified_listener_only_through_the_record_of_an_earlier_core() {
    if served_as_the_child().await {
        return;
    }
    with_shadow_env(async {
        let (port, slot, pid) = spawn_child_with_pid(
            "stop_ends_an_unverified_listener_only_through_the_record_of_an_earlier_core",
            MODE_NO_ANSWER,
        )
        .await;
        let client = reqwest::Client::new();
        let base = local_base_url(port);
        let binary = std::env::current_exe().unwrap();
        // No record: the stop reports no error, and the child is still up.
        stop_unowned(&client, port, &binary)
            .await
            .expect("the stop of an unverified listener reports no error");
        let peer = check_peer(&client, &base, Some(TOKEN)).await;
        assert!(matches!(peer, ShadowPeer::Unverified(_)), "{peer:?}");
        // What a Core leaves behind when it ends without stopping its Shadow.
        let record = data_dir().join("shadow.pid");
        std::fs::create_dir_all(data_dir()).unwrap();
        std::fs::write(&record, pid.to_string()).unwrap();
        stop_unowned(&client, port, &binary)
            .await
            .expect("the stop of an unverified listener reports no error");
        assert_eq!(
            check_peer(&client, &base, Some(TOKEN)).await,
            ShadowPeer::Absent
        );
        // The child has ended. This collects it.
        stop_child(&slot).await;
    })
    .await;
}
