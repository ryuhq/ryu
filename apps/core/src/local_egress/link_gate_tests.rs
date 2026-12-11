use super::*;
use std::sync::Mutex;
use tokio::net::TcpListener;

const EVERY_PROOF_ERROR: [ProofError; 9] = [
    ProofError::Unsupported,
    ProofError::NotInstalled,
    ProofError::NoAnswer,
    ProofError::TimedOut,
    ProofError::Unreadable,
    ProofError::NotRunning,
    ProofError::NoInterface,
    ProofError::NotOwnAddress,
    ProofError::NotAPeer,
];

/// A connected loopback pair: the routing computer's end and the node's end.
async fn pair() -> (TcpStream, TcpStream) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let (client, accepted) = tokio::join!(TcpStream::connect(address), listener.accept());
    (client.unwrap(), accepted.unwrap().0)
}

#[test]
fn the_transport_follows_the_scheme() {
    for plain in [
        "http://100.64.0.9:7980",
        "ws://100.64.0.9:7980/api/local-egress/route/ws",
        "ftp://100.64.0.9",
        "100.64.0.9:7980",
        "not a url",
        "",
    ] {
        assert_eq!(Transport::of(plain), Transport::Plain, "{plain}");
    }
    for tls in [
        "https://vps.tailnet-x.ts.net",
        "wss://vps.tailnet-x.ts.net/api/local-egress/route/ws",
        "HTTPS://vps.tailnet-x.ts.net:7980/",
    ] {
        assert_eq!(Transport::of(tls), Transport::VerifiedTls, "{tls}");
    }
}

/// Security's case: both ends are in the range, the local Tailscale does not
/// prove the socket, the link has no TLS. Nothing may be written.
#[test]
fn in_range_without_the_proof_is_refused_on_a_plain_link() {
    for error in EVERY_PROOF_ERROR {
        assert_eq!(
            decide(Transport::Plain, true, Some(Err(error))),
            Err(error.text()),
            "{error:?}"
        );
    }
    // A plain link that never asked is refused too.
    assert!(decide(Transport::Plain, true, None).is_err());
}

#[test]
fn a_plain_link_with_the_proof_may_write() {
    assert_eq!(decide(Transport::Plain, true, Some(Ok(()))), Ok(()));
}

#[test]
fn a_verified_tls_link_may_write_without_the_proof() {
    assert_eq!(decide(Transport::VerifiedTls, true, None), Ok(()));
    // The proof does not decide for TLS, whatever it would have said.
    for error in EVERY_PROOF_ERROR {
        assert_eq!(
            decide(Transport::VerifiedTls, true, Some(Err(error))),
            Ok(()),
            "{error:?}"
        );
    }
}

#[test]
fn a_system_that_cannot_give_the_proof_is_https_only() {
    let refusal = decide(Transport::Plain, true, Some(Err(ProofError::Unsupported)));
    assert_eq!(refusal, Err(ProofError::Unsupported.text()));
    assert!(refusal.unwrap_err().contains("https://"));
    assert_eq!(
        decide(
            Transport::VerifiedTls,
            true,
            Some(Err(ProofError::Unsupported))
        ),
        Ok(())
    );
}

#[test]
fn out_of_range_is_refused_whatever_else_holds() {
    for transport in [Transport::Plain, Transport::VerifiedTls] {
        for proof in [None, Some(Ok(())), Some(Err(ProofError::NotRunning))] {
            assert_eq!(
                decide(transport, false, proof),
                Err(NOT_ON_TAILNET),
                "{transport:?} {proof:?}"
            );
        }
    }
}

#[test]
fn a_tailnet_range_address_reached_from_another_network_is_not_the_tailnet() {
    let peer: SocketAddr = "100.64.0.9:7980".parse().unwrap();
    assert!(SYSTEM.over_tailnet("100.101.102.103:50000".parse().unwrap(), peer));
    assert!(SYSTEM.over_tailnet(
        "[fd7a:115c:a1e0::5]:50000".parse().unwrap(),
        "[fd7a:115c:a1e0::9]:7980".parse().unwrap()
    ));
    // The same peer address reached from a home or carrier network.
    assert!(!SYSTEM.over_tailnet("192.168.1.20:50000".parse().unwrap(), peer));
    assert!(!SYSTEM.over_tailnet("10.0.0.8:50000".parse().unwrap(), peer));
    assert!(!SYSTEM.over_tailnet("203.0.113.4:50000".parse().unwrap(), peer));
    assert!(!SYSTEM.over_tailnet(
        "100.101.102.103:50000".parse().unwrap(),
        "203.0.113.4:7980".parse().unwrap()
    ));
}

#[tokio::test]
async fn the_gate_refuses_a_plain_socket_that_is_in_range_but_not_proven() {
    let (client, _node) = pair().await;
    assert_eq!(
        admit(&client, Transport::Plain, testing::in_range_but_unproven()).await,
        Err(ProofError::NotRunning.text())
    );
}

#[tokio::test]
async fn the_gate_admits_a_plain_socket_that_is_proven() {
    let (client, _node) = pair().await;
    assert_eq!(
        admit(&client, Transport::Plain, testing::in_range_and_proven()).await,
        Ok(())
    );
}

#[tokio::test]
async fn the_gate_admits_a_tls_socket_in_range_without_asking() {
    let (client, _node) = pair().await;
    // The proof would refuse. For TLS it is not what decides.
    assert_eq!(
        admit(
            &client,
            Transport::VerifiedTls,
            testing::in_range_but_unproven()
        )
        .await,
        Ok(())
    );
}

#[tokio::test]
async fn the_real_checks_refuse_a_loopback_socket_with_or_without_tls() {
    let (client, _node) = pair().await;
    for transport in [Transport::Plain, Transport::VerifiedTls] {
        assert_eq!(
            admit(&client, transport, SYSTEM).await,
            Err(NOT_ON_TAILNET),
            "{transport:?}"
        );
    }
}

static ASKED: Mutex<Vec<(SocketAddr, SocketAddr)>> = Mutex::new(Vec::new());

fn recording(local: SocketAddr, peer: SocketAddr) -> Proving {
    ASKED.lock().unwrap().push((local, peer));
    Box::pin(async { Ok::<(), ProofError>(()) })
}

/// The proof is asked about the socket that will carry the bytes: its real
/// local and peer address after it connected, not a name or an address that
/// was looked up earlier.
#[tokio::test]
async fn the_gate_asks_about_the_real_ends_of_the_socket() {
    let (client, node) = pair().await;
    assert_eq!(
        admit(&client, Transport::Plain, testing::in_range_with(recording)).await,
        Ok(())
    );
    let asked = ASKED.lock().unwrap().clone();
    assert_eq!(
        asked,
        vec![(client.local_addr().unwrap(), node.local_addr().unwrap())]
    );
    assert_eq!(client.local_addr().unwrap(), node.peer_addr().unwrap());
}
