//! Tagging a relayed identity challenge with the address the facade accepted it on.
use super::*;

/// Header the facade adds to a relayed identity challenge: the canonical local
/// address of the client connection it accepted (`core_identity.rs`).
pub const RELAYED_LOCAL_ADDR_HEADER: &str = "x-ryu-dev-execution-local-addr";
/// MAC over [`RELAYED_LOCAL_ADDR_HEADER`] and the challenge nonce, keyed by the
/// facade/worker proof key.
pub const RELAYED_LOCAL_PROOF_HEADER: &str = "x-ryu-dev-execution-local-proof";
pub(super) const IDENTITY_TARGET_PREFIX: &str = "/api/health/identity?";
pub(super) const IDENTITY_REQUEST_PREFIX: &[u8] = b"GET /api/health/identity?";
pub(super) const RELAY_HEAD_LIMIT: usize = 8192;

pub(super) fn relayed_local_mac(key: &str, local: &str, nonce: &str) -> String {
    ryu_crypto::hmac_sha256_hex(
        key.as_bytes(),
        format!("ryu-dev-execution-core-identity-v1:{local}:{nonce}").as_bytes(),
    )
}

/// What a dev execution worker makes of the facade's identity tag.
#[derive(Debug, PartialEq, Eq)]
pub enum RelayedLocal {
    /// No tag: prove the connection's own local address.
    Absent,
    /// The facade accepted the client on this address.
    Verified(SocketAddr),
    /// A tag that is duplicated, malformed, unkeyed or forged.
    Rejected,
}

/// Verify the facade's tag on an identity challenge. Only the facade and its
/// worker hold `key`, so nothing else can make the worker prove an address
/// other than the private one its connection was accepted on.
pub fn relayed_local_addr(
    headers: &axum::http::HeaderMap,
    nonce: Option<&str>,
    key: Option<&str>,
) -> RelayedLocal {
    let addrs: Vec<_> = headers.get_all(RELAYED_LOCAL_ADDR_HEADER).iter().collect();
    let proofs: Vec<_> = headers.get_all(RELAYED_LOCAL_PROOF_HEADER).iter().collect();
    if addrs.is_empty() && proofs.is_empty() {
        return RelayedLocal::Absent;
    }
    let ([addr], [proof], Some(key), Some(nonce)) =
        (addrs.as_slice(), proofs.as_slice(), key, nonce)
    else {
        return RelayedLocal::Rejected;
    };
    let (Ok(addr), Ok(proof)) = (addr.to_str(), proof.to_str()) else {
        return RelayedLocal::Rejected;
    };
    let Ok(local) = addr.parse::<SocketAddr>() else {
        return RelayedLocal::Rejected;
    };
    let canonical = crate::server::core_identity::canonical_local_addr(local);
    if canonical != addr
        || !local.ip().to_canonical().is_loopback()
        || !proof_matches(proof, &relayed_local_mac(key, &canonical, nonce))
    {
        return RelayedLocal::Rejected;
    }
    RelayedLocal::Verified(local)
}

/// The facade's key, only inside a dev execution worker.
pub fn worker_relay_key() -> Option<String> {
    let key = std::env::var(PROOF_ENV).ok()?;
    (std::env::var(WORKER_ENV).as_deref() == Ok("1") && key.len() == 64).then_some(key)
}

pub(super) fn head_end(bytes: &[u8]) -> Option<usize> {
    bytes.windows(4).position(|window| window == b"\r\n\r\n")
}

/// The nonce of an origin-form `GET /api/health/identity?nonce=<64 hex>`.
pub(super) fn identity_nonce(request_line: &str) -> Option<&str> {
    let mut parts = request_line.split(' ');
    let (Some("GET"), Some(target), Some(version), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return None;
    };
    if !version.starts_with("HTTP/1.") {
        return None;
    }
    let query = target.strip_prefix(IDENTITY_TARGET_PREFIX)?;
    let mut nonces = query
        .split('&')
        .filter_map(|pair| pair.strip_prefix("nonce="));
    let nonce = nonces.next()?;
    (nonces.next().is_none()
        && nonce.len() == 64
        && nonce.bytes().all(|byte| byte.is_ascii_hexdigit()))
    .then_some(nonce)
}

/// Tag a buffered identity challenge with the address the facade accepted it
/// on. Any tag the client sent is dropped first. Anything else is returned
/// byte for byte.
pub(super) fn tag_identity_challenge(buffered: Vec<u8>, local: SocketAddr, key: &str) -> Vec<u8> {
    let Some(end) = head_end(&buffered) else {
        return buffered;
    };
    let Ok(head) = std::str::from_utf8(&buffered[..end]) else {
        return buffered;
    };
    let mut lines = head.split("\r\n");
    let request_line = lines.next().unwrap_or_default();
    let Some(nonce) = identity_nonce(request_line) else {
        return buffered;
    };
    let local_text = crate::server::core_identity::canonical_local_addr(local);
    let mut tagged = format!("{request_line}\r\n");
    for line in lines {
        let name = line.split_once(':').map_or("", |(name, _)| name.trim());
        if name.eq_ignore_ascii_case(RELAYED_LOCAL_ADDR_HEADER)
            || name.eq_ignore_ascii_case(RELAYED_LOCAL_PROOF_HEADER)
        {
            continue;
        }
        tagged.push_str(line);
        tagged.push_str("\r\n");
    }
    tagged.push_str(&format!(
        "{RELAYED_LOCAL_ADDR_HEADER}: {local_text}\r\n{RELAYED_LOCAL_PROOF_HEADER}: {}\r\n\r\n",
        relayed_local_mac(key, &local_text, nonce)
    ));
    let mut bytes = tagged.into_bytes();
    bytes.extend_from_slice(&buffered[end + 4..]);
    bytes
}

/// Read the start of a client's first request: as soon as it cannot be Core's
/// identity challenge, or once its head is complete, return what was read
/// (tagged when it is the challenge) so it is relayed ahead of the rest.
pub(super) async fn first_request(
    client: &mut TcpStream,
    local: Option<SocketAddr>,
    key: &str,
) -> std::io::Result<Vec<u8>> {
    use tokio::io::AsyncReadExt;
    let mut buffered = Vec::new();
    let mut chunk = [0u8; 2048];
    loop {
        let compared = buffered.len().min(IDENTITY_REQUEST_PREFIX.len());
        if buffered[..compared] != IDENTITY_REQUEST_PREFIX[..compared] {
            return Ok(buffered);
        }
        if head_end(&buffered).is_some() {
            return Ok(match local {
                Some(local) => tag_identity_challenge(buffered, local, key),
                None => buffered,
            });
        }
        // A bare-LF head (which hyper also accepts) is relayed untagged rather
        // than waited on, and so proves only the worker's private address.
        if buffered.len() >= RELAY_HEAD_LIMIT || buffered.windows(2).any(|pair| pair == b"\n\n") {
            return Ok(buffered);
        }
        let read = client.read(&mut chunk).await?;
        if read == 0 {
            return Ok(buffered);
        }
        buffered.extend_from_slice(&chunk[..read]);
    }
}
