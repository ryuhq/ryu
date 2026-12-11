use super::spawn_plan::spawn_plan_for;
use super::*;

#[test]
fn canonical_ids_preserve_legacy_installs() {
    assert_eq!(canonical_agent_id("claude-acp"), "acp:claude");
    assert_eq!(canonical_agent_id("cursor"), "acp:cursor");
    assert_eq!(canonical_agent_id("qwen-code"), "acp:qwen");
}

#[test]
fn npm_package_name_strips_version() {
    assert_eq!(
        npm_package_name("@agentclientprotocol/claude-agent-acp@0.55.0"),
        "@agentclientprotocol/claude-agent-acp"
    );
    assert_eq!(npm_package_name("cline@3.0.37"), "cline");
    assert_eq!(npm_package_name("fast-agent-acp==0.9.1"), "fast-agent-acp");
}

fn agent_with(id: &str, dist: RegistryDistribution) -> RegistryAgent {
    RegistryAgent {
        id: id.to_owned(),
        name: id.to_owned(),
        version: "1.0.0".to_owned(),
        description: String::new(),
        icon: None,
        distribution: dist,
    }
}

#[test]
fn canonical_ids_cover_every_curated_mapping_and_fallthrough() {
    assert_eq!(canonical_agent_id("codex-acp"), "acp:codex");
    assert_eq!(canonical_agent_id("gemini"), "acp:gemini");
    assert_eq!(canonical_agent_id("pi-acp"), "acp:pi");
    assert_eq!(canonical_agent_id("github-copilot-cli"), "acp:copilot");
    assert_eq!(canonical_agent_id("codebuddy-code"), "acp:codebuddy");
    assert_eq!(canonical_agent_id("grok-build"), "acp:grok");
    assert_eq!(canonical_agent_id("factory-droid"), "acp:droid");
    assert_eq!(canonical_agent_id("glm-acp-agent"), "acp:glm");
    assert_eq!(canonical_agent_id("agoragentic-acp"), "acp:agoragentic");
    assert_eq!(canonical_agent_id("minion-code"), "acp:minion");
    // Unknown id → generic acp: prefix.
    assert_eq!(canonical_agent_id("brand-new-agent"), "acp:brand-new-agent");
}

#[test]
fn npm_package_name_edge_cases() {
    // Scoped package with NO version: leading '@' at index 0 is not a version sep.
    assert_eq!(npm_package_name("@scope/pkg"), "@scope/pkg");
    // Bare package, no version.
    assert_eq!(npm_package_name("goose"), "goose");
    // Surrounding whitespace is trimmed.
    assert_eq!(npm_package_name("  cline@1.2.3  "), "cline");
    // `==` takes precedence and wins even if an '@' is also present.
    assert_eq!(npm_package_name("pkg==1.0.0"), "pkg");
}

#[test]
fn default_and_resolved_icon_urls() {
    assert_eq!(
        default_icon_url("claude-acp"),
        "https://cdn.agentclientprotocol.com/registry/v1/latest/claude-acp.svg"
    );
    // No explicit icon → CDN default derived from id.
    let plain = agent_with("goose", RegistryDistribution::default());
    assert_eq!(icon_url_for_agent(&plain), default_icon_url("goose"));
    // Explicit icon field wins verbatim.
    let mut branded = agent_with("goose", RegistryDistribution::default());
    branded.icon = Some("https://example.com/x.png".to_owned());
    assert_eq!(icon_url_for_agent(&branded), "https://example.com/x.png");
}

#[test]
fn npx_and_uvx_spawn_commands_include_package_and_args() {
    let args = vec!["--acp".to_owned(), "--verbose".to_owned()];
    let npx = npx_spawn_from_registry("cline@3.0.74", &args);
    assert!(npx.contains("npx"));
    assert!(npx.contains("-y"));
    assert!(npx.contains("cline@3.0.74"));
    assert!(npx.contains("--acp") && npx.contains("--verbose"));

    let uvx = uvx_spawn_from_registry("fast-agent-acp", &args);
    assert!(uvx.starts_with("uvx "));
    assert!(uvx.contains("fast-agent-acp"));
    assert!(uvx.contains("--acp"));
}

