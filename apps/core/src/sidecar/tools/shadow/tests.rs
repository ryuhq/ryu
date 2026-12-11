use ryu_sidecar_runtime::peer_proof;

use super::gate_proof::{gate_key, GATE_FIELD, GATE_MARKER, GATE_PROOF_FIELD};
use super::lifecycle::*;
use super::peer::*;
use super::untrusted::*;
use super::*;
use crate::sidecar::{HealthStatus, Sidecar};

mod ending;
mod gate;
mod spawned;

#[test]
fn only_a_sealing_shadow_is_adopted() {
    assert!(adoptable(Some("ok")));
    assert!(!adoptable(Some("no-key")));
    assert!(!adoptable(Some("mismatch")));
    assert!(!adoptable(None));
    assert_eq!(
        sealing_of(&serde_json::json!({"status": "healthy", "sealing": "no-key"})).as_deref(),
        Some("no-key")
    );
    assert_eq!(sealing_of(&serde_json::json!({"status": "healthy"})), None);
}

#[tokio::test]
async fn sealing_state_reads_the_health_body() {
    use axum::routing::get;
    use axum::Router;

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let app = Router::new().route(
        "/health",
        get(|| async { axum::Json(serde_json::json!({"status": "healthy", "sealing": "no-key"})) }),
    );
    let server = tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    let client = reqwest::Client::new();
    assert_eq!(
        ShadowManager::sealing_state(&client, port).await.as_deref(),
        Some("no-key")
    );
    server.abort();
}

// Serializes SHADOW_API_TOKEN mutation so the get/restore never races a parallel
// test that reads the same global (poison-tolerant).
static SHADOW_TOKEN_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
fn lock_token() -> std::sync::MutexGuard<'static, ()> {
    SHADOW_TOKEN_LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

#[test]
fn api_token_prefers_env_and_trims() {
    // The env branch returns BEFORE any file read, so it is deterministic regardless
    // of whatever token files happen to exist on the host.
    let _lock = lock_token();
    let prev = std::env::var("SHADOW_API_TOKEN").ok();
    std::env::set_var("SHADOW_API_TOKEN", "  secret-bearer  ");
    assert_eq!(api_token().as_deref(), Some("secret-bearer"));
    match prev {
        Some(v) => std::env::set_var("SHADOW_API_TOKEN", v),
        None => std::env::remove_var("SHADOW_API_TOKEN"),
    }
}

#[test]
fn api_token_path_lives_under_ryu_shadow() {
    let p = api_token_path();
    assert!(p.ends_with("api-token"));
    assert_eq!(p.parent().unwrap().file_name().unwrap(), "shadow");
}

#[test]
fn health_url_and_port_are_loopback() {
    // Construct with an explicit port (no liveness probe in a sync test → no-op).
    let mgr = ShadowManager::new().with_port(4030);
    assert_eq!(mgr.health_url(), "http://127.0.0.1:4030/health");
    assert_eq!(mgr.name(), "shadow");
    assert!(!mgr.is_required());
}

/// How a fake Shadow answers `/health?challenge=`.
#[derive(Clone, Copy)]
enum FakeHealth {
    /// A plain `/health` 200 with no proof (an impostor, or an old Shadow).
    NoProof,
    /// A correct proof for this token (the real Shadow).
    Proves(&'static str),
    /// A proof made with some other token.
    WrongProof,
}

/// What a fake Shadow says about its capture consent gate.
#[derive(Clone, Copy, Debug)]
enum FakeGate {
    /// The marker and a correct proof: a Shadow with the gate.
    Proves,
    /// Neither field: the health answer of a Shadow from before the gate.
    Missing,
    /// The marker, but no proof.
    NoProof,
    /// The marker with the token's plain peer proof, the only proof a Shadow
    /// from before the gate can be made to give.
    PeerProofAsGate,
    /// A correct proof beside a marker this Core does not know.
    OtherMarker,
}

struct FakeShadow {
    port: u16,
    /// Every `Authorization` header the fake received, on any route.
    authorizations: Arc<Mutex<Vec<String>>>,
    /// How many `/stop` requests reached it.
    stops: Arc<std::sync::atomic::AtomicUsize>,
    /// How many requests reached it on any path but `/health` and `/stop`.
    strays: Arc<std::sync::atomic::AtomicUsize>,
    shutdown: Arc<Mutex<Option<tokio::sync::oneshot::Sender<()>>>>,
    server: Option<tokio::task::JoinHandle<()>>,
}

impl FakeShadow {
    /// A fake with the capture consent gate that ignores `/stop`.
    async fn spawn(health: FakeHealth) -> Self {
        Self::spawn_with(health, FakeGate::Proves, false).await
    }

    /// With `exits_on_stop` a `/stop` request shuts the fake down, as it does
    /// a real Shadow.
    async fn spawn_with(health: FakeHealth, gate: FakeGate, exits_on_stop: bool) -> Self {
        Self::spawn_on(0, health, gate, exits_on_stop).await
    }

