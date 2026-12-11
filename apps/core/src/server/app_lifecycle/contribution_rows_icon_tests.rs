//! The `companions` rows of `GET /api/plugins/contributions` carry each app's
//! manifest icon. Before this passthrough every built-in app answered
//! `icon: null`, so Library > Apps and the app's tab all showed one generic glyph.

use super::{companion_row_icon, plugin_companion_rows};
use crate::plugin_manifest::PluginManifest;

/// The built-in apps seen on the generic glyph, each paired with the icon its
/// compiled-in manifest declares.
const BUILT_IN_APPS: &[(&str, &str)] = &[
    (
        include_str!("../../../../../generated/ryu-runtime/apps-store/calendar/manifest.json"),
        "calendar-04",
    ),
    (
        include_str!("../../../../../generated/ryu-runtime/apps-store/sites/manifest.json"),
        "browser",
    ),
    (
        include_str!("../../../../../generated/ryu-runtime/apps-store/forms/manifest.json"),
        "pencil-edit-02",
    ),
    (
        include_str!("../../../../../generated/ryu-runtime/apps-store/help-center/manifest.json"),
        "customer-service-01",
    ),
    (
        include_str!("../../../../../generated/ryu-runtime/apps-store/learning/manifest.json"),
        "mortarboard-01",
    ),
    (
        include_str!("../../../../../generated/ryu-runtime/apps-store/projects/manifest.json"),
        "task-01",
    ),
    (
        include_str!(
            "../../../../../generated/ryu-runtime/apps-store/chat-broadcast/manifest.json"
        ),
        "message-multiple-01",
    ),
    (
        include_str!("../../../../../generated/ryu-runtime/apps-store/webhooks/manifest.json"),
        "webhook",
    ),
];

fn parse(raw: &str) -> PluginManifest {
    serde_json::from_str(raw).expect("built-in manifest parses")
}

fn enabled_record(id: &str) -> crate::plugins::PluginRecord {
    serde_json::from_value(serde_json::json!({
        "id": id,
        "version": "0.1.0",
        "enabled": true,
    }))
    .expect("record parses")
}

#[test]
fn every_built_in_app_companion_row_carries_its_manifest_icon() {
    for (raw, expected) in BUILT_IN_APPS {
        let manifest = parse(raw);
        let records =
            std::collections::HashMap::from([(manifest.id.clone(), enabled_record(&manifest.id))]);
        let rows = plugin_companion_rows(
            std::slice::from_ref(&manifest),
            &records,
            None,
            &std::collections::HashSet::new(),
            false,
        );
        assert!(!rows.is_empty(), "{} has no companion row", manifest.id);
        for row in &rows {
            assert_eq!(
                row["icon"],
                serde_json::json!(expected),
                "{} companion row lost its manifest icon",
                manifest.id
            );
        }
    }
}

#[test]
fn runnable_icon_wins_then_companion_surface_then_listing_icon() {
    let mut manifest = parse(BUILT_IN_APPS[0].0);
    manifest.icon = Some("listing-glyph".to_owned());
    manifest
        .companion
        .as_mut()
        .expect("calendar declares a companion surface")
        .icon = Some("surface-glyph".to_owned());

    assert_eq!(
        companion_row_icon(Some("runnable-glyph"), &manifest).as_deref(),
        Some("runnable-glyph")
    );
    assert_eq!(
        companion_row_icon(None, &manifest).as_deref(),
        Some("surface-glyph")
    );
    manifest.companion = None;
    assert_eq!(
        companion_row_icon(Some("  "), &manifest).as_deref(),
        Some("listing-glyph")
    );
}

#[test]
fn an_app_with_no_icon_stays_null_so_the_desktop_keeps_its_generic_glyph() {
    let mut manifest = parse(BUILT_IN_APPS[0].0);
    manifest.icon = Some(String::new());
    manifest.companion = None;

    assert_eq!(companion_row_icon(None, &manifest), None);
}