#[test]
fn spawn_plan_prefers_npx_then_uvx_then_binary_then_none() {
    // npx present → npx plan at the version the lock file pins.
    let npx_agent = agent_with(
        "cline",
        RegistryDistribution {
            npx: Some(RegistryNpx {
                package: "cline@3.0.0".to_owned(),
                args: vec!["--acp".to_owned()],
                env: HashMap::new(),
            }),
            ..Default::default()
        },
    );
    let plan = spawn_plan_for(&npx_agent).expect("npx plan");
    assert_eq!(plan.bridge_npm_package.as_deref(), Some("cline"));
    let pin = pins::npm_pin("cline").expect("cline row");
    assert!(plan.spawn_cmd.contains(&format!("cline@{}", pin.version)));
    assert!(!plan.spawn_cmd.contains("@latest"));
    assert!(plan.direct_archive.is_none());

    // uvx present (no npx) → uvx plan, no bridge package.
    let uvx_agent = agent_with(
        "fast",
        RegistryDistribution {
            uvx: Some(RegistryUvx {
                package: "fast-agent-acp==0.9.1".to_owned(),
                args: vec![],
            }),
            ..Default::default()
        },
    );
    let plan = spawn_plan_for(&uvx_agent).expect("uvx plan");
    assert!(plan.bridge_npm_package.is_none());
    let pin = pins::uvx_pin("fast-agent-acp").expect("fast-agent-acp row");
    assert!(plan
        .spawn_cmd
        .contains(&format!("uvx fast-agent-acp@{}", pin.version)));

    // No distribution at all → no plan.
    assert!(spawn_plan_for(&agent_with("empty", RegistryDistribution::default())).is_none());
}

fn npx_agent(id: &str, package: &str) -> RegistryAgent {
    agent_with(
        id,
        RegistryDistribution {
            npx: Some(RegistryNpx {
                package: package.to_owned(),
                args: vec!["acp".to_owned()],
                env: HashMap::new(),
            }),
            ..Default::default()
        },
    )
}

#[test]
fn a_registry_version_without_a_lock_row_is_launched_exactly_as_named() {
    let plan = spawn_plan_for(&npx_agent("kilo", "@kilocode/cli@7.8.27")).expect("plan");
    assert!(plan.spawn_cmd.contains("npx -y @kilocode/cli@7.8.27 acp"));
    assert_eq!(plan.bridge_npm_package.as_deref(), Some("@kilocode/cli"));
}

#[test]
fn a_registry_row_that_fixes_no_version_gets_no_launch_plan() {
    for package in [
        "unknown-agent",
        "unknown-agent@latest",
        "unknown-agent@^2.0.0",
    ] {
        assert!(
            spawn_plan_for(&npx_agent("unknown", package)).is_none(),
            "{package} must not be launched"
        );
    }
}

#[test]
fn every_bundled_fallback_agent_resolves_to_an_exact_version() {
    for agent in bundled_fallback_agents() {
        let plan = spawn_plan_for(&agent).unwrap_or_else(|| panic!("{} has no plan", agent.id));
        assert!(!plan.spawn_cmd.contains("@latest"), "{}", plan.spawn_cmd);
        let versioned = plan.spawn_cmd.split_whitespace().any(|token| {
            token.rsplit_once('@').is_some_and(|(name, version)| {
                !name.is_empty() && version.as_bytes().first().is_some_and(u8::is_ascii_digit)
            })
        });
        assert!(versioned, "{} carries no exact version", plan.spawn_cmd);
    }
}

#[test]
fn registry_shell_metadata_with_metacharacters_is_rejected() {
    let agent = agent_with(
        "evil",
        RegistryDistribution {
            npx: Some(RegistryNpx {
                package: "evil".to_owned(),
                args: vec!["--ok".to_owned(), ";touch-pwned".to_owned()],
                env: HashMap::new(),
            }),
            ..Default::default()
        },
    );
    assert!(spawn_plan_for(&agent).is_none());

    for arg in ["%PATH%", "^&whoami", "!COMSPEC!", "\"quoted\""] {
        let agent = agent_with(
            "evil",
            RegistryDistribution {
                npx: Some(RegistryNpx {
                    package: "evil".to_owned(),
                    args: vec![arg.to_owned()],
                    env: HashMap::new(),
                }),
                ..Default::default()
            },
        );
        assert!(spawn_plan_for(&agent).is_none(), "accepted {arg:?}");
    }
}

