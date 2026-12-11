use super::*;

fn target(url: &str) -> ExitTarget {
    ExitTarget {
        node_id: "node-1".into(),
        url: url.into(),
        token: "jwt".into(),
        scope: RouteScope::All,
        detach: false,
    }
}

fn computer(node_id: &str, detach: bool) -> ExitTarget {
    ExitTarget {
        node_id: node_id.into(),
        url: "http://100.64.0.9:7980".into(),
        token: "node-token".into(),
        scope: RouteScope::Models,
        detach,
    }
}

fn chosen(ids: &[&str]) -> BTreeSet<String> {
    ids.iter().map(|id| (*id).to_owned()).collect()
}

#[test]
fn only_plain_http_bases_are_accepted() {
    assert!(valid_target(&target("https://node.example:7980")));
    assert!(valid_target(&target("http://203.0.113.4:7980/")));
    for url in [
        "ftp://node",
        "https://user@node",
        "https://node/?x=1",
        "node:7980",
    ] {
        assert!(!valid_target(&target(url)), "{url}");
    }
    let mut empty = target("https://node");
    empty.token = " ".into();
    assert!(!valid_target(&empty));
}

/// C3: the address is shown in link errors and kept as the node's id, so it
/// may not carry a secret, and it is joined with a path as text.
#[test]
fn an_address_with_a_password_or_a_fragment_is_refused() {
    for url in [
        // A password without a user name.
        "http://:secret@100.64.0.9:7980",
        // A user name and a password.
        "http://user:secret@100.64.0.9:7980",
        "https://user:secret@node.example",
        // A user name alone, as before.
        "https://user@node.example",
        // Empty user information is still user information.
        "http://@100.64.0.9:7980",
        "http://:@100.64.0.9:7980",
        // A fragment, with and without text.
        "http://100.64.0.9:7980#secret",
        "http://100.64.0.9:7980/#secret",
        "https://node.example#",
        // An `@` further along, which an address has no use for.
        "http://100.64.0.9:7980/x@y",
        // A query, as before.
        "http://100.64.0.9:7980?token=secret",
        "https://node.example/?",
    ] {
        assert!(!plain_base(url), "{url}");
        assert!(!valid_target(&target(url)), "{url}");
        let mut own = computer("vps", false);
        own.url = url.into();
        assert!(!valid_target(&own), "{url}");
        // A detach is held to the same rule: it sends the credential too.
        own.detach = true;
        assert!(!valid_target(&own), "{url}");
    }
}

#[test]
fn the_plain_forms_of_an_address_still_pass() {
    for url in [
        "http://100.64.0.9:7980",
        "http://100.64.0.9:7980/",
        "http://[fd7a:115c:a1e0::9]:7980",
        "http://vps.tailnet-x.ts.net:7980",
        "https://vps.tailnet-x.ts.net",
        "https://node.example:7980",
        "https://node.example/ryu",
        "https://node.example/ryu/",
    ] {
        assert!(plain_base(url), "{url}");
        assert!(valid_target(&target(url)), "{url}");
    }
    assert!(valid_target(&computer("vps", false)));
    assert!(valid_target(&computer("vps", true)));
}

#[test]
fn a_refused_address_is_named_as_the_reason_without_repeating_it() {
    assert_eq!(refusal(&[]), None);
    assert_eq!(refusal(&[computer("vps", false)]), None);

    let mut secret = computer("vps", false);
    secret.url = "http://:secret@100.64.0.9:7980".into();
    // One bad address refuses the whole request, cloud nodes included.
    let reason = refusal(&[target("https://node.example"), secret]);
    assert_eq!(reason, Some(INVALID_ADDRESS));
    assert!(!INVALID_ADDRESS.contains("secret") && !INVALID_ADDRESS.contains("100.64"));

    let mut no_token = computer("vps", false);
    no_token.token = " ".into();
    assert_eq!(refusal(&[no_token]), Some(INVALID_LIST));

    let many: Vec<ExitTarget> = (0..=MAX_NODES)
        .map(|index| computer(&format!("vps-{index}"), false))
        .collect();
    assert_eq!(refusal(&many), Some(INVALID_LIST));
}

