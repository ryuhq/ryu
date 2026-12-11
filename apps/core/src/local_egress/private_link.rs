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
//! carrier-grade NAT range, and any network may hand it out. So after the TCP
//! connection is made and before anything is sent on it, the socket passes
//! the gate in [`super::link_gate`]: both of its ends must be Tailscale
//! addresses, and on a link without TLS the Tailscale installed on this
//! computer must also confirm that it is connected, that the local end is
//! this computer's own tailnet address and that the far end is a computer of
//! that tailnet ([`super::tailnet_proof`]). Without that confirmation nothing
//! is written. A link with TLS sends the credential only after the client
//! has checked the certificate, so it needs the range check alone.

use super::link_gate::{admit, Checks, Transport};
use bytes::Bytes;
use http_body_util::Empty;
use hyper_util::rt::TokioIo;
use std::net::{IpAddr, SocketAddr};
use tokio::net::TcpStream;

/// Shown as the link's error when the computer has no tailnet address.
pub(crate) const NOT_PRIVATE: &str =
    "this computer has no Tailscale address; model traffic is routed only over your private network";

/// Shown as the link's error when this computer is not on the tailnet itself.
pub(crate) const NOT_ON_TAILNET: &str =
    "this computer is not connected to your Tailscale network; open Tailscale here and try again";

/// Shown when a request to the computer fails after the gate. Fixed text: an
/// HTTP client's own error can name the address it was sent to.
const REQUEST_FAILED: &str = "the request to the computer failed";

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

/// The `Host` value and the path of a request to a node URL.
fn request_line(url: &str) -> Result<(String, String), String> {
    let parsed =
        url::Url::parse(url).map_err(|_| "the computer's address is not valid".to_owned())?;
    let host = parsed
        .host_str()
        .filter(|host| !host.is_empty())
        .ok_or_else(|| "the computer's address has no host".to_owned())?;
    let authority = match parsed.port() {
        Some(port) => format!("{host}:{port}"),
        None => host.to_owned(),
    };
    Ok((authority, parsed.path().to_owned()))
}

/// The resolved addresses a private link may use: tailnet ones only.
pub(crate) fn private_addresses(
    resolved: impl IntoIterator<Item = SocketAddr>,
    checks: Checks,
) -> Vec<SocketAddr> {
    resolved
        .into_iter()
        .filter(|address| checks.in_range(address.ip()))
        .collect()
}

