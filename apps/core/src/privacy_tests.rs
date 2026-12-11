use super::*;

fn temp_store() -> PreferencesStore {
    let mut path = std::env::temp_dir();
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    path.push(format!("ryu-privacy-test-{nanos}.db"));
    PreferencesStore::open(path).expect("open temp preferences store")
}

#[test]
fn bool_parsing_honors_defaults() {
    // Decisive forms win regardless of default.
    assert!(parse_bool("true", false));
    assert!(parse_bool("  ON ", false));
    assert!(!parse_bool("0", true));
    assert!(!parse_bool("off", true));
    // Anything else falls back to the supplied default.
    assert!(parse_bool("", true));
    assert!(!parse_bool("garbage", false));
}

#[test]
fn effective_boolean_reads_share_canonical_keys_and_stored_precedence() {
    // Present stored inputs deliberately avoid process-global environment
    // mutation and must win regardless of an operator's environment.
    for (key, default) in [
        (
            PRODUCT_ANALYTICS_ENABLED_PREF_KEY,
            DEFAULT_PRODUCT_ANALYTICS_ENABLED,
        ),
        (
            CRASH_REPORTS_ENABLED_PREF_KEY,
            DEFAULT_CRASH_REPORTS_ENABLED,
        ),
        (
            DIAGNOSTICS_EXPORT_ENABLED_PREF_KEY,
            DEFAULT_DIAGNOSTICS_EXPORT_ENABLED,
        ),
        (
            COMMUNITY_STATS_ENABLED_PREF_KEY,
            DEFAULT_COMMUNITY_STATS_ENABLED,
        ),
        (
            PROFILE_ACTIVITY_ENABLED_PREF_KEY,
            DEFAULT_PROFILE_ACTIVITY_ENABLED,
        ),
        (
            SUPPORT_ACCESS_LOCAL_ENABLED_PREF_KEY,
            DEFAULT_SUPPORT_ACCESS_LOCAL_ENABLED,
        ),
    ] {
        for value in ["true", "1", " ON ", "yes"] {
            assert_eq!(
                effective_boolean_privacy_preference(key, Some(value)),
                Some(true),
                "{key}={value}"
            );
        }
        for value in ["false", "0", " OFF ", "no"] {
            assert_eq!(
                effective_boolean_privacy_preference(key, Some(value)),
                Some(false),
                "{key}={value}"
            );
        }
        for value in ["", "   ", "invalid"] {
            assert_eq!(
                effective_boolean_privacy_preference(key, Some(value)),
                Some(default),
                "{key}={value}"
            );
        }
    }
    for key in [
        DIAGNOSTICS_OTLP_ENDPOINT_PREF_KEY,
        SUPPORT_ACCESS_LOCAL_EXPIRY_PREF_KEY,
        "ordinary-optional-preference",
    ] {
        assert_eq!(effective_boolean_privacy_preference(key, None), None);
        assert_eq!(
            effective_boolean_privacy_preference(key, Some("true")),
            None
        );
    }
}

#[tokio::test]
async fn defaults_match_section_six_when_unset() {
    // The content mode and cap resolve through their env mirrors when unset,
    // which the Gateway spawn-env cases set on purpose; hold the same lock.
    let _telemetry = crate::telemetry::TestStateGuard::acquire();
    let store = temp_store();
    // Two on-by-default (opt-out), the rest off / empty / zero.
    assert!(product_analytics_enabled(&store).await);
    assert!(crash_reports_enabled(&store).await);
    assert!(!diagnostics_export_enabled(&store).await);
    assert_eq!(diagnostics_otlp_endpoint(&store).await, "");
    assert_eq!(
        diagnostics_otlp_content_mode(&store).await,
        ContentMode::MetadataOnly
    );
    assert_eq!(
        diagnostics_otlp_max_content_bytes(&store).await,
        DEFAULT_DIAGNOSTICS_MAX_CONTENT_BYTES
    );
    let support = support_access_local(&store).await;
    assert!(!support.enabled);
    assert_eq!(support.expiry_ms, 0);
}

#[tokio::test]
async fn community_stats_defaults_on_when_unset() {
    let store = temp_store();
    // Opt-out beacon: anonymous aggregates phone home until the user turns it off.
    assert!(community_stats_enabled(&store).await);
}

#[tokio::test]
async fn profile_activity_defaults_on_and_honors_opt_out() {
    let store = temp_store();
    // Opt-out: the user's own streak ping is on until they turn it off.
    assert!(profile_activity_enabled(&store).await);
    store
        .set(PROFILE_ACTIVITY_ENABLED_PREF_KEY, "false")
        .await
        .unwrap();
    assert!(!profile_activity_enabled(&store).await);
}

