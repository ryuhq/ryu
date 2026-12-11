use super::*;
use serde_json::json;

const OWN_V4: &str = "100.101.102.103";
const OWN_V6: &str = "fd7a:115c:a1e0::5";
const VPS_V4: &str = "100.64.0.9";
const VPS_V6: &str = "fd7a:115c:a1e0::9";

fn ip(text: &str) -> IpAddr {
    text.parse().unwrap()
}

/// What a connected Tailscale prints, cut down to the fields the check reads
/// plus a few it must ignore. One usable peer and three that are not.
fn status() -> Value {
    json!({
        "Version": "1.90.0",
        "TUN": true,
        "BackendState": "Running",
        "TailscaleIPs": [OWN_V4, OWN_V6],
        "Self": {
            "HostName": "mac",
            "TailscaleIPs": [OWN_V4, OWN_V6],
            "InNetworkMap": true
        },
        "Peer": {
            "nodekey:aa": {
                "HostName": "vps",
                "TailscaleIPs": [VPS_V4, VPS_V6],
                "PrimaryRoutes": ["100.80.0.0/16", "10.0.0.0/24"],
                "InNetworkMap": true
            },
            "nodekey:bb": {
                "HostName": "expired",
                "TailscaleIPs": ["100.64.0.20"],
                "InNetworkMap": true,
                "Expired": true
            },
            "nodekey:cc": {
                "HostName": "sharee",
                "TailscaleIPs": ["100.64.0.30"],
                "InNetworkMap": true,
                "ShareeNode": true
            },
            "nodekey:dd": {
                "HostName": "gone",
                "TailscaleIPs": ["100.64.0.40"],
                "InNetworkMap": false
            }
        }
    })
}

fn check(status: &Value, local: &str, peer: &str) -> Result<(), ProofError> {
    check_status(status, ip(local), ip(peer))
}

#[test]
fn the_three_facts_prove_a_link() {
    let status = status();
    assert_eq!(check(&status, OWN_V4, VPS_V4), Ok(()));
    assert_eq!(check(&status, OWN_V6, VPS_V6), Ok(()));
    // An IPv4 address written inside an IPv6 one is the same address.
    assert_eq!(
        check(&status, "::ffff:100.101.102.103", "::ffff:100.64.0.9"),
        Ok(())
    );
}

#[test]
fn a_tailscale_that_is_not_connected_proves_nothing() {
    for state in [
        "Stopped",
        "NeedsLogin",
        "NeedsMachineAuth",
        "NoState",
        "Starting",
        "running",
        "",
    ] {
        let mut status = status();
        status["BackendState"] = json!(state);
        assert_eq!(
            check(&status, OWN_V4, VPS_V4),
            Err(ProofError::NotRunning),
            "{state}"
        );
    }
}

#[test]
fn a_tailscale_without_a_network_interface_proves_nothing() {
    let mut status = status();
    status["TUN"] = json!(false);
    assert_eq!(check(&status, OWN_V4, VPS_V4), Err(ProofError::NoInterface));
}

#[test]
fn an_answer_that_is_not_the_status_object_is_refused() {
    for answer in [json!({}), json!([]), json!("Running"), json!(null)] {
        assert_eq!(
            check(&answer, OWN_V4, VPS_V4),
            Err(ProofError::Unreadable),
            "{answer}"
        );
    }
    let mut state_is_a_number = status();
    state_is_a_number["BackendState"] = json!(1);
    let mut no_interface_field = status();
    no_interface_field.as_object_mut().unwrap().remove("TUN");
    let mut interface_is_text = status();
    interface_is_text["TUN"] = json!("true");
    let mut no_self = status();
    no_self.as_object_mut().unwrap().remove("Self");
    let mut self_is_null = status();
    self_is_null["Self"] = json!(null);
    for answer in [
        state_is_a_number,
        no_interface_field,
        interface_is_text,
        no_self,
        self_is_null,
    ] {
        assert_eq!(
            check(&answer, OWN_V4, VPS_V4),
            Err(ProofError::Unreadable),
            "{answer}"
        );
    }
}

#[test]
fn the_local_address_must_be_this_computers_own() {
    let status = status();
    // In the range, but another computer's address or nobody's.
    for local in [VPS_V4, "100.99.0.1", "100.64.0.40", "fd7a:115c:a1e0::77"] {
        assert_eq!(
            check(&status, local, VPS_V4),
            Err(ProofError::NotOwnAddress),
            "{local}"
        );
    }
    // The top-level list alone does not count: `Self` must list the address.
    let mut no_own_addresses = status.clone();
    no_own_addresses["Self"]["TailscaleIPs"] = json!(null);
    let mut addresses_are_not_text = status;
    addresses_are_not_text["Self"]["TailscaleIPs"] = json!([1, true, "not an address"]);
    for answer in [no_own_addresses, addresses_are_not_text] {
        assert_eq!(
            check(&answer, OWN_V4, VPS_V4),
            Err(ProofError::NotOwnAddress),
            "{answer}"
        );
    }
}

