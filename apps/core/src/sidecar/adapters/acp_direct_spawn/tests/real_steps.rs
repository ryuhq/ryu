//! The real install steps against real `npm` and `node`, with no network: a
//! local package stands in for the registry tarball.

use super::*;

/// A tiny ACP agent: it answers `initialize` and nothing else.
const ANSWERING_AGENT: &str = r#"#!/usr/bin/env node
const lines = require("node:readline").createInterface({ input: process.stdin });
process.stdout.write("starting up\n");
lines.on("line", (line) => {
	const message = JSON.parse(line);
	if (message.method === "initialize") {
		const result = {
			protocolVersion: Number(process.env.FAKE_PROTOCOL ?? 1),
			agentCapabilities: {},
			agentInfo: { name: "fake-acp", version: "1.0.0" },
		};
		process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: message.id, result })}\n`);
	}
});
"#;

/// An agent that starts and never answers.
const SILENT_AGENT: &str = "setInterval(() => {}, 1000);\n";

fn node() -> Option<PathBuf> {
    super::super::super::acp::resolve_in_path("node")
}

fn write_agent(dir: &Path, file: &str, source: &str) -> PathBuf {
    std::fs::create_dir_all(dir).unwrap();
    let script = dir.join(file);
    std::fs::write(&script, source).unwrap();
    script
}

#[test]
fn a_local_package_is_packed_hashed_installed_and_answers_initialize() {
    let Some(node) = node() else {
        return;
    };
    let source = tempfile::tempdir().unwrap();
    std::fs::write(
        source.path().join("package.json"),
        r#"{"name":"fake-acp","version":"1.0.0","bin":{"fake-acp":"index.js"}}"#,
    )
    .unwrap();
    write_agent(source.path(), "index.js", ANSWERING_AGENT);
    let root = tempfile::tempdir().unwrap();
    let download = root.path().join("download");
    let prefix = root.path().join("v1.0.0-1");

    let tarball = block_on(npm_pack(
        &process_path_argument(source.path()),
        &download,
        FETCH_TIMEOUT,
    ))
    .expect("npm pack");
    let integrity = sha512_integrity(&tarball).unwrap();
    assert!(
        integrity.starts_with("sha512-") && integrity.len() == 95,
        "{integrity}"
    );
    // The hash is of the file itself: one changed byte changes it.
    let mut bytes = std::fs::read(&tarball).unwrap();
    bytes[0] ^= 1;
    let tampered = download.join("tampered.bin");
    std::fs::write(&tampered, bytes).unwrap();
    assert_ne!(sha512_integrity(&tampered).unwrap(), integrity);

    block_on(npm_install_tarball(&prefix, &tarball, INSTALL_TIMEOUT)).expect("npm install");
    assert_eq!(
        package_version(&prefix, "fake-acp").as_deref(),
        Some("1.0.0")
    );
    let bin = resolve_package_bin(&prefix, "fake-acp").expect("node bin");

    let launch = LaunchShape {
        args: vec!["--acp".to_owned()],
        env: vec![("FAKE_PROTOCOL".to_owned(), "1".to_owned())],
    };
    let identity = block_on(acp_initialize_probe(
        &node,
        &bin,
        &launch,
        &prefix,
        VALIDATE_TIMEOUT,
    ))
    .expect("initialize answer");
    assert_eq!(identity.name.as_deref(), Some("fake-acp"));
    assert_eq!(identity.version.as_deref(), Some("1.0.0"));
}

#[test]
fn an_agent_that_never_answers_initialize_times_out() {
    let Some(node) = node() else {
        return;
    };
    let root = tempfile::tempdir().unwrap();
    let script = write_agent(root.path(), "silent.cjs", SILENT_AGENT);
    let started = std::time::Instant::now();

    let error = block_on(acp_initialize_probe(
        &node,
        &script,
        &LaunchShape::default(),
        root.path(),
        Duration::from_secs(2),
    ))
    .unwrap_err();

    let timeout = error.downcast_ref::<StepTimeout>().expect("a timeout");
    assert_eq!(timeout.seconds, 2);
    assert!(
        started.elapsed() < Duration::from_secs(25),
        "the probe must not hang"
    );
}

#[test]
fn an_agent_that_selects_another_protocol_version_fails_validation() {
    let Some(node) = node() else {
        return;
    };
    let root = tempfile::tempdir().unwrap();
    let script = write_agent(root.path(), "agent.cjs", ANSWERING_AGENT);
    let launch = LaunchShape {
        args: Vec::new(),
        env: vec![("FAKE_PROTOCOL".to_owned(), "2".to_owned())],
    };

    let error = block_on(acp_initialize_probe(
        &node,
        &script,
        &launch,
        root.path(),
        VALIDATE_TIMEOUT,
    ))
    .unwrap_err();

    let mismatch = error.downcast_ref::<ProtocolMismatch>().expect("mismatch");
    assert_eq!(mismatch.offered, "2");
}

#[test]
fn an_agent_that_exits_at_once_fails_validation_without_waiting() {
    let Some(node) = node() else {
        return;
    };
    let root = tempfile::tempdir().unwrap();
    let script = write_agent(root.path(), "crash.cjs", "process.exit(3);\n");
    let started = std::time::Instant::now();

    let error = block_on(acp_initialize_probe(
        &node,
        &script,
        &LaunchShape::default(),
        root.path(),
        VALIDATE_TIMEOUT,
    ))
    .unwrap_err();

    assert!(error.downcast_ref::<StepTimeout>().is_none(), "{error:#}");
    assert!(started.elapsed() < VALIDATE_TIMEOUT);
}

#[test]
fn initialize_answers_are_read_strictly() {
    let answer = |result: serde_json::Value| serde_json::json!({ "jsonrpc": "2.0", "id": 1, "result": result });
    let identity = parse_initialize_response(&answer(serde_json::json!({
        "protocolVersion": 1,
        "agentInfo": { "name": " Claude Agent ", "version": "0.108.0" }
    })))
    .unwrap();
    assert_eq!(identity.name.as_deref(), Some("Claude Agent"));
    assert_eq!(identity.version.as_deref(), Some("0.108.0"));
    // No agentInfo is allowed; the caller falls back to its own probe.
    let anonymous =
        parse_initialize_response(&answer(serde_json::json!({ "protocolVersion": 1 }))).unwrap();
    assert_eq!(anonymous, AgentIdentity::default());
    for (result, offered) in [
        (serde_json::json!({ "protocolVersion": 2 }), "2"),
        (serde_json::json!({ "protocolVersion": "1" }), "\"1\""),
        (serde_json::json!({}), "none"),
    ] {
        let error = parse_initialize_response(&answer(result)).unwrap_err();
        let mismatch = error.downcast_ref::<ProtocolMismatch>().expect("mismatch");
        assert_eq!(mismatch.offered, offered);
    }
    let refused = serde_json::json!({ "id": 1, "error": { "code": -32000, "message": "no" } });
    let error = parse_initialize_response(&refused).unwrap_err();
    assert!(error.downcast_ref::<ProtocolMismatch>().is_none());
}

/// Run by hand to prove a real row end to end. It downloads from the npm
/// registry, so it is ignored in every normal run:
///
/// `RYU_PIN_PROOF_DIR=<empty folder> RYU_PIN_PROOF_PACKAGES=pi-acp cargo test
/// -p ryu-core real_lock_rows_install_from_the_registry -- --ignored --nocapture`
#[test]
#[ignore = "downloads pinned packages from the npm registry and starts them"]
fn real_lock_rows_install_from_the_registry() {
    let Ok(root) = std::env::var("RYU_PIN_PROOF_DIR") else {
        panic!("set RYU_PIN_PROOF_DIR to an empty folder for the installs");
    };
    let packages = std::env::var("RYU_PIN_PROOF_PACKAGES").unwrap_or_else(|_| "pi-acp".to_owned());
    for package in packages
        .split(',')
        .map(str::trim)
        .filter(|name| !name.is_empty())
    {
        let pinned = pins::resolve_npm_spec(package).expect("a lock row");
        assert!(pinned.integrity.is_some(), "{package} has no lock row");
        let launch = LaunchShape {
            args: if package == "@google/gemini-cli" {
                vec!["--acp".to_owned()]
            } else {
                Vec::new()
            },
            env: Vec::new(),
        };
        let outcome = install_pinned(Path::new(&root), &pinned, &launch, &NpmSteps, &|_: &str| {
            false
        })
        .unwrap_or_else(|error| panic!("{package}: {error:#}"));
        let InstallOutcome::Activated(copy) = outcome else {
            panic!("{package}: nothing runs, so the copy must be switched in");
        };
        let store = PackageStore::new(Path::new(&root), package);
        let record = store.record(&copy).expect("install record");
        assert!(record.hash_checked && store.is_pinned_copy(&copy, &pinned));
        println!(
            "pin proof: {} hash {} matched the lock file; initialize answered as {:?} {:?}; bin {}",
            pinned.spec(),
            record.integrity,
            record.agent_name,
            record.agent_version,
            copy.install.bin.display()
        );
    }
}
