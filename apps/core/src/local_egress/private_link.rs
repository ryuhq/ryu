//! The private-network rule for a route to a self-hosted computer.
//!
//! The routing computer opens no port. It dials the other computer's Core,
//! and for a self-hosted computer it does so only over the user's tailnet:
//! the address must be a Tailscale address (Headscale hands out the same
//! ranges), and the connection is pinned to the address that was checked. A
//! name that resolves anywhere else is not dialed at all, so neither the link
//! nor the node credential in its upgrade request can cross the public
//! internet, and a changed DNS answer cannot move the link off the tailnet.
//!
//! The address range alone does not prove the path: 100.64.0.0/10 is also the
//! carrier-grade NAT range some networks use. So after the TCP connection is
//! made and before anything is sent on it, the local end must be a Tailscale
//! address too, which is only true when the operating system sent the
//! connection out through this computer's own tailnet interface.

use std::net::{IpAddr, SocketAddr};
use tokio::net::TcpStream;

/// Shown as the link's error when the computer has no tailnet address.
pub(crate) const NOT_PRIVATE: &str =
    "this computer has no Tailscale address; model traffic is routed only over your private network";

/// Shown as the link's error when this computer is not on the tailnet itself.
pub(crate) const NOT_ON_TAILNET: &str =
    "this computer is not connected to your Tailscale network; open Tailscale here and try again";

/// Tailscale's address ranges: 100.64.0.0/10 and fd7a:115c:a1e0::/48.
pub(crate) fn is_tailnet_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let octets = v4.octets();
            octets[0] == 100 && (octets[1] & 0xc0) == 0x40
        }
        IpAddr::V6(v6) => {
            if let Some(mapped) = v6.to_ipv4_mapped() {
                return is_tailnet_ip(IpAddr::V4(mapped));
            }
            let segments = v6.segments();
            segments[0] == 0xfd7a && segments[1] == 0x115c && segments[2] == 0xa1e0
        }
    }
}

/// The host and port a node base URL names.
fn endpoint(url: &str) -> Result<(String, u16), String> {
    let parsed =
        url::Url::parse(url).map_err(|_| "the computer's address is not valid".to_owned())?;
    let host = parsed
        .host_str()
        .map(|host| {
            host.trim_start_matches('[')
                .trim_end_matches(']')
                .to_owned()
        })
        .filter(|host| !host.is_empty())
        .ok_or_else(|| "the computer's address has no host".to_owned())?;
    let port = parsed
        .port_or_known_default()
        .ok_or_else(|| "the computer's address has no port".to_owned())?;
    Ok((host, port))
}

/// The resolved addresses a private link may use: tailnet ones only.
pub(crate) fn private_addresses(resolved: impl IntoIterator<Item = SocketAddr>) -> Vec<SocketAddr> {
    resolved
        .into_iter()
        .filter(|address| is_tailnet_ip(address.ip()))
        .collect()
}

/// Whether a connected socket runs over the tailnet at both ends.
pub(crate) fn over_tailnet(local: SocketAddr, peer: SocketAddr) -> bool {
    is_tailnet_ip(local.ip()) && is_tailnet_ip(peer.ip())
}

/// Resolve the node and connect to it over the private network only. Nothing
/// has been sent on the returned socket. The caller bounds the whole call
/// with its own timeout.
pub(crate) async fn connect(url: &str) -> Result<TcpStream, String> {
    let (host, port) = endpoint(url)?;
    let resolved: Vec<SocketAddr> = tokio::net::lookup_host((host.as_str(), port))
        .await
        .map_err(|_| "could not find the computer on your private network".to_owned())?
        .collect();
    let candidates = private_addresses(resolved);
    if candidates.is_empty() {
        return Err(NOT_PRIVATE.to_owned());
    }
    let mut last = "could not connect to the computer".to_owned();
    for address in candidates {
        match TcpStream::connect(address).await {
            Ok(socket) => {
                let private = socket
                    .local_addr()
                    .is_ok_and(|local| over_tailnet(local, address));
                if !private {
                    last = NOT_ON_TAILNET.to_owned();
                    continue;
                }
                let _ = socket.set_nodelay(true);
                return Ok(socket);
            }
            Err(error) => last = error.to_string(),
        }
    }
    Err(last)
}

