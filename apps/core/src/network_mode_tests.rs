use super::*;

/// Nothing set must leave an existing install exactly as it was.
#[test]
fn an_unset_name_resolves_open() {
    assert_eq!(parse(None), Ok(NetworkMode::Open));
}

#[test]
fn open_and_sealed_parse_trimmed_and_case_insensitive() {
    for value in ["open", " OPEN ", "Open"] {
        assert_eq!(parse(Some(value)), Ok(NetworkMode::Open), "{value:?}");
    }
    for value in ["sealed", " SEALED ", "Sealed\n"] {
        assert_eq!(parse(Some(value)), Ok(NetworkMode::Sealed), "{value:?}");
    }
}

/// The failure that matters: a misspelt value must not read as open. The
/// boolean spellings other switches take are refused too, because `1` does
/// not say which mode is meant.
#[test]
fn an_unrecognised_value_is_an_error_not_open() {
    for value in ["seald", "seal", "closed", "offline", "1", "true", "on"] {
        let error = parse(Some(value)).expect_err(value);
        assert!(error.contains(NETWORK_MODE_ENV), "{error}");
        assert!(error.contains(value), "{error}");
    }
}

/// A name that is set to nothing is what a compose file leaves behind when its
/// variable did not expand. It must stop the boot, not open the node.
#[test]
fn a_set_but_empty_value_is_an_error_not_open() {
    for blank in ["", "   ", "\t", "\n"] {
        let error = parse(Some(blank)).expect_err("blank");
        assert!(error.contains(NETWORK_MODE_ENV), "{error}");
        assert!(error.contains("empty"), "{error}");
    }
}

#[test]
fn mode_names_round_trip_through_the_parser() {
    for mode in [NetworkMode::Open, NetworkMode::Sealed] {
        assert_eq!(parse(Some(mode.as_str())), Ok(mode));
        assert_eq!(NetworkMode::from_u8(mode.as_u8()), mode);
    }
    // An unknown stored byte must not read as sealed or panic.
    assert_eq!(NetworkMode::from_u8(7), NetworkMode::Open);
}

/// Sealed mode forces off exactly the five switches that send data out.
#[test]
fn sealed_forces_every_outbound_privacy_switch_off() {
    for key in [
        crate::privacy::PRODUCT_ANALYTICS_ENABLED_PREF_KEY,
        crate::privacy::CRASH_REPORTS_ENABLED_PREF_KEY,
        crate::privacy::DIAGNOSTICS_EXPORT_ENABLED_PREF_KEY,
        crate::privacy::COMMUNITY_STATS_ENABLED_PREF_KEY,
        crate::privacy::PROFILE_ACTIVITY_ENABLED_PREF_KEY,
    ] {
        assert!(forces_off_in(NetworkMode::Sealed, key), "{key}");
        assert!(!forces_off_in(NetworkMode::Open, key), "{key}");
    }
    assert_eq!(SEALED_OFF_PREF_KEYS.len(), 5);
}

/// A key sealed mode does not own keeps its ordinary resolution: the local
/// support channel, the OTLP destination and any unrelated preference.
#[test]
fn sealed_leaves_other_preferences_alone() {
    for key in [
        crate::privacy::SUPPORT_ACCESS_LOCAL_ENABLED_PREF_KEY,
        crate::privacy::DIAGNOSTICS_OTLP_ENDPOINT_PREF_KEY,
        "ordinary-optional-preference",
    ] {
        assert!(!forces_off_in(NetworkMode::Sealed, key), "{key}");
    }
}

/// Every sealed key is a boolean privacy preference the resolver knows, so
/// the override can never name a key the resolver would pass through raw.
#[test]
fn every_sealed_key_is_a_canonical_boolean_privacy_preference() {
    use crate::privacy::effective_boolean_privacy_preference as effective;
    for key in SEALED_OFF_PREF_KEYS {
        assert!(effective(key, Some("false")).is_some(), "{key}");
    }
}

/// The test seal binds the thread that takes it and ends with its guard, so a
/// sealed test cannot leak into the tests that run beside it.
#[test]
fn the_test_seal_is_scoped_to_its_guard() {
    assert!(!is_sealed());
    {
        let _sealed = SealedForTest::on_this_thread();
        assert!(is_sealed());
        assert_eq!(mode(), NetworkMode::Sealed);
        let other_thread = std::thread::spawn(is_sealed).join().unwrap();
        assert!(
            !other_thread,
            "the seal must not reach another test's thread"
        );
    }
    assert!(!is_sealed());
}

