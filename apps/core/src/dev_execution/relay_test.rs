use super::*;

// ── Core identity through the dev facade ─────────────────────────────────

const IDENTITY_TOKEN: &str = "fixture-node-token";
const RELAY_KEY: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const NONCE_A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const NONCE_B: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

/// A worker router with Core's real identity wiring (`identity_response`,
/// `expose_connection_addrs`, `ConnectionAddrs`) and a fixed token and key
/// in place of the process-wide ones.
async fn spawn_identity_worker(public_bind: SocketAddr) -> WorkerRecord {
    use crate::server::core_identity::{
        expose_connection_addrs, identity_response, ConnectionAddrs, LocalAddr,
    };
    use axum::extract::Query;
    use axum::http::HeaderMap;
    use axum::Extension;
    use std::collections::HashMap;
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let pid = std::process::id();
    let record = WorkerRecord {
        version: RECORD_VERSION,
        pid,
        executable: std::env::current_exe().unwrap(),
        start_time: process_generation(pid).unwrap(),
        private_bind: listener.local_addr().unwrap(),
        data_dir: PathBuf::from("identity-fixture"),
        public_bind,
        proof_key: RELAY_KEY.into(),
    };
    let peer_record = record.clone();
    let router = axum::Router::new()
        .route(
            "/internal/dev-execution/peer-proof",
            axum::routing::get(move |Query(query): Query<HashMap<String, String>>| {
                let record = peer_record.clone();
                async move {
                    signed_identity(
                        &record,
                        "peer",
                        query.get("nonce").map_or("", String::as_str),
                    )
                }
            }),
        )
        .route(
            "/api/health/identity",
            axum::routing::get(
                |local: Option<Extension<LocalAddr>>,
                 headers: HeaderMap,
                 Query(query): Query<HashMap<String, String>>| async move {
                    identity_response(
                        Some(IDENTITY_TOKEN.into()),
                        local.map(|Extension(LocalAddr(addr))| addr),
                        &headers,
                        query.get("nonce").map(String::as_str),
                        Some(RELAY_KEY),
                    )
                },
            ),
        )
        .route(
            "/api/agents",
            axum::routing::get(|headers: HeaderMap| async move {
                headers
                    .get("authorization")
                    .and_then(|value| value.to_str().ok())
                    .unwrap_or_default()
                    .to_string()
            }),
        )
        .layer(axum::middleware::from_fn(expose_connection_addrs));
    tokio::spawn(async move {
        axum::serve(
            listener,
            router.into_make_service_with_connect_info::<ConnectionAddrs>(),
        )
        .await
        .unwrap();
    });
    record
}

async fn read_response(stream: &mut TcpStream) -> (String, String) {
    use tokio::io::AsyncReadExt;
    let mut head = Vec::new();
    while !head.ends_with(b"\r\n\r\n") {
        head.push(stream.read_u8().await.unwrap());
    }
    let head = String::from_utf8(head).unwrap();
    let length = head
        .lines()
        .filter_map(|line| line.split_once(':'))
        .find(|(name, _)| name.eq_ignore_ascii_case("content-length"))
        .map_or(0, |(_, value)| value.trim().parse::<usize>().unwrap());
    let mut body = vec![0u8; length];
    stream.read_exact(&mut body).await.unwrap();
    let status = head.lines().next().unwrap_or_default().to_string();
    (status, String::from_utf8(body).unwrap())
}

/// Send an identity challenge on `stream`; the proof, or `None` when the
/// listener refused to prove anything.
async fn challenge(stream: &mut TcpStream, nonce: &str, extra: &str) -> Option<String> {
    use tokio::io::AsyncWriteExt;
    stream
        .write_all(
            format!(
                "GET /api/health/identity?nonce={nonce} HTTP/1.1\r\nHost: 127.0.0.1\r\n{extra}\r\n"
            )
            .as_bytes(),
        )
        .await
        .unwrap();
    let (status, body) = read_response(stream).await;
    if !status.starts_with("HTTP/1.1 200 ") {
        return None;
    }
    let body: serde_json::Value = serde_json::from_str(&body).unwrap();
    Some(body["proof"].as_str().unwrap().to_string())
}

