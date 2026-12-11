//! The check after a limit reset on Claude's own page.
//!
//! A Claude subscription can hold a limit reset. Only a signed-in Claude
//! surface (the web page, Claude Desktop, the mobile apps) can use one; Core
//! cannot trigger it and cannot see whether an account has one. So the
//! desktop opens Claude's usage page, and when the user comes back it asks
//! Core here to look again.
//!
//! Core then reads the account's usage from the vendor once, with the
//! account's own saved login, and never from the cache. Only when that
//! reading succeeds and shows no used-up window does Core forget that the
//! account was at a limit: Auto's limits for the account and the Claude
//! proxy's cooldown. Anything else leaves both as they are, so a reset that
//! did not happen changes nothing. A refused login is never cleared here.

use axum::{
    extract::Path,
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use chrono::{DateTime, Utc};
use serde_json::{json, Value};

use super::memory;
use crate::subscriptions::reading::{read_with, ReadOptions};
use crate::subscriptions::{AccountSel, UsageMode, DEFAULT_MAX_AGE, MAX_ID_CHARS};

/// The only provider with a limit reset Core knows of.
pub(crate) const PROVIDER_ID: &str = "claude-pro-max";

/// What a usage reading says about the account's limit.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Verdict {
    /// The vendor answered now and no usage window is used up.
    Usable,
    /// The vendor answered now and at least one window is used up.
    Limited,
    /// No fresh answer, or one without usage windows: nothing is known.
    Unknown,
}

impl Verdict {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Usable => "usable",
            Self::Limited => "limited",
            Self::Unknown => "unknown",
        }
    }
}

fn used_percent(window: &Value) -> Option<f64> {
    window
        .get("usedPercent")
        .and_then(Value::as_f64)
        .filter(|used| used.is_finite())
}

/// Judge one reading. A cached reading, a failed one, one without windows
/// and one with a window Core cannot read all count as unknown, so only a
/// fresh and complete answer of the vendor can clear a limit. Windows of a
/// single model count too: while one of them is used up, nothing is cleared.
pub(crate) fn verdict(available: bool, cached: bool, windows: &[Value]) -> Verdict {
    if !available || cached || windows.is_empty() {
        return Verdict::Unknown;
    }
    let mut limited = false;
    for window in windows {
        match used_percent(window) {
            Some(used) if used >= 100.0 => limited = true,
            Some(_) => {}
            None => return Verdict::Unknown,
        }
    }
    if limited {
        Verdict::Limited
    } else {
        Verdict::Usable
    }
}

/// The latest reset among the used-up windows, when the reading names one.
pub(crate) fn limited_until(windows: &[Value]) -> Option<DateTime<Utc>> {
    windows
        .iter()
        .filter(|window| used_percent(window).is_some_and(|used| used >= 100.0))
        .filter_map(|window| window.get("resetsAt")?.as_str())
        .filter_map(|reset| DateTime::parse_from_rfc3339(reset.trim()).ok())
        .map(|reset| reset.with_timezone(&Utc))
        .max()
}

/// Forget that the account was at a limit, in Auto and in the Claude proxy.
fn clear(account_id: &str) {
    memory::lock(memory::global()).clear_limits(PROVIDER_ID, account_id);
    crate::server::claude_api::clear_cooldown(account_id);
}

fn refusal(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}

/// `POST /api/pi-config/providers/:id/accounts/:account_id/limit-recheck`.
#[utoipa::path(
    post,
    path = "/api/pi-config/providers/{id}/accounts/{account_id}/limit-recheck",
    tag = "Agents",
    summary = "Check a Claude subscription account again after a limit reset",
    description = "Reads the saved account's usage from the vendor once, never from the cache. When that reading succeeds and shows no used-up window, Core forgets that the account was at a limit (`state` is `usable`, `cleared` is true). A used-up window reads `limited` with `limitedUntil`; a failed or empty reading reads `unknown`. Neither changes anything. Core cannot use a limit reset itself and cannot see whether an account has one. The credential never leaves Core.",
    params(
        ("id" = String, Path, description = "Ryu provider id; only `claude-pro-max`"),
        ("account_id" = String, Path, description = "Saved account id")
    ),
    responses(
        (status = 200, description = "What the vendor reports now, and whether the limit was cleared", body = serde_json::Value),
        (status = 400, description = "Invalid account id"),
        (status = 404, description = "Not a provider with a limit reset")
    )
)]
pub async fn recheck_account_limit(
    Path((provider_id, account_id)): Path<(String, String)>,
) -> Response {
    if provider_id != PROVIDER_ID {
        return refusal(StatusCode::NOT_FOUND, "unknown subscription provider");
    }
    if account_id.is_empty() || account_id.chars().count() > MAX_ID_CHARS {
        return refusal(
            StatusCode::BAD_REQUEST,
            "account must be 1 to 256 characters",
        );
    }
    let reading = read_with(
        PROVIDER_ID,
        AccountSel::Exact(&account_id),
        ReadOptions {
            mode: UsageMode::Force,
            max_age: DEFAULT_MAX_AGE,
            model: None,
            include_label: false,
        },
    )
    .await;
    let verdict = verdict(reading.available, reading.cached, &reading.windows);
    if verdict == Verdict::Usable {
        clear(&account_id);
    }
    let until = (verdict == Verdict::Limited)
        .then(|| limited_until(&reading.windows))
        .flatten()
        .map(|until| until.to_rfc3339());
    Json(json!({
        "providerId": PROVIDER_ID,
        "accountId": account_id,
        "state": verdict.as_str(),
        "cleared": verdict == Verdict::Usable,
        "limitedUntil": until,
        "reason": reading.reason,
        "checkedAt": reading.observed_at,
    }))
    .into_response()
}
