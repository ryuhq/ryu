//! The Shadow API token and the verified peer it is released to.

use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use anyhow::Context;
use ryu_sidecar_runtime::peer_proof::{self, PeerProbe, ProofCache};

use super::data_dir;
use super::gate_proof::{self, GateAnswer};

/// How long a successful peer proof is reused before the next request
/// re-challenges Shadow. Short, so a listener swap is noticed within seconds.
const PEER_PROOF_TTL: Duration = Duration::from_secs(2);

/// How often an unverified Shadow listener is logged from the request path.
const UNVERIFIED_WARN_INTERVAL: Duration = Duration::from_secs(60);

// ── Shadow API token ───────────────────────────────────────────────────────────
//
// Shadow's HTTP surface is bearer-gated (apps/shadow/src/server.rs): everything
// except `/health` requires a shared secret so a hostile local process or web
// page cannot read screen history or flip capture consent. The secret is a
// persisted file under the Shadow data dir; Core reads-or-creates it at spawn
// and presents it from every Shadow client.
//
// Presenting it is gated: a loopback port can be squatted by another local user
// while Shadow is down, so Core sends the token only to a listener that proved
// it already holds it (see "Verified peer" below). Every outbound Shadow call
// that carries the token goes through [`verified_api_token`].

/// Path of the persisted Shadow API token: `<data dir>/services/shadow/api-token`.
/// It is the same file Shadow itself resolves, because
/// [`super::ShadowProcess::start`] points `SHADOW_DATA_DIR` at [`data_dir`].
pub(super) fn api_token_path() -> std::path::PathBuf {
    data_dir().join("api-token")
}

/// Read-or-create the shared-secret Shadow API token (owner-only permissions),
/// mirroring Shadow's own first-run minting so whichever side starts first wins
/// and the other reads the same value.
pub(crate) fn ensure_api_token() -> anyhow::Result<String> {
    let path = api_token_path();
    crate::atomic_file::read_or_create_secret(&path, || {
        format!(
            "{}{}",
            uuid::Uuid::new_v4().simple(),
            uuid::Uuid::new_v4().simple()
        )
    })
    .context("persisting shadow api token")
}

/// Resolve the token Core's Shadow clients present: `SHADOW_API_TOKEN` env
/// (operator override; the spawn env in [`super::ShadowProcess::start`] honours
/// the same export), else the profile-aware token file (a standalone `shadow start`
/// resolves the same `services/shadow` dir, so Core adopts such servers).
/// `None` = no token found; Shadow will reject the call (fail closed).
pub fn api_token() -> Option<String> {
    if let Ok(env_token) = std::env::var("SHADOW_API_TOKEN") {
        let trimmed = env_token.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_owned());
        }
    }
    let existing = std::fs::read_to_string(api_token_path()).ok()?;
    let trimmed = existing.trim();
    (!trimmed.is_empty()).then(|| trimmed.to_owned())
}

/// The token file [`api_token`] reads, or `None` when an operator-exported
/// `SHADOW_API_TOKEN` takes precedence over it. Handed to the clips and
/// meetings sidecars (`SHADOW_API_TOKEN_FILE`) so they read the current token
/// on every call: [`rotate_api_token`] can replace it after they were spawned.
pub(crate) fn api_token_file() -> Option<std::path::PathBuf> {
    let overridden = std::env::var("SHADOW_API_TOKEN").is_ok_and(|token| !token.trim().is_empty());
    (!overridden).then(api_token_path)
}

