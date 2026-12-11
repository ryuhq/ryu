//! The product a manifest names in `source.app` decides the label, the source
//! id and the chat origin of a staged archive, from a closed list.

use serde_json::json;

use super::stage::Limits;
use super::tests::{stage_bytes, zip_of};
use super::*;

/// A staged archive with one bot whose manifest holds `source`.
fn staged_source_of(source: Value) -> Option<SourceApp> {
    let manifest = serde_json::to_vec(&json!({
        "format": FORMAT,
        "version": VERSION,
        "source": source,
        "bots": [{ "key": "a", "name": "A" }],
    }))
    .unwrap();
    let bytes = zip_of(&[
        (MANIFEST_FILE, &manifest),
        ("bots/a/instructions.md", b"You help.\n"),
    ]);
    let (_temp, staged) = stage_bytes(&bytes, &Limits::default());
    let staged = staged.unwrap();
    assert_eq!(staged_source(&staged.root), Some(staged.summary.source()));
    staged_source(&staged.root)
}

#[test]
fn the_source_app_is_read_from_a_closed_list() {
    for name in ["openbot", "OpenBot", "Open Bot", "open-bot", "OPEN_BOT"] {
        assert_eq!(SourceApp::of(name), SourceApp::OpenBot, "{name}");
    }
    // Grok Bot, no name, and every name that is not on the list.
    for name in [
        "grok-bot",
        "Grok Bot",
        "",
        "openbot2",
        "my openbot export",
        "import:openbot",
        "../openbot",
        "ChatGPT",
    ] {
        assert_eq!(SourceApp::of(name), SourceApp::GrokBot, "{name}");
    }
}

#[test]
fn each_source_has_its_own_id_label_and_origin() {
    assert_eq!(
        (
            SourceApp::GrokBot.id(),
            SourceApp::GrokBot.label(),
            SourceApp::GrokBot.origin()
        ),
        ("grok-bot", "Grok Bot", "import:grok-bot")
    );
    assert_eq!(
        (
            SourceApp::OpenBot.id(),
            SourceApp::OpenBot.label(),
            SourceApp::OpenBot.origin()
        ),
        ("openbot", "OpenBot", "import:openbot")
    );
}

#[test]
fn a_staged_archive_names_its_source_from_the_checked_manifest() {
    assert_eq!(
        staged_source_of(json!({ "app": "OpenBot" })),
        Some(SourceApp::OpenBot)
    );
    assert_eq!(
        staged_source_of(json!({ "app": "Grok Bot" })),
        Some(SourceApp::GrokBot)
    );
    // An unknown product and a manifest that names none read as before.
    assert_eq!(
        staged_source_of(json!({ "app": "Some other bot" })),
        Some(SourceApp::GrokBot)
    );
    assert_eq!(staged_source_of(json!({})), Some(SourceApp::GrokBot));
    let plain = tempfile::tempdir().unwrap();
    assert_eq!(staged_source(plain.path()), None);
}
