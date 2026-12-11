use crate::server::{sealed_update_check_body, update_check_fail_open_body};

/// The fail-open arm must answer with the SAME keys a successful verdict does,
/// plus `error`. A client that reads a new field would otherwise see it simply
/// missing when GitHub is unreachable, and for `restricted_by_cutoff` that
/// silence is indistinguishable from "your updates window lapsed".
#[test]
fn update_check_fail_open_matches_the_verdict_shape() {
    let verdict = crate::update::UpdateCheck {
        current: "1.0.0".to_string(),
        latest: "1.0.0".to_string(),
        channel: "stable".to_string(),
        update_available: false,
        notes: None,
        html_url: None,
        asset: None,
        tag: None,
        published_at: None,
        latest_unrestricted: "1.0.0".to_string(),
        restricted_by_cutoff: false,
        cutoff_waived_for_security: false,
        cutoff_unresolved: false,
    };
    let mut expected: Vec<String> = serde_json::to_value(&verdict)
        .unwrap()
        .as_object()
        .unwrap()
        .keys()
        .cloned()
        .collect();
    expected.push("error".to_string());
    expected.sort();

    let body = update_check_fail_open_body("1.0.0", "stable", "boom");
    let mut actual: Vec<String> = body.as_object().unwrap().keys().cloned().collect();
    actual.sort();

    assert_eq!(actual, expected);
}

/// A network failure is NOT a lapsed updates window: both cutoff flags stay
/// false here so the desktop never shows an "updates expired" state because
/// GitHub was down.
#[test]
fn update_check_fail_open_never_reports_a_cutoff() {
    let body = update_check_fail_open_body("1.0.0", "stable", "boom");
    assert_eq!(body["restricted_by_cutoff"], serde_json::Value::Bool(false));
    assert_eq!(body["cutoff_unresolved"], serde_json::Value::Bool(false));
    assert_eq!(
        body["cutoff_waived_for_security"],
        serde_json::Value::Bool(false)
    );
    assert_eq!(body["latest_unrestricted"], body["current"]);
}

/// Sealed mode answers without asking GitHub, in the fail-open shape: the same
/// keys, no update on offer, the installed version on the asked channel, and
/// the sealed reason in `error` so `ryu doctor` can say why.
#[test]
fn sealed_update_check_reports_up_to_date_with_the_sealed_reason() {
    let body = sealed_update_check_body(Some("beta"));
    let mut actual: Vec<String> = body.as_object().unwrap().keys().cloned().collect();
    actual.sort();
    let fail_open = update_check_fail_open_body("1.0.0", "stable", "boom");
    let mut expected: Vec<String> = fail_open.as_object().unwrap().keys().cloned().collect();
    expected.sort();
    assert_eq!(actual, expected);

    let current = crate::update::current_version();
    assert_eq!(body["update_available"], serde_json::Value::Bool(false));
    assert_eq!(body["current"], serde_json::Value::String(current.clone()));
    assert_eq!(body["latest"], serde_json::Value::String(current));
    assert_eq!(body["channel"], "beta");
    assert_eq!(body["restricted_by_cutoff"], serde_json::Value::Bool(false));
    assert_eq!(
        body["error"],
        crate::network_mode::SEALED_UPDATE_CHECK_REASON
    );
}

/// With no channel asked, the sealed answer names the channel of the running
/// build, exactly as the live check does.
#[test]
fn sealed_update_check_defaults_to_the_channel_of_the_running_build() {
    let current = crate::update::current_version();
    let body = sealed_update_check_body(None);
    assert_eq!(
        body["channel"],
        serde_json::Value::String(crate::update::channel_of(&current))
    );
}
