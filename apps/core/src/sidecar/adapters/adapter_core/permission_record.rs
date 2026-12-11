//! The stored record of an in-chat permission prompt.
//!
//! A `data-ryu-permission` part only lives in the stream: it asks, and nothing
//! says later how the prompt ended. This module keeps one
//! `data-ryu-permission-result` part per prompt in the turn's persisted parts,
//! so the transcript can show the request and its outcome after a reload.
//!
//! The record is stored `pending` when the prompt goes out and patched in place
//! once the prompt's waiter has left its outcome
//! ([`acp::take_permission_outcome`]). The turn looks for outcomes before each
//! event it handles and once more before it finishes, so the outcome never
//! travels on the agent's event stream. A turn that ends while the prompt is
//! open leaves it `pending`; the client reads that as "no answer recorded",
//! because nothing can answer it any more.
//!
//! `status` uses the words of the approval inbox
//! ([`crate::approvals::ApprovalStatus`]), so every surface that shows an
//! approval names its outcome the same way.

use super::*;

use crate::approvals::ApprovalStatus;

/// Name of the record's data part (`data-ryu-permission-result` on the wire).
pub(crate) const PERMISSION_RECORD_PART: &str = "ryu-permission-result";

/// Longest serialized `rawInput` a record keeps. The tool part beside the
/// record already stores the full input.
const MAX_RAW_INPUT_BYTES: usize = 4096;

/// Copy the fields the transcript card reads out of `source` into `kept`.
fn keep_card_fields(
    source: &serde_json::Map<String, Value>,
    kept: &mut serde_json::Map<String, Value>,
) {
    for field in ["title", "kind", "rawInput", "locations"] {
        let Some(value) = source.get(field) else {
            continue;
        };
        if value.is_null() || kept.contains_key(field) {
            continue;
        }
        if field == "rawInput" && value.to_string().len() > MAX_RAW_INPUT_BYTES {
            kept.insert("inputTruncated".to_owned(), Value::Bool(true));
            continue;
        }
        kept.insert(field.to_owned(), value.clone());
    }
}

/// The tool call cut down to what the card shows: its id, title, kind, input,
/// file locations and Core's localizable text. ACP sends the descriptive
/// fields either inline or under `fields`; the record keeps them inline.
pub(crate) fn compact_tool_call(tool_call: &Value) -> Value {
    let Some(source) = tool_call.as_object() else {
        return Value::Null;
    };
    let mut kept = serde_json::Map::new();
    keep_card_fields(source, &mut kept);
    if let Some(nested) = source.get("fields").and_then(Value::as_object) {
        keep_card_fields(nested, &mut kept);
    }
    for field in ["toolCallId", "i18n"] {
        if let Some(value) = source.get(field).filter(|value| !value.is_null()) {
            kept.insert(field.to_owned(), value.clone());
        }
    }
    Value::Object(kept)
}

/// How a prompt ended, and the kind of the option the user chose.
///
/// An option that was not offered counts as a refusal: every caller of
/// `request_user_permission` treats an unknown id that way.
pub(crate) fn resolved_status(
    options: &Value,
    option_id: Option<&str>,
    expired: bool,
) -> (ApprovalStatus, Option<String>) {
    if expired {
        return (ApprovalStatus::Expired, None);
    }
    let Some(chosen) = option_id else {
        return (ApprovalStatus::Rejected, None);
    };
    let kind = options
        .as_array()
        .and_then(|offered| {
            offered
                .iter()
                .find(|option| option.get("optionId").and_then(Value::as_str) == Some(chosen))
        })
        .and_then(|option| option.get("kind"))
        .and_then(Value::as_str)
        .map(str::to_owned);
    let status = match kind.as_deref() {
        Some(kind) if kind.starts_with("allow") => ApprovalStatus::Approved,
        _ => ApprovalStatus::Rejected,
    };
    (status, kind)
}

/// The record of a prompt that is still waiting for its answer.
pub(crate) fn pending_record(request_id: &str, tool_call: &Value, options: &Value) -> Value {
    serde_json::json!({
        "requestId": request_id,
        "toolCall": compact_tool_call(tool_call),
        "options": options,
        "status": ApprovalStatus::Pending.as_str(),
    })
}

/// Store the pending record with the turn's parts, at the place the prompt
/// was raised.
pub(crate) fn open_permission_record(
    acc: &mut PartsAccumulator,
    request_id: &str,
    tool_call: &Value,
    options: &Value,
) {
    acc.data(
        PERMISSION_RECORD_PART,
        &pending_record(request_id, tool_call, options),
    );
}

