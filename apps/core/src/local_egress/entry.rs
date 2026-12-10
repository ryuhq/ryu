//! Node (entry) side: the cloud node's local proxy and the desktop session it
//! forwards through.
//!
//! The node runs one credentialed proxy listener on loopback (and, when Docker
//! is present, on the bridge gateway so cloud task containers can reach it).
//! Every connection is dialed by [`dial`]:
//!
//! - **routed** and the org allows it: the connection is carried over the
//!   attached desktop session. With no desktop attached the connection is
//!   refused (fail closed) rather than silently leaving from the cloud IP.
//! - otherwise: Core dials directly after the shared SSRF screening.
//!
//! A second loopback listener, with its own credential, serves model-provider
//! clients. Its connections take the desktop path only when the destination
//! belongs to a provider route the owner turned on (see [`super::providers`]);
//! everything else on it dials directly.
//!
//! "Routed" is persisted when a desktop attaches and cleared only by an explicit
//! detach, so a sleeping laptop keeps the node failing closed until it returns.
//!
//! The routing computer says on attach what it carries (see [`super::scope`]).
//! A model-only route leaves the first listener on this node's own network:
//! only provider routes follow it. Where one connection goes is decided in
//! [`super::entry_dial`]; the proxy URLs handed to local consumers are in
//! [`super::entry_env`].

pub(crate) use super::entry_env::{
    browser_proxy_url, container_proxy_env, gateway_proxy_env, provider_proxy_url,
};
use super::{
    admin_policy,
    entry_dial::{dial, Upstream},
    entry_env::bridge_address,
    mux::Mux,
    prefixed::PrefixedStream,
    providers,
    proxy::{self, Credential, Protocol},
    scope::RouteScope,
    AdminPolicy, ROUTED_PREF_KEY, ROUTED_SCOPE_PREF_KEY,
};
use crate::server::preferences::PreferencesStore;
use axum::extract::ws::{Message, WebSocket};
use futures_util::{SinkExt, StreamExt};
use serde::Serialize;
use std::{
    net::SocketAddr,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex, OnceLock,
    },
    time::{Duration, Instant},
};
use tokio::{
    net::{TcpListener, TcpStream},
    sync::Notify,
};

/// Opt-in for self-hosted nodes; managed cloud nodes enable it implicitly.
const ENTRY_ENV: &str = "RYU_LOCAL_EGRESS_ENTRY";
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);
/// Sessions are re-established periodically so a revoked desktop credential
/// stops carrying traffic without waiting for the socket to drop.
const MAX_SESSION: Duration = Duration::from_secs(30 * 60);
const POLICY_RECHECK: Duration = Duration::from_secs(60);
const PING_INTERVAL: Duration = Duration::from_secs(20);
const MAX_CLIENTS: usize = 512;

struct Attached {
    generation: u64,
    mux: Arc<Mux>,
    desktop: String,
    since_ms: i64,
    superseded: Arc<Notify>,
}

/// The session a connection would be carried over, if a desktop is attached.
pub(super) fn attached_mux() -> Option<Arc<Mux>> {
    entry()
        .attached
        .lock()
        .ok()
        .and_then(|attached| attached.as_ref().map(|attached| attached.mux.clone()))
}

/// Where local consumers reach the proxy, and the credential they must present.
#[derive(Clone)]
pub(crate) struct ProxyEndpoint {
    pub credential: Credential,
    pub loopback: SocketAddr,
    pub bridge: Option<SocketAddr>,
    /// The provider listener (loopback only) and its own credential.
    pub provider: Option<(SocketAddr, Credential)>,
}

/// Which listener a connection arrived on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Listener {
    /// Browser tabs and cloud tasks: every destination follows the route.
    General,
    /// Model-provider clients: only enabled provider routes follow it.
    Provider,
}

struct Entry {
    attached: Mutex<Option<Attached>>,
    routed: AtomicBool,
    /// What the routing computer carries; meaningful while `routed`.
    scope: Mutex<RouteScope>,
    /// Since when no desktop is attached (`None` while one is).
    away_since: Mutex<Option<Instant>>,
    generation: AtomicU64,
    endpoint: OnceLock<ProxyEndpoint>,
    preferences: OnceLock<PreferencesStore>,
    clients: Arc<tokio::sync::Semaphore>,
}

