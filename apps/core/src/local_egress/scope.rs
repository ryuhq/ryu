//! What a routing computer agrees to carry for one node.
//!
//! A cloud node's route carries every destination the node asks for
//! ([`RouteScope::All`]). A route to one of the user's own self-hosted
//! computers carries model provider traffic only ([`RouteScope::Models`]): the
//! routing computer itself refuses every other destination before it resolves
//! a name, so that computer can never use it as an open proxy, and it reaches
//! the computer only over the private network (see [`super::private_link`]).
//!
//! The routing computer chooses the scope and announces it on attach
//! ([`super::SCOPE_HEADER`]). The node cannot widen it: a node that asks a
//! model-only route for another host is refused on the routing computer.

use super::{connect_screened, frame::RefuseCode, mux::Dialer, providers};
use serde::{Deserialize, Serialize};
use std::{future::Future, pin::Pin, sync::Arc, time::Duration};
use tokio::net::TcpStream;

/// The only port a model route carries: provider APIs are HTTPS.
pub(crate) const MODEL_PORT: u16 = 443;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum RouteScope {
    /// Every destination the node requests, after the SSRF screen.
    #[default]
    All,
    /// Model provider hosts on port 443 only.
    Models,
}

impl RouteScope {
    pub(crate) fn id(self) -> &'static str {
        match self {
            Self::All => "all",
            Self::Models => "models",
        }
    }

    /// The scope an attach header or a stored value names. A missing value is
    /// a routing computer from before scopes existed, which carries
    /// everything. An unknown value is read as the narrower scope, so the node
    /// never sends general traffic to a route that may refuse it.
    pub(crate) fn from_value(value: Option<&str>) -> Self {
        match value.map(str::trim) {
            None | Some("" | "all") => Self::All,
            Some(_) => Self::Models,
        }
    }
}

/// Whether a model-only route may carry a connection to `host:port`.
pub(crate) fn model_destination(host: &str, port: u16) -> bool {
    port == MODEL_PORT && providers::carries_host(host)
}

type Dialing = Pin<Box<dyn Future<Output = Result<TcpStream, RefuseCode>> + Send>>;

/// The routing computer's connector for one link. A model-only link checks the
/// allowlist first, so a refused name is never resolved or dialed.
pub(crate) fn dialer(scope: RouteScope, timeout: Duration) -> Dialer {
    Arc::new(move |host: String, port: u16| -> Dialing {
        Box::pin(async move {
            if scope == RouteScope::Models && !model_destination(&host, port) {
                tracing::debug!("local egress: refused a destination outside the model route");
                return Err(RefuseCode::Blocked);
            }
            connect_screened(&host, port, timeout).await
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const QUICK: Duration = Duration::from_secs(1);

    async fn refusal(scope: RouteScope, host: &str, port: u16) -> Option<RefuseCode> {
        dialer(scope, QUICK)(host.to_owned(), port).await.err()
    }

    #[test]
    fn only_model_hosts_on_443_belong_to_a_model_route() {
        assert!(model_destination("api.anthropic.com", 443));
        assert!(model_destination("API.Anthropic.com.", 443));
        assert!(model_destination("claude.ai", 443));
        assert!(!model_destination("api.anthropic.com", 80));
        assert!(!model_destination("api.anthropic.com", 22));
        assert!(!model_destination("example.com", 443));
        assert!(!model_destination("anthropic.com.evil.example", 443));
        assert!(!model_destination("evil-api.anthropic.com", 443));
        assert!(!model_destination("192.168.1.1", 443));
        assert!(!model_destination("", 443));
    }

    #[tokio::test]
    async fn a_model_route_refuses_every_other_destination_before_dialing() {
        // None of these reach DNS or a socket: the allowlist answers first.
        for (host, port) in [
            ("example.com", 443),
            ("example.com", 80),
            ("api.anthropic.com", 80),
            ("192.168.1.1", 443),
            ("10.0.0.8", 443),
            ("127.0.0.1", 443),
            ("localhost", 443),
            ("169.254.169.254", 80),
            ("metadata.google.internal", 443),
            ("[::1]", 443),
        ] {
            assert_eq!(
                refusal(RouteScope::Models, host, port).await,
                Some(RefuseCode::Blocked),
                "{host}:{port}"
            );
        }
    }

    #[tokio::test]
    async fn a_full_route_keeps_the_ssrf_screen() {
        for host in ["127.0.0.1", "10.0.0.8", "169.254.169.254"] {
            assert_eq!(
                refusal(RouteScope::All, host, 443).await,
                Some(RefuseCode::Blocked),
                "{host}"
            );
        }
    }

    #[test]
    fn scope_values_default_to_the_full_route_and_unknown_ones_to_the_narrow_one() {
        assert_eq!(RouteScope::from_value(None), RouteScope::All);
        assert_eq!(RouteScope::from_value(Some("")), RouteScope::All);
        assert_eq!(RouteScope::from_value(Some(" all ")), RouteScope::All);
        assert_eq!(RouteScope::from_value(Some("models")), RouteScope::Models);
        assert_eq!(RouteScope::from_value(Some("future")), RouteScope::Models);
        assert_eq!(RouteScope::Models.id(), "models");
        assert_eq!(
            RouteScope::from_value(Some(RouteScope::All.id())),
            RouteScope::All
        );
        assert_eq!(
            serde_json::to_value(RouteScope::Models).unwrap(),
            serde_json::json!("models")
        );
        assert_eq!(
            serde_json::from_value::<RouteScope>(serde_json::json!("all")).unwrap(),
            RouteScope::All
        );
    }
}
