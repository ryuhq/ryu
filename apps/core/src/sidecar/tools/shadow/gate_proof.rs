//! Proof that a running Shadow has the capture consent gate.
//!
//! A Shadow built before the gate opens the screen, keyboard, mouse and
//! microphone devices at start without asking. Core refuses to SPAWN such a
//! binary (`downloader/consent_gate.rs` looks for the marker in the file), but
//! a Shadow that is already running was never checked that way: it may be an
//! orphan of an older Core, or a build a person started by hand. So a running
//! Shadow has to prove the gate itself before Core uses it.
//!
//! A gated Shadow reports two fields in its `/health` answer:
//!
//! - `capture_gate` holds the gate marker, [`GATE_MARKER`];
//! - `capture_gate_proof` holds, for the caller's `?challenge=`, the loopback
//!   peer proof (`ryu_sidecar_runtime::peer_proof`) made with a key derived
//!   from the marker and the API token ([`gate_key`]) instead of the token
//!   itself.
//!
//! An older Shadow has neither field. It does answer any challenge with a
//! proof made with the token, so a value derived from the challenge alone could
//! be fetched from it by a process in between. A proof under another key cannot:
//! the old build never makes one. The challenge is fresh for every check, so an
//! answer cannot be replayed either.
//!
//! Like the marker in the file, the proof shows that the answering process was
//! built from source that has the gate, not that the gate works.

use ryu_sidecar_runtime::peer_proof;
use sha2::{Digest, Sha256};

/// Must equal `GATE_MARKER` in Shadow's `capture_engine/consent.rs` (and the
/// bytes `downloader/consent_gate.rs` looks for in the binary).
pub(super) const GATE_MARKER: &str = "ryu-shadow-capture-consent-gate-v1";

/// Health field that names the gate of the answering build.
pub(super) const GATE_FIELD: &str = "capture_gate";

/// Health field that carries the proof for the caller's challenge.
pub(super) const GATE_PROOF_FIELD: &str = "capture_gate_proof";

/// Largest health body the check reads, as in the peer probe.
const MAX_HEALTH_BODY_BYTES: usize = 4 * 1024;

/// Lowercase hex of SHA-256 over the marker, one zero byte and the token.
/// Shadow derives the same key in `capture_engine/consent.rs`.
pub(super) fn gate_key(token: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(GATE_MARKER.as_bytes());
    hasher.update([0u8]);
    hasher.update(token.as_bytes());
    hex::encode(hasher.finalize())
}

/// What the health `body` says about the gate, for the `challenge` Core sent.
/// `Err` holds the reason, worded to follow "the Shadow on <address> ...".
pub(super) fn verdict(
    body: &serde_json::Value,
    token: &str,
    challenge: &str,
) -> Result<(), &'static str> {
    match body.get(GATE_FIELD).and_then(|value| value.as_str()) {
        None => return Err("reports no capture consent gate (a Shadow from before the gate)"),
        Some(gate) if gate != GATE_MARKER => {
            return Err("reports a capture consent gate this Core does not know")
        }
        Some(_) => {}
    }
    match body.get(GATE_PROOF_FIELD).and_then(|value| value.as_str()) {
        None => Err("gave no proof of its capture consent gate"),
        Some(provided)
            if !token.is_empty() && peer_proof::verify(&gate_key(token), challenge, provided) =>
        {
            Ok(())
        }
        Some(_) => Err("gave a wrong proof of its capture consent gate"),
    }
}

/// What a listener answered when asked to prove the gate.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum GateAnswer {
    /// It has the gate.
    Proven,
    /// It answered without a valid proof. Holds the reason (see [`verdict`]).
    Refused(&'static str),
    /// No health answer came back, so nothing is known about the listener.
    Unreachable,
}

