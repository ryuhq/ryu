//! `confirm_action`: argument limits, the Question frame it rides on, what an
//! answer means, and that no answer is never treated as consent.

use super::*;

const AT: &str = "2026-11-19T13:00:00+00:00";

pub(crate) fn email_args() -> Value {
    json!({
        "title": "Send this email to Dana?",
        "description": "Reply to her question about the invoice.",
        "fields": [
            { "label": "To", "value": "dana@example.com" },
            { "label": "Subject", "value": "Invoice 42" }
        ],
        "preview": "Hi Dana,\n\nthe invoice is **attached**.",
        "buttons": [
            { "label": "Send", "style": "primary" },
            { "label": "Edit", "note": true },
            { "label": "Keep draft", "style": "ghost" }
        ]
    })
}

#[test]
fn the_tool_definition_carries_the_standing_instruction() {
    let def = confirm_action_def();
    assert_eq!(def["function"]["name"], json!(CONFIRM_ACTION_TOOL));
    assert_eq!(def["function"]["parameters"]["required"], json!(["title"]));
    let description = def["function"]["description"].as_str().unwrap_or_default();
    for needle in ["BEFORE", "email", "delete", "pay", "do not perform"] {
        assert!(description.contains(needle), "missing `{needle}`");
    }
}

#[test]
fn an_email_card_keeps_every_field_and_names_its_buttons() {
    let card = parse_confirm_card(&email_args()).expect("valid card");
    assert_eq!(card.title, "Send this email to Dana?");
    assert_eq!(card.fields.len(), 2);
    assert!(!card.danger);
    let ids: Vec<&str> = card.buttons.iter().map(|b| b.id.as_str()).collect();
    assert_eq!(ids, ["send", "edit", "keep_draft"]);
    let styles: Vec<&str> = card.buttons.iter().map(|b| b.style).collect();
    assert_eq!(styles, ["primary", "secondary", "ghost"]);
    assert!(card.buttons[1].note);
    assert!(card.buttons.iter().all(|b| !b.confirm));
}

#[test]
fn a_card_without_buttons_offers_confirm_and_cancel() {
    let card = parse_confirm_card(&json!({ "title": "Archive the project?" })).expect("valid");
    let ids: Vec<&str> = card.buttons.iter().map(|b| b.id.as_str()).collect();
    assert_eq!(ids, ["confirm", "cancel"]);
    assert_eq!(card.preview, None);
    assert!(card.fields.is_empty());
}

#[test]
fn a_danger_button_always_needs_a_second_press() {
    let card = parse_confirm_card(&json!({
        "title": "Delete 3 files?",
        "danger": true,
        "buttons": [{ "label": "Delete", "style": "danger" }, { "label": "Keep", "confirm": true }]
    }))
    .expect("valid");
    assert!(card.danger);
    assert!(card.buttons[0].confirm, "danger implies a second press");
    assert!(card.buttons[1].confirm, "an explicit flag is kept");
}

#[test]
fn nothing_is_cut_an_argument_over_a_limit_is_an_error() {
    let nine_fields: Vec<Value> = (0..9)
        .map(|n| json!({ "label": format!("F{n}"), "value": "x" }))
        .collect();
    let five_buttons: Vec<Value> = (0..5)
        .map(|n| json!({ "label": format!("B{n}") }))
        .collect();
    let cases = [
        (json!({}), "non-empty `title`"),
        (json!({ "title": "   " }), "non-empty `title`"),
        (json!({ "title": "x".repeat(201) }), "limit is 200"),
        (json!({ "title": "T", "fields": nine_fields }), "limit is 8"),
        (
            json!({ "title": "T", "buttons": five_buttons }),
            "limit is 4",
        ),
        (
            json!({ "title": "T", "preview": "p".repeat(20_001) }),
            "limit is 20000",
        ),
        (
            json!({ "title": "T", "buttons": [{ "label": "Go", "style": "huge" }] }),
            "must be one of",
        ),
        (
            json!({ "title": "T", "buttons": [{ "label": "Go" }, { "label": "go" }] }),
            "used twice",
        ),
        (
            json!({ "title": "T", "buttons": [{ "id": "a" }] }),
            "is required",
        ),
        (
            json!({ "title": "T", "fields": [{ "value": "orphan" }] }),
            "is required",
        ),
    ];
    for (args, needle) in cases {
        let error = parse_confirm_card(&args).expect_err("must be refused");
        assert!(error.contains(needle), "`{error}` lacks `{needle}`");
    }
}

