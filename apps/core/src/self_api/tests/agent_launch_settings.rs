//! An agent's ACP launch settings are not CoreApi tools, for any verb.

use super::*;

const SETTINGS_PATH: &str = "/api/agents/{id}/acp-settings";

/// The verbs the router registers on the path, with the tool id each had while
/// the catalog offered it.
const SETTINGS_TOOLS: &[(&str, &str)] = &[
    ("get", "ryu_api.get_api_agents_id_acp_settings"),
    ("put", "ryu_api.put_api_agents_id_acp_settings"),
];

/// The write sets the program Ryu starts for the agent and the mode its turns
/// begin in, and the read returns the launch environment. Neither is offered,
/// so no approval, "Allow for this chat" included, can open them.
#[test]
fn acp_launch_settings_are_denied_for_every_verb() {
    for method in ["get", "post", "put", "patch", "delete"] {
        assert!(is_denied(SETTINGS_PATH, method), "{method}");
        // A route stores its method in uppercase, and the sender checks that
        // form against the resolved path.
        assert!(
            is_denied(
                "/api/agents/acp:claude/acp-settings",
                &method.to_uppercase()
            ),
            "{method}"
        );
        // A path below it, so a route added later is denied without an entry.
        assert!(
            is_denied("/api/agents/{id}/acp-settings/{key}", method),
            "{method}"
        );
    }
    // The match is a whole segment after the id, so near misses keep their own
    // rules: the agent reported session config, and the agent record itself
    // for an agent whose id is the segment's name.
    assert!(!is_denied("/api/agents/{id}/acp-config", "get"));
    assert!(!is_denied("/api/agents/{id}/acp-settings-preview", "get"));
    assert!(!is_denied("/api/agents/acp-settings", "get"));
}

/// Both operations are in the OpenAPI document, so only the denylist keeps
/// them out of the catalog an agent searches, describes and calls.
#[test]
fn acp_launch_settings_tools_are_absent_from_the_catalog() {
    let spec = serde_json::to_value(crate::server::openapi::api_doc()).unwrap();
    for &(method, id) in SETTINGS_TOOLS {
        assert!(
            spec["paths"][SETTINGS_PATH][method].is_object(),
            "{method} {SETTINGS_PATH} is not in the spec"
        );
        assert!(route_for(id).is_none(), "{id} is in the catalog");
        assert!(describe(id).is_none(), "{id} can be described");
    }
    assert!(
        !routes()
            .iter()
            .any(|r| r.path_template.contains("acp-settings")),
        "an ACP launch settings route is in the catalog"
    );
    assert!(
        !descriptors().iter().any(|d| d.id.contains("acp_settings")),
        "an ACP launch settings tool is in the search list"
    );
    // The deny is no wider than the launch settings: the agent reported session
    // config beside it is still offered.
    let config = route_for("ryu_api.get_api_agents_id_acp_config")
        .expect("the ACP session config read is not in the catalog");
    assert_eq!(config.method, "GET");
    assert_eq!(config.path_template, "/api/agents/{id}/acp-config");
}

/// A launch settings call handed to the sender directly is refused before any
/// request is made, with the agent id already filled into the path.
#[tokio::test]
async fn send_request_refuses_an_acp_launch_settings_call() {
    for &(method, _) in SETTINGS_TOOLS {
        let mut call = route(&method.to_uppercase(), SETTINGS_PATH);
        call.path_params = vec!["id".to_owned()];
        let error = send_request(
            &reqwest::Client::new(),
            "http://127.0.0.1:9",
            None,
            &call,
            &json!({ "id": "acp:claude" }),
        )
        .await
        .unwrap_err();
        assert!(
            error.to_string().contains("resolved to a denied path"),
            "{method}: {error}"
        );
    }
}