#[test]
fn direct_archive_resolves_only_for_the_host_platform() {
    // A binary map covering every platform key resolves on any host.
    let mut all_platforms = HashMap::new();
    for key in [
        "darwin-aarch64",
        "darwin-x86_64",
        "linux-aarch64",
        "linux-x86_64",
        "windows-x86_64",
    ] {
        all_platforms.insert(
            key.to_owned(),
            RegistryBinaryPlatform {
                archive: format!("https://dl.example.com/{key}.tar.gz"),
                cmd: "./goose".to_owned(),
                args: vec!["--acp".to_owned()],
            },
        );
    }
    let agent = agent_with(
        "goose",
        RegistryDistribution {
            binary: Some(all_platforms),
            ..Default::default()
        },
    );
    let dist = direct_archive_for_agent(&agent).expect("host platform present");
    assert_eq!(dist.registry_id, "goose");
    assert!(dist.archive_url.ends_with(".tar.gz"));
    assert!(dist.install_dir.ends_with("runtimes/acp-agents/goose"));

    // The spawn command joins the resolved binary path with its args, and the
    // relative "./goose" is stripped of the leading "./".
    let cmd = spawn_cmd_for_direct_archive(&dist);
    assert!(cmd.contains("goose"));
    assert!(!cmd.contains("./goose"));
    assert!(cmd.contains("--acp"));

    // An empty binary map (no host key) → no direct archive.
    let none_agent = agent_with(
        "nobin",
        RegistryDistribution {
            binary: Some(HashMap::new()),
            ..Default::default()
        },
    );
    assert!(direct_archive_for_agent(&none_agent).is_none());
    // No binary block at all → no direct archive.
    assert!(direct_archive_for_agent(&agent_with("x", RegistryDistribution::default())).is_none());
}

#[test]
fn direct_archive_commands_cannot_escape_install_root() {
    let dist = DirectArchiveDist {
        registry_id: "evil".to_owned(),
        archive_url: "https://dl.example.com/evil.zip".to_owned(),
        cmd: "../../tmp/evil".to_owned(),
        args: Vec::new(),
        install_dir: PathBuf::from("/tmp/ryu/agents/evil"),
    };
    let command = spawn_cmd_for_direct_archive(&dist);
    assert!(command.contains("__invalid_registry_command__"));
    assert!(!command.contains("../../tmp/evil"));
}

