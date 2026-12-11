//! The untrusted workspace refusal for approval like config options.
//!
//! A session mode that skips permission prompts used to be refused only when
//! it arrived as `acp_mode`. Codex publishes the same presets as a config
//! option of category `mode`, and a saved default option reaches the same
//! send loop, so both went to the agent unchecked.

use super::turn_config_protocol_tests::run_turn_config_advertised;
use super::*;

const SET_OPTION: &str = "session/set_config_option";

/// Approval presets the way Codex publishes them: one config option of
/// category `mode`.
fn approval_option() -> SessionConfigOption {
    SessionConfigOption::select(
        "mode",
        "Approval",
        "auto",
        vec![
            SessionConfigSelectOption::new("read-only", "Read only"),
            SessionConfigSelectOption::new("auto", "Auto"),
            SessionConfigSelectOption::new("full-access", "Full access"),
        ],
    )
    .category(SessionConfigOptionCategory::Mode)
}

fn categorised(id: &'static str, category: SessionConfigOptionCategory) -> SessionConfigOption {
    SessionConfigOption::select(id, id, "a", vec![SessionConfigSelectOption::new("a", "A")])
        .category(category)
}

fn untrusted() -> WorkspaceAutonomy {
    WorkspaceAutonomy {
        trusted: false,
        is_claude_code: false,
    }
}

fn turn_with(pairs: &[(&str, &str)]) -> AcpTurnConfig {
    AcpTurnConfig {
        config_options: pairs
            .iter()
            .map(|(id, value)| ((*id).to_owned(), (*value).to_owned()))
            .collect(),
        ..AcpTurnConfig::default()
    }
}

/// The `requested` value of every workspace trust warning Core emitted.
fn trust_warnings(events: &[AcpEvent]) -> Vec<&str> {
    events
        .iter()
        .filter_map(|event| match event {
            AcpEvent::ConfigWarning {
                field, requested, ..
            } if field == WORKSPACE_TRUST_WARNING_FIELD => Some(requested.as_str()),
            _ => None,
        })
        .collect()
}

#[tokio::test]
async fn untrusted_workspace_refuses_prompt_skipping_config_option() {
    let (methods, events) = run_turn_config_advertised(
        turn_with(&[("mode", "full-access")]),
        untrusted(),
        vec![approval_option()],
    )
    .await;
    assert_eq!(
        methods,
        ["initialize"],
        "the preset must not reach the agent"
    );
    assert_eq!(trust_warnings(&events), ["full-access"]);
}

#[tokio::test]
async fn untrusted_workspace_refuses_saved_default_config_option() {
    let settings: crate::acp_agent_settings::AcpAgentSettings =
        serde_json::from_value(serde_json::json!({
            "defaultConfigOptions": {"mode": "full-access"},
        }))
        .expect("settings");
    let mut req = crate::sidecar::adapters::ChatStreamRequest::default();
    crate::sidecar::adapters::apply_acp_session_defaults(&mut req, &settings, true);
    let turn = crate::sidecar::adapters::acp_turn_config(&req);
    assert_eq!(
        turn.config_options,
        [("mode".to_owned(), "full-access".to_owned())],
        "the saved default rides the turn"
    );
    let (methods, events) =
        run_turn_config_advertised(turn, untrusted(), vec![approval_option()]).await;
    assert_eq!(
        methods,
        ["initialize"],
        "the saved default must not reach the agent"
    );
    assert_eq!(trust_warnings(&events), ["full-access"]);
}

#[tokio::test]
async fn untrusted_workspace_forwards_asking_config_option() {
    for asking in ["read-only", "auto"] {
        let (methods, events) = run_turn_config_advertised(
            turn_with(&[("mode", asking)]),
            untrusted(),
            vec![approval_option()],
        )
        .await;
        assert_eq!(methods, ["initialize", SET_OPTION], "{asking}");
        assert!(trust_warnings(&events).is_empty(), "{asking}");
    }
}

#[tokio::test]
async fn untrusted_workspace_refuses_unknown_approval_value() {
    let (methods, events) = run_turn_config_advertised(
        turn_with(&[("mode", "turbo")]),
        untrusted(),
        vec![approval_option()],
    )
    .await;
    assert_eq!(
        methods,
        ["initialize"],
        "a value Ryu does not know is not sent"
    );
    assert_eq!(trust_warnings(&events), ["turbo"]);
}

#[tokio::test]
async fn untrusted_workspace_keeps_plan_working() {
    // An agent's own plan value on its mode option is one that asks.
    let (methods, events) = run_turn_config_advertised(
        turn_with(&[("mode", "plan")]),
        untrusted(),
        vec![approval_option()],
    )
    .await;
    assert_eq!(methods, ["initialize", SET_OPTION]);
    assert!(trust_warnings(&events).is_empty());

    // Core's own plan option rides the prompt, never the wire, and is never
    // refused.
    let (methods, events) = run_turn_config_advertised(
        turn_with(&[(PLAN_MODE_CONFIG_ID, PLAN_MODE_ON)]),
        untrusted(),
        Vec::new(),
    )
    .await;
    assert_eq!(methods, ["initialize"]);
    assert!(trust_warnings(&events).is_empty());
}