fn entry() -> &'static Entry {
    static ENTRY: OnceLock<Entry> = OnceLock::new();
    ENTRY.get_or_init(|| Entry {
        attached: Mutex::new(None),
        routed: AtomicBool::new(false),
        scope: Mutex::new(RouteScope::All),
        away_since: Mutex::new(Some(Instant::now())),
        generation: AtomicU64::new(0),
        endpoint: OnceLock::new(),
        preferences: OnceLock::new(),
        clients: Arc::new(tokio::sync::Semaphore::new(MAX_CLIENTS)),
    })
}

fn truthy(value: Option<String>) -> bool {
    value.is_some_and(|value| {
        matches!(
            value.trim().to_ascii_lowercase().as_str(),
            "1" | "true" | "yes" | "on"
        )
    })
}

/// Whether this Core should run the entry side at all.
pub(crate) fn entry_enabled() -> bool {
    truthy(std::env::var("RYU_MANAGED_NODE").ok()) || truthy(std::env::var(ENTRY_ENV).ok())
}

/// The proxy endpoint, once the listener is up.
pub(crate) fn endpoint() -> Option<ProxyEndpoint> {
    entry().endpoint.get().cloned()
}

/// Whether this node's web traffic (browser tabs, cloud tasks) is currently
/// meant to leave through a desktop. False when an admin has disabled the
/// route, so consumers fall back to the cloud path, and false for a model-only
/// route, which never carries web traffic.
pub(crate) async fn routing_active() -> bool {
    routed() && scope() == RouteScope::All && admin_policy().await != AdminPolicy::Disabled
}

/// Whether enabled provider routes are currently meant to leave through a
/// desktop: any route scope carries them.
pub(super) async fn provider_routing_active() -> bool {
    routed() && admin_policy().await != AdminPolicy::Disabled
}

/// Whether no desktop has been attached for at least `grace`. A session that
/// is being re-established (every session ends after [`MAX_SESSION`]) is not
/// "away", so an allowed fallback never fires in the gap of a reconnect.
pub(super) fn away_for(grace: Duration) -> bool {
    entry()
        .away_since
        .lock()
        .ok()
        .and_then(|since| *since)
        .is_some_and(|since| since.elapsed() >= grace)
}

fn set_away(since: Option<Instant>) {
    if let Ok(mut away) = entry().away_since.lock() {
        *away = since;
    }
}

/// What the routing computer carries for this node.
pub(crate) fn scope() -> RouteScope {
    entry().scope.lock().map(|scope| *scope).unwrap_or_default()
}

/// A desktop asked for routing and has not turned it off (no policy lookup).
pub(crate) fn routed() -> bool {
    entry().routed.load(Ordering::Acquire)
}

/// Boot: restore the routed flag and start the listener(s).
pub(crate) async fn init(preferences: PreferencesStore) {
    if !entry_enabled() {
        return;
    }
    let state = entry();
    if let Ok(Some(value)) = preferences.get(ROUTED_PREF_KEY).await {
        state.routed.store(truthy(Some(value)), Ordering::Release);
    }
    if let Ok(Some(value)) = preferences.get(ROUTED_SCOPE_PREF_KEY).await {
        if let Ok(mut scope) = state.scope.lock() {
            *scope = RouteScope::from_value(Some(&value));
        }
    }
    let _ = state.preferences.set(preferences.clone());
    providers::init(preferences).await;

    let credential = Credential::generate();
    let loopback = match bind(
        SocketAddr::from(([127, 0, 0, 1], 0)),
        credential.clone(),
        Listener::General,
    )
    .await
    {
        Ok(address) => address,
        Err(error) => {
            tracing::warn!("local egress: proxy listener unavailable: {error}");
            return;
        }
    };
    let bridge = match bridge_address().await {
        Some(ip) => match bind(
            SocketAddr::new(ip, 0),
            credential.clone(),
            Listener::General,
        )
        .await
        {
            Ok(address) => Some(address),
            Err(error) => {
                tracing::debug!("local egress: no task-container listener on {ip}: {error}");
                None
            }
        },
        None => None,
    };
    let provider_credential = Credential::generate();
    let provider = match bind(
        SocketAddr::from(([127, 0, 0, 1], 0)),
        provider_credential.clone(),
        Listener::Provider,
    )
    .await
    {
        Ok(address) => Some((address, provider_credential)),
        Err(error) => {
            tracing::warn!("local egress: provider listener unavailable: {error}");
            None
        }
    };
    let _ = state.endpoint.set(ProxyEndpoint {
        credential,
        loopback,
        bridge,
        provider,
    });
    // The state file was first written before the provider listener existed;
    // publish it again so the Gateway learns the listener.
    providers::publish_state();
    tracing::info!(
        routed = state.routed.load(Ordering::Acquire),
        "local egress: proxy listening on {loopback}"
    );
}

