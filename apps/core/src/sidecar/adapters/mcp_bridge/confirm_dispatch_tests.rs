//! `confirm_action` dispatch: the card is posted on the turn's stream, the
//! pressed button comes back as the tool result, and no answer is never consent.

use super::*;
use crate::sidecar::adapters::acp::{pending_question_count, resolve_question};
use crate::sidecar::adapters::mcp_bridge::confirm::tests::email_args;

fn bridge(
    permission_tx: Option<tokio::sync::mpsc::UnboundedSender<AcpEvent>>,
) -> (RyuMcpHandler, String) {
    let conversation = format!("confirm-{}", uuid::Uuid::new_v4().simple());
    let handler = RyuMcpHandler {
        mcp: Arc::new(McpRegistry::empty()),
        allowlist: None,
        composio_actions: Vec::new(),
        agent_id: "agent-confirm".to_owned(),
        identity_profile_ids: Vec::new(),
        composio_connection_scope: None,
        conversation_scope: None,
        caps: crate::sidecar::mcp::AgentCapabilities::default(),
        permission_tx,
        permission_scope_id: Some(conversation.clone()),
    };
    (handler, conversation)
}

#[test]
fn card_ids_are_colon_free_and_differ() {
    let (first, second) = (next_confirm_id(), next_confirm_id());
    assert!(!first.contains(':'));
    assert_ne!(first, second);
}

#[tokio::test]
async fn bad_arguments_are_refused_before_anything_is_shown() {
    let (tx, mut events) = tokio::sync::mpsc::unbounded_channel();
    let (bridge, _) = bridge(Some(tx));
    let error = bridge
        .dispatch_confirm_action(&json!({ "preview": "no title" }))
        .await
        .expect_err("a card without a title is refused");
    assert_eq!(error.code, rmcp::model::ErrorCode::INVALID_PARAMS);
    assert!(events.try_recv().is_err(), "no card may be posted");
}

#[tokio::test]
async fn with_nobody_to_ask_the_agent_is_told_not_to_act() {
    let (bridge, _) = bridge(None);
    let reply = bridge
        .dispatch_confirm_action(&email_args())
        .await
        .expect("a reply, not an error");
    assert!(reply.contains("NOT a confirmation"), "got: {reply}");
    assert!(reply.contains("do not perform the action"));
}

#[tokio::test(start_paused = true)]
async fn a_dropped_stream_answers_at_once_and_is_not_consent() {
    let (tx, events) = tokio::sync::mpsc::unbounded_channel();
    drop(events);
    let (bridge, conversation) = bridge(Some(tx));
    let started = tokio::time::Instant::now();
    let reply = bridge
        .dispatch_confirm_action(&email_args())
        .await
        .expect("a reply, not an error");
    assert!(started.elapsed() < std::time::Duration::from_secs(1));
    assert!(reply.contains("NOT a confirmation"), "got: {reply}");
    assert_eq!(pending_question_count(&conversation), 0);
}

#[tokio::test(start_paused = true)]
async fn the_card_is_posted_and_the_pressed_button_comes_back() {
    let (tx, mut events) = tokio::sync::mpsc::unbounded_channel();
    let (bridge, conversation) = bridge(Some(tx));
    let args = email_args();
    let call = bridge.dispatch_confirm_action(&args);
    let answer = async {
        let Some(AcpEvent::QuestionRequest {
            tool_call_id,
            input,
        }) = events.recv().await
        else {
            panic!("expected the confirm card first");
        };
        assert!(tool_call_id.starts_with("confirm-"));
        assert_eq!(input["async"], json!(false));
        assert_eq!(input["confirm"]["title"], json!("Send this email to Dana?"));
        assert_eq!(pending_question_count(&conversation), 1);
        assert!(resolve_question(
            &conversation,
            &tool_call_id,
            json!([{ "kind": "single", "selectedIds": ["send"] }])
        ));
        match events.recv().await {
            Some(AcpEvent::ToolResult {
                id, status, output, ..
            }) => {
                assert_eq!(id, tool_call_id);
                assert_eq!(status, "completed");
                let output = output.expect("the card closes with its outcome");
                assert_eq!(
                    output["answers"],
                    json!([{ "kind": "single", "selectedIds": ["send"] }])
                );
                assert_eq!(output["confirm"]["buttonId"], json!("send"));
                assert_eq!(output["confirm"]["label"], json!("Send"));
                assert!(output["confirm"]["answeredAt"].is_string());
            }
            other => panic!("expected the card to close with the answer, got {other:?}"),
        }
    };
    let (reply, ()) = tokio::join!(call, answer);
    let reply = reply.expect("an answered card is a reply");
    assert!(reply.contains("pressed \"Send\""), "got: {reply}");
    assert_eq!(pending_question_count(&conversation), 0);
}

#[tokio::test(start_paused = true)]
async fn ten_minutes_without_an_answer_leaves_the_card_open_and_is_not_consent() {
    let (tx, mut events) = tokio::sync::mpsc::unbounded_channel();
    let (bridge, conversation) = bridge(Some(tx));
    let started = tokio::time::Instant::now();
    let reply = bridge
        .dispatch_confirm_action(&email_args())
        .await
        .expect("an unanswered card is a reply");
    let waited = started.elapsed();
    assert!(
        waited >= std::time::Duration::from_secs(600)
            && waited < std::time::Duration::from_secs(610),
        "the blocking window is ten minutes, waited {waited:?}"
    );
    assert!(reply.contains("NOT a confirmation"), "got: {reply}");
    assert!(reply.contains("no answer yet"), "got: {reply}");
    assert_eq!(pending_question_count(&conversation), 0);
    assert!(matches!(
        events.recv().await,
        Some(AcpEvent::QuestionRequest { .. })
    ));
    match events.recv().await {
        Some(AcpEvent::ToolResult { output, .. }) => assert_eq!(
            output,
            Some(crate::sidecar::adapters::acp::deferred_question_output())
        ),
        other => panic!("expected the card to stay open as deferred, got {other:?}"),
    }
}

#[tokio::test]
async fn the_tool_is_listed_only_where_a_card_can_be_shown() {
    let names = |tools: Vec<Tool>| -> Vec<String> {
        tools
            .into_iter()
            .map(|tool| tool.name.to_string())
            .collect()
    };
    let (detached, _) = bridge(None);
    assert!(!names(detached.build_tool_list().await)
        .iter()
        .any(|name| name == CONFIRM_ACTION_TOOL));
    let (tx, _events) = tokio::sync::mpsc::unbounded_channel();
    let (attached, _) = bridge(Some(tx));
    assert!(names(attached.build_tool_list().await)
        .iter()
        .any(|name| name == CONFIRM_ACTION_TOOL));
}