#[tokio::test]
async fn stored_values_override_defaults() {
    let store = temp_store();
    store
        .set(PRODUCT_ANALYTICS_ENABLED_PREF_KEY, "false")
        .await
        .unwrap();
    store
        .set(DIAGNOSTICS_EXPORT_ENABLED_PREF_KEY, "true")
        .await
        .unwrap();
    store
        .set(
            DIAGNOSTICS_OTLP_ENDPOINT_PREF_KEY,
            " https://otlp.example  ",
        )
        .await
        .unwrap();
    assert!(!product_analytics_enabled(&store).await);
    assert!(diagnostics_export_enabled(&store).await);
    assert_eq!(
        diagnostics_otlp_endpoint(&store).await,
        "https://otlp.example"
    );
}

#[test]
fn content_mode_parsing_is_opt_in_only() {
    assert_eq!(ContentMode::parse("content"), ContentMode::Content);
    assert_eq!(ContentMode::parse(" CONTENT "), ContentMode::Content);
    assert_eq!(ContentMode::parse("full"), ContentMode::Content);
    for value in ["", "metadata_only", "true", "garbage"] {
        assert_eq!(
            ContentMode::parse(value),
            ContentMode::MetadataOnly,
            "{value}"
        );
    }
    assert_eq!(ContentMode::Content.as_str(), "content");
    assert_eq!(ContentMode::MetadataOnly.as_str(), "metadata_only");
    assert_eq!(parse_max_content_bytes("1024"), 1024);
    assert_eq!(
        parse_max_content_bytes("0"),
        DEFAULT_DIAGNOSTICS_MAX_CONTENT_BYTES
    );
    assert_eq!(
        parse_max_content_bytes("x"),
        DEFAULT_DIAGNOSTICS_MAX_CONTENT_BYTES
    );
}

#[tokio::test]
async fn stored_content_mode_overrides_default() {
    let store = temp_store();
    store
        .set(DIAGNOSTICS_OTLP_CONTENT_MODE_PREF_KEY, "content")
        .await
        .unwrap();
    store
        .set(DIAGNOSTICS_OTLP_MAX_CONTENT_BYTES_PREF_KEY, "2048")
        .await
        .unwrap();
    assert_eq!(
        diagnostics_otlp_content_mode(&store).await,
        ContentMode::Content
    );
    assert_eq!(diagnostics_otlp_max_content_bytes(&store).await, 2048);
}

#[tokio::test]
async fn otlp_preset_prefs_resolve_stored_values() {
    let store = temp_store();
    assert_eq!(
        diagnostics_otlp_preset(&store).await.api_key_ref,
        std::env::var(DIAGNOSTICS_OTLP_API_KEY_REF_ENV).ok()
    );
    store
        .set(DIAGNOSTICS_OTLP_PRESET_PREF_KEY, " langfuse ")
        .await
        .unwrap();
    store
        .set(DIAGNOSTICS_OTLP_API_KEY_REF_PREF_KEY, "secret:LANGFUSE_SK")
        .await
        .unwrap();
    store
        .set(DIAGNOSTICS_OTLP_PUBLIC_KEY_REF_PREF_KEY, "env:LANGFUSE_PK")
        .await
        .unwrap();
    let resolved = diagnostics_otlp_preset(&store).await;
    assert_eq!(resolved.preset.as_deref(), Some("langfuse"));
    assert_eq!(resolved.api_key_ref.as_deref(), Some("secret:LANGFUSE_SK"));
    assert_eq!(resolved.public_key_ref.as_deref(), Some("env:LANGFUSE_PK"));
}

#[test]
fn preset_pref_writes_reject_unknown_presets_and_literal_keys() {
    assert!(validate_otlp_preset_pref(DIAGNOSTICS_OTLP_PRESET_PREF_KEY, "langfuse").is_ok());
    assert!(validate_otlp_preset_pref(DIAGNOSTICS_OTLP_PRESET_PREF_KEY, "").is_ok());
    assert!(validate_otlp_preset_pref(DIAGNOSTICS_OTLP_PRESET_PREF_KEY, "splunk").is_err());
    assert!(validate_otlp_preset_pref(DIAGNOSTICS_OTLP_API_KEY_REF_PREF_KEY, "env:LS_KEY").is_ok());
    assert!(validate_otlp_preset_pref(DIAGNOSTICS_OTLP_API_KEY_REF_PREF_KEY, " ").is_ok());
    let literal = validate_otlp_preset_pref(DIAGNOSTICS_OTLP_PUBLIC_KEY_REF_PREF_KEY, "pk-lf-123")
        .unwrap_err();
    assert!(!literal.contains("pk-lf-123"), "{literal}");
    assert!(validate_otlp_preset_pref(DIAGNOSTICS_OTLP_PROJECT_PREF_KEY, "anything").is_ok());
}