fn proof_for(address: SocketAddr, nonce: &str) -> String {
    crate::server::core_identity::identity_proof(IDENTITY_TOKEN, address, nonce)
}

/// The config a facade under test is handed. The fixture worker is alive and
/// never respawned, so only the worker's own identity matters here.
fn facade_config(worker: &WorkerRecord) -> ExecutionConfig {
    ExecutionConfig {
        data_dir: worker.data_dir.clone(),
        public_bind: worker.public_bind,
        executable: worker.executable.clone(),
        args: vec![],
    }
}

async fn spawn_relay(listener: TcpListener, upstream: SocketAddr) {
    tokio::spawn(async move {
        loop {
            let (mut client, _) = listener.accept().await.unwrap();
            tokio::spawn(async move {
                let mut upstream = TcpStream::connect(upstream).await.unwrap();
                let _ = tokio::io::copy_bidirectional(&mut client, &mut upstream).await;
            });
        }
    });
}

/// A CLI holding the node token for the dev facade's public address gets a
/// proof for that address (not the worker's private one), and its
/// credentialed request then rides on the same relayed connection.
#[tokio::test]
async fn facade_proves_the_public_address_and_keeps_the_verified_connection() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let public = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let public_bind = public.local_addr().unwrap();
    let worker = spawn_identity_worker(public_bind).await;
    assert!(worker_is_alive(&worker));
    tokio::spawn(serve(public, worker.clone(), facade_config(&worker)));

    let mut stream = TcpStream::connect(public_bind).await.unwrap();
    let proof = challenge(&mut stream, NONCE_A, "").await.unwrap();
    assert_eq!(proof, proof_for(public_bind, NONCE_A));
    assert_ne!(proof, proof_for(worker.private_bind, NONCE_A));
    stream
        .write_all(
            b"GET /api/agents HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer node\r\nConnection: close\r\n\r\n",
        )
        .await
        .unwrap();
    let (status, body) = read_response(&mut stream).await;
    assert!(status.starts_with("HTTP/1.1 200 "), "{status}");
    assert_eq!(body, "Bearer node");
    let mut rest = Vec::new();
    stream.read_to_end(&mut rest).await.unwrap();

    // A tag the client forges is replaced by the facade's own.
    let mut stream = TcpStream::connect(public_bind).await.unwrap();
    let forged = format!(
        "{RELAYED_LOCAL_ADDR_HEADER}: 127.0.0.2:{port}\r\n{RELAYED_LOCAL_PROOF_HEADER}: {}\r\n",
        "0".repeat(64),
        port = public_bind.port()
    );
    assert_eq!(
        challenge(&mut stream, NONCE_B, &forged).await.unwrap(),
        proof_for(public_bind, NONCE_B)
    );
}

/// A squatter on another loopback address at the facade's port, or one
/// that reaches the worker directly (as after the facade stops), never
/// obtains a proof for the address its own victim dialed.
#[tokio::test]
async fn squatters_cannot_borrow_the_facade_or_worker_proof() {
    let public = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let public_bind = public.local_addr().unwrap();
    let worker = spawn_identity_worker(public_bind).await;
    tokio::spawn(serve(public, worker.clone(), facade_config(&worker)));

    // Same port, another loopback address, relaying through the facade.
    let squat = TcpListener::bind(("127.0.0.2", public_bind.port()))
        .await
        .unwrap();
    let squat_bind = squat.local_addr().unwrap();
    spawn_relay(squat, public_bind).await;
    let mut stream = TcpStream::connect(squat_bind).await.unwrap();
    let proof = challenge(&mut stream, NONCE_A, "").await.unwrap();
    assert_ne!(proof, proof_for(squat_bind, NONCE_A));
    assert_eq!(proof, proof_for(public_bind, NONCE_A));

    // Straight to the worker: untagged it proves only its private address.
    let mut direct = TcpStream::connect(worker.private_bind).await.unwrap();
    let proof = challenge(&mut direct, NONCE_A, "").await.unwrap();
    assert_eq!(proof, proof_for(worker.private_bind, NONCE_A));
    assert_ne!(proof, proof_for(public_bind, NONCE_A));

    let public_text = crate::server::core_identity::canonical_local_addr(public_bind);
    let tag = |mac: String| {
        format!(
            "{RELAYED_LOCAL_ADDR_HEADER}: {public_text}\r\n{RELAYED_LOCAL_PROOF_HEADER}: {mac}\r\n"
        )
    };
    let refused = [
        // Wrong key.
        tag(relayed_local_mac(&"f".repeat(64), &public_text, NONCE_A)),
        // A tag for another nonce (replay).
        tag(relayed_local_mac(RELAY_KEY, &public_text, NONCE_B)),
        // No MAC.
        format!("{RELAYED_LOCAL_ADDR_HEADER}: {public_text}\r\n"),
        // Duplicated, even when one copy is valid.
        format!(
            "{}{}",
            tag(relayed_local_mac(RELAY_KEY, &public_text, NONCE_A)),
            tag(relayed_local_mac(RELAY_KEY, &public_text, NONCE_A))
        ),
    ];
    for extra in refused {
        let mut direct = TcpStream::connect(worker.private_bind).await.unwrap();
        assert_eq!(
            challenge(&mut direct, NONCE_A, &extra).await,
            None,
            "{extra}"
        );
    }
    // Only the key holder (the facade) can tag.
    let mut direct = TcpStream::connect(worker.private_bind).await.unwrap();
    assert_eq!(
        challenge(
            &mut direct,
            NONCE_A,
            &tag(relayed_local_mac(RELAY_KEY, &public_text, NONCE_A))
        )
        .await
        .unwrap(),
        proof_for(public_bind, NONCE_A)
    );
}