async fn bind(
    address: SocketAddr,
    credential: Credential,
    kind: Listener,
) -> std::io::Result<SocketAddr> {
    let listener = TcpListener::bind(address).await?;
    let bound = listener.local_addr()?;
    tokio::spawn(async move {
        loop {
            let Ok((socket, _)) = listener.accept().await else {
                continue;
            };
            let Ok(permit) = entry().clients.clone().try_acquire_owned() else {
                drop(socket);
                continue;
            };
            let credential = credential.clone();
            tokio::spawn(async move {
                serve_client(socket, &credential, kind).await;
                drop(permit);
            });
        }
    });
    Ok(bound)
}

async fn serve_client(mut socket: TcpStream, credential: &Credential, kind: Listener) {
    let Ok(Ok(request)) =
        tokio::time::timeout(HANDSHAKE_TIMEOUT, proxy::accept(&mut socket, credential)).await
    else {
        return;
    };
    match dial(&request.host, request.port, kind).await {
        Ok(Upstream::Direct(mut upstream)) => {
            if proxy::reply_success(&mut socket, &request.protocol)
                .await
                .is_err()
            {
                return;
            }
            if let Protocol::Forward(head) = &request.protocol {
                use tokio::io::AsyncWriteExt;
                if upstream.write_all(head).await.is_err() {
                    return;
                }
            }
            let _ = tokio::io::copy_bidirectional(&mut socket, &mut upstream).await;
        }
        Ok(Upstream::Desktop(mux, io)) => {
            if proxy::reply_success(&mut socket, &request.protocol)
                .await
                .is_err()
            {
                return;
            }
            if let Protocol::Forward(head) = request.protocol {
                // Prepend the rewritten request so the pump sends it first.
                let socket = PrefixedStream::new(head, socket);
                mux.pump(io, socket).await;
            } else {
                mux.pump(io, socket).await;
            }
        }
        Err(reason) => proxy::reply_failure(&mut socket, &request.protocol, &reason).await,
    }
}

async fn persist_routed(routed: bool, scope: RouteScope) {
    if let Ok(mut current) = entry().scope.lock() {
        *current = scope;
    }
    entry().routed.store(routed, Ordering::Release);
    providers::publish_state();
    if let Some(preferences) = entry().preferences.get() {
        // The scope is saved before the flag, so a restart never reads a
        // model-only route as one that carries this node's web traffic.
        if let Err(error) = preferences.set(ROUTED_SCOPE_PREF_KEY, scope.id()).await {
            tracing::warn!("local egress: could not persist route scope: {error}");
        }
        if let Err(error) = preferences
            .set(ROUTED_PREF_KEY, if routed { "true" } else { "false" })
            .await
        {
            tracing::warn!("local egress: could not persist route state: {error}");
        }
    }
}