#[test]
fn link_state_serializes_for_the_desktop() {
    let status = NodeLinkStatus {
        node_id: "n".into(),
        scope: RouteScope::All,
        latency_ms: None,
        state: LinkState::Connected { since_ms: 5 },
    };
    assert_eq!(
        serde_json::to_value(&status).unwrap(),
        serde_json::json!({
            "nodeId": "n",
            "scope": "all",
            "state": "connected",
            "connectedSinceMs": 5
        })
    );
    let status = NodeLinkStatus {
        node_id: "n".into(),
        scope: RouteScope::Models,
        latency_ms: Some(42),
        state: LinkState::DisabledByAdmin,
    };
    assert_eq!(
        serde_json::to_value(&status).unwrap(),
        serde_json::json!({
            "nodeId": "n",
            "scope": "models",
            "latencyMs": 42,
            "state": "disabled_by_admin"
        })
    );
}

#[test]
fn a_target_without_a_scope_is_a_cloud_node_and_stays_attached() {
    let parsed: ExitTarget = serde_json::from_value(
        serde_json::json!({"nodeId": "n", "url": "https://n", "token": "t"}),
    )
    .unwrap();
    assert_eq!(parsed.scope, RouteScope::All);
    assert!(!parsed.detach);
    let parsed: ExitTarget = serde_json::from_value(serde_json::json!({
        "nodeId": "vps",
        "url": "http://100.64.0.9:7980",
        "token": "t",
        "scope": "models",
        "detach": true
    }))
    .unwrap();
    assert_eq!(parsed.scope, RouteScope::Models);
    assert!(parsed.detach);
}

#[test]
fn cloud_nodes_follow_the_cloud_setting() {
    let on = plan(true, vec![target("https://node.example")], &chosen(&[]));
    assert!(on.wanted.contains_key("node-1"));
    assert!(on.detach.is_empty());
    assert!(on.model_nodes.is_empty());

    let off = plan(false, vec![target("https://node.example")], &chosen(&[]));
    assert!(off.wanted.is_empty());
    assert_eq!(
        off.detach.get("node-1"),
        Some(&Detach {
            url: "https://node.example".into(),
            token: "jwt".into(),
            scope: RouteScope::All,
        })
    );
}

#[test]
fn a_self_hosted_computer_is_its_own_switch_and_is_off_by_default() {
    // Nothing chosen and nothing listed: nothing runs.
    let idle = plan(false, Vec::new(), &chosen(&[]));
    assert!(idle.wanted.is_empty() && idle.detach.is_empty() && idle.model_nodes.is_empty());

    // Listing the computer turns it on even while the cloud setting is off.
    let on = plan(false, vec![computer("vps", false)], &chosen(&[]));
    assert_eq!(
        on.wanted.get("vps").map(|target| target.scope),
        Some(RouteScope::Models)
    );
    assert!(on.detach.is_empty());
    assert_eq!(on.model_nodes, chosen(&["vps"]));

    // A request that does not list it leaves the choice alone and detaches
    // nothing, so it never falls back to its own network by accident.
    let unlisted = plan(false, Vec::new(), &chosen(&["vps"]));
    assert!(unlisted.detach.is_empty());
    assert_eq!(unlisted.model_nodes, chosen(&["vps"]));

    // Only an explicit detach turns it off and tells it so.
    let off = plan(true, vec![computer("vps", true)], &chosen(&["vps", "nas"]));
    assert!(off.wanted.is_empty());
    assert_eq!(
        off.detach.get("vps").map(|detach| detach.scope),
        Some(RouteScope::Models)
    );
    assert_eq!(off.model_nodes, chosen(&["nas"]));
}

#[test]
fn the_last_entry_for_a_node_wins() {
    let both = plan(
        true,
        vec![computer("vps", true), computer("vps", false)],
        &chosen(&[]),
    );
    assert!(both.wanted.contains_key("vps"));
    assert!(both.detach.is_empty());
    assert_eq!(both.model_nodes, chosen(&["vps"]));
}