    /// [`Self::spawn_with`] on a given loopback port (0 picks a free one).
    async fn spawn_on(port: u16, health: FakeHealth, gate: FakeGate, exits_on_stop: bool) -> Self {
        use axum::extract::Query;
        use axum::http::HeaderMap;
        use axum::routing::get;
        use axum::{Json, Router};
        use std::collections::HashMap;

        let authorizations = Arc::new(Mutex::new(Vec::new()));
        let stops = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let strays = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let record = {
            let authorizations = Arc::clone(&authorizations);
            move |headers: &HeaderMap| {
                if let Some(value) = headers.get(reqwest::header::AUTHORIZATION) {
                    authorizations
                        .lock()
                        .unwrap()
                        .push(value.to_str().unwrap_or_default().to_owned());
                }
            }
        };
        let health_record = record.clone();
        let stray_record = record.clone();
        let stop_record = record;
        let stop_count = Arc::clone(&stops);
        let stray_count = Arc::clone(&strays);
        let (tx, rx) = tokio::sync::oneshot::channel::<()>();
        let shutdown = Arc::new(Mutex::new(Some(tx)));
        let stop_shutdown = Arc::clone(&shutdown);
        let app = Router::new()
            .route(
                "/health",
                get(
                    move |headers: HeaderMap, Query(query): Query<HashMap<String, String>>| {
                        health_record(&headers);
                        let challenge = query.get("challenge").cloned().unwrap_or_default();
                        let proof = match health {
                            FakeHealth::NoProof => None,
                            FakeHealth::Proves(token) => peer_proof::proof(token, &challenge),
                            FakeHealth::WrongProof => {
                                peer_proof::proof("not-the-token", &challenge)
                            }
                        };
                        let token = match health {
                            FakeHealth::Proves(token) => token,
                            _ => "not-the-token",
                        };
                        let gate_proof = match gate {
                            FakeGate::Missing | FakeGate::NoProof => None,
                            FakeGate::PeerProofAsGate => peer_proof::proof(token, &challenge),
                            FakeGate::Proves | FakeGate::OtherMarker => {
                                peer_proof::proof(&gate_key(token), &challenge)
                            }
                        };
                        async move {
                            // `start` adopts only a Shadow that reports it seals its capture.
                            let mut body =
                                serde_json::json!({ "status": "healthy", "sealing": "ok" });
                            if let Some(proof) = proof {
                                body["proof"] = proof.into();
                            }
                            match gate {
                                FakeGate::Missing => {}
                                FakeGate::OtherMarker => {
                                    body[GATE_FIELD] = "ryu-shadow-capture-consent-gate-v0".into();
                                }
                                _ => body[GATE_FIELD] = GATE_MARKER.into(),
                            }
                            if let Some(gate_proof) = gate_proof {
                                body[GATE_PROOF_FIELD] = gate_proof.into();
                            }
                            Json(body)
                        }
                    },
                ),
            )
            .route(
                "/stop",
                get(move |headers: HeaderMap| {
                    stop_record(&headers);
                    stop_count.fetch_add(1, Ordering::SeqCst);
                    if exits_on_stop {
                        if let Some(tx) = stop_shutdown.lock().unwrap().take() {
                            let _ = tx.send(());
                        }
                    }
                    async { "stopping" }
                }),
            )
            .fallback(move |headers: HeaderMap| {
                stray_record(&headers);
                stray_count.fetch_add(1, Ordering::SeqCst);
                async { axum::http::StatusCode::NOT_FOUND }
            });
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", port))
            .await
            .unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = tokio::spawn(async move {
            axum::serve(listener, app)
                .with_graceful_shutdown(async {
                    let _ = rx.await;
                })
                .await
                .unwrap();
        });
        Self {
            port,
            authorizations,
            stops,
            strays,
            shutdown,
            server: Some(server),
        }
    }

    fn base(&self) -> String {
        local_base_url(self.port)
    }

    fn authorizations(&self) -> Vec<String> {
        self.authorizations.lock().unwrap().clone()
    }

    /// Serve until a `/stop` request shut the fake down, or for `limit`.
    async fn serve_until_stopped(mut self, limit: std::time::Duration) {
        if let Some(server) = self.server.take() {
            let _ = tokio::time::timeout(limit, server).await;
        }
    }