#[test]
fn the_peer_must_be_a_computer_of_this_tailnet() {
    let status = status();
    for peer in [
        // Unknown to this tailnet.
        "100.64.0.99",
        // Only routed by the vps (a subnet router), not an address of its own.
        "100.80.0.7",
        // This computer itself.
        OWN_V4,
        // Key expired.
        "100.64.0.20",
        // Listed only because a node was shared out to it.
        "100.64.0.30",
        // No longer in the network map.
        "100.64.0.40",
        // Inside the IPv6 range, nobody's address.
        "fd7a:115c:a1e0:b1a::1",
    ] {
        assert_eq!(
            check(&status, OWN_V4, peer),
            Err(ProofError::NotAPeer),
            "{peer}"
        );
    }
    let mut no_peers = status.clone();
    no_peers.as_object_mut().unwrap().remove("Peer");
    let mut peers_are_null = status.clone();
    peers_are_null["Peer"] = json!(null);
    // A flag with a value this check does not know counts as set.
    let mut odd_expiry = status.clone();
    odd_expiry["Peer"]["nodekey:aa"]["Expired"] = json!("no");
    let mut odd_share = status.clone();
    odd_share["Peer"]["nodekey:aa"]["ShareeNode"] = json!(null);
    let mut map_flag_missing = status;
    map_flag_missing["Peer"]["nodekey:aa"]
        .as_object_mut()
        .unwrap()
        .remove("InNetworkMap");
    for answer in [
        no_peers,
        peers_are_null,
        odd_expiry,
        odd_share,
        map_flag_missing,
    ] {
        assert_eq!(
            check(&answer, OWN_V4, VPS_V4),
            Err(ProofError::NotAPeer),
            "{answer}"
        );
    }
}

#[tokio::test]
async fn a_system_without_a_known_client_has_no_proof() {
    let (local, peer) = (ip(OWN_V4), ip(VPS_V4));
    assert_eq!(
        prove_with(&[], local, peer).await,
        Err(ProofError::Unsupported)
    );
    let missing = std::env::temp_dir().join("ryu-no-such-tailscale-client");
    let missing = missing.to_string_lossy();
    assert_eq!(
        prove_with(&[&*missing], local, peer).await,
        Err(ProofError::NotInstalled)
    );
}

#[tokio::test]
async fn a_client_that_cannot_be_run_gives_no_answer() {
    let missing = std::env::temp_dir().join("ryu-no-such-tailscale-client");
    assert_eq!(ask(&missing).await, Err(ProofError::NoAnswer));
}

/// Whatever this computer has installed, a loopback socket is never proven:
/// no Tailscale lists 127.0.0.1 as its own address.
#[tokio::test]
async fn the_real_question_never_proves_a_loopback_socket() {
    let local: SocketAddr = "127.0.0.1:50000".parse().unwrap();
    let peer: SocketAddr = "127.0.0.1:7980".parse().unwrap();
    assert!(prove(local, peer).await.is_err());
}

#[test]
fn every_refusal_has_its_own_fixed_readable_text() {
    let all = [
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
    let texts: std::collections::BTreeSet<&str> = all.iter().map(|error| error.text()).collect();
    assert_eq!(texts.len(), all.len(), "each refusal reads differently");
    for text in &texts {
        assert!(text.len() > 20, "{text}");
        // The link shows the text inside a sentence of its own.
        assert!(!text.ends_with('.'), "{text}");
        assert!(text.is_ascii(), "{text}");
    }
    // Where this computer cannot give the proof, the text names the way out.
    for error in [
        ProofError::Unsupported,
        ProofError::NotInstalled,
        ProofError::Unreadable,
        ProofError::NoInterface,
    ] {
        assert!(error.text().contains("https://"), "{}", error.text());
    }
}

#[test]
fn the_known_client_paths_are_absolute() {
    for client in KNOWN_CLIENTS {
        assert!(Path::new(client).is_absolute(), "{client}");
    }
    #[cfg(any(target_os = "macos", target_os = "linux", target_os = "windows"))]
    assert!(!KNOWN_CLIENTS.is_empty());
}
