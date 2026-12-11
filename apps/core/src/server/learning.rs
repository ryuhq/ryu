//! Continual-learning HTTP surface (`/api/learn/*`, `/api/experience/*`).
//!
//! Thin, Core-owned handlers over the extracted `ryu-learning` engine
//! ([`ryu_learning`], driven through [`crate::learning::learning_ctx`]): config
//! read, experience-buffer inspection, PRM scoring, skill synthesis, and the
//! reward-filtered retrain cycle. All capture/scoring is gated on the global opt-in
//! inside the engine (default OFF). See `docs/continual-learning-metaclaw-spec.md`.
//!
//! These handlers stay IN CORE (rather than the crate's own `api::routes`) because
//! two checks are kernel-owned: the per-conversation read ACL on
//! `/api/learn/synthesize` (a client-supplied conversation is distilled, a READ)
//! and the Learning-App enable gate on the whole surface (`learning_routes`).

use axum::{
    extract::{Path, State},
    response::{IntoResponse, Response},
    Json,
};
use serde_json::{json, Value};

use crate::learning::learning_ctx_for_caller;

use super::ServerState;

/// `GET /api/learn/config`: resolved, secret-free learning config.
#[utoipa::path(
    get,
    path = "/api/learn/config",
    tag = "Learning",
    summary = "resolved, secret-free learning config.",
    responses((status = 200, description = "OK", body = serde_json::Value))
)]
pub async fn config(
    State(state): State<ServerState>,
    axum::Extension(caller): axum::Extension<Option<crate::identity_verify::VerifiedCaller>>,
) -> Response {
    if let Err(resp) = require_learning_access(&state, &caller, "learning.view").await {
        return resp;
    }
    let ctx = learning_ctx_for_caller(&state, &caller);
    Json(ryu_learning::resolve_config(&*ctx.host).await).into_response()
}

/// `GET /api/experience/list`: most-recent captured turns (cap 200).
#[utoipa::path(
    get,
    path = "/api/experience/list",
    tag = "Learning",
    summary = "most-recent captured turns (cap 200).",
    responses((status = 200, description = "OK", body = serde_json::Value))
)]
pub async fn list(
    State(state): State<ServerState>,
    axum::Extension(caller): axum::Extension<Option<crate::identity_verify::VerifiedCaller>>,
) -> Response {
    if let Err(resp) = require_learning_access(&state, &caller, "learning.view").await {
        return resp;
    }
    let ctx = learning_ctx_for_caller(&state, &caller);
    let visible_conversation_ids = match ctx.host.list_conversations().await {
        Ok(conversations) => conversations
            .into_iter()
            .map(|conversation| conversation.id)
            .collect::<std::collections::HashSet<_>>(),
        Err(error) => return err(error),
    };
    match state
        .experience
        .list_visible(200, &visible_conversation_ids)
        .await
    {
        Ok(rows) => {
            let min_reward = ryu_learning::resolve_min_reward(&*ctx.host).await;
            let counts = state
                .experience
                .counts_visible(min_reward, &visible_conversation_ids)
                .await
                .unwrap_or((0, 0, 0));
            (
                axum::http::StatusCode::OK,
                Json(json!({
                    "experiences": rows,
                    "total": counts.0,
                    "scored": counts.1,
                    "trainable": counts.2,
                    "min_reward": min_reward,
                })),
            )
                .into_response()
        }
        Err(e) => err(e),
    }
}

/// `POST /api/learn/sweep`: capture new turns from the conversation store.
#[utoipa::path(
    post,
    path = "/api/learn/sweep",
    tag = "Learning",
    summary = "capture new turns from the conversation store.",
    request_body = serde_json::Value,
    responses((status = 200, description = "OK", body = serde_json::Value))
)]
pub async fn sweep(
    State(state): State<ServerState>,
    axum::Extension(caller): axum::Extension<Option<crate::identity_verify::VerifiedCaller>>,
) -> Response {
    if let Err(resp) = require_learning_access(&state, &caller, "learning.capture").await {
        return resp;
    }
    match ryu_learning::sweep_into_buffer(&learning_ctx_for_caller(&state, &caller)).await {
        Ok(added) => Json(json!({ "captured": added })).into_response(),
        Err(e) => err(e),
    }
}

/// `POST /api/learn/score`: PRM-score unscored samples (cap 256/call).
#[utoipa::path(
    post,
    path = "/api/learn/score",
    tag = "Learning",
    summary = "PRM-score unscored samples (cap 256/call).",
    request_body = serde_json::Value,
    responses((status = 200, description = "OK", body = serde_json::Value))
)]
pub async fn score(
    State(state): State<ServerState>,
    axum::Extension(caller): axum::Extension<Option<crate::identity_verify::VerifiedCaller>>,
) -> Response {
    if let Err(resp) = require_learning_access(&state, &caller, "learning.capture").await {
        return resp;
    }
    match ryu_learning::score_buffer(&learning_ctx_for_caller(&state, &caller), 256).await {
        Ok(scored) => Json(json!({ "scored": scored })).into_response(),
        Err(e) => err(e),
    }
}

