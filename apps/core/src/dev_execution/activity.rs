//! The live-turn count the host reports to the holder of its receipt.
use super::*;

#[derive(Serialize, Deserialize)]
pub(super) struct ActivityReport {
    active_turns: usize,
}
/// Ask the authenticated host how many turns are live, on the socket that
/// passed the peer challenge.
pub(super) async fn query_activity(record: &WorkerRecord) -> Result<usize> {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    tokio::time::timeout(Duration::from_secs(5), async {
        let mut stream = TcpStream::connect(record.private_bind).await?;
        verify_peer_identity(&mut stream, &record.proof_key, Some(record)).await?;
        let nonce = format!(
            "{}{}",
            uuid::Uuid::new_v4().simple(),
            uuid::Uuid::new_v4().simple()
        );
        let proof = signed_identity(record, "activity", &nonce);
        stream
            .write_all(format!("GET {ACTIVITY_PATH}?nonce={nonce}&proof={proof} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n").as_bytes())
            .await?;
        let mut response = Vec::new();
        (&mut stream).take(8192).read_to_end(&mut response).await?;
        let text = std::str::from_utf8(&response)?;
        let (head, body) = text
            .split_once("\r\n\r\n")
            .context("invalid execution activity response")?;
        if !head.starts_with("HTTP/1.1 200 ") {
            bail!("execution host refused the activity query");
        }
        let report: ActivityReport =
            serde_json::from_str(body.trim()).context("invalid execution activity report")?;
        Ok(report.active_turns)
    })
    .await
    .context("execution activity query timed out")?
}
pub const ACTIVITY_PATH: &str = "/internal/dev-execution/activity";
/// The host's answer to [`query_activity`]. Only the holder of the ownership
/// receipt can produce the proof, and the answer is a bare count.
pub fn activity_response(
    query: &std::collections::HashMap<String, String>,
    active_turns: usize,
) -> axum::response::Response {
    use axum::response::IntoResponse;
    let Some(record) = EXECUTION_IDENTITY.get() else {
        return axum::http::StatusCode::NOT_FOUND.into_response();
    };
    if std::env::var(WORKER_ENV).as_deref() != Ok("1") {
        return axum::http::StatusCode::NOT_FOUND.into_response();
    }
    let (Some(nonce), Some(proof)) = (query.get("nonce"), query.get("proof")) else {
        return axum::http::StatusCode::BAD_REQUEST.into_response();
    };
    if nonce.len() != 64
        || proof.len() != 64
        || !nonce.bytes().all(|byte| byte.is_ascii_hexdigit())
        || !proof.bytes().all(|byte| byte.is_ascii_hexdigit())
    {
        return axum::http::StatusCode::BAD_REQUEST.into_response();
    }
    if !proof_matches(proof, &signed_identity(record, "activity", nonce)) {
        return axum::http::StatusCode::FORBIDDEN.into_response();
    }
    (
        [(axum::http::header::CACHE_CONTROL, "no-store")],
        axum::Json(ActivityReport { active_turns }),
    )
        .into_response()
}