/// An HTTP client for requests to the node that carry its credential, held to
/// the same rule as the link: it is pinned to the tailnet address and the
/// local tailnet address that [`connect`] just proved, ignores system proxy
/// settings, and follows no redirect.
pub(crate) async fn client(url: &str) -> Result<reqwest::Client, String> {
    let probe = connect(url).await?;
    let (Ok(local), Ok(peer)) = (probe.local_addr(), probe.peer_addr()) else {
        return Err("could not connect to the computer".to_owned());
    };
    drop(probe);
    let (host, _) = endpoint(url)?;
    reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .local_address(local.ip())
        .resolve(&host, peer)
        .build()
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ip(text: &str) -> IpAddr {
        text.parse().unwrap()
    }

    #[test]
    fn only_tailscale_ranges_count_as_the_private_network() {
        for inside in [
            "100.64.0.1",
            "100.100.100.100",
            "100.127.255.254",
            "fd7a:115c:a1e0::1",
            "fd7a:115c:a1e0:ab12:4843:cd96:6258:b240",
            "::ffff:100.64.0.9",
        ] {
            assert!(is_tailnet_ip(ip(inside)), "{inside}");
        }
        for outside in [
            "100.63.255.255",
            "100.128.0.1",
            "127.0.0.1",
            "10.0.0.8",
            "192.168.1.20",
            "172.16.0.1",
            "169.254.169.254",
            "203.0.113.4",
            "0.0.0.0",
            "::1",
            "::",
            "fd7a:115c:a1e1::1",
            "fc00::1",
            "2001:db8::1",
            "::ffff:203.0.113.4",
        ] {
            assert!(!is_tailnet_ip(ip(outside)), "{outside}");
        }
    }

    #[test]
    fn a_name_with_public_and_tailnet_answers_is_pinned_to_the_tailnet_ones() {
        let resolved: Vec<SocketAddr> = ["203.0.113.4:7980", "100.64.0.9:7980", "[::1]:7980"]
            .into_iter()
            .map(|address| address.parse().unwrap())
            .collect();
        assert_eq!(
            private_addresses(resolved),
            vec!["100.64.0.9:7980".parse::<SocketAddr>().unwrap()]
        );
        assert!(private_addresses(Vec::new()).is_empty());
    }

    #[test]
    fn a_tailnet_range_address_reached_from_another_network_is_not_the_tailnet() {
        let peer: SocketAddr = "100.64.0.9:7980".parse().unwrap();
        assert!(over_tailnet("100.101.102.103:50000".parse().unwrap(), peer));
        assert!(over_tailnet(
            "[fd7a:115c:a1e0::5]:50000".parse().unwrap(),
            "[fd7a:115c:a1e0::9]:7980".parse().unwrap()
        ));
        // The same peer address reached from a home or carrier network.
        assert!(!over_tailnet("192.168.1.20:50000".parse().unwrap(), peer));
        assert!(!over_tailnet("10.0.0.8:50000".parse().unwrap(), peer));
        assert!(!over_tailnet("203.0.113.4:50000".parse().unwrap(), peer));
        assert!(!over_tailnet(
            "100.101.102.103:50000".parse().unwrap(),
            "203.0.113.4:7980".parse().unwrap()
        ));
    }

    #[tokio::test]
    async fn the_credentialed_client_is_refused_for_an_address_off_the_tailnet() {
        for url in ["http://127.0.0.1:7980", "https://203.0.113.4"] {
            assert_eq!(
                client(url).await.err().as_deref(),
                Some(NOT_PRIVATE),
                "{url}"
            );
        }
    }

    #[test]
    fn the_endpoint_follows_the_scheme_default_port_and_strips_ipv6_brackets() {
        assert_eq!(
            endpoint("http://vps.tailnet-x.ts.net:7980/"),
            Ok(("vps.tailnet-x.ts.net".to_owned(), 7980))
        );
        assert_eq!(
            endpoint("https://vps.tailnet-x.ts.net"),
            Ok(("vps.tailnet-x.ts.net".to_owned(), 443))
        );
        assert_eq!(
            endpoint("http://[fd7a:115c:a1e0::9]:7980"),
            Ok(("fd7a:115c:a1e0::9".to_owned(), 7980))
        );
        assert!(endpoint("not a url").is_err());
    }

    #[tokio::test]
    async fn a_public_or_local_address_is_refused_without_a_connection() {
        // A listener that would accept: the refusal must come before any dial.
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let accepted = tokio::spawn(async move { listener.accept().await.is_ok() });
        for url in [
            format!("http://127.0.0.1:{port}"),
            "http://203.0.113.4:7980".to_owned(),
            "http://192.168.1.20:7980".to_owned(),
            "http://[::1]:7980".to_owned(),
        ] {
            assert_eq!(
                connect(&url).await.err().as_deref(),
                Some(NOT_PRIVATE),
                "{url}"
            );
        }
        assert!(
            tokio::time::timeout(std::time::Duration::from_millis(200), accepted)
                .await
                .is_err(),
            "nothing may reach the listener"
        );
    }
}
