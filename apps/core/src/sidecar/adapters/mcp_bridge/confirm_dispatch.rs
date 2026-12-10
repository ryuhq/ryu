//! `confirm_action` dispatch: post the confirm card, wait for the button the
//! user presses, and never treat silence as consent. The card itself (limits,
//! frame, outcome) is in `confirm.rs`.

use super::*;

/// Mint a colon-free, process-unique id for a confirm card.
pub(crate) fn next_confirm_id() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static SEQ: AtomicU64 = AtomicU64::new(1);
    let epoch = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    format!("confirm-{epoch}-{}", SEQ.fetch_add(1, Ordering::Relaxed))
}

/// The reply when the card cannot be shown to anybody.
pub(crate) fn confirm_unreachable_reply() -> String {
    "No user is attached to this session, so the confirm card could not be shown. This is NOT a \
     confirmation: do not perform the action. Say what you prepared and that it needs the user's \
     approval."
        .to_owned()
}

/// The reply when the card is shown but nobody answered in time.
pub(crate) fn confirm_deferred_reply(reason: &str) -> String {
    format!(
        "The confirm card is shown, but the user has not answered ({reason}). This is NOT a confirmation: do not perform the action. The card stays open and the answer will arrive later as a new user message. Until then continue with other work or end your turn."
    )
}

impl RyuMcpHandler {
    /// `confirm_action`: show the card and wait for the button the user presses.
    pub(crate) async fn dispatch_confirm_action(&self, args: &Value) -> Result<String, McpError> {
        let card = parse_confirm_card(args).map_err(|message| {
            McpError::new(rmcp::model::ErrorCode::INVALID_PARAMS, message, None)
        })?;
        let Some(tx) = self.permission_tx.as_ref() else {
            return Ok(confirm_unreachable_reply());
        };
        let conversation_id = self.permission_scope_id.clone().unwrap_or_default();
        if conversation_id.is_empty() {
            return Ok(confirm_unreachable_reply());
        }
        let card_id = next_confirm_id();
        let leave_open = |reason: &str| {
            let _ = tx.send(AcpEvent::ToolResult {
                id: card_id.clone(),
                status: "completed".to_owned(),
                output: Some(crate::sidecar::adapters::acp::deferred_question_output()),
                input: None,
            });
            Ok(confirm_deferred_reply(reason))
        };

        if crate::presence::questions_deferred() {
            let _ = tx.send(AcpEvent::QuestionRequest {
                tool_call_id: card_id.clone(),
                input: card.question_input(&card_id, true),
            });
            return leave_open("the user is away");
        }

        let Some(mut rx) = crate::sidecar::adapters::acp::post_question(
            tx,
            &conversation_id,
            &card_id,
            card.question_input(&card_id, false),
        ) else {
            return Ok(confirm_unreachable_reply());
        };
        let deadline = tokio::time::Instant::now() + ASK_USER_BLOCKING_TIMEOUT;
        let answers = loop {
            tokio::select! {
                answer = &mut rx => break answer.ok(),
                () = tokio::time::sleep(ASK_USER_PRESENCE_POLL) => {
                    if crate::presence::questions_deferred()
                        || tokio::time::Instant::now() >= deadline
                    {
                        break None;
                    }
                }
            }
        };
        let Some(answers) = answers else {
            crate::sidecar::adapters::acp::cancel_question(&conversation_id, &card_id);
            return leave_open("no answer yet");
        };
        let outcome = card.outcome(&answers, &chrono::Utc::now().to_rfc3339());
        let _ = tx.send(AcpEvent::ToolResult {
            id: card_id,
            status: "completed".to_owned(),
            output: Some(json!({ "answers": answers, "confirm": outcome.record })),
            input: None,
        });
        Ok(outcome.reply)
    }
}

#[cfg(test)]
#[path = "confirm_dispatch_tests.rs"]
mod tests;