#[test]
fn status_reports_the_open_default_without_forced_switches() {
    let body = status_json(NetworkMode::Open);
    assert_eq!(body["mode"], "open");
    assert_eq!(body["sealed"], false);
    assert_eq!(body["forced_off_preferences"], serde_json::json!([]));
    assert_eq!(body["holds_back_background_calls"], false);
    assert_eq!(body["automatic_downloads_off"], false);
    assert_eq!(body["known_gaps"], serde_json::json!([]));
    assert_eq!(body["blocks_requested_calls"], false);
}

/// The sealed body names the forced switches, lists what is not covered yet
/// and still says that a call a client asks for is not blocked, so no surface
/// can overstate part 1.
#[test]
fn status_reports_sealed_with_the_forced_switches_and_no_egress_claim() {
    let body = status_json(NetworkMode::Sealed);
    assert_eq!(body["mode"], "sealed");
    assert_eq!(body["sealed"], true);
    assert_eq!(
        body["forced_off_preferences"],
        serde_json::json!(SEALED_OFF_PREF_KEYS)
    );
    assert_eq!(body["holds_back_background_calls"], true);
    assert_eq!(body["automatic_downloads_off"], true);
    assert_eq!(body["known_gaps"], serde_json::json!(SEALED_KNOWN_GAPS));
    assert_eq!(body["blocks_requested_calls"], false);
    let mut keys: Vec<&str> = body
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    keys.sort_unstable();
    assert_eq!(
        keys,
        [
            "automatic_downloads_off",
            "blocks_requested_calls",
            "forced_off_preferences",
            "holds_back_background_calls",
            "known_gaps",
            "mode",
            "sealed"
        ]
    );
}

/// While part 1 is all there is, a sealed node must report at least the two
/// gaps that matter most: calls a client asks for, and child processes.
#[test]
fn sealed_known_gaps_name_requested_calls_and_child_processes() {
    assert!(SEALED_KNOWN_GAPS.contains(&"requested-calls"));
    assert!(SEALED_KNOWN_GAPS.contains(&"child-processes"));
    assert!(SEALED_KNOWN_GAPS.contains(&"agent-registry-stale-refresh"));
}

/// Sealed mode turns the one switch every automatic download site asks, over
/// an operator value that would have left the downloads on. The variable is
/// process wide, so the test runs under the helper that holds the lock of its
/// other writers and puts the old value back.
#[test]
fn sealed_boot_turns_automatic_local_downloads_off() {
    use crate::sidecar::onboarding::{local_stack_auto_install_skipped, with_skip_local_stack_env};
    let (before, after) = with_skip_local_stack_env(Some("0"), || {
        let before = local_stack_auto_install_skipped();
        hold_back_automatic_downloads();
        (before, local_stack_auto_install_skipped())
    });
    assert!(!before, "the operator value 0 leaves downloads on");
    assert!(after, "sealed mode must turn automatic downloads off");
}

/// A text guard, not a behaviour test: every boot phase that starts a call of
/// its own must still ask the mode, so a refactor that drops a gate fails here
/// and names the file. The counts are the gates of part 1. The test that boots
/// a sealed node and watches the network is the sealed smoke job (PR 17-6).
#[test]
fn every_gated_boot_phase_still_asks_the_mode() {
    let asks_the_mode = "network_mode::is_sealed()";
    let phases: [(&str, &str, usize); 7] = [
        ("boot.rs", include_str!("boot.rs"), 1),
        ("boot/background.rs", include_str!("boot/background.rs"), 2),
        (
            "boot/core_stores.rs",
            include_str!("boot/core_stores.rs"),
            1,
        ),
        ("boot/engines.rs", include_str!("boot/engines.rs"), 1),
        ("boot/first_run.rs", include_str!("boot/first_run.rs"), 2),
        (
            "boot/network_backend.rs",
            include_str!("boot/network_backend.rs"),
            1,
        ),
        (
            "boot/state_wiring.rs",
            include_str!("boot/state_wiring.rs"),
            2,
        ),
    ];
    for (file, text, gates) in phases {
        let found = text.matches(asks_the_mode).count();
        assert!(
            found >= gates,
            "{file} asks the network mode {found} time(s), part 1 needs {gates}"
        );
    }

    // The mode is resolved, and the automatic downloads are held back, in the
    // one boot step that runs before crash reporting and every store.
    let hosts = include_str!("boot/runtime_hosts.rs");
    assert!(hosts.contains("network_mode::resolve_from_env()"));
    assert!(hosts.contains("network_mode::hold_back_automatic_downloads()"));
    // The update route answers from the sealed body instead of asking GitHub.
    let update = include_str!("server/node_settings/version_update.rs");
    assert!(update.contains("network_mode::is_sealed()"));
}