/// Replace the persisted token with a fresh one. Called when an unverified
/// listener is found on Shadow's port: it may have collected the old token from
/// an earlier Core that did not verify peers. An operator-exported
/// `SHADOW_API_TOKEN` cannot be rotated from here and is left alone (logged).
pub(super) fn rotate_api_token() {
    if std::env::var("SHADOW_API_TOKEN").is_ok_and(|token| !token.trim().is_empty()) {
        tracing::warn!(
            "shadow: SHADOW_API_TOKEN is set by the operator, so Core cannot rotate it; rotate it yourself if the port squatter may have seen it"
        );
        return;
    }
    let token = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    match crate::atomic_file::write_atomic(&api_token_path(), token.as_bytes()) {
        Ok(()) => tracing::warn!(
            "shadow: rotated the Shadow API token; the clips and meetings sidecars re-read it from the token file, and other clients that cached the old one fail Shadow's peer check until they restart"
        ),
        Err(e) => tracing::error!("shadow: could not rotate the Shadow API token: {e}"),
    }
    PEER_PROOF_CACHE.forget();
}

// ── Verified peer ──────────────────────────────────────────────────────────────
//
// A listener on Shadow's port is trusted only when it proved two things over
// HTTP, each for a fresh challenge:
//
// - it holds the token: it answered `/health?challenge=` with
//   `HMAC-SHA256(token, …)` (`ryu_sidecar_runtime::peer_proof`);
// - it has the capture consent gate (`gate_proof`).
//
// The rule is the same for a Shadow this Core spawned, a dev `shadow start`
// and a Shadow left running by an earlier Core. Nothing else earns trust: not
// being Core's own child, not owning the listener socket, not the gate marker
// in the binary file.
//
// A listener that holds the token but cannot prove the gate is ungated. It may
// record without consent, so Core does not adopt it and does not use it: no
// proxied request reaches it. Core only ends it. Its own child ends through
// the process handle and gets no request. A Shadow that Core holds no handle
// of gets one request, the request to stop, with the bearer it has just
// proved it holds. After the stop grace Core ends it through the PID file an
// earlier Core left behind (`untrusted.rs`). When it is still up after that,
// `start` and `stop` fail and say that it must be quit.
//
// Anything else answering on the port is unverified: Core does not adopt it,
// does not send it the token (or any proxied request), and reports the port
// conflict from `start`.

/// Recent successful proofs, shared by every Core Shadow client.
pub(super) static PEER_PROOF_CACHE: ProofCache = ProofCache::new(PEER_PROOF_TTL);

/// When the request path last logged an unverified listener.
static LAST_UNVERIFIED_WARNING: Mutex<Option<Instant>> = Mutex::new(None);

/// Who is answering on Shadow's port.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ShadowPeer {
    /// Proved it holds the token and has the capture consent gate. The only
    /// trusted class.
    Proven,
    /// Proved it holds the token, but not that it has the capture consent
    /// gate. Never trusted and never used. `start` and `stop` ask it once to
    /// stop, with the bearer, and then end it as a process when Core has a
    /// record of it.
    Ungated(&'static str),
    /// Something answers `/health`, but it did not prove it is Shadow.
    Unverified(&'static str),
    /// Nothing healthy answers.
    Absent,
}

impl ShadowPeer {
    /// Whether Core may adopt this peer and send it the token and requests.
    /// True only for a peer that proved the token and the gate.
    pub(super) fn is_trusted(self) -> bool {
        matches!(self, Self::Proven)
    }
}

/// Short-timeout, no-redirect client for peer probes, so a hostile listener
/// can neither stall the request path nor bounce the probe elsewhere.
fn peer_client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .user_agent("ryu-core/0.1")
            .connect_timeout(Duration::from_millis(500))
            .timeout(Duration::from_secs(2))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap_or_else(|_| reqwest::Client::new())
    })
}

pub(super) fn local_base_url(port: u16) -> String {
    format!("http://127.0.0.1:{port}")
}