/// `POST /api/learn/synthesize`: distill a skill from a conversation and propose
/// it in the approval inbox (direct activation only when the approval gate is
/// off). Body: `{ "conversation_id": "...", "force": false }`. `force` is set
/// only by a deliberate per-conversation user action; without it the call is a
/// no-op when the global learning opt-in is off (consent gate). `force` never
/// bypasses the approval inbox: this route is reachable with only the
/// per-conversation READ ACL, and an approved skill becomes node-global active
/// context for every user and agent (H13).
#[utoipa::path(
    post,
    path = "/api/learn/synthesize",
    tag = "Learning",
    summary = "distill a skill from a conversation and propose it for approval.",
    request_body = serde_json::Value,
    responses((status = 200, description = "OK", body = serde_json::Value))
)]
pub async fn synthesize(
    State(state): State<ServerState>,
    axum::Extension(caller): axum::Extension<Option<crate::identity_verify::VerifiedCaller>>,
    Json(body): Json<Value>,
) -> Response {
    if let Err(resp) = require_learning_access(&state, &caller, "learning.capture").await {
        return resp;
    }
    let Some(cid) = body.get("conversation_id").and_then(Value::as_str) else {
        return bad_request("missing `conversation_id`");
    };
    // Per-resource ACL: this DISTILLS a client-supplied conversation's content into
    // a skill (and the skill text is then readable by its author), so it is a READ of
    // that conversation by any other name. Gate it like every other by-id
    // conversation route. No-op on an unbound personal node. This ACL is kernel-owned
    // (identity), which is why the handler stays in Core rather than the crate.
    if let Err(resp) = super::require_conversation_read_by_id(&state, &caller, cid).await {
        return resp;
    }
    let force = body.get("force").and_then(Value::as_bool).unwrap_or(false);
    // Provenance (M17): stamp the verified caller into the skill's front-matter so
    // the approver sees who requested this node-global skill. `None` on an unbound
    // personal node (no identity layer).
    let requested_by = caller.as_ref().map(|c| c.user_id.as_str());
    match ryu_learning::synthesize_skill(
        &learning_ctx_for_caller(&state, &caller),
        cid,
        force,
        requested_by,
    )
    .await
    {
        Ok(outcome) => Json(outcome).into_response(),
        Err(e) => err(e),
    }
}

/// `POST /api/learn/cycle`: sweep + score + assemble the reward-filtered SFT
/// dataset. Dry run by default; `{ "execute": true }` dispatches the fine-tune.
#[utoipa::path(
    post,
    path = "/api/learn/cycle",
    tag = "Learning",
    summary = "sweep + score + assemble the reward-filtered SFT",
    request_body = serde_json::Value,
    responses((status = 200, description = "OK", body = serde_json::Value))
)]
pub async fn cycle(
    State(state): State<ServerState>,
    axum::Extension(caller): axum::Extension<Option<crate::identity_verify::VerifiedCaller>>,
    Json(body): Json<Value>,
) -> Response {
    if let Err(resp) = require_learning_access(&state, &caller, "learning.capture").await {
        return resp;
    }
    let execute = body
        .get("execute")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let improvement_run_id = body
        .get("improvementRunId")
        .or_else(|| body.get("improvement_run_id"))
        .and_then(Value::as_str);
    match ryu_learning::run_cycle_with_improvement(
        &learning_ctx_for_caller(&state, &caller),
        execute,
        improvement_run_id,
    )
    .await
    {
        Ok(plan) => Json(plan).into_response(),
        Err(e) => err(e),
    }
}

/// `POST /api/learn/merge`: merge a completed learning adapter into a
/// registered model artifact. Serving activation remains an explicit Core model
/// switch. Body: `{ "adapter_name": "..." }` (or `adapter_path`).
#[utoipa::path(
    post,
    path = "/api/learn/merge",
    tag = "Learning",
    summary = "merge a completed learning adapter into a registered model",
    description = "Forwards a completed learning adapter into the fine-tuning merge path. Provide adapter_name or adapter_path. The response returns model_id without changing the active serving model.",
    request_body = serde_json::Value,
    responses((status = 200, description = "OK", body = serde_json::Value))
)]
pub async fn merge(
    State(state): State<ServerState>,
    axum::Extension(caller): axum::Extension<Option<crate::identity_verify::VerifiedCaller>>,
    Json(body): Json<Value>,
) -> Response {
    if let Err(resp) = require_learning_access(&state, &caller, "learning.capture").await {
        return resp;
    }
    match ryu_learning::merge_cycle_output(&learning_ctx_for_caller(&state, &caller), body).await {
        Ok(outcome) => Json(outcome).into_response(),
        Err(e) => err(e),
    }
}