/// Write the outcome into the stored record of `request_id` and return the
/// finished record for the live stream. `None` when this turn holds no open
/// record for the id (the prompt belonged to another turn).
pub(crate) fn close_permission_record(
    acc: &mut PartsAccumulator,
    request_id: &str,
    option_id: Option<&str>,
    expired: bool,
    decided_at: &str,
) -> Option<Value> {
    let part_type = format!("data-{PERMISSION_RECORD_PART}");
    let pending = ApprovalStatus::Pending.as_str();
    let part = acc.parts.iter_mut().rev().find(|part| {
        part.get("type").and_then(Value::as_str) == Some(part_type.as_str())
            && part.pointer("/data/requestId").and_then(Value::as_str) == Some(request_id)
            && part.pointer("/data/status").and_then(Value::as_str) == Some(pending)
    })?;
    let data = part.get_mut("data")?;
    let (status, kind) = resolved_status(&data["options"], option_id, expired);
    data["status"] = Value::String(status.as_str().to_owned());
    data["optionId"] = option_id.map_or(Value::Null, |id| Value::String(id.to_owned()));
    data["optionKind"] = kind.map_or(Value::Null, Value::String);
    data["decidedAt"] = Value::String(decided_at.to_owned());
    Some(data.clone())
}

/// The prompts of one turn whose outcome is still to come.
#[derive(Default)]
pub(crate) struct OpenPermissionRecords {
    request_ids: Vec<String>,
}

impl OpenPermissionRecords {
    /// Store the pending record of a prompt that just went out.
    pub(crate) fn open(
        &mut self,
        acc: &mut PartsAccumulator,
        request_id: &str,
        tool_call: &Value,
        options: &Value,
    ) {
        open_permission_record(acc, request_id, tool_call, options);
        self.request_ids.push(request_id.to_owned());
    }

    /// Close every open record whose outcome `take` returns, and hand back
    /// the finished records in the order the prompts were raised.
    pub(crate) fn settle_with(
        &mut self,
        acc: &mut PartsAccumulator,
        mut take: impl FnMut(&str) -> Option<acp::PermissionOutcome>,
        decided_at: &str,
    ) -> Vec<Value> {
        let mut finished = Vec::new();
        self.request_ids.retain(|request_id| {
            let Some(outcome) = take(request_id.as_str()) else {
                return true;
            };
            finished.extend(close_permission_record(
                acc,
                request_id,
                outcome.option_id.as_deref(),
                outcome.expired,
                decided_at,
            ));
            false
        });
        finished
    }

