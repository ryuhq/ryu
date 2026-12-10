//! What the node hands its local consumers so they reach the proxy: the
//! browser app, cloud task containers, provider clients, and the Gateway.

use super::{
    entry::{endpoint, entry_enabled},
    providers,
    proxy::Credential,
};
use std::{net::IpAddr, time::Duration};

/// Explicit bridge address for task containers (otherwise Docker is asked).
const BRIDGE_ADDR_ENV: &str = "RYU_LOCAL_EGRESS_BRIDGE_ADDR";

/// The Docker bridge address task containers reach this node on, if any.
pub(super) async fn bridge_address() -> Option<IpAddr> {
    if let Ok(value) = std::env::var(BRIDGE_ADDR_ENV) {
        return value.trim().parse().ok();
    }
    let output = tokio::time::timeout(
        Duration::from_secs(5),
        tokio::process::Command::new("docker")
            .args([
                "network",
                "inspect",
                "bridge",
                "--format",
                "{{range .IPAM.Config}}{{.Gateway}}{{end}}",
            ])
            .output(),
    )
    .await
    .ok()?
    .ok()?;
    if !output.status.success() {
        return None;
    }
    String::from_utf8_lossy(&output.stdout).trim().parse().ok()
}

/// A proxy URL that carries the listener's credential in its user info part.
fn credentialed_url(
    scheme: &str,
    credential: &Credential,
    address: &dyn std::fmt::Display,
) -> String {
    let Credential { username, password } = credential;
    format!("{scheme}://{username}:{password}@{address}")
}

/// Proxy variables for a cloud task container while routing is active. `None`
/// means the task network is not routed (or not reachable), so callers must
/// decide whether to fail closed.
pub(crate) fn container_proxy_env() -> Option<Vec<(&'static str, String)>> {
    let endpoint = endpoint()?;
    let bridge = endpoint.bridge?;
    let http = credentialed_url("http", &endpoint.credential, &bridge);
    let socks = credentialed_url("socks5h", &endpoint.credential, &bridge);
    let no_proxy = "localhost,127.0.0.1,::1".to_owned();
    Some(vec![
        ("HTTP_PROXY", http.clone()),
        ("HTTPS_PROXY", http.clone()),
        ("http_proxy", http.clone()),
        ("https_proxy", http),
        ("ALL_PROXY", socks.clone()),
        ("all_proxy", socks),
        ("NO_PROXY", no_proxy.clone()),
        ("no_proxy", no_proxy),
    ])
}

/// HTTP proxy URL for provider clients on this node (Core and the Gateway).
pub(crate) fn provider_proxy_url() -> Option<String> {
    let (address, credential) = endpoint()?.provider?;
    Some(credentialed_url("http", &credential, &address))
}

/// Gateway spawn environment: the provider proxy and the route state file. The
/// Gateway's Anthropic passthrough uses the proxy only while the state file
/// says the Claude route is active, so it follows the owner's choice without a
/// restart and keeps its direct path otherwise.
///
/// The state file is passed whenever this Core runs the entry side, even
/// without a provider listener: the file then names no proxy, and the Gateway
/// refuses Anthropic while the Claude route is active instead of going direct.
/// The file also carries the current listener, so a Gateway that outlives a
/// Core restart follows the new one; the proxy variable is only a fallback for
/// a file the Gateway cannot read.
pub(crate) fn gateway_proxy_env() -> Vec<(&'static str, String)> {
    if !entry_enabled() {
        return Vec::new();
    }
    let mut env = vec![(
        super::PROVIDER_STATE_ENV,
        providers::state_file().to_string_lossy().into_owned(),
    )];
    if let Some(url) = provider_proxy_url() {
        env.push((super::PROVIDER_PROXY_ENV, url));
    }
    env
}

/// SOCKS URL handed to the browser app on this node.
pub(crate) fn browser_proxy_url() -> Option<String> {
    let endpoint = endpoint()?;
    Some(credentialed_url(
        "socks5",
        &endpoint.credential,
        &endpoint.loopback,
    ))
}

#[cfg(test)]
mod tests {
    use super::{credentialed_url, Credential};
    use std::net::SocketAddr;

    #[test]
    fn a_proxy_url_carries_the_listener_credential_and_address() {
        let credential = Credential {
            username: "ryu".to_owned(),
            password: "secret".to_owned(),
        };
        let address: SocketAddr = "127.0.0.1:4810".parse().unwrap();
        assert_eq!(
            credentialed_url("http", &credential, &address),
            "http://ryu:secret@127.0.0.1:4810"
        );
        assert_eq!(
            credentialed_url("socks5h", &credential, &address),
            "socks5h://ryu:secret@127.0.0.1:4810"
        );
    }

    #[test]
    fn a_generated_credential_is_never_empty_in_the_url() {
        let credential = Credential::generate();
        let url = credentialed_url("socks5", &credential, &"127.0.0.1:1");
        assert!(url.starts_with("socks5://"));
        assert!(url.ends_with("@127.0.0.1:1"));
        assert!(!credential.username.is_empty() && !credential.password.is_empty());
    }
}
