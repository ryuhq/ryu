use super::*;

const HASH: &str = "sha512-MrCp37UbpUzkTkzTIMJQf1RYrT+kr4fgGDGFoLmBN26UupuCZp0XxVIY+7XYsMo3yDnzDeZUJ0jPyM3Si6Bkkg==";

fn row(overrides: &[(&str, serde_json::Value)]) -> serde_json::Value {
    let mut row = serde_json::json!({
        "package": "@scope/agent",
        "version": "1.4.0",
        "integrity": HASH,
        "published": "2026-11-10",
        "pinned": "2026-11-18",
        "minVersion": "1.2.0",
        "blocked": ["1.3.1"],
        "requires": [{ "package": "@scope/engine", "minVersion": "0.5.0" }]
    });
    for (key, value) in overrides {
        row[*key] = value.clone();
    }
    row
}

fn lock_with(rows: Vec<serde_json::Value>) -> String {
    serde_json::json!({ "schema": 1, "npm": rows, "uvx": [] }).to_string()
}

#[test]
fn the_embedded_lock_file_parses_and_names_every_built_in_bridge() {
    let lock = parse(LOCK_SOURCE).expect("embedded lock file");
    for package in [
        "@agentclientprotocol/claude-agent-acp",
        "@agentclientprotocol/codex-acp",
        "@google/gemini-cli",
        "pi-acp",
    ] {
        let pin = lock
            .npm
            .iter()
            .find(|pin| pin.package == package)
            .unwrap_or_else(|| panic!("{package} has no row"));
        assert!(is_exact_version(&pin.version), "{package}");
        assert!(pin.integrity.starts_with("sha512-"), "{package}");
        assert!(
            version_at_least(&pin.version, &pin.min_version),
            "{package}"
        );
    }
    // The managed Pi bridge baseline and the row for the user's Pi bridge are
    // the same package, so the row may never fall below that baseline.
    assert!(version_at_least(
        &npm_pin("pi-acp").unwrap().version,
        crate::required_update_runtime::BRIDGE_VERSION
    ));
    assert!(lock.uvx.iter().any(|pin| pin.package == "agentpool"));
}

#[test]
fn a_row_parses_with_its_floor_block_list_and_requirements() {
    let lock = parse(&lock_with(vec![row(&[])])).unwrap();
    let pin = &lock.npm[0];
    assert_eq!(pin.package, "@scope/agent");
    assert_eq!(pin.version, "1.4.0");
    assert_eq!(pin.min_version, "1.2.0");
    assert_eq!(pin.blocked, ["1.3.1"]);
    assert_eq!(pin.requires[0].package, "@scope/engine");
    assert_eq!(pin.requires[0].min_version, "0.5.0");
}

#[test]
fn rows_that_do_not_fix_one_version_are_rejected() {
    for (field, value) in [
        ("version", serde_json::json!("latest")),
        ("version", serde_json::json!("^1.4.0")),
        ("version", serde_json::json!("1.4")),
        ("integrity", serde_json::json!("sha1-abc")),
        ("integrity", serde_json::json!("")),
        ("minVersion", serde_json::json!("2.0.0")),
        ("minVersion", serde_json::json!(">=1.0.0")),
        ("blocked", serde_json::json!(["1.4.0"])),
        ("blocked", serde_json::json!(["1.x"])),
        ("published", serde_json::json!("18 Nov")),
        ("package", serde_json::json!("@scope/agent@1.4.0")),
    ] {
        let source = lock_with(vec![row(&[(field, value.clone())])]);
        assert!(parse(&source).is_err(), "{field} = {value} must be refused");
    }
    assert!(parse(&lock_with(vec![row(&[]), row(&[])])).is_err());
    let unknown_field = lock_with(vec![row(&[("minversion", serde_json::json!("1.0.0"))])]);
    assert!(parse(&unknown_field).is_err());
    let wrong_schema = serde_json::json!({ "schema": 2, "npm": [], "uvx": [] }).to_string();
    assert!(parse(&wrong_schema).is_err());
}

