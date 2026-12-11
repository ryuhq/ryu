//! The local Gateway HTTP fixture for the shipped grant lifecycle matrix. It
//! answers `/v1/grants/validate` for the target package with the refusal or
//! approval its current mode names.

use axum::{extract::State, http::StatusCode, Json};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};

/// Shared fixture state. `mode` applies only to requests for `target`; every
/// other package is approved so dependency enables never mask the target gate.
#[derive(Clone)]
pub(super) struct Gateway {
    pub(super) mode: Arc<Mutex<&'static str>>,
    pub(super) target: Arc<Mutex<String>>,
    pub(super) requests: Arc<Mutex<Vec<Value>>>,
}

pub(super) async fn validate(
    State(gateway): State<Gateway>,
    Json(body): Json<Value>,
) -> (StatusCode, Json<Value>) {
    gateway.requests.lock().unwrap().push(body.clone());
    let grants = body["grants"].as_array().unwrap().clone();
    let target = body["app_id"].as_str().unwrap() == *gateway.target.lock().unwrap();
    let mode = *gateway.mode.lock().unwrap();
    if !target || mode == "allow" {
        return (
            StatusCode::OK,
            Json(json!({"approved":grants,"denied":[],"all_approved":true})),
        );
    }
    match mode {
        "deny" => (
            StatusCode::OK,
            Json(json!({"approved":[],"denied":grants,"all_approved":false})),
        ),
        "unavailable" => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({"error":"local fixture unavailable"})),
        ),
        "malformed" => (StatusCode::OK, Json(json!({"approved":grants,"denied":[]}))),
        "forged" => (
            StatusCode::OK,
            Json(json!({"approved":["undeclared:fixture"],"denied":[],"all_approved":true})),
        ),
        _ => panic!("unknown fixture mode"),
    }
}