/// Classify the listener at `base_url`. Never sends the token.
pub(crate) async fn check_peer(
    client: &reqwest::Client,
    base_url: &str,
    token: Option<&str>,
) -> ShadowPeer {
    let Some(token) = token.filter(|token| !token.is_empty()) else {
        // Without a token nothing can be proven, so nothing is trusted.
        let health = format!("{}/health", base_url.trim_end_matches('/'));
        let reachable = client
            .get(health)
            .send()
            .await
            .is_ok_and(|response| response.status().is_success());
        return if reachable {
            ShadowPeer::Unverified("could not be challenged because no Shadow API token exists")
        } else {
            ShadowPeer::Absent
        };
    };
    match peer_proof::probe(client, base_url, token).await {
        PeerProbe::Proven => match gate_proof::check(client, base_url, token).await {
            GateAnswer::Proven => ShadowPeer::Proven,
            GateAnswer::Refused(reason) => ShadowPeer::Ungated(reason),
            GateAnswer::Unreachable => ShadowPeer::Absent,
        },
        PeerProbe::Unreachable => ShadowPeer::Absent,
        PeerProbe::WrongProof => {
            ShadowPeer::Unverified("answered the peer challenge with a wrong proof")
        }
        PeerProbe::NoProof => ShadowPeer::Unverified("did not answer the peer challenge"),
    }
}

/// The Shadow API token, released only when the listener at [`base_url`] is a
/// verified Shadow (see "Verified peer"). Every Core call that sends Shadow the
/// bearer goes through this. `None` means: send nothing to Shadow at all,
/// because there is no token or the listener did not prove both the token and
/// the capture consent gate.
pub async fn verified_api_token() -> Option<String> {
    let token = api_token()?;
    let base = base_url();
    if PEER_PROOF_CACHE.is_fresh(&base, &token) {
        return Some(token);
    }
    match check_peer(peer_client(), &base, Some(&token)).await {
        ShadowPeer::Proven => {
            PEER_PROOF_CACHE.remember(&base, &token);
            Some(token)
        }
        ShadowPeer::Ungated(reason) | ShadowPeer::Unverified(reason) => {
            PEER_PROOF_CACHE.forget();
            warn_unverified(&base, reason);
            None
        }
        ShadowPeer::Absent => {
            PEER_PROOF_CACHE.forget();
            None
        }
    }
}

fn warn_unverified(base: &str, reason: &str) {
    let mut last = LAST_UNVERIFIED_WARNING
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if last.is_some_and(|at| at.elapsed() < UNVERIFIED_WARN_INTERVAL) {
        return;
    }
    *last = Some(Instant::now());
    tracing::warn!(
        "shadow: the listener at {base} {reason}; withholding the Shadow API token and requests"
    );
}

/// Resolve the Shadow base URL: `RYU_SHADOW_URL` if set, else the profile-aware
/// default (`127.0.0.1:3030` on release, `:4030` on dev, …) matching the port the
/// [`super::ShadowProcess`] spawns on. `profile::apply_env_defaults` also seeds
/// `RYU_SHADOW_URL` under a non-release profile, so this fallback and the env
/// resolve to the same port either way. Used by the `/api/shadow/*` proxy (the
/// bridge the declarative `shadow` plugin tools reach Shadow through).
///
/// A `localhost` host is pinned to `127.0.0.1` (see
/// [`peer_proof::pin_localhost`]), so the peer probe and the request that
/// follows it reach the one address Shadow binds.
pub fn base_url() -> String {
    let base = std::env::var("RYU_SHADOW_URL")
        .unwrap_or_else(|_| format!("http://127.0.0.1:{}", crate::profile::port(3030)));
    pin_localhost_base(base)
}

/// `base` with a `localhost` host replaced by `127.0.0.1`; any other URL is
/// returned unchanged.
pub(super) fn pin_localhost_base(base: String) -> String {
    let Ok(mut url) = reqwest::Url::parse(&base) else {
        return base;
    };
    if !peer_proof::pin_localhost(&mut url) {
        return base;
    }
    let pinned = String::from(url);
    if base.ends_with('/') {
        pinned
    } else {
        pinned.trim_end_matches('/').to_owned()
    }
}
