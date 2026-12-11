//! The positive proof that a connected socket runs over this computer's own
//! tailnet, asked from the Tailscale that is installed on this computer.
//!
//! An address in Tailscale's ranges does not prove Tailscale: 100.64.0.0/10 is
//! also handed out by carriers, by some VPNs and clouds, and by any Wi-Fi whose
//! owner chooses to. So before the node credential is written on a link
//! without TLS, the local Tailscale must say three things about the socket
//! that will carry it (see [`check_status`]): it is connected and has a
//! network interface of its own, the socket's local address is this
//! computer's own tailnet address, and the socket's peer address belongs to a
//! computer of that tailnet. Every other answer, and no answer, refuses.
//!
//! The question is one run of the Tailscale client with `status --json`. The
//! client is taken from a fixed absolute install path. It is never looked up
//! through `PATH` and never run through a shell, and nothing from the link is
//! passed to it: the two addresses are compared here. Ryu's own tailnet client
//! ([`crate::sidecar::tailscale`]) cannot answer, because it runs in userspace
//! and gives the operating system no interface a socket could leave through.

use crate::win_process::NoWindow;
use serde_json::Value;
use std::{
    net::{IpAddr, SocketAddr},
    path::Path,
    process::Stdio,
    time::Duration,
};
use tokio::io::AsyncReadExt;

/// The whole proof ends within this, so a dead daemon cannot hang a link.
const PROOF_TIMEOUT: Duration = Duration::from_secs(3);
/// The most of an answer that is read. A longer answer refuses.
const MAX_ANSWER_BYTES: u64 = 16 * 1024 * 1024;

/// Where an installed Tailscale keeps its client. Absolute paths only. A
/// system that is not listed has no proof, so it routes over https only.
#[cfg(target_os = "macos")]
const KNOWN_CLIENTS: &[&str] = &[
    "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
    "/usr/local/bin/tailscale",
    "/opt/homebrew/bin/tailscale",
];
#[cfg(target_os = "linux")]
const KNOWN_CLIENTS: &[&str] = &[
    "/usr/bin/tailscale",
    "/usr/sbin/tailscale",
    "/usr/local/bin/tailscale",
    "/snap/bin/tailscale",
    "/run/current-system/sw/bin/tailscale",
];
#[cfg(target_os = "windows")]
const KNOWN_CLIENTS: &[&str] = &["C:\\Program Files\\Tailscale\\tailscale.exe"];
#[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
const KNOWN_CLIENTS: &[&str] = &[];

/// Why the local Tailscale did not prove a link.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ProofError {
    /// This system has no known place to ask.
    Unsupported,
    /// No Tailscale client is at a known install path.
    NotInstalled,
    /// The client could not be run, or it could not reach its daemon.
    NoAnswer,
    /// The client did not answer in time.
    TimedOut,
    /// The answer is not the status object this check reads.
    Unreadable,
    /// Tailscale is stopped, signed out or still starting.
    NotRunning,
    /// Tailscale runs in userspace, without a network interface.
    NoInterface,
    /// The socket's local address is not this computer's tailnet address.
    NotOwnAddress,
    /// The socket's peer address is not a computer of this tailnet.
    NotAPeer,
}

impl ProofError {
    /// The refusal as the link shows it. Fixed text: it never holds an
    /// address, a name or a credential.
    pub(crate) fn text(self) -> &'static str {
        match self {
            Self::Unsupported => {
                "Ryu cannot ask Tailscale on this system, so only an https:// address can be routed from here"
            }
            Self::NotInstalled => {
                "Tailscale was not found on this computer; install the Tailscale app here, or give that computer an https:// address"
            }
            Self::NoAnswer => {
                "Tailscale did not answer on this computer; open Tailscale here and try again"
            }
            Self::TimedOut => {
                "Tailscale did not answer in time on this computer; nothing was sent"
            }
            Self::Unreadable => {
                "Ryu could not read what Tailscale answered on this computer; update Tailscale, or give that computer an https:// address"
            }
            Self::NotRunning => {
                "Tailscale is not connected on this computer; open Tailscale here and connect"
            }
            Self::NoInterface => {
                "Tailscale runs without a network interface on this computer; use the Tailscale app here, or give that computer an https:// address"
            }
            Self::NotOwnAddress => {
                "this connection would not leave through this computer's own Tailscale address; nothing was sent"
            }
            Self::NotAPeer => {
                "that address is not a computer of your Tailscale network; use the computer's own Tailscale address"
            }
        }
    }
}

/// An address as the comparison reads it: an IPv4 address written inside an
/// IPv6 one is the IPv4 address.
fn plain(ip: IpAddr) -> IpAddr {
    match ip {
        IpAddr::V6(v6) => v6.to_ipv4_mapped().map_or(ip, IpAddr::V4),
        IpAddr::V4(_) => ip,
    }
}

