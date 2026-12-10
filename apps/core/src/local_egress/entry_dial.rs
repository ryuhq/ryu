//! Where one proxied connection on the node goes: over the attached desktop
//! session, out from this node directly, or nowhere.
//!
//! A connection that belongs to the route and cannot be carried is refused
//! (fail closed). The one exception is a provider route whose owner allowed a
//! fallback, and only while the routing computer is away (see
//! [`super::fallback`]). Provider connections record the path they took.

use super::{
    entry::{attached_mux, away_for, provider_routing_active, routing_active, Listener},
    fallback::{self, Path, RouteFailure},
    frame::RefuseCode,
    mux::{Mux, StreamIo},
    providers,
};
use std::{sync::Arc, time::Duration};
use tokio::net::TcpStream;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// The only port a provider route carries: its hosts are HTTPS APIs.
const PROVIDER_ROUTE_PORT: u16 = 443;

pub(super) enum Upstream {
    Direct(TcpStream),
    Desktop(Arc<Mux>, StreamIo),
}

/// Connect without the SSRF screen, for the provider listener's off-route
/// traffic (see [`dial`]) and for an allowed fallback.
async fn connect_direct(host: &str, port: u16) -> Result<TcpStream, String> {
    let literal = host.trim_start_matches('[').trim_end_matches(']');
    match tokio::time::timeout(CONNECT_TIMEOUT, TcpStream::connect((literal, port))).await {
        Ok(Ok(socket)) => {
            let _ = socket.set_nodelay(true);
            Ok(socket)
        }
        Ok(Err(_)) => Err(RefuseCode::Unreachable.describe().to_owned()),
        Err(_) => Err(RefuseCode::Timeout.describe().to_owned()),
    }
}

/// Whether a connection on `kind` to `host` should take the desktop path, given
/// whether routing is active for that listener.
fn takes_desktop_path(kind: Listener, host: &str, active: bool) -> bool {
    active
        && match kind {
            Listener::General => true,
            Listener::Provider => providers::route_for_host(host).is_some(),
        }
}

/// Carry one connection that belongs to the route. `session` is the attached
/// desktop, if any. When the route cannot carry it, the connection leaves from
/// this node only if `fallback_allowed` and the desktop is away; a destination
/// the desktop refused is never dialed from here. Returns the path taken.
async fn over_route(
    session: Option<Arc<Mux>>,
    host: &str,
    port: u16,
    fallback_allowed: bool,
) -> (Path, Result<Upstream, String>) {
    let failure = match session {
        None => RouteFailure::Offline,
        Some(mux) => match mux.open(host, port).await {
            Ok(io) => return (Path::Router, Ok(Upstream::Desktop(mux, io))),
            Err(error) => RouteFailure::Open(error),
        },
    };
    match fallback::outcome(&failure, fallback_allowed) {
        Path::Fallback => (
            Path::Fallback,
            connect_direct(host, port).await.map(Upstream::Direct),
        ),
        Path::Router | Path::Refused => (Path::Refused, Err(failure.describe())),
    }
}

pub(super) async fn dial(host: &str, port: u16, kind: Listener) -> Result<Upstream, String> {
    let active = match kind {
        Listener::General => routing_active().await,
        Listener::Provider => provider_routing_active().await,
    };
    if takes_desktop_path(kind, host, active) {
        // Only provider routes record a path and may be allowed a fallback.
        let route = match kind {
            Listener::General => None,
            Listener::Provider => providers::route_for_host(host),
        };
        if kind == Listener::Provider && port != PROVIDER_ROUTE_PORT {
            if let Some(route) = route {
                fallback::record(route, Path::Refused);
            }
            return Err("provider routes carry HTTPS on port 443 only".to_owned());
        }
        let fallback_allowed = route.is_some_and(fallback::allowed) && away_for(fallback::GRACE);
        let (path, upstream) = over_route(attached_mux(), host, port, fallback_allowed).await;
        if let Some(route) = route {
            fallback::record(route, path);
        }
        return upstream;
    }
    match kind {
        Listener::General => super::connect_screened(host, port, CONNECT_TIMEOUT)
            .await
            .map(Upstream::Direct)
            .map_err(|code| code.describe().to_owned()),
        // Off the route the provider listener is a plain local proxy. Claude
        // Code hands its proxy variables to the tools it runs (git, package
        // managers), whose own destinations (a private registry, an internal
        // Git host) were reachable before the route existed and must stay so.
        // Only local processes holding the listener's credential reach here.
        Listener::Provider => connect_direct(host, port).await.map(Upstream::Direct),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::net::TcpListener;

    #[test]
    fn provider_listener_only_routes_enabled_provider_hosts() {
        // With routing inactive nothing takes the desktop path.
        assert!(!takes_desktop_path(Listener::General, "example.com", false));
        assert!(!takes_desktop_path(
            Listener::Provider,
            "api.anthropic.com",
            false
        ));
        // General traffic follows the route for every destination.
        assert!(takes_desktop_path(Listener::General, "example.com", true));
        // Provider traffic to a host no enabled route claims stays direct.
        assert!(!takes_desktop_path(Listener::Provider, "example.com", true));
    }

    /// A local listener standing in for the provider, and whether anything
    /// connected to it within a short wait.
    async fn destination() -> (u16, tokio::task::JoinHandle<bool>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let reached = tokio::spawn(async move {
            tokio::time::timeout(Duration::from_millis(300), listener.accept())
                .await
                .is_ok()
        });
        (port, reached)
    }

    fn closed_session() -> Arc<Mux> {
        let (mux, _outbound) = Mux::new(None);
        mux.close();
        mux
    }

    #[tokio::test]
    async fn the_router_down_without_fallback_refuses_and_nothing_leaves_this_node() {
        for session in [None, Some(closed_session())] {
            let (port, reached) = destination().await;
            let (path, upstream) = over_route(session, "127.0.0.1", port, false).await;
            assert_eq!(path, Path::Refused);
            assert!(upstream.is_err());
            assert!(!reached.await.unwrap(), "fail closed: no direct connection");
        }
    }

    #[tokio::test]
    async fn the_router_down_with_fallback_leaves_from_this_node_and_says_so() {
        for session in [None, Some(closed_session())] {
            let (port, reached) = destination().await;
            let (path, upstream) = over_route(session, "127.0.0.1", port, true).await;
            assert_eq!(path, Path::Fallback);
            assert!(matches!(upstream, Ok(Upstream::Direct(_))));
            assert!(reached.await.unwrap(), "the fallback dials directly");
        }
    }

    #[tokio::test]
    async fn a_refusal_text_names_the_offline_route() {
        let (_, upstream) = over_route(None, "127.0.0.1", 9, false).await;
        assert!(upstream
            .err()
            .is_some_and(|reason| reason.starts_with("the desktop route is offline")));
    }
}