#[test]
fn a_lock_row_wins_over_the_version_in_the_spec() {
    let pin = npm_pin("@agentclientprotocol/claude-agent-acp").unwrap();
    for spec in [
        "@agentclientprotocol/claude-agent-acp",
        "@agentclientprotocol/claude-agent-acp@latest",
        "@agentclientprotocol/claude-agent-acp@0.1.0",
    ] {
        let pinned = resolve_npm_spec(spec).unwrap();
        assert_eq!(pinned.version, pin.version, "{spec}");
        assert_eq!(pinned.integrity.as_deref(), Some(pin.integrity.as_str()));
        assert_eq!(pinned.spec(), format!("{}@{}", pin.package, pin.version));
        assert_eq!(pinned_npm_spec(spec), pinned.spec());
    }
}

#[test]
fn a_registry_version_is_exact_but_carries_no_hash() {
    let pinned = resolve_npm_spec("@kilocode/cli@7.8.27").unwrap();
    assert_eq!(pinned.name, "@kilocode/cli");
    assert_eq!(pinned.version, "7.8.27");
    assert_eq!(pinned.integrity, None);
    assert_eq!(pinned.min_version, None);
    assert!(pinned.accepts("0.0.1"));
}

#[test]
fn an_unpinned_spec_is_refused_and_left_as_the_user_wrote_it() {
    for spec in [
        "some-agent",
        "some-agent@latest",
        "some-agent@^1.2.0",
        "some-agent@1",
        "@scope/some-agent@next",
        "some-agent@",
        "not a spec",
    ] {
        let refused = resolve_npm_spec(spec).unwrap_err();
        assert_eq!(refused.spec, spec);
        assert!(refused.to_string().contains(spec));
        assert_eq!(pinned_npm_spec(spec), spec);
    }
}

#[test]
fn a_copy_below_the_floor_or_on_the_block_list_is_not_accepted() {
    let pinned = PinnedSpec {
        name: "agent".into(),
        version: "1.4.0".into(),
        integrity: None,
        min_version: Some("1.2.0".into()),
        blocked: vec!["1.3.1".into()],
        requires: Vec::new(),
    };
    assert!(pinned.accepts("1.2.0"));
    assert!(pinned.accepts("1.4.0"));
    assert!(pinned.accepts("2.0.0"));
    assert!(!pinned.accepts("1.1.9"));
    assert!(!pinned.accepts("1.3.1"));
    assert!(!pinned.accepts("not-a-version"));
}

#[test]
fn uvx_specs_carry_the_lock_version_or_the_registry_version() {
    let pool = uvx_pin("agentpool").unwrap();
    let expected = format!("agentpool@{}", pool.version);
    assert_eq!(pinned_uvx_spec("agentpool@latest"), expected);
    assert_eq!(pinned_uvx_spec("agentpool"), expected);
    assert_eq!(pinned_uvx_spec("some-tool==0.9.1"), "some-tool@0.9.1");
    assert_eq!(pinned_uvx_spec("some-tool@0.9.1"), "some-tool@0.9.1");
    // Nothing fixes a version: the bare name, never `@latest`.
    assert_eq!(pinned_uvx_spec("some-tool"), "some-tool");
    assert_eq!(pinned_uvx_spec("some-tool@latest"), "some-tool");
}

#[test]
fn split_npm_spec_reads_scoped_and_plain_specs() {
    assert_eq!(
        split_npm_spec("@s/pkg@1.0.0"),
        Some(("@s/pkg", Some("1.0.0")))
    );
    assert_eq!(split_npm_spec("@s/pkg"), Some(("@s/pkg", None)));
    assert_eq!(split_npm_spec("pkg@latest"), Some(("pkg", Some("latest"))));
    assert_eq!(split_npm_spec("pkg@"), None);
    assert_eq!(split_npm_spec("@scopeonly"), None);
}
