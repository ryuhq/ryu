//! The peer challenge a host answers on the socket that then carries user bytes.
use super::*;

pub(super) fn peer_proof(key: &str, nonce: &str) -> String {
    ryu_crypto::hmac_sha256_hex(
        key.as_bytes(),
        format!("ryu-dev-execution-peer-v2:{nonce}").as_bytes(),
    )
}

/// A fresh proof is verified on the very socket that will receive user bytes.
pub(super) async fn verify_peer(stream: &mut TcpStream, key: &str) -> Result<()> {
    verify_peer_identity(stream, key, None).await
}
pub(super) async fn verify_peer_identity(
    stream: &mut TcpStream,
    key: &str,
    identity: Option<&WorkerRecord>,
) -> Result<()> {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let nonce = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    stream.write_all(format!("GET /internal/dev-execution/peer-proof?nonce={nonce} HTTP/1.1\r\nHost: localhost\r\nConnection: keep-alive\r\n\r\n").as_bytes()).await?;
    let mut headers = Vec::new();
    while !headers.ends_with(b"\r\n\r\n") {
        if headers.len() >= 4096 {
            bail!("invalid execution peer response");
        }
        headers.push(stream.read_u8().await?);
    }
    let headers = std::str::from_utf8(&headers)?;
    if !headers.starts_with("HTTP/1.1 200 ")
        || !headers
            .lines()
            .any(|line| line.eq_ignore_ascii_case("content-length: 64"))
        || headers
            .lines()
            .any(|line| line.to_ascii_lowercase().starts_with("transfer-encoding:"))
    {
        bail!("execution peer authentication failed");
    }
    let mut received = [0u8; 64];
    stream.read_exact(&mut received).await?;
    let expected = identity
        .map(|record| signed_identity(record, "peer", &nonce))
        .unwrap_or_else(|| peer_proof(key, &nonce));
    if !proof_matches(std::str::from_utf8(&received)?, &expected) {
        bail!("execution peer authentication failed");
    }
    Ok(())
}
pub(super) async fn authenticate_worker(record: &WorkerRecord) -> Result<()> {
    tokio::time::timeout(Duration::from_secs(5), async {
        if !worker_is_alive(record) {
            bail!("execution host stopped");
        }
        let mut stream = TcpStream::connect(record.private_bind).await?;
        verify_peer_identity(
            &mut stream,
            &record.proof_key,
            (record.version == RECORD_VERSION).then_some(record),
        )
        .await?;
        if !worker_is_alive(record) {
            bail!("execution host changed during authentication");
        }
        Ok::<_, anyhow::Error>(())
    })
    .await
    .context("execution host authentication timed out; ownership retained")?
}

pub async fn peer_proof_handler(
    axum::extract::Query(query): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> axum::response::Response {
    use axum::response::IntoResponse;
    let Some(nonce) = query
        .get("nonce")
        .filter(|nonce| nonce.len() == 64 && nonce.bytes().all(|byte| byte.is_ascii_hexdigit()))
    else {
        return axum::http::StatusCode::BAD_REQUEST.into_response();
    };
    let Ok(key) = std::env::var(PROOF_ENV) else {
        return axum::http::StatusCode::NOT_FOUND.into_response();
    };
    if std::env::var(WORKER_ENV).as_deref() != Ok("1") || key.len() != 64 {
        return axum::http::StatusCode::NOT_FOUND.into_response();
    }
    (
        [(axum::http::header::CACHE_CONTROL, "no-store")],
        EXECUTION_IDENTITY
            .get()
            .map(|record| signed_identity(record, "peer", nonce))
            .unwrap_or_else(|| peer_proof(&key, nonce)),
    )
        .into_response()
}
