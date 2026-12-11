//! The gate in front of the first byte of a private link.
//!
//! A link to one of the user's own computers carries that computer's node
//! credential in its first request. This module decides whether that request
//! may be written on a connected socket ([`decide`]), from three inputs: how
//! the bytes are protected ([`Transport`]), whether both ends of the socket
//! are in Tailscale's address ranges, and what the Tailscale on this computer
//! says about the socket ([`super::tailnet_proof`]).
//!
//! - Out of range at either end: refused, whatever the rest says.
//! - A link without TLS (`http://`, `ws://`): written only with the positive
//!   proof. No proof, a failed proof, or a system that cannot give one: no
//!   byte is written, and the link shows why.
//! - A link with TLS (`https://`, `wss://`): the client checks the
//!   certificate before it sends the request, so the proof is not asked. The
//!   range check stays.
//!
//! [`admit`] runs the decision for one socket, on the socket's real local and
//! peer address after it connected.

use super::{
    private_link::{is_tailnet_ip, NOT_ON_TAILNET},
    tailnet_proof::{self, ProofError},
};
use std::{
    future::Future,
    net::{IpAddr, SocketAddr},
    pin::Pin,
};
use tokio::net::TcpStream;

/// How the bytes that follow the TCP connection are protected.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Transport {
    /// No TLS: the credential would be readable on the wire.
    Plain,
    /// TLS, with the certificate checked before any request byte is sent.
    /// Both callers use clients that verify it (tungstenite's and reqwest's
    /// default connectors); neither turns the check off.
    VerifiedTls,
}

impl Transport {
    /// The transport an address asks for. Anything that is not `https` or
    /// `wss` counts as plain.
    pub(crate) fn of(url: &str) -> Self {
        match url::Url::parse(url) {
            Ok(parsed) if matches!(parsed.scheme(), "https" | "wss") => Self::VerifiedTls,
            _ => Self::Plain,
        }
    }
}

/// Whether the node credential may be written: `Ok`, or the refusal the link
/// shows. `proof` is `None` when the local Tailscale was not asked.
pub(crate) fn decide(
    transport: Transport,
    in_range: bool,
    proof: Option<Result<(), ProofError>>,
) -> Result<(), &'static str> {
    if !in_range {
        return Err(NOT_ON_TAILNET);
    }
    match (transport, proof) {
        (Transport::VerifiedTls, _) | (Transport::Plain, Some(Ok(()))) => Ok(()),
        (Transport::Plain, Some(Err(error))) => Err(error.text()),
        // A plain link that was never proven is not proven.
        (Transport::Plain, None) => Err(ProofError::NoAnswer.text()),
    }
}

/// The local Tailscale's answer about one socket, once it arrives.
pub(crate) type Proving = Pin<Box<dyn Future<Output = Result<(), ProofError>> + Send>>;

/// The two questions the gate asks. Outside of tests the only value is
/// [`SYSTEM`]; the fields are private so that no other can be built.
#[derive(Clone, Copy)]
pub(crate) struct Checks {
    /// Whether an address is in the tailnet's ranges.
    tailnet: fn(IpAddr) -> bool,
    /// Ask the local Tailscale about a connected socket's two ends.
    prove: fn(SocketAddr, SocketAddr) -> Proving,
}

fn system_proof(local: SocketAddr, peer: SocketAddr) -> Proving {
    Box::pin(tailnet_proof::prove(local, peer))
}

/// Tailscale's address ranges, and the Tailscale installed on this computer.
pub(crate) const SYSTEM: Checks = Checks {
    tailnet: is_tailnet_ip,
    prove: system_proof,
};

impl Checks {
    /// Whether an address is in the tailnet's ranges.
    pub(crate) fn in_range(self, ip: IpAddr) -> bool {
        (self.tailnet)(ip)
    }

    /// Whether a connected socket has a tailnet address at both ends.
    pub(crate) fn over_tailnet(self, local: SocketAddr, peer: SocketAddr) -> bool {
        self.in_range(local.ip()) && self.in_range(peer.ip())
    }
}

/// The gate for one connected socket, before anything is written on it. The
/// local Tailscale is asked only when its answer decides: for a plain link
/// whose two ends are in range.
pub(crate) async fn admit(
    socket: &TcpStream,
    transport: Transport,
    checks: Checks,
) -> Result<(), &'static str> {
    let (Ok(local), Ok(peer)) = (socket.local_addr(), socket.peer_addr()) else {
        return Err(NOT_ON_TAILNET);
    };
    let in_range = checks.over_tailnet(local, peer);
    let proof = if in_range && transport == Transport::Plain {
        Some((checks.prove)(local, peer).await)
    } else {
        None
    };
    decide(transport, in_range, proof)
}

/// Checks for tests that need a socket the real ones would refuse: a
/// loopback socket is never in range and never proven.
#[cfg(test)]
pub(crate) mod testing {
    use super::{Checks, ProofError, Proving};
    use std::net::{IpAddr, SocketAddr};

    fn everywhere(_: IpAddr) -> bool {
        true
    }

    fn refused(_: SocketAddr, _: SocketAddr) -> Proving {
        Box::pin(async { Err::<(), ProofError>(ProofError::NotRunning) })
    }

    fn proven(_: SocketAddr, _: SocketAddr) -> Proving {
        Box::pin(async { Ok::<(), ProofError>(()) })
    }

    /// Every address counts as in range, and the local Tailscale answers
    /// with `prove`.
    pub(crate) fn in_range_with(prove: fn(SocketAddr, SocketAddr) -> Proving) -> Checks {
        Checks {
            tailnet: everywhere,
            prove,
        }
    }

    /// In range at both ends, but the local Tailscale is not connected.
    pub(crate) fn in_range_but_unproven() -> Checks {
        in_range_with(refused)
    }

    /// In range at both ends, and the local Tailscale proves the socket.
    pub(crate) fn in_range_and_proven() -> Checks {
        in_range_with(proven)
    }
}

#[cfg(test)]
#[path = "link_gate_tests.rs"]
mod tests;