/// Ask the listener at `base_url` to prove the gate. Never sends `token`; it
/// is only used to check the answer.
pub(super) async fn check(client: &reqwest::Client, base_url: &str, token: &str) -> GateAnswer {
    let challenge = peer_proof::new_challenge();
    let url = format!(
        "{}/health?{}={challenge}",
        base_url.trim_end_matches('/'),
        peer_proof::CHALLENGE_QUERY_PARAM
    );
    let Ok(mut response) = client.get(&url).send().await else {
        return GateAnswer::Unreachable;
    };
    if !response.status().is_success() {
        return GateAnswer::Unreachable;
    }
    let unreadable =
        GateAnswer::Refused("gave an unreadable answer to the capture consent gate challenge");
    let mut body = Vec::new();
    loop {
        match response.chunk().await {
            Ok(Some(chunk)) if body.len() + chunk.len() <= MAX_HEALTH_BODY_BYTES => {
                body.extend_from_slice(&chunk);
            }
            Ok(Some(_)) => return unreadable,
            Ok(None) => break,
            Err(_) => return GateAnswer::Unreachable,
        }
    }
    let Ok(body) = serde_json::from_slice::<serde_json::Value>(&body) else {
        return unreadable;
    };
    match verdict(&body, token, &challenge) {
        Ok(()) => GateAnswer::Proven,
        Err(reason) => GateAnswer::Refused(reason),
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    const CHALLENGE: &str = "0123456789abcdef0123456789abcdef";

    /// Pinned vector shared with Shadow
    /// (`apps/shadow/src/capture_engine/consent/tests.rs`), so the two key
    /// derivations cannot drift apart silently.
    #[test]
    fn the_gate_proof_matches_the_vector_shadow_gives() {
        assert_eq!(GATE_MARKER, "ryu-shadow-capture-consent-gate-v1");
        assert_eq!(
            gate_key("token"),
            "2f9b14c52f2fba587495b5d926afff495603c8f343b81ea36c68d6cfb3084f97"
        );
        assert_eq!(
            peer_proof::proof(&gate_key("token"), CHALLENGE).as_deref(),
            Some("11418f1941e79e6506a6093a57bbcc29e3129e2b5b8fda8813ce85ff0e351df2")
        );
    }

    fn health(gate: Option<&str>, proof: Option<String>) -> serde_json::Value {
        let mut body = json!({ "status": "healthy", "sealing": "ok" });
        if let Some(gate) = gate {
            body[GATE_FIELD] = gate.into();
        }
        if let Some(proof) = proof {
            body[GATE_PROOF_FIELD] = proof.into();
        }
        body
    }

    #[test]
    fn only_the_marker_with_its_proof_passes() {
        let good = peer_proof::proof(&gate_key("token"), CHALLENGE);
        assert_eq!(
            verdict(&health(Some(GATE_MARKER), good.clone()), "token", CHALLENGE),
            Ok(())
        );
        // The health answer of a Shadow from before the gate (v0.5.1): a peer
        // proof and `sealing`, no gate field.
        let mut old = health(None, None);
        old["proof"] = peer_proof::proof("token", CHALLENGE).into();
        assert!(verdict(&old, "token", CHALLENGE)
            .unwrap_err()
            .contains("no capture consent gate"));
        // The marker alone is a claim, not a proof.
        assert!(
            verdict(&health(Some(GATE_MARKER), None), "token", CHALLENGE)
                .unwrap_err()
                .contains("no proof")
        );
        let wrong = [
            // The only proof an older Shadow can be made to give: the token's
            // own peer proof for the same challenge.
            peer_proof::proof("token", CHALLENGE),
            // A proof for another challenge (a replay) or another token.
            peer_proof::proof(&gate_key("token"), "fedcba9876543210fedcba9876543210"),
            peer_proof::proof(&gate_key("other"), CHALLENGE),
            Some("not hex".to_owned()),
        ];
        for proof in wrong {
            let body = health(Some(GATE_MARKER), proof.clone());
            assert!(
                verdict(&body, "token", CHALLENGE)
                    .unwrap_err()
                    .contains("wrong proof"),
                "{proof:?}"
            );
        }
        // Another marker is refused even with a proof that verifies.
        let other = health(Some("ryu-shadow-capture-consent-gate-v0"), good.clone());
        assert!(verdict(&other, "token", CHALLENGE)
            .unwrap_err()
            .contains("does not know"));
        // A marker that is not a string, and an empty token, prove nothing.
        let mut numeric = health(None, good.clone());
        numeric[GATE_FIELD] = 1.into();
        assert!(verdict(&numeric, "token", CHALLENGE).is_err());
        let for_empty = health(
            Some(GATE_MARKER),
            peer_proof::proof(&gate_key(""), CHALLENGE),
        );
        assert!(verdict(&for_empty, "", CHALLENGE).is_err());
    }
}