/// Resolve the node, connect to it over the private network only, and pass
/// the connected socket through the gate ([`admit`]). Nothing has been sent
/// on the returned socket, and a socket the gate refuses is closed with
/// nothing sent. The caller bounds the whole call with its own timeout.
pub(crate) async fn connect(
    url: &str,
    transport: Transport,
    checks: Checks,
) -> Result<TcpStream, String> {
    let (host, port) = endpoint(url)?;
    let resolved: Vec<SocketAddr> = tokio::net::lookup_host((host.as_str(), port))
        .await
        .map_err(|_| "could not find the computer on your private network".to_owned())?
        .collect();
    let candidates = private_addresses(resolved, checks);
    if candidates.is_empty() {
        return Err(NOT_PRIVATE.to_owned());
    }
    let mut last = "could not connect to the computer".to_owned();
    for address in candidates {
        match TcpStream::connect(address).await {
            Ok(socket) => {
                if let Err(refusal) = admit(&socket, transport, checks).await {
                    last = refusal.to_owned();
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

/// Send one `DELETE` that carries the node credential to `url`, held to the
/// same rule as the link, and return the HTTP status of the answer.
///
/// Without TLS the request is written on the very socket the gate admitted,
/// so the proof and the bytes belong to one connection. With TLS the gate's
/// socket is a probe: the request goes out through a client that is pinned to
/// the two addresses the probe had, ignores system proxy settings, follows no
/// redirect, and checks the certificate before it sends.
pub(crate) async fn delete(url: &str, bearer: &str, checks: Checks) -> Result<u16, String> {
    let transport = Transport::of(url);
    let socket = connect(url, transport, checks).await?;
    match transport {
        Transport::Plain => delete_on(socket, url, bearer).await,
        Transport::VerifiedTls => {
            let (Ok(local), Ok(peer)) = (socket.local_addr(), socket.peer_addr()) else {
                return Err("could not connect to the computer".to_owned());
            };
            drop(socket);
            let (host, _) = endpoint(url)?;
            let client = reqwest::Client::builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .local_address(local.ip())
                .resolve(&host, peer)
                .build()
                .map_err(|_| REQUEST_FAILED.to_owned())?;
            let response = client
                .delete(url)
                .bearer_auth(bearer)
                .send()
                .await
                .map_err(|_| REQUEST_FAILED.to_owned())?;
            Ok(response.status().as_u16())
        }
    }
}

/// Write the request on the socket the gate just admitted, and on no other.
async fn delete_on(socket: TcpStream, url: &str, bearer: &str) -> Result<u16, String> {
    let failed = || REQUEST_FAILED.to_owned();
    let (authority, path) = request_line(url)?;
    // Built before anything is written: a credential that is not a valid
    // header value ends here.
    let request = hyper::Request::builder()
        .method(hyper::Method::DELETE)
        .uri(path)
        .header(hyper::header::HOST, authority)
        .header(hyper::header::AUTHORIZATION, format!("Bearer {bearer}"))
        .body(Empty::<Bytes>::new())
        .map_err(|_| failed())?;
    let (mut sender, connection) = hyper::client::conn::http1::handshake(TokioIo::new(socket))
        .await
        .map_err(|_| failed())?;
    let driver = tokio::spawn(async move {
        let _ = connection.await;
    });
    let response = sender.send_request(request).await;
    driver.abort();
    response
        .map(|response| response.status().as_u16())
        .map_err(|_| failed())
}

#[cfg(test)]
mod tests {
    use super::super::{
        link_gate::{testing, Proving, SYSTEM},
        tailnet_proof::ProofError,
        ROUTE_PATH,
    };
    use super::*;
    use std::sync::Mutex;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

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
            private_addresses(resolved, SYSTEM),
            vec!["100.64.0.9:7980".parse::<SocketAddr>().unwrap()]
        );
        assert!(private_addresses(Vec::new(), SYSTEM).is_empty());
    }

    #[tokio::test]
    async fn the_credentialed_request_is_refused_for_an_address_off_the_tailnet() {
        for url in [
            "http://127.0.0.1:7980/api/local-egress/route",
            "https://203.0.113.4/api/local-egress/route",
        ] {
            assert_eq!(
                delete(url, "node-token", SYSTEM).await.err().as_deref(),
                Some(NOT_PRIVATE),
                "{url}"
            );
        }
    }

    #[test]
    fn the_request_line_names_the_host_as_the_address_does() {
        assert_eq!(
            request_line("http://100.64.0.9:7980/api/local-egress/route"),
            Ok((
                "100.64.0.9:7980".to_owned(),
                "/api/local-egress/route".to_owned()
            ))
        );
        assert_eq!(
            request_line("http://[fd7a:115c:a1e0::9]:7980/api/local-egress/route"),
            Ok((
                "[fd7a:115c:a1e0::9]:7980".to_owned(),
                "/api/local-egress/route".to_owned()
            ))
        );
        assert_eq!(
            request_line("http://vps.tailnet-x.ts.net/ryu/api/local-egress/route"),
            Ok((
                "vps.tailnet-x.ts.net".to_owned(),
                "/ryu/api/local-egress/route".to_owned()
            ))
        );
        assert!(request_line("not a url").is_err());
    }

    /// C1 for the detach request: the two ends are in range, the local
    /// Tailscale does not prove the socket, the address has no TLS. The node
    /// sees a connection that closes without one byte on it.
    #[tokio::test]
    async fn a_plain_request_without_the_tailscale_proof_writes_nothing() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let node = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut seen = Vec::new();
            let _ = socket.read_to_end(&mut seen).await;
            seen
        });
        let url = format!("http://127.0.0.1:{port}{ROUTE_PATH}");
        assert_eq!(
            delete(&url, "node-token", testing::in_range_but_unproven())
                .await
                .err()
                .as_deref(),
            Some(ProofError::NotRunning.text())
        );
        let seen = tokio::time::timeout(std::time::Duration::from_secs(5), node)
            .await
            .expect("the refused socket is closed")
            .unwrap();
        assert!(seen.is_empty(), "{} bytes were written", seen.len());
    }

    static PROVEN: Mutex<Vec<SocketAddr>> = Mutex::new(Vec::new());

    fn proving(local: SocketAddr, _: SocketAddr) -> Proving {
        PROVEN.lock().unwrap().push(local);
        Box::pin(async { Ok::<(), ProofError>(()) })
    }

    /// With the proof the request goes out, and on the proven socket: the
    /// node accepts one connection, and the address the proof was asked
    /// about is that connection's own.
    #[tokio::test]
    async fn a_proven_plain_request_is_written_on_the_proven_socket() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let node = tokio::spawn(async move {
            let (mut socket, from) = listener.accept().await.unwrap();
            let mut seen = Vec::new();
            let mut buffer = [0_u8; 1024];
            while !seen.windows(4).any(|window| window == b"\r\n\r\n") {
                let read = socket.read(&mut buffer).await.unwrap();
                if read == 0 {
                    break;
                }
                seen.extend_from_slice(&buffer[..read]);
            }
            socket
                .write_all(b"HTTP/1.1 204 No Content\r\n\r\n")
                .await
                .unwrap();
            (String::from_utf8_lossy(&seen).to_ascii_lowercase(), from)
        });
        let url = format!("http://127.0.0.1:{port}{ROUTE_PATH}");
        assert_eq!(
            delete(&url, "node-token", testing::in_range_with(proving)).await,
            Ok(204)
        );
        let (request, from) = node.await.unwrap();
        assert!(
            request.starts_with("delete /api/local-egress/route http/1.1\r\n"),
            "{request}"
        );
        assert!(
            request.contains("authorization: bearer node-token\r\n"),
            "{request}"
        );
        assert!(
            request.contains(&format!("host: 127.0.0.1:{port}\r\n")),
            "{request}"
        );
        assert_eq!(*PROVEN.lock().unwrap(), vec![from]);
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
                connect(&url, Transport::Plain, SYSTEM)
                    .await
                    .err()
                    .as_deref(),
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