#[tokio::test]
async fn untrusted_workspace_forwards_model_and_effort_options_untouched() {
    for (id, category, value) in [
        ("model", SessionConfigOptionCategory::Model, "chosen"),
        (
            "thinking",
            SessionConfigOptionCategory::ThoughtLevel,
            "high",
        ),
        (
            "verbosity",
            SessionConfigOptionCategory::ModelConfig,
            "high",
        ),
    ] {
        let (methods, events) = run_turn_config_advertised(
            turn_with(&[(id, value)]),
            untrusted(),
            vec![categorised(id, category)],
        )
        .await;
        assert_eq!(methods, ["initialize", SET_OPTION], "{id}");
        assert!(trust_warnings(&events).is_empty(), "{id}");
    }
}

#[tokio::test]
async fn trusted_workspace_forwards_prompt_skipping_config_option() {
    let trusted = WorkspaceAutonomy {
        trusted: true,
        is_claude_code: false,
    };
    let (methods, events) = run_turn_config_advertised(
        turn_with(&[("mode", "full-access")]),
        trusted,
        vec![approval_option()],
    )
    .await;
    assert_eq!(methods, ["initialize", SET_OPTION]);
    assert!(trust_warnings(&events).is_empty());
}

#[tokio::test]
async fn refused_config_option_leaves_the_rest_of_the_turn_applied() {
    let turn = AcpTurnConfig {
        session_mode: Some("plan".into()),
        ..turn_with(&[("model", "chosen"), ("mode", "full-access")])
    };
    let (methods, events) = run_turn_config_advertised(
        turn,
        untrusted(),
        vec![
            categorised("model", SessionConfigOptionCategory::Model),
            approval_option(),
        ],
    )
    .await;
    assert_eq!(methods, ["initialize", "session/set_mode", SET_OPTION]);
    assert_eq!(trust_warnings(&events), ["full-access"]);
}

#[test]
fn approval_like_is_decided_from_the_advertised_category() {
    let advertised = vec![
        approval_option(),
        categorised("model", SessionConfigOptionCategory::Model),
        categorised("thinking", SessionConfigOptionCategory::ThoughtLevel),
        categorised("verbosity", SessionConfigOptionCategory::ModelConfig),
        categorised(
            "custom",
            SessionConfigOptionCategory::Other("_vendor".to_owned()),
        ),
        SessionConfigOption::boolean("bare", "Bare", false),
    ];
    assert!(config_option_is_approval_like("mode", &advertised));
    for id in ["model", "thinking", "verbosity"] {
        assert!(!config_option_is_approval_like(id, &advertised), "{id}");
    }
    // Core cannot see what these are, so it takes the conservative answer.
    for id in ["custom", "bare", "never_advertised"] {
        assert!(config_option_is_approval_like(id, &advertised), "{id}");
    }
    // The ids Core itself defines as the model and effort options stay usable
    // with an agent that publishes no categories.
    for id in ["model", "effort", "thought_level", "reasoning_effort"] {
        assert!(!config_option_is_approval_like(id, &[]), "{id}");
    }
    // An agent that publishes one of those ids as a mode option is believed.
    let effort_as_mode = [categorised("effort", SessionConfigOptionCategory::Mode)];
    assert!(config_option_is_approval_like("effort", &effort_as_mode));
    // Core's own plan option never reaches the agent.
    assert!(!config_option_is_approval_like(PLAN_MODE_CONFIG_ID, &[]));
}

#[test]
fn refusal_names_every_value_that_is_not_known_to_ask() {
    let advertised = [approval_option()];
    let claude_code = WorkspaceAutonomy {
        trusted: false,
        is_claude_code: true,
    };
    // Claude Code's `auto` approves commands with a classifier; Codex's asks.
    assert!(claude_code
        .refuse_config_option("mode", "auto", &advertised)
        .is_some());
    assert_eq!(
        untrusted().refuse_config_option("mode", "auto", &advertised),
        None
    );
    for wide in [
        "bypassPermissions",
        "dontAsk",
        "full-access",
        "danger_full_access",
        "yolo",
        "true",
    ] {
        assert!(
            untrusted()
                .refuse_config_option("mode", wide, &advertised)
                .is_some(),
            "{wide}"
        );
    }
    for asking in ["default", "plan", "acceptEdits", "read-only"] {
        assert_eq!(
            claude_code.refuse_config_option("mode", asking, &advertised),
            None,
            "{asking}"
        );
    }
}