    async fn shut_down(mut self) {
        let tx = self.shutdown.lock().unwrap().take();
        if let Some(tx) = tx {
            let _ = tx.send(());
        }
        if let Some(server) = self.server.take() {
            let _ = server.await;
        }
    }
}

/// Run `body` with `SHADOW_API_TOKEN` set, restoring it afterwards. Holds
/// the env lock across the body on purpose: the variable is process-global.
#[allow(clippy::await_holding_lock)]
async fn with_env_token<F: std::future::Future<Output = ()>>(token: &str, body: F) {
    let _lock = lock_token();
    let prev = std::env::var("SHADOW_API_TOKEN").ok();
    std::env::set_var("SHADOW_API_TOKEN", token);
    body.await;
    match prev {
        Some(v) => std::env::set_var("SHADOW_API_TOKEN", v),
        None => std::env::remove_var("SHADOW_API_TOKEN"),
    }
}

#[tokio::test]
async fn a_listener_that_cannot_prove_the_token_is_never_trusted() {
    let client = reqwest::Client::new();
    for health in [FakeHealth::NoProof, FakeHealth::WrongProof] {
        let fake = FakeShadow::spawn(health).await;
        let peer = check_peer(&client, &fake.base(), Some("the-token")).await;
        assert!(matches!(peer, ShadowPeer::Unverified(_)), "{peer:?}");
        // Without a token there is nothing to prove, so nothing is trusted.
        let peer = check_peer(&client, &fake.base(), None).await;
        assert!(matches!(peer, ShadowPeer::Unverified(_)), "{peer:?}");
        assert!(fake.authorizations().is_empty());
        fake.shut_down().await;
    }
}

#[tokio::test]
async fn a_listener_that_proves_the_token_is_trusted() {
    let client = reqwest::Client::new();
    let fake = FakeShadow::spawn(FakeHealth::Proves("the-token")).await;
    assert_eq!(
        check_peer(&client, &fake.base(), Some("the-token")).await,
        ShadowPeer::Proven
    );
    // Proving a different token is a wrong proof for ours.
    assert!(matches!(
        check_peer(&client, &fake.base(), Some("another-token")).await,
        ShadowPeer::Unverified(_)
    ));
    // The probe itself never carries the bearer.
    assert!(fake.authorizations().is_empty());
    let base = fake.base();
    fake.shut_down().await;
    assert_eq!(
        check_peer(&client, &base, Some("the-token")).await,
        ShadowPeer::Absent
    );
}

#[tokio::test]
async fn stop_never_sends_the_token_to_an_unverified_listener() {
    let fake = FakeShadow::spawn(FakeHealth::NoProof).await;
    let port = fake.port;
    // `stop` runs the PID file reaper for such a listener, so the data dir is
    // an empty one.
    gate::with_token_and_empty_data_dir("g3-impostor-token", async {
        let manager = ShadowManager::new().with_port(port);
        manager.stop().await.unwrap();
        assert!(!manager.external_alive.load(Ordering::Relaxed));
    })
    .await;
    assert_eq!(fake.stops.load(Ordering::SeqCst), 0);
    assert!(fake.authorizations().is_empty());
    fake.shut_down().await;
}

#[tokio::test]
async fn stop_asks_a_verified_shadow_to_exit_with_the_bearer() {
    let fake = FakeShadow::spawn(FakeHealth::Proves("g3-real-token")).await;
    let port = fake.port;
    with_env_token("g3-real-token", async {
        ShadowManager::new().with_port(port).stop().await.unwrap();
    })
    .await;
    assert_eq!(fake.stops.load(Ordering::SeqCst), 1);
    assert_eq!(
        fake.authorizations(),
        vec!["Bearer g3-real-token".to_owned()]
    );
    fake.shut_down().await;
}

#[tokio::test]
async fn start_refuses_to_adopt_an_unverified_listener() {
    let fake = FakeShadow::spawn(FakeHealth::NoProof).await;
    let port = fake.port;
    // `start` runs the PID file reaper for such a listener, so the data dir
    // is an empty one.
    gate::with_token_and_empty_data_dir("g3-impostor-token", async {
        let manager = ShadowManager::new().with_port(port);
        let error = manager.start().await.expect_err("must not adopt");
        assert!(
            error.to_string().contains("will not adopt"),
            "unexpected error: {error:#}"
        );
        assert!(!manager.adopted_external.load(Ordering::Relaxed));
        assert!(!manager.external_alive.load(Ordering::Relaxed));
        assert!(matches!(
            manager.health_check().await,
            HealthStatus::Unhealthy(_)
        ));
    })
    .await;
    assert!(fake.authorizations().is_empty());
    fake.shut_down().await;
}

#[tokio::test]
async fn start_adopts_a_verified_shadow_without_spawning() {
    let fake = FakeShadow::spawn(FakeHealth::Proves("g3-adopt-token")).await;
    let port = fake.port;
    with_env_token("g3-adopt-token", async {
        // No download center is wired: reaching the spawn path would panic,
        // so success proves the verified server was adopted.
        let manager = ShadowManager::new().with_port(port);
        manager.start().await.unwrap();
        assert!(manager.adopted_external.load(Ordering::Relaxed));
        assert!(manager.is_running());
        assert!(matches!(
            manager.health_check().await,
            HealthStatus::Healthy
        ));
    })
    .await;
    assert!(fake.authorizations().is_empty());
    fake.shut_down().await;
}

#[test]
fn base_url_pins_localhost_to_the_address_shadow_binds() {
    assert_eq!(
        pin_localhost_base("http://localhost:4030".to_owned()),
        "http://127.0.0.1:4030"
    );
    assert_eq!(
        pin_localhost_base("http://localhost:4030/".to_owned()),
        "http://127.0.0.1:4030/"
    );
    assert_eq!(
        pin_localhost_base("http://127.0.0.1:3030".to_owned()),
        "http://127.0.0.1:3030"
    );
    assert_eq!(
        pin_localhost_base("http://[::1]:3030".to_owned()),
        "http://[::1]:3030"
    );
    assert_eq!(pin_localhost_base("not a url".to_owned()), "not a url");
}
