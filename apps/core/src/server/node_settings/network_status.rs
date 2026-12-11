//! Network mode status (`crate::network_mode`).

use crate::server::*;

/// `GET /api/network/status` reports whether this node runs sealed, what
/// sealed mode holds back and what it does not cover yet. Read only, the mode
/// is decided at boot.
///
/// Not in the OpenAPI document yet. The committed spec is compared with
/// `api_doc()` and regenerated from a Core build, so the registration lands
/// with the first client that reads this route (see the plan of PR 17-2b).
pub(in crate::server) async fn get_network_status() -> axum::response::Response {
    (
        StatusCode::OK,
        Json(crate::network_mode::status_json(crate::network_mode::mode())),
    )
        .into_response()
}