    /// Write the outcomes that have arrived into the stored records and send
    /// each finished record to the live transcript, which freezes its card.
    /// Costs nothing while the turn has no open prompt.
    pub(crate) fn settle(&mut self, acc: &mut PartsAccumulator, em: &AcpEmitter) {
        if self.request_ids.is_empty() {
            return;
        }
        let decided_at = chrono::Utc::now().to_rfc3339();
        for record in self.settle_with(acc, acp::take_permission_outcome, &decided_at) {
            em.emit(ui_data(PERMISSION_RECORD_PART, &record));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn options() -> Value {
        serde_json::json!([
            { "optionId": "once", "name": "Allow once", "kind": "allow_once" },
            { "optionId": "always", "name": "Always allow", "kind": "allow_always" },
            { "optionId": "no", "name": "Deny", "kind": "reject_once" }
        ])
    }

    fn stored(acc: &PartsAccumulator) -> &Value {
        &acc.parts.last().expect("a stored part")["data"]
    }

    #[test]
    fn a_prompt_is_stored_pending_where_it_was_raised() {
        let mut acc = PartsAccumulator::default();
        acc.text_delta("t1", "Let me run that.");
        open_permission_record(
            &mut acc,
            "perm-1",
            &serde_json::json!({ "toolCallId": "call-1", "title": "Run ls", "kind": "execute" }),
            &options(),
        );
        assert_eq!(acc.parts.len(), 2);
        assert_eq!(acc.parts[1]["type"], "data-ryu-permission-result");
        let data = stored(&acc);
        assert_eq!(data["requestId"], "perm-1");
        assert_eq!(data["status"], "pending");
        assert_eq!(data["toolCall"]["title"], "Run ls");
        assert_eq!(data["options"][1]["kind"], "allow_always");
        assert!(data.get("optionId").is_none());
    }

    #[test]
    fn an_answer_is_written_into_the_stored_record_and_returned() {
        let mut acc = PartsAccumulator::default();
        open_permission_record(&mut acc, "perm-2", &serde_json::json!({}), &options());
        let live = close_permission_record(
            &mut acc,
            "perm-2",
            Some("always"),
            false,
            "2026-11-19T13:00:00+00:00",
        )
        .expect("the finished record");
        assert_eq!(live["status"], "approved");
        assert_eq!(live["optionId"], "always");
        assert_eq!(live["optionKind"], "allow_always");
        assert_eq!(live["decidedAt"], "2026-11-19T13:00:00+00:00");
        assert_eq!(stored(&acc), &live, "the stored part is the same record");
        assert_eq!(acc.parts.len(), 1, "patched in place, not appended");
    }

    #[test]
    fn a_closed_window_is_expired_and_a_dismissal_is_rejected() {
        assert_eq!(
            resolved_status(&options(), None, true),
            (ApprovalStatus::Expired, None)
        );
        assert_eq!(
            resolved_status(&options(), Some("once"), true).0,
            ApprovalStatus::Expired,
            "the window closing wins over a late id"
        );
        assert_eq!(
            resolved_status(&options(), None, false),
            (ApprovalStatus::Rejected, None)
        );
        assert_eq!(
            resolved_status(&options(), Some("no"), false),
            (ApprovalStatus::Rejected, Some("reject_once".to_owned()))
        );
        assert_eq!(
            resolved_status(&options(), Some("once"), false),
            (ApprovalStatus::Approved, Some("allow_once".to_owned()))
        );
    }

    #[test]
    fn an_option_that_was_not_offered_is_a_refusal() {
        assert_eq!(
            resolved_status(&options(), Some("allow_everything"), false),
            (ApprovalStatus::Rejected, None)
        );
    }

    #[test]
    fn a_record_is_closed_once_and_only_for_its_own_request() {
        let mut acc = PartsAccumulator::default();
        open_permission_record(&mut acc, "perm-3", &serde_json::json!({}), &options());
        assert!(
            close_permission_record(&mut acc, "perm-9", Some("once"), false, "t").is_none(),
            "another request's answer changes nothing"
        );
        assert_eq!(stored(&acc)["status"], "pending");
        assert!(close_permission_record(&mut acc, "perm-3", Some("no"), false, "t").is_some());
        assert!(
            close_permission_record(&mut acc, "perm-3", Some("once"), false, "t").is_none(),
            "a decided record is not rewritten"
        );
        assert_eq!(stored(&acc)["status"], "rejected");
    }

    #[test]
    fn a_turn_settles_each_prompt_when_its_outcome_arrives() {
        let mut acc = PartsAccumulator::default();
        let mut open = OpenPermissionRecords::default();
        open.open(&mut acc, "perm-a", &serde_json::json!({}), &options());
        open.open(&mut acc, "perm-b", &serde_json::json!({}), &options());

        let none_yet = open.settle_with(&mut acc, |_| None, "t0");
        assert!(none_yet.is_empty());
        assert_eq!(acc.parts[0]["data"]["status"], "pending");

        let mut asked = Vec::new();
        let first = open.settle_with(
            &mut acc,
            |request_id| {
                asked.push(request_id.to_owned());
                (request_id == "perm-b").then(|| acp::PermissionOutcome {
                    option_id: None,
                    expired: true,
                })
            },
            "t1",
        );
        assert_eq!(asked, ["perm-a", "perm-b"]);
        assert_eq!(first.len(), 1);
        assert_eq!(first[0]["requestId"], "perm-b");
        assert_eq!(first[0]["status"], "expired");
        assert_eq!(acc.parts[0]["data"]["status"], "pending");
        assert_eq!(acc.parts[1]["data"]["status"], "expired");

        let mut asked = Vec::new();
        let second = open.settle_with(
            &mut acc,
            |request_id| {
                asked.push(request_id.to_owned());
                Some(acp::PermissionOutcome {
                    option_id: Some("once".to_owned()),
                    expired: false,
                })
            },
            "t2",
        );
        assert_eq!(
            asked,
            ["perm-a"],
            "a settled prompt is not asked about again"
        );
        assert_eq!(second[0]["status"], "approved");
        assert_eq!(second[0]["decidedAt"], "t2");
        assert!(open.settle_with(&mut acc, |_| None, "t3").is_empty());
    }

    #[test]
    fn the_stored_tool_call_keeps_card_fields_and_drops_large_input() {
        let small = compact_tool_call(&serde_json::json!({
            "toolCallId": "call-7",
            "content": [{ "type": "diff", "newText": "x" }],
            "fields": {
                "title": "Edit notes.md",
                "kind": "edit",
                "rawInput": { "path": "notes.md" },
                "locations": [{ "path": "notes.md", "line": 3 }]
            },
            "i18n": { "title": { "message": "Edit a file", "args": {} } }
        }));
        assert_eq!(small["toolCallId"], "call-7");
        assert_eq!(small["title"], "Edit notes.md");
        assert_eq!(small["kind"], "edit");
        assert_eq!(small["rawInput"]["path"], "notes.md");
        assert_eq!(small["locations"][0]["line"], 3);
        assert_eq!(small["i18n"]["title"]["message"], "Edit a file");
        assert!(small.get("content").is_none());
        assert!(small.get("fields").is_none());
        assert!(small.get("inputTruncated").is_none());

        let large = compact_tool_call(&serde_json::json!({
            "title": "Write a file",
            "rawInput": { "content": "y".repeat(MAX_RAW_INPUT_BYTES) }
        }));
        assert_eq!(large["title"], "Write a file");
        assert!(large.get("rawInput").is_none());
        assert_eq!(large["inputTruncated"], true);
        assert_eq!(compact_tool_call(&Value::Null), Value::Null);
    }

    #[test]
    fn inline_fields_win_over_nested_ones() {
        let call = compact_tool_call(&serde_json::json!({
            "title": "configure itself",
            "kind": "agent_builder.configure",
            "fields": { "title": "something else", "kind": "other" }
        }));
        assert_eq!(call["title"], "configure itself");
        assert_eq!(call["kind"], "agent_builder.configure");
    }
}