/// `POST /api/learn/exclude`: per-conversation opt-out. Body:
/// `{ "conversation_id": "...", "excluded": true }`. Sets the pref AND flips any
/// already-buffered rows so an excluded chat is dropped from training retroactively.
#[utoipa::path(
    post,
    path = "/api/learn/exclude",
    tag = "Learning",
    summary = "per-conversation opt-out. Body:",
    request_body = serde_json::Value,
    responses((status = 200, description = "OK", body = serde_json::Value))
)]
pub async fn exclude(
    State(state): State<ServerState>,
    axum::Extension(caller): axum::Extension<Option<crate::identity_verify::VerifiedCaller>>,
    Json(body): Json<Value>,
) -> Response {
    if let Err(resp) = require_learning_access(&state, &caller, "learning.capture").await {
        return resp;
    }
    let Some(cid) = body.get("conversation_id").and_then(Value::as_str) else {
        return bad_request("missing `conversation_id`");
    };
    let excluded = body
        .get("excluded")
        .and_then(Value::as_bool)
        .unwrap_or(true);
    if let Err(resp) = super::require_conversation_read_by_id(&state, &caller, cid).await {
        return resp;
    }
    // Flip already-buffered rows FIRST and surface any failure, the retroactive
    // training-exclusion guarantee depends on this UPDATE, so a swallowed error
    // (e.g. a busy WAL) must not be reported as success. Only persist the pref
    // once the rows are consistent.
    let flipped = match state.experience.exclude_conversation(cid, excluded).await {
        Ok(n) => n,
        Err(e) => return err(e),
    };
    let key = format!("{}{cid}", ryu_learning::LEARNING_EXCLUDE_PREFIX);
    if let Err(e) = state.preferences.set(&key, &excluded.to_string()).await {
        return err(e);
    }
    Json(json!({ "conversation_id": cid, "excluded": excluded, "rows_updated": flipped }))
        .into_response()
}

/// `GET /api/learn/exclude/:conversation_id`: read one conversation's
/// exclusion state for the sidebar toggle. The same conversation read ACL used
/// by synthesis applies because the id is a client-supplied resource selector.
#[utoipa::path(
    get,
    path = "/api/learn/exclude/{conversation_id}",
    tag = "Learning",
    summary = "read a conversation's learning exclusion state.",
    params(("conversation_id" = String, Path, description = "Conversation id")),
    responses((status = 200, description = "OK", body = serde_json::Value))
)]
pub async fn exclusion(
    State(state): State<ServerState>,
    axum::Extension(caller): axum::Extension<Option<crate::identity_verify::VerifiedCaller>>,
    Path(conversation_id): Path<String>,
) -> Response {
    if let Err(resp) = require_learning_access(&state, &caller, "learning.view").await {
        return resp;
    }
    if let Err(resp) =
        super::require_conversation_read_by_id(&state, &caller, &conversation_id).await
    {
        return resp;
    }
    let key = format!("{}{conversation_id}", ryu_learning::LEARNING_EXCLUDE_PREFIX);
    let excluded = state
        .preferences
        .get(&key)
        .await
        .ok()
        .flatten()
        .map(|value| {
            matches!(
                value.trim().to_ascii_lowercase().as_str(),
                "1" | "true" | "yes" | "on"
            )
        })
        .unwrap_or(false);
    Json(json!({ "conversation_id": conversation_id, "excluded": excluded })).into_response()
}

fn err(e: anyhow::Error) -> Response {
    (
        axum::http::StatusCode::INTERNAL_SERVER_ERROR,
        Json(json!({ "error": format!("{e:#}") })),
    )
        .into_response()
}

fn bad_request(msg: &str) -> Response {
    (
        axum::http::StatusCode::BAD_REQUEST,
        Json(json!({ "error": msg })),
    )
        .into_response()
}

/// All learning endpoints can read or transform conversation-derived text. A
/// registered node therefore requires a verified caller inside the node's
/// personal/org/team boundary before any batch or by-id operation runs.
async fn require_learning_access(
    state: &ServerState,
    caller: &Option<crate::identity_verify::VerifiedCaller>,
    permission: &str,
) -> Result<(), Response> {
    let Some(node) = crate::sidecar::control_plane::registered_node() else {
        if crate::sidecar::control_plane::is_managed_node() {
            return Err(learning_access_denied("managed_node_unregistered"));
        }
        return Ok(());
    };
    let Some(verified_caller) = caller.as_ref() else {
        return Err(learning_access_denied("authentication_required"));
    };
    if let Some(reason) = super::node_scope_denial_reason(&node, verified_caller) {
        return Err(learning_access_denied(reason));
    }
    if super::enforce_permission(state, caller, permission)
        .await
        .is_err()
    {
        return Err(learning_access_denied("permission_denied"));
    }
    Ok(())
}

fn learning_access_denied(reason: &str) -> Response {
    (
        axum::http::StatusCode::FORBIDDEN,
        Json(json!({
            "error": "learning access denied",
            "reason": reason,
        })),
    )
        .into_response()
}
