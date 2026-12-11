//! Tests of `GET /api/network/status`, the handler in
//! `node_settings/network_status.rs` (`network_status::get_network_status`).

use crate::network_mode::{status_json, NetworkMode, SealedForTest};
use crate::server::get_network_status;

async fn status_body() -> serde_json::Value {
    let response = get_network_status().await;
    assert_eq!(response.status(), axum::http::StatusCode::OK);
    let bytes = axum::body::to_bytes(response.into_body(), 64 * 1024)
        .await
        .expect("read the status body");
    serde_json::from_slice(&bytes).expect("the status body is JSON")
}

/// A node that set nothing answers `open`, with no forced switch and no gap.
#[tokio::test]
async fn an_open_node_reports_the_open_body() {
    assert_eq!(status_body().await, status_json(NetworkMode::Open));
}

/// The route reports the mode of the running process, here the sealed thread
/// of this test, with the gaps part 1 leaves open.
#[tokio::test]
async fn a_sealed_node_reports_the_sealed_body_with_its_gaps() {
    let _sealed = SealedForTest::on_this_thread();
    let body = status_body().await;
    assert_eq!(body, status_json(NetworkMode::Sealed));
    assert_eq!(body["mode"], "sealed");
    assert_eq!(body["blocks_requested_calls"], false);
}
