//! Tests moved verbatim out of `required_update_runtime.rs`.
use super::readiness::{check_extensions, validate};
use super::*;
#[test]
fn only_typed_unverified_drain_errors_retain_owned_temporary_data() {
    let home = tempfile::tempdir().unwrap();
    for typed in [false, true] {
        let directory = tempfile::tempdir_in(home.path()).unwrap();
        let path = directory.path().to_owned();
        std::fs::write(path.join("partial-data"), "owned").unwrap();
        let error = anyhow::anyhow!("managed Pi runtime descendant drainage was not verified");
        let error = if typed {
            error
                .context(UnverifiedProcessDrain)
                .context("validation failed")
        } else {
            error
        };
        let error = retain_unverified_directory(directory, error);
        assert_eq!(path.exists(), typed);
        assert_eq!(
            error.downcast_ref::<UnverifiedProcessDrain>().is_some(),
            typed
        );
        if typed {
            assert_eq!(
                std::fs::read_to_string(path.join("partial-data")).unwrap(),
                "owned"
            );
            assert!(error.to_string().contains(path.to_string_lossy().as_ref()));
        }
    }
}
#[test]
fn readiness_requires_successful_matching_acp_initialization() {
    assert!(valid_initialize_response(
        &serde_json::json!({"id":1,"result":{"protocolVersion":1}})
    ));
    for value in [
        serde_json::json!({"id":1,"error":{"code":-1}}),
        serde_json::json!({"id":2,"result":{"protocolVersion":1}}),
        serde_json::json!({"id":1,"result":{"protocolVersion":2}}),
    ] {
        assert!(!valid_initialize_response(&value));
    }
}
fn write_package(root: &Path, package: &str, version: &str) {
    let dir = root.join("node_modules").join(package);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
        dir.join("package.json"),
        serde_json::to_vec(&serde_json::json!({"name":package,"version":version})).unwrap(),
    )
    .unwrap();
}

fn write_patched_bridge_and_launcher(root: &Path) {
    let bridge = bridge_entry(root);
    std::fs::create_dir_all(bridge.parent().unwrap()).unwrap();
    std::fs::write(
        root.join("node_modules/pi-acp/dist/index.js"),
        BRIDGE_STORE_ORIGINAL,
    )
    .unwrap();
    std::fs::write(bridge, scoped_bridge_source(root).unwrap()).unwrap();
    std::fs::create_dir_all(pi_launcher(root).parent().unwrap()).unwrap();
    #[cfg(windows)]
    {
        std::fs::write(root.join("node_modules/.bin/pi.exe"), "").unwrap();
        std::fs::write(pi_launcher(root), b"@\"%~dp0pi.exe\" %*\r\n").unwrap();
    }
    #[cfg(not(windows))]
    std::fs::write(pi_launcher(root), "").unwrap();
}

#[test]
fn incomplete_or_unversioned_packages_are_not_ready() {
    let root = tempfile::tempdir().unwrap();
    assert!(installed_versions(root.path()).is_none());
    write_package(root.path(), BRIDGE_PACKAGE, "latest");
    assert!(installed_package_version(root.path(), BRIDGE_PACKAGE).is_none());
    write_package(root.path(), "@earendil-works/pi-ai", PI_VERSION);
    assert!(installed_package_version(root.path(), PI_PACKAGE).is_none());
}

#[test]
fn complete_generation_reports_its_versions_and_enforces_the_baseline() {
    let root = tempfile::tempdir().unwrap();
    write_package(root.path(), PI_PACKAGE, PI_VERSION);
    write_package(root.path(), BRIDGE_PACKAGE, BRIDGE_VERSION);
    assert!(
        installed_versions(root.path()).is_none(),
        "missing bridge launcher cannot pass"
    );
    write_patched_bridge_and_launcher(root.path());
    assert_eq!(
        accepted_versions(root.path()),
        Some(RuntimeVersions::baseline())
    );
    // A newer engine than the baseline is accepted as-is.
    write_package(root.path(), PI_PACKAGE, "99.0.0");
    assert_eq!(accepted_versions(root.path()).unwrap().pi, "99.0.0");
    // A generation left over from an older build must be replaced.
    write_package(root.path(), PI_PACKAGE, "0.84.4");
    assert!(installed_versions(root.path()).is_some());
    assert!(accepted_versions(root.path()).is_none());
}

#[test]
fn baseline_specs_name_both_packages_exactly() {
    assert_eq!(
        RuntimeVersions::baseline().specs(),
        [
            format!("{PI_PACKAGE}@{PI_VERSION}"),
            format!("{BRIDGE_PACKAGE}@{BRIDGE_VERSION}"),
        ]
    );
}