/// Run one attached desktop session until it ends, is replaced, expires, or
/// the org disables the route. `scope` is what the desktop said it carries.
pub(crate) async fn run_session(socket: WebSocket, desktop: String, scope: RouteScope) {
    let state = entry();
    let (mux, mut outbound) = Mux::new(None);
    let generation = state.generation.fetch_add(1, Ordering::AcqRel) + 1;
    let superseded = Arc::new(Notify::new());
    let previous = state.attached.lock().ok().and_then(|mut attached| {
        attached.replace(Attached {
            generation,
            mux: mux.clone(),
            desktop: desktop.clone(),
            since_ms: chrono::Utc::now().timestamp_millis(),
            superseded: superseded.clone(),
        })
    });
    if let Some(previous) = previous {
        previous.mux.close();
        previous.superseded.notify_one();
    }
    set_away(None);
    persist_routed(true, scope).await;
    tracing::info!(
        scope = scope.id(),
        "local egress: desktop \"{desktop}\" attached"
    );

    let (mut sink, mut stream) = socket.split();
    let expiry = tokio::time::sleep(MAX_SESSION);
    tokio::pin!(expiry);
    let mut ping = tokio::time::interval(PING_INTERVAL);
    let mut policy = tokio::time::interval(POLICY_RECHECK);
    loop {
        tokio::select! {
            frame = outbound.recv() => {
                let Some(frame) = frame else { break };
                if sink.send(Message::Binary(frame)).await.is_err() {
                    break;
                }
            }
            message = stream.next() => match message {
                Some(Ok(Message::Binary(frame))) => mux.receive(&frame),
                Some(Ok(Message::Ping(_) | Message::Pong(_) | Message::Text(_))) => {}
                Some(Ok(Message::Close(_)) | Err(_)) | None => break,
            },
            _ = ping.tick() => {
                if sink.send(Message::Ping(Vec::new())).await.is_err() {
                    break;
                }
            }
            _ = policy.tick() => {
                if admin_policy().await == AdminPolicy::Disabled {
                    tracing::info!("local egress: route disabled by the organization");
                    break;
                }
            }
            () = &mut expiry => break,
            () = superseded.notified() => break,
        }
    }
    let _ = sink.close().await;
    mux.close();
    if let Ok(mut attached) = state.attached.lock() {
        if attached
            .as_ref()
            .is_some_and(|current| current.generation == generation)
        {
            *attached = None;
            set_away(Some(Instant::now()));
        }
    }
    tracing::info!("local egress: desktop \"{desktop}\" detached");
}

/// Stop routing through any desktop and return to the cloud path.
pub(crate) async fn detach() {
    let previous = entry()
        .attached
        .lock()
        .ok()
        .and_then(|mut attached| attached.take());
    if let Some(previous) = previous {
        previous.mux.close();
        previous.superseded.notify_one();
    }
    persist_routed(false, RouteScope::All).await;
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EntryStatus {
    /// This node can route through a desktop at all.
    pub supported: bool,
    /// A desktop asked for routing and has not turned it off.
    pub routed: bool,
    /// What the routing desktop carries: `all`, or `models` for a route that
    /// carries enabled provider routes only.
    pub scope: RouteScope,
    /// The org allows routing (`false` when an admin disabled it).
    pub allowed: bool,
    pub connected: bool,
    pub desktop: Option<String>,
    pub connected_since_ms: Option<i64>,
    pub active_connections: usize,
}

pub(crate) async fn status() -> EntryStatus {
    let state = entry();
    let attached = state.attached.lock().ok().and_then(|attached| {
        attached.as_ref().map(|attached| {
            (
                attached.desktop.clone(),
                attached.since_ms,
                attached.mux.active_streams(),
            )
        })
    });
    EntryStatus {
        supported: entry_enabled() && state.endpoint.get().is_some(),
        routed: state.routed.load(Ordering::Acquire),
        scope: scope(),
        allowed: admin_policy().await != AdminPolicy::Disabled,
        connected: attached.is_some(),
        desktop: attached.as_ref().map(|(desktop, _, _)| desktop.clone()),
        connected_since_ms: attached.as_ref().map(|(_, since, _)| *since),
        active_connections: attached.map(|(_, _, streams)| streams).unwrap_or(0),
    }
}