#[test]
fn destination_pref_keys_cover_endpoint_and_preset_fields() {
    for key in [
        DIAGNOSTICS_OTLP_ENDPOINT_PREF_KEY,
        DIAGNOSTICS_OTLP_PRESET_PREF_KEY,
        DIAGNOSTICS_OTLP_PROJECT_PREF_KEY,
        DIAGNOSTICS_OTLP_REGION_PREF_KEY,
        DIAGNOSTICS_OTLP_API_KEY_REF_PREF_KEY,
        DIAGNOSTICS_OTLP_PUBLIC_KEY_REF_PREF_KEY,
    ] {
        assert!(is_otlp_destination_pref_key(key), "{key}");
    }
    assert!(!is_otlp_destination_pref_key(
        DIAGNOSTICS_EXPORT_ENABLED_PREF_KEY
    ));
    assert!(!is_otlp_destination_pref_key(
        DIAGNOSTICS_OTLP_CONTENT_MODE_PREF_KEY
    ));
}

#[tokio::test]
async fn support_access_expiry_is_enforced() {
    let store = temp_store();
    store
        .set(SUPPORT_ACCESS_LOCAL_ENABLED_PREF_KEY, "true")
        .await
        .unwrap();
    store
        .set(SUPPORT_ACCESS_LOCAL_EXPIRY_PREF_KEY, "2000")
        .await
        .unwrap();
    let support = support_access_local(&store).await;
    assert!(support.enabled);
    assert_eq!(support.expiry_ms, 2000);
    // Active before expiry, inactive after.
    assert!(support.is_active(1000));
    assert!(!support.is_active(3000));
    // A zero expiry never auto-expires.
    let no_expiry = SupportAccessLocal {
        enabled: true,
        expiry_ms: 0,
    };
    assert!(no_expiry.is_active(i64::MAX));
}

/// Sealed mode outranks a stored "on" for every switch that sends data out, and
/// the stored value counts again the moment the seal is gone. The seal is the
/// test's own thread (`network_mode::SealedForTest`), never the process.
#[test]
fn sealed_mode_forces_outbound_switches_off_over_a_stored_true() {
    let outbound = [
        PRODUCT_ANALYTICS_ENABLED_PREF_KEY,
        CRASH_REPORTS_ENABLED_PREF_KEY,
        DIAGNOSTICS_EXPORT_ENABLED_PREF_KEY,
        COMMUNITY_STATS_ENABLED_PREF_KEY,
        PROFILE_ACTIVITY_ENABLED_PREF_KEY,
    ];
    {
        let _sealed = crate::network_mode::SealedForTest::on_this_thread();
        for key in outbound {
            for stored in [Some("true"), Some("1"), Some("garbage"), None] {
                assert_eq!(
                    effective_boolean_privacy_preference(key, stored),
                    Some(false),
                    "{key}={stored:?}"
                );
            }
        }
        // The local support channel opens nothing outbound and stays a choice.
        assert_eq!(
            effective_boolean_privacy_preference(
                SUPPORT_ACCESS_LOCAL_ENABLED_PREF_KEY,
                Some("true")
            ),
            Some(true)
        );
        // A key that is not a boolean privacy switch keeps raw semantics.
        assert_eq!(
            effective_boolean_privacy_preference(DIAGNOSTICS_OTLP_ENDPOINT_PREF_KEY, Some("true")),
            None
        );
    }
    for key in outbound {
        assert_eq!(
            effective_boolean_privacy_preference(key, Some("true")),
            Some(true),
            "{key} after the seal"
        );
    }
}

/// The store-backed resolvers every sender asks (crash reports, analytics, the
/// beacon, the activity ping, OTLP export) follow the seal, with "true" stored.
#[tokio::test]
async fn sealed_mode_turns_the_store_backed_resolvers_off() {
    let store = temp_store();
    for key in [
        PRODUCT_ANALYTICS_ENABLED_PREF_KEY,
        CRASH_REPORTS_ENABLED_PREF_KEY,
        DIAGNOSTICS_EXPORT_ENABLED_PREF_KEY,
        COMMUNITY_STATS_ENABLED_PREF_KEY,
        PROFILE_ACTIVITY_ENABLED_PREF_KEY,
    ] {
        store.set(key, "true").await.unwrap();
    }
    assert!(crash_reports_enabled(&store).await);
    assert!(diagnostics_export_enabled(&store).await);

    let _sealed = crate::network_mode::SealedForTest::on_this_thread();
    assert!(!product_analytics_enabled(&store).await);
    assert!(!crash_reports_enabled(&store).await);
    assert!(!diagnostics_export_enabled(&store).await);
    assert!(!community_stats_enabled(&store).await);
    assert!(!profile_activity_enabled(&store).await);
}