/// Whether a `TailscaleIPs` list holds `ip`.
fn lists(addresses: Option<&Value>, ip: IpAddr) -> bool {
    addresses.and_then(Value::as_array).is_some_and(|list| {
        list.iter()
            .filter_map(Value::as_str)
            .filter_map(|text| text.parse::<IpAddr>().ok())
            .any(|listed| plain(listed) == ip)
    })
}

/// Whether a field that marks a peer as unusable is absent or `false`. Any
/// other value counts as set.
fn unset(node: &Value, name: &str) -> bool {
    matches!(node.get(name), None | Some(Value::Bool(false)))
}

/// Read the three facts out of one `status --json` answer for a socket whose
/// two ends are `local` and `peer`.
///
/// (a) Tailscale is connected (`BackendState` is `Running`) and has a network
/// interface (`TUN`). (b) `local` is one of this computer's own addresses
/// (`Self.TailscaleIPs`). (c) `peer` is an own address of a computer in the
/// current network map (`Peer`), whose key is not expired and which is not
/// listed only because a node was shared out to it. An address that is merely
/// routed by a peer (a subnet router) is in no `TailscaleIPs` list, so it is
/// refused: behind the router the bytes would travel unprotected.
pub(crate) fn check_status(status: &Value, local: IpAddr, peer: IpAddr) -> Result<(), ProofError> {
    let (local, peer) = (plain(local), plain(peer));
    let Some(state) = status.get("BackendState").and_then(Value::as_str) else {
        return Err(ProofError::Unreadable);
    };
    if state != "Running" {
        return Err(ProofError::NotRunning);
    }
    match status.get("TUN").and_then(Value::as_bool) {
        Some(true) => {}
        Some(false) => return Err(ProofError::NoInterface),
        None => return Err(ProofError::Unreadable),
    }
    let Some(own) = status.get("Self").filter(|own| own.is_object()) else {
        return Err(ProofError::Unreadable);
    };
    if !lists(own.get("TailscaleIPs"), local) {
        return Err(ProofError::NotOwnAddress);
    }
    let known = status
        .get("Peer")
        .and_then(Value::as_object)
        .is_some_and(|peers| {
            peers.values().any(|node| {
                node.get("InNetworkMap") == Some(&Value::Bool(true))
                    && unset(node, "Expired")
                    && unset(node, "ShareeNode")
                    && lists(node.get("TailscaleIPs"), peer)
            })
        });
    if known {
        Ok(())
    } else {
        Err(ProofError::NotAPeer)
    }
}

/// Run one client with `status --json` and parse what it prints.
async fn ask(client: &Path) -> Result<Value, ProofError> {
    let mut child = tokio::process::Command::new(client)
        .args(["status", "--json"])
        // The macOS app binary acts as the command line client when asked to.
        .env("TAILSCALE_BE_CLI", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .no_window()
        .spawn()
        .map_err(|_| ProofError::NoAnswer)?;
    let Some(stdout) = child.stdout.take() else {
        return Err(ProofError::NoAnswer);
    };
    let mut answer = Vec::new();
    let mut limited = stdout.take(MAX_ANSWER_BYTES);
    limited
        .read_to_end(&mut answer)
        .await
        .map_err(|_| ProofError::NoAnswer)?;
    if u64::try_from(answer.len()).map_or(true, |read| read >= MAX_ANSWER_BYTES) {
        return Err(ProofError::Unreadable);
    }
    let exit = child.wait().await.map_err(|_| ProofError::NoAnswer)?;
    if !exit.success() {
        return Err(ProofError::NoAnswer);
    }
    serde_json::from_slice(&answer).map_err(|_| ProofError::Unreadable)
}

/// Ask each installed client in turn. The first full proof holds. Without one
/// the first refusal is the answer.
async fn prove_with(clients: &[&str], local: IpAddr, peer: IpAddr) -> Result<(), ProofError> {
    if clients.is_empty() {
        return Err(ProofError::Unsupported);
    }
    let mut refusal = None;
    for client in clients {
        let client = Path::new(client);
        if !client.is_file() {
            continue;
        }
        let answer = match ask(client).await {
            Ok(status) => check_status(&status, local, peer),
            Err(error) => Err(error),
        };
        match answer {
            Ok(()) => return Ok(()),
            Err(error) => {
                if refusal.is_none() {
                    refusal = Some(error);
                }
            }
        }
    }
    Err(refusal.unwrap_or(ProofError::NotInstalled))
}

/// Ask the Tailscale on this computer about the two ends of a connected
/// socket. `Ok` only when all three facts hold. Bounded by [`PROOF_TIMEOUT`].
pub(crate) async fn prove(local: SocketAddr, peer: SocketAddr) -> Result<(), ProofError> {
    let asking = prove_with(KNOWN_CLIENTS, local.ip(), peer.ip());
    tokio::time::timeout(PROOF_TIMEOUT, asking)
        .await
        .unwrap_or(Err(ProofError::TimedOut))
}

#[cfg(test)]
#[path = "tailnet_proof_tests.rs"]
mod tests;