#[test]
fn the_frame_is_a_question_any_client_can_answer_plus_the_card() {
    let card = parse_confirm_card(&email_args()).expect("valid card");
    let input = card.question_input("confirm-1", false);
    assert_eq!(input["toolCallId"], json!("confirm-1"));
    assert_eq!(input["async"], json!(false));
    assert_eq!(input["totalQuestions"], json!(1));
    let question = &input["questions"][0];
    assert_eq!(question["title"], json!("Send this email to Dana?"));
    assert_eq!(question["kind"], json!("single"));
    assert_eq!(
        question["options"],
        json!([
            { "id": "send", "label": "Send" },
            { "id": "edit", "label": "Edit" },
            { "id": "keep_draft", "label": "Keep draft" }
        ])
    );
    let fallback = question["description"].as_str().unwrap_or_default();
    assert!(fallback.contains("To: dana@example.com"));
    assert!(fallback.contains("the invoice is **attached**."));
    let confirm = &input["confirm"];
    assert_eq!(confirm["fields"][1]["value"], json!("Invoice 42"));
    assert_eq!(
        confirm["preview"],
        json!("Hi Dana,\n\nthe invoice is **attached**.")
    );
    assert_eq!(confirm["buttons"][1]["note"], json!(true));
    assert_eq!(confirm["danger"], json!(false));
    assert_eq!(card.question_input("c", true)["async"], json!(true));
}

#[test]
fn the_fallback_question_shows_only_the_start_of_a_long_preview() {
    let card = parse_confirm_card(&json!({ "title": "T", "preview": "p".repeat(900) }))
        .expect("valid card");
    let input = card.question_input("c", false);
    let fallback = input["questions"][0]["description"]
        .as_str()
        .unwrap_or_default();
    assert_eq!(fallback.chars().count(), 601);
    assert!(fallback.ends_with('…'));
    // The card itself keeps the whole preview.
    assert_eq!(
        input["confirm"]["preview"].as_str().map(str::len),
        Some(900)
    );
}

#[test]
fn an_answer_names_the_pressed_button_and_carries_the_note() {
    let card = parse_confirm_card(&email_args()).expect("valid card");
    let sent = card.outcome(&json!([{ "kind": "single", "selectedIds": ["send"] }]), AT);
    assert_eq!(
        sent.record,
        json!({ "buttonId": "send", "label": "Send", "style": "primary", "answeredAt": AT })
    );
    assert!(sent.reply.contains("pressed \"Send\" (id `send`)"));

    let edit = card.outcome(
        &json!([{ "kind": "single", "selectedIds": ["edit"], "text": " shorter please " }]),
        AT,
    );
    assert_eq!(edit.record["buttonId"], json!("edit"));
    assert_eq!(edit.record["note"], json!("shorter please"));
    assert!(edit.reply.contains("Their note: shorter please"));

    // A plain Question card may answer with the label.
    let by_label = card.outcome(
        &json!([{ "kind": "single", "selectedIds": ["keep draft"] }]),
        AT,
    );
    assert_eq!(by_label.record["buttonId"], json!("keep_draft"));
}

#[test]
fn an_answer_without_a_known_button_is_a_dismissal_not_consent() {
    let card = parse_confirm_card(&email_args()).expect("valid card");
    for answers in [
        json!([{ "kind": "skip" }]),
        json!([{ "kind": "single", "selectedIds": ["approve_everything"] }]),
        json!([{ "kind": "text", "text": "yes send it" }]),
        json!([]),
        json!(null),
    ] {
        let outcome = card.outcome(&answers, AT);
        assert_eq!(outcome.record["dismissed"], json!(true), "{answers}");
        assert!(outcome.record.get("buttonId").is_none());
        assert!(outcome.reply.contains("NOT a confirmation"), "{answers}");
    }
}

#[test]
fn the_agents_own_call_frame_is_not_redrawn_as_a_second_card() {
    // Some agents title an MCP call with words such as "ask"; without the
    // guard the call's `title` argument would be reshaped into a Question card
    // nobody can answer, next to the real confirm card.
    let (tool_name, _, input) = crate::sidecar::adapters::acp_tool_frame(
        "other",
        "ryu.confirm_action (ask the user)",
        &email_args(),
        &[],
    );
    assert_ne!(tool_name, "Question");
    assert!(input.get("questions").is_none());
}