#[test]
fn only_settled_stable_releases_up_to_latest_are_eligible() {
    let now = chrono::DateTime::parse_from_rfc3339("2026-10-08T12:00:00Z")
        .unwrap()
        .with_timezone(&chrono::Utc);
    let packument = serde_json::json!({
        "dist-tags": {"latest": "1.2.0"},
        "versions": {
            "1.0.0": {},
            "1.1.0": {},
            "1.1.1": {"deprecated": "broken"},
            "1.2.0": {},
            "2.0.0-beta.1": {},
            "3.0.0": {}
        },
        "time": {
            "created": "2026-01-01T00:00:00Z",
            "1.0.0": "2026-09-01T00:00:00Z",
            "1.1.0": "2026-09-30T00:00:00Z",
            "1.1.1": "2026-09-30T06:00:00Z",
            "1.2.0": "2026-10-07T00:00:00Z",
            "2.0.0-beta.1": "2026-09-01T00:00:00Z",
            "3.0.0": "2026-09-01T00:00:00Z"
        }
    });
    assert_eq!(newest_settled(&packument, now).as_deref(), Some("1.1.0"));
    let later = now + chrono::TimeDelta::days(7);
    assert_eq!(newest_settled(&packument, later).as_deref(), Some("1.2.0"));
    let early = chrono::DateTime::parse_from_rfc3339("2026-09-02T00:00:00Z")
        .unwrap()
        .with_timezone(&chrono::Utc);
    assert_eq!(newest_settled(&packument, early), None);
}

#[test]
fn registry_versions_never_go_below_the_baseline() {
    assert_eq!(
        newest_of("99.1.0".into(), "0.9.0".into()),
        RuntimeVersions {
            pi: "99.1.0".into(),
            bridge: "0.9.0".into()
        }
    );
    assert_eq!(
        newest_of("0.1.0".into(), "not-a-version".into()),
        RuntimeVersions::baseline()
    );
}

#[test]
fn relative_root_discovery_is_absolute() {
    assert_eq!(
        absolute_root(PathBuf::from("pi-override")).unwrap(),
        std::env::current_dir().unwrap().join("pi-override")
    );
}

#[tokio::test]
#[ignore = "downloads pinned packages and starts real local Pi/ACP probes"]
async fn real_pinned_generation_validates_existing_and_rejects_corruption() {
    let root = tempfile::Builder::new()
        .prefix("ryu profile with spaces ")
        .tempdir()
        .unwrap();
    let previous = std::env::var_os("RYU_DIR");
    std::env::set_var("RYU_DIR", root.path());
    let result = async {
        ensure_managed_pi(false).await?;
        let store = ryu_runtime_install::RuntimeGenerations::new(root.path().join("pi"));
        let first = store.active_dir()?;
        validate(&first).await?;
        ensure_managed_pi(false).await?;
        ensure!(store.active_dir()? == first, "existing validated generation should be reused");
        let bridge_metadata: serde_json::Value = serde_json::from_slice(&std::fs::read(first.join("node_modules/pi-acp/package.json"))?)?;
        ensure!(bridge_metadata["dependencies"].as_object().is_some_and(|deps| !deps.keys().any(|name| name.contains("pi-coding-agent"))), "bridge must use explicitly supplied Pi executable rather than its own engine");
        let launcher = pi_launcher(&first);
        let original = std::fs::read(&launcher)?;
        std::fs::write(&launcher, "broken launcher")?;
        ensure!(validate(&first).await.is_err(), "corrupt launcher must fail readiness");
        std::fs::write(&launcher, original)?;
        let ai = first.join("node_modules/@earendil-works/pi-ai");
        let missing = first.join("missing-pi-ai");
        std::fs::rename(&ai, &missing)?;
        ensure!(validate(&first).await.is_err(), "missing transitive module must fail readiness");
        std::fs::rename(&missing, &ai)?;
        validate(&first).await?;
        let shipped = crate::pi_config::shipped_pi_extensions();
        ensure!(shipped.len() >= 6, "every shipped Pi extension must be probed");
        let broken = check_extensions(
            &first,
            vec![("ryu-removed-api.ts".to_owned(), "export default function (pi) { pi.registerRemovedThing(); }")],
        )
        .await
        .expect_err("an extension using a missing Pi API must fail readiness");
        ensure!(
            format!("{broken:#}").contains("registerRemovedThing"),
            "extension load error must name the failure: {broken:#}"
        );
        println!("real managed runtime proof: engine={PI_VERSION}, bridge={BRIDGE_VERSION}; staged and existing generation accepted; corrupt launcher and missing pi-ai rejected; actual Pi --version, shipped extension load, broken extension rejection and ACP initialize/session-new passed; no provider/prompts; profile path contains spaces");
        Ok::<(), anyhow::Error>(())
    }.await;
    match previous {
        Some(value) => std::env::set_var("RYU_DIR", value),
        None => std::env::remove_var("RYU_DIR"),
    }
    // Keep the completed real artifact for manual inspection. A large
    // synchronous Windows teardown must not hide the test's terminal result.
    if result.is_ok() {
        let artifact = root.keep();
        println!(
            "real managed runtime artifact retained at {}",
            artifact.display()
        );
    }
    result.unwrap();
}
