//! One outbound session from the routing computer to a node: connect, carry
//! the node's connections, measure the round trip, and reconnect with backoff.
//!
//! A link to one of the user's own self-hosted computers
//! ([`RouteScope::Models`]) is dialed over the private network only (see
//! [`super::private_link`]), writes its first request only after the gate in
//! [`super::link_gate`] admitted the connected socket, and carries model
//! provider hosts only (see [`super::scope`]). A link to a cloud node keeps
//! its public address and carries every screened destination.

use super::{
    exit::{device_name, LinkState},
    link_gate::{self, Checks, Transport},
    mux::Mux,
    private_link,
    scope::{self, RouteScope},
    DESKTOP_HEADER, LOCKED_STATUS, ROUTE_WS_PATH, SCOPE_HEADER,
};
use futures_util::{SinkExt, StreamExt};
use std::{
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tokio::sync::Notify;
use tokio_tungstenite::tungstenite::{self, client::IntoClientRequest, http::HeaderValue, Message};

pub(super) const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const PING_INTERVAL: Duration = Duration::from_secs(20);
const MAX_BACKOFF: Duration = Duration::from_secs(30);
const LOCKED_RETRY: Duration = Duration::from_secs(5 * 60);
const UNAUTHORIZED_RETRY: Duration = Duration::from_secs(60);
/// The stored round trip while none has been measured on the current session.
pub(super) const LATENCY_UNKNOWN: u64 = u64::MAX;

/// What one link's task shares with the route state.
#[derive(Clone)]
pub(super) struct LinkShared {
    pub url: String,
    pub scope: RouteScope,
    pub token: Arc<Mutex<String>>,
    pub state: Arc<Mutex<LinkState>>,
    /// Round trip of the last answered ping in milliseconds.
    pub latency_ms: Arc<AtomicU64>,
    pub wake: Arc<Notify>,
}

impl LinkShared {
    pub(super) fn new(url: String, scope: RouteScope, token: String) -> Self {
        Self {
            url,
            scope,
            token: Arc::new(Mutex::new(token)),
            state: Arc::new(Mutex::new(LinkState::Connecting)),
            latency_ms: Arc::new(AtomicU64::new(LATENCY_UNKNOWN)),
            wake: Arc::new(Notify::new()),
        }
    }

    pub(super) fn token(&self) -> String {
        self.token
            .lock()
            .map(|token| token.clone())
            .unwrap_or_default()
    }

    fn set_state(&self, next: LinkState) {
        if let Ok(mut state) = self.state.lock() {
            *state = next;
        }
    }
}

enum LinkError {
    Locked,
    Unauthorized,
    Other(String),
}

pub(super) async fn run_link(shared: LinkShared) {
    let mut backoff = Duration::from_secs(1);
    loop {
        shared.set_state(LinkState::Connecting);
        let bearer = shared.token();
        let outcome = connect_once(&shared, &bearer, link_gate::SYSTEM).await;
        shared.latency_ms.store(LATENCY_UNKNOWN, Ordering::Release);
        let wait = match outcome {
            Ok(()) => {
                backoff = Duration::from_secs(1);
                backoff
            }
            Err(LinkError::Locked) => {
                shared.set_state(LinkState::DisabledByAdmin);
                LOCKED_RETRY
            }
            Err(LinkError::Unauthorized) => {
                shared.set_state(LinkState::Unauthorized);
                UNAUTHORIZED_RETRY
            }
            Err(LinkError::Other(error)) => {
                shared.set_state(LinkState::Offline { error });
                let wait = backoff;
                backoff = (backoff * 2).min(MAX_BACKOFF);
                wait
            }
        };
        // A fresh credential from the app retries immediately.
        tokio::select! {
            () = tokio::time::sleep(wait) => {}
            () = shared.wake.notified() => {}
        }
    }
}

fn websocket_url(base: &str) -> Result<String, LinkError> {
    let base = base.trim_end_matches('/');
    let rest = if let Some(rest) = base.strip_prefix("https://") {
        format!("wss://{rest}")
    } else if let Some(rest) = base.strip_prefix("http://") {
        format!("ws://{rest}")
    } else {
        return Err(LinkError::Other("node URL must be http(s)".to_owned()));
    };
    Ok(format!("{rest}{ROUTE_WS_PATH}"))
}

async fn connect_once(shared: &LinkShared, bearer: &str, checks: Checks) -> Result<(), LinkError> {
    let mut request = websocket_url(&shared.url)?
        .into_client_request()
        .map_err(|error| LinkError::Other(error.to_string()))?;
    let headers = request.headers_mut();
    headers.insert(
        "authorization",
        format!("Bearer {bearer}")
            .parse()
            .map_err(|_| LinkError::Unauthorized)?,
    );
    if let Ok(value) = device_name().parse() {
        headers.insert(DESKTOP_HEADER, value);
    }
    headers.insert(SCOPE_HEADER, HeaderValue::from_static(shared.scope.id()));
    // Nagle off on both paths: the mux sends one small frame per flush.
    let connecting = async {
        match shared.scope {
            RouteScope::All => Ok::<_, LinkError>(
                tokio_tungstenite::connect_async_with_config(request, None, true).await,
            ),
            // The upgrade request carries the credential. It is written only
            // on a socket the gate admitted: both ends on the tailnet, and
            // without TLS also proven by the Tailscale on this computer. The
            // transport is read from the request the client will send.
            RouteScope::Models => {
                let transport = Transport::of(&request.uri().to_string());
                let socket = private_link::connect(&shared.url, transport, checks)
                    .await
                    .map_err(LinkError::Other)?;
                Ok::<_, LinkError>(
                    tokio_tungstenite::client_async_tls_with_config(request, socket, None, None)
                        .await,
                )
            }
        }
    };
    let (socket, _) = match tokio::time::timeout(CONNECT_TIMEOUT, connecting).await {
        Err(_) => {
            return Err(LinkError::Other(
                "timed out connecting to the cloud node".to_owned(),
            ))
        }
        Ok(Err(error)) => return Err(error),
        Ok(Ok(Err(tungstenite::Error::Http(response)))) => {
            return Err(match response.status().as_u16() {
                401 | 403 => LinkError::Unauthorized,
                LOCKED_STATUS => LinkError::Locked,
                status => LinkError::Other(format!("cloud node answered HTTP {status}")),
            })
        }
        Ok(Ok(Err(error))) => return Err(LinkError::Other(error.to_string())),
        Ok(Ok(Ok(connected))) => connected,
    };
    shared.set_state(LinkState::Connected {
        since_ms: chrono::Utc::now().timestamp_millis(),
    });

    let (mux, mut outbound) = Mux::new(Some(scope::dialer(shared.scope, CONNECT_TIMEOUT)));
    let (mut sink, mut stream) = socket.split();
    let mut ping = tokio::time::interval(PING_INTERVAL);
    let mut ping_sent: Option<Instant> = None;
    let result = loop {
        tokio::select! {
            frame = outbound.recv() => {
                let Some(frame) = frame else { break Ok(()) };
                if let Err(error) = sink.send(Message::Binary(frame)).await {
                    break Err(LinkError::Other(error.to_string()));
                }
            }
            message = stream.next() => match message {
                Some(Ok(Message::Binary(frame))) => mux.receive(&frame),
                Some(Ok(Message::Pong(_))) => {
                    if let Some(sent) = ping_sent.take() {
                        shared.latency_ms.store(round_trip_ms(sent.elapsed()), Ordering::Release);
                    }
                }
                Some(Ok(Message::Close(_))) | None => break Ok(()),
                Some(Ok(_)) => {}
                Some(Err(error)) => break Err(LinkError::Other(error.to_string())),
            },
            _ = ping.tick() => {
                ping_sent = Some(Instant::now());
                if let Err(error) = sink.send(Message::Ping(Vec::new())).await {
                    break Err(LinkError::Other(error.to_string()));
                }
            }
        }
    };
    mux.close();
    result
}

/// A round trip as stored: whole milliseconds, never the "unknown" value.
fn round_trip_ms(elapsed: Duration) -> u64 {
    u64::try_from(elapsed.as_millis())
        .unwrap_or(LATENCY_UNKNOWN - 1)
        .min(LATENCY_UNKNOWN - 1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn websocket_url_follows_the_node_scheme() {
        assert_eq!(
            websocket_url("https://node.example:7980/").ok(),
            Some(format!("wss://node.example:7980{ROUTE_WS_PATH}"))
        );
        assert_eq!(
            websocket_url("http://203.0.113.4:7980").ok(),
            Some(format!("ws://203.0.113.4:7980{ROUTE_WS_PATH}"))
        );
    }

    #[test]
    fn a_measured_round_trip_is_never_the_unknown_value() {
        assert_eq!(round_trip_ms(Duration::from_millis(0)), 0);
        assert_eq!(round_trip_ms(Duration::from_millis(37)), 37);
        assert_eq!(round_trip_ms(Duration::MAX), LATENCY_UNKNOWN - 1);
    }

    /// The bound-interface rule end to end: a link to a self-hosted computer
    /// whose address is not on the tailnet goes offline with the private
    /// network error, and nothing (not even a TCP connection, so no
    /// credential) reaches the listener at that address.
    #[tokio::test]
    async fn a_model_link_never_dials_an_address_off_the_tailnet() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let accepted = tokio::spawn(async move { listener.accept().await.is_ok() });
        let shared = LinkShared::new(
            format!("http://127.0.0.1:{port}"),
            RouteScope::Models,
            "node-token".to_owned(),
        );
        match connect_once(&shared, "node-token", link_gate::SYSTEM).await {
            Err(LinkError::Other(error)) => assert_eq!(error, private_link::NOT_PRIVATE),
            _ => panic!("the link must be refused before it dials"),
        }
        assert!(
            tokio::time::timeout(Duration::from_millis(200), accepted)
                .await
                .is_err(),
            "nothing may reach the listener"
        );
    }

    /// C1 at the link: both ends of the socket are in range, the Tailscale
    /// on this computer does not prove it, and the address has no TLS. The
    /// link goes offline with the readable reason, and the node sees a
    /// connection that closes without one byte on it: no upgrade request, so
    /// no credential.
    #[tokio::test]
    async fn a_plain_model_link_without_the_tailscale_proof_writes_nothing() {
        use tokio::io::AsyncReadExt;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let node = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut seen = Vec::new();
            let _ = socket.read_to_end(&mut seen).await;
            seen
        });
        let shared = LinkShared::new(
            format!("http://127.0.0.1:{port}"),
            RouteScope::Models,
            "node-token".to_owned(),
        );
        let checks = link_gate::testing::in_range_but_unproven();
        match connect_once(&shared, "node-token", checks).await {
            Err(LinkError::Other(error)) => {
                assert_eq!(
                    error,
                    super::super::tailnet_proof::ProofError::NotRunning.text()
                );
            }
            _ => panic!("the link must be refused before it writes"),
        }
        let seen = tokio::time::timeout(Duration::from_secs(5), node)
            .await
            .expect("the refused socket is closed")
            .unwrap();
        assert!(seen.is_empty(), "{} bytes were written", seen.len());
    }

    /// The other half: with the proof, the same plain link writes its
    /// upgrade request, credential included.
    #[tokio::test]
    async fn a_plain_model_link_with_the_tailscale_proof_sends_its_request() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let node = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut seen = Vec::new();
            let mut buffer = [0_u8; 1024];
            while !seen.windows(4).any(|window| window == b"\r\n\r\n") {
                let read = socket.read(&mut buffer).await.unwrap();
                if read == 0 {
                    break;
                }
                seen.extend_from_slice(&buffer[..read]);
            }
            let reply = "HTTP/1.1 401 Unauthorized\r\ncontent-length: 0\r\n\r\n";
            socket.write_all(reply.as_bytes()).await.unwrap();
            String::from_utf8_lossy(&seen).to_ascii_lowercase()
        });
        let shared = LinkShared::new(
            format!("http://127.0.0.1:{port}"),
            RouteScope::Models,
            "node-token".to_owned(),
        );
        let checks = link_gate::testing::in_range_and_proven();
        assert!(matches!(
            connect_once(&shared, "node-token", checks).await,
            Err(LinkError::Unauthorized)
        ));
        let request = node.await.unwrap();
        assert!(
            request.contains("authorization: bearer node-token"),
            "{request}"
        );
        assert!(request.contains("x-ryu-egress-scope: models"), "{request}");
    }

    /// The wrong-credential rule: a node that answers 401 or 403 to the attach
    /// marks the link unauthorized, and a locked node marks it disabled.
    #[tokio::test]
    async fn a_refused_credential_marks_the_link_unauthorized() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        for (status, unauthorized) in [
            ("401 Unauthorized", true),
            ("403 Forbidden", true),
            ("423 Locked", false),
        ] {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let port = listener.local_addr().unwrap().port();
            let server = tokio::spawn(async move {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut seen = Vec::new();
                let mut buffer = [0_u8; 1024];
                while !seen.windows(4).any(|window| window == b"\r\n\r\n") {
                    let read = socket.read(&mut buffer).await.unwrap();
                    if read == 0 {
                        break;
                    }
                    seen.extend_from_slice(&buffer[..read]);
                }
                let reply = format!("HTTP/1.1 {status}\r\ncontent-length: 0\r\n\r\n");
                socket.write_all(reply.as_bytes()).await.unwrap();
                String::from_utf8_lossy(&seen).to_ascii_lowercase()
            });
            let shared = LinkShared::new(
                format!("http://127.0.0.1:{port}"),
                RouteScope::All,
                "wrong".to_owned(),
            );
            let outcome = connect_once(&shared, "wrong", link_gate::SYSTEM).await;
            match (outcome, unauthorized) {
                (Err(LinkError::Unauthorized), true) | (Err(LinkError::Locked), false) => {}
                _ => panic!("{status} was not mapped"),
            }
            let request = server.await.unwrap();
            assert!(request.contains("authorization: bearer wrong"), "{request}");
            assert!(request.contains("x-ryu-egress-scope: all"), "{request}");
        }
    }
}