#[test]
fn facade_tags_only_a_well_formed_identity_challenge() {
    let local: SocketAddr = "127.0.0.1:8980".parse().unwrap();
    for untouched in [
        b"GET /api/agents HTTP/1.1\r\nHost: x\r\n\r\n".to_vec(),
        format!("POST /api/health/identity?nonce={NONCE_A} HTTP/1.1\r\n\r\n").into_bytes(),
        b"GET /api/health/identity?nonce=short HTTP/1.1\r\n\r\n".to_vec(),
        format!("GET /api/health/identity?nonce={NONCE_A}&nonce={NONCE_B} HTTP/1.1\r\n\r\n")
            .into_bytes(),
        format!("GET /api/health/identity?nonce={NONCE_A} HTTP/1.1\r\nHost: x\r\n").into_bytes(),
    ] {
        assert_eq!(
            tag_identity_challenge(untouched.clone(), local, RELAY_KEY),
            untouched
        );
    }
    // The facade does not wait for a CRLF head that a bare-LF head never ends.
    let bare_lf = format!("GET /api/health/identity?nonce={NONCE_A} HTTP/1.1\nHost: x\n\n");
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    let relayed = runtime.block_on(async {
        use tokio::io::AsyncWriteExt;
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut client = TcpStream::connect(listener.local_addr().unwrap())
            .await
            .unwrap();
        let (mut accepted, _) = listener.accept().await.unwrap();
        client.write_all(bare_lf.as_bytes()).await.unwrap();
        tokio::time::timeout(
            Duration::from_secs(5),
            first_request(&mut accepted, Some(local), RELAY_KEY),
        )
        .await
        .expect("bare-LF head must not stall the relay")
        .unwrap()
    });
    assert_eq!(relayed, bare_lf.into_bytes());
    let tagged = tag_identity_challenge(
        format!(
            "GET /api/health/identity?nonce={NONCE_A} HTTP/1.1\r\nHost: x\r\nX-Ryu-Dev-Execution-Local-Addr: 127.0.0.9:1\r\n\r\nGET /next HTTP/1.1\r\n\r\n"
        )
        .into_bytes(),
        local,
        RELAY_KEY,
    );
    let tagged = String::from_utf8(tagged).unwrap();
    assert!(!tagged.contains("127.0.0.9"));
    assert!(tagged.ends_with("\r\n\r\nGET /next HTTP/1.1\r\n\r\n"));
    assert!(tagged.contains(&format!(
        "{RELAYED_LOCAL_ADDR_HEADER}: 127.0.0.1:8980\r\n{RELAYED_LOCAL_PROOF_HEADER}: {}\r\n",
        relayed_local_mac(RELAY_KEY, "127.0.0.1:8980", NONCE_A)
    )));
}