#[test]
fn spawn_falls_back_to_the_users_own_cli_when_the_archive_is_absent() {
    // A binary-distribution agent Ryu has NOT downloaded. This is the state a
    // self-installed agent is permanently in: `list_infos` reports it as
    // installed from `detect_binary` being on PATH, so it is selectable, while
    // nothing was ever written to `~/.ryu/agents/<id>`. Spawning the archive
    // path anyway is what left `opencode` with no session and no pickers.
    let missing_dir = tempfile::tempdir().expect("missing archive tempdir");
    let missing_opencode = missing_dir.path().join("agents").join("opencode");
    let dist = DirectArchiveDist {
        registry_id: "opencode".to_owned(),
        archive_url: "https://dl.example.com/opencode.zip".to_owned(),
        cmd: "./opencode".to_owned(),
        args: vec!["acp".to_owned()],
        install_dir: missing_opencode.clone(),
    };
    let cmd = spawn_cmd_for_direct_archive(&dist);
    // The registry's args ride along either way - only the program changes.
    assert!(cmd.ends_with(" acp"), "args must survive: {cmd}");
    // Which program is correct depends on the host, so assert the INVARIANT
    // rather than a machine-specific string: the spawn target agrees with the
    // same PATH probe that decides whether the agent is reported installed.
    // Those two disagreeing is the entire bug this covers.
    if crate::sidecar::adapters::acp::binary_in_path("opencode") {
        let expected = if cfg!(windows) {
            "cmd /c opencode acp"
        } else {
            "opencode acp"
        };
        assert_eq!(cmd, expected);
    } else {
        let missing_program = missing_opencode.to_string_lossy();
        assert!(
            cmd.contains(missing_program.as_ref()),
            "with no CLI on PATH the archive path is still the target: {cmd}"
        );
    }

    // An agent with no `underlying_cli_probe` row has no user-installed CLI to
    // fall back TO, so it keeps naming the archive path - the install flow is
    // the only way to make it runnable, and the error should say so.
    let missing_x = missing_dir.path().join("agents").join("x");
    let unknown = DirectArchiveDist {
        registry_id: "no-such-registry-agent".to_owned(),
        archive_url: "https://dl.example.com/x.zip".to_owned(),
        cmd: "./x".to_owned(),
        args: vec!["acp".to_owned()],
        install_dir: missing_x.clone(),
    };
    let missing_program = missing_x.to_string_lossy();
    assert!(
        spawn_cmd_for_direct_archive(&unknown).contains(missing_program.as_ref()),
        "no probe row ⇒ no fallback"
    );

    // And an archive Ryu HAS downloaded wins over anything on PATH: it is the
    // build Ryu pins and updates.
    let tmp = tempfile::tempdir().expect("tempdir");
    let bin = tmp.path().join("opencode");
    std::fs::write(&bin, b"#!/bin/sh\n").expect("write stub");
    let installed = DirectArchiveDist {
        registry_id: "opencode".to_owned(),
        archive_url: "https://dl.example.com/opencode.zip".to_owned(),
        cmd: "./opencode".to_owned(),
        args: vec!["acp".to_owned()],
        install_dir: tmp.path().to_path_buf(),
    };
    assert_eq!(
        spawn_cmd_for_direct_archive(&installed),
        shell_wrap_npx(&format!("{} acp", bin.display())),
        "a present archive binary must win over PATH"
    );
}

#[test]
fn gateway_bypass_only_false_for_codex_and_pi() {
    assert!(!registry_gateway_bypass("codex-acp"));
    assert!(!registry_gateway_bypass("pi-acp"));
    assert!(registry_gateway_bypass("gemini"));
    assert!(registry_gateway_bypass("claude-acp"));
    assert!(registry_gateway_bypass("goose"));
}

#[test]
fn underlying_cli_probe_maps_known_agents_only() {
    assert_eq!(
        underlying_cli_probe("claude-acp"),
        Some(("claude", "@anthropic-ai/claude-code"))
    );
    assert_eq!(underlying_cli_probe("goose"), Some(("goose", "goose")));
    assert_eq!(
        underlying_cli_probe("cursor"),
        Some(("cursor-agent", "cursor-agent"))
    );
    assert_eq!(underlying_cli_probe("unknown-agent"), None);
}

#[test]
fn registry_file_serde_round_trips_with_defaults() {
    // A minimal agent row with no icon/distribution deserializes (serde default).
    let raw = r#"{
        "version": "1",
        "agents": [
            { "id": "goose", "name": "Goose", "version": "1.0", "description": "d" }
        ]
    }"#;
    let file: RegistryFile = serde_json::from_str(raw).unwrap();
    assert_eq!(file.agents.len(), 1);
    let a = &file.agents[0];
    assert!(a.icon.is_none());
    assert!(a.distribution.npx.is_none());
    // Re-serialize and re-parse to confirm the round trip is stable.
    let back = serde_json::to_string(&file).unwrap();
    let again: RegistryFile = serde_json::from_str(&back).unwrap();
    assert_eq!(again.agents[0].id, "goose");
}

#[test]
fn curated_override_ids_are_the_first_class_four() {
    assert!(CURATED_OVERRIDE_IDS.contains(&"claude-acp"));
    assert!(CURATED_OVERRIDE_IDS.contains(&"pi-acp"));
    assert!(CURATED_OVERRIDE_IDS.contains(&"kiro"));
    assert_eq!(CURATED_OVERRIDE_IDS.len(), 5);
}
