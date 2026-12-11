use std::cell::RefCell;

use super::*;

const NAME: &str = "@scope/fake-agent";

/// Install steps that never leave the test folder.
struct FakeSteps {
    tarball: &'static [u8],
    installs_version: &'static str,
    extra_packages: Vec<(&'static str, &'static str)>,
    node_bin: bool,
    validation: Result<(), &'static str>,
    calls: RefCell<Vec<&'static str>>,
}

impl FakeSteps {
    fn installing(version: &'static str) -> Self {
        Self {
            tarball: b"the pinned tarball",
            installs_version: version,
            extra_packages: Vec::new(),
            node_bin: true,
            validation: Ok(()),
            calls: RefCell::new(Vec::new()),
        }
    }
}

fn write_package(prefix: &Path, name: &str, version: &str, node_bin: bool) {
    let dir = name
        .split('/')
        .fold(prefix.join("node_modules"), |dir, part| dir.join(part));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
        dir.join("package.json"),
        serde_json::json!({ "name": name, "version": version, "bin": "index.js" }).to_string(),
    )
    .unwrap();
    let body = if node_bin {
        "#!/usr/bin/env node\n"
    } else {
        "#!/bin/sh\n"
    };
    let file = if node_bin { "index.js" } else { "index.sh" };
    if !node_bin {
        std::fs::write(
            dir.join("package.json"),
            serde_json::json!({ "name": name, "version": version, "bin": "index.sh" }).to_string(),
        )
        .unwrap();
    }
    std::fs::write(dir.join(file), body).unwrap();
}

impl InstallSteps for FakeSteps {
    fn fetch(&self, _pinned: &PinnedSpec, dir: &Path) -> anyhow::Result<PathBuf> {
        self.calls.borrow_mut().push("fetch");
        let tarball = dir.join("package.tgz");
        std::fs::write(&tarball, self.tarball)?;
        Ok(tarball)
    }

    fn install(&self, prefix: &Path, _tarball: &Path) -> anyhow::Result<()> {
        self.calls.borrow_mut().push("install");
        write_package(prefix, NAME, self.installs_version, self.node_bin);
        for (name, version) in &self.extra_packages {
            write_package(prefix, name, version, true);
        }
        Ok(())
    }

    fn validate(
        &self,
        _prefix: &Path,
        _bin: &Path,
        launch: &LaunchShape,
    ) -> anyhow::Result<AgentIdentity> {
        self.calls.borrow_mut().push("validate");
        assert_eq!(launch.args, ["--acp"]);
        match self.validation {
            Ok(()) => Ok(AgentIdentity {
                name: Some("Fake Agent".to_owned()),
                version: Some(self.installs_version.to_owned()),
            }),
            Err(reason) => anyhow::bail!("{reason}"),
        }
    }
}

fn hash_of(bytes: &[u8]) -> String {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("bytes");
    std::fs::write(&file, bytes).unwrap();
    sha512_integrity(&file).unwrap()
}

fn locked(version: &str, floor: &str, tarball: &[u8]) -> PinnedSpec {
    PinnedSpec {
        integrity: Some(hash_of(tarball)),
        ..pin(NAME, version, Some(floor))
    }
}

fn launch() -> LaunchShape {
    LaunchShape {
        args: vec!["--acp".to_owned()],
        env: Vec::new(),
    }
}

fn idle(_: &str) -> bool {
    false
}

fn busy(_: &str) -> bool {
    true
}

/// A checked copy of `version` that is already current.
fn current_copy(root: &Path, version: &str, tarball: &[u8]) -> PinnedSpec {
    let pinned = locked(version, version, tarball);
    let folder = format!("v{version}-1");
    fake_copy(root, NAME, version, &folder, Some(&pinned));
    point(root, NAME, CURRENT_FILE, &folder);
    pinned
}

fn staged_folders(root: &Path) -> Vec<String> {
    let mut folders: Vec<String> = std::fs::read_dir(root.join(spec_key(NAME)))
        .unwrap()
        .flatten()
        .filter(|entry| entry.path().is_dir())
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .collect();
    folders.sort();
    folders
}

#[test]
fn a_matching_tarball_is_installed_validated_and_made_current() {
    let root = tempfile::tempdir().unwrap();
    let steps = FakeSteps::installing("1.1.0");
    let pinned = locked("1.1.0", "1.0.0", steps.tarball);

    let outcome = install_pinned(root.path(), &pinned, &launch(), &steps, &idle).unwrap();

    let InstallOutcome::Activated(copy) = outcome else {
        panic!("an idle agent switches at once");
    };
    assert_eq!(copy.version, "1.1.0");
    assert_eq!(*steps.calls.borrow(), ["fetch", "install", "validate"]);
    let store = PackageStore::new(root.path(), NAME);
    assert_eq!(store.current().unwrap(), copy);
    assert!(store.is_pinned_copy(&copy, &pinned));
    let record = store.record(&copy).unwrap();
    assert!(record.hash_checked);
    assert_eq!(record.integrity, pinned.integrity.clone().unwrap());
    assert_eq!(record.agent_version.as_deref(), Some("1.1.0"));
    assert_eq!(staged_folders(root.path()), [copy.folder.clone()]);
    // A start now uses the pinned copy and asks for no further install.
    assert_eq!(
        choose_copy(root.path(), &pinned, now_secs(), &idle),
        (CopyChoice::Use(copy), false)
    );
}

#[test]
fn a_hash_mismatch_keeps_the_previous_copy_and_installs_nothing() {
    let root = tempfile::tempdir().unwrap();
    current_copy(root.path(), "1.0.0", b"the old tarball");
    let steps = FakeSteps {
        tarball: b"not what was pinned",
        ..FakeSteps::installing("1.1.0")
    };
    let pinned = locked("1.1.0", "1.0.0", b"the pinned tarball");

    let error = install_pinned(root.path(), &pinned, &launch(), &steps, &idle).unwrap_err();

    let mismatch = error.downcast_ref::<HashMismatch>().expect("hash mismatch");
    assert_eq!(mismatch.expected, pinned.integrity.clone().unwrap());
    assert_eq!(mismatch.actual, hash_of(b"not what was pinned"));
    // The download was never installed or started.
    assert_eq!(*steps.calls.borrow(), ["fetch"]);
    let store = PackageStore::new(root.path(), NAME);
    assert_eq!(store.current().unwrap().version, "1.0.0");
    assert_eq!(staged_folders(root.path()), ["v1.0.0-1"]);
    assert_eq!(store.failure().unwrap().kind, FailureKind::HashMismatch);
    // Starts keep using the previous copy, and the install waits before a retry.
    let now = now_secs();
    let (choice, install) = choose_copy(root.path(), &pinned, now, &idle);
    assert!(matches!(choice, CopyChoice::Use(copy) if copy.version == "1.0.0"));
    assert!(!install);
    let later = now + RETRY_AFTER.as_secs();
    assert!(choose_copy(root.path(), &pinned, later, &idle).1);
}

#[test]
fn a_hash_mismatch_with_no_earlier_copy_refuses_the_start() {
    let root = tempfile::tempdir().unwrap();
    let steps = FakeSteps {
        tarball: b"not what was pinned",
        ..FakeSteps::installing("1.1.0")
    };
    let pinned = locked("1.1.0", "1.0.0", b"the pinned tarball");
    install_pinned(root.path(), &pinned, &launch(), &steps, &idle).unwrap_err();

    let (choice, _) = choose_copy(root.path(), &pinned, now_secs(), &idle);
    let reason = match choice {
        CopyChoice::Refused(reason) => reason,
        other => panic!("an unverified package must not fall back to npx: {other:?}"),
    };
    assert!(
        reason.contains("does not match its pinned hash"),
        "{reason}"
    );

    let node = Path::new("node");
    let stdio = from_spawn(&format!("npx -y {NAME}@latest --acp"));
    let invocation = parse_npx_invocation(&stdio).unwrap();
    let refused = resolve_in_store(stdio, &invocation, &pinned, node, root.path()).unwrap_err();
    assert!(refused.downcast_ref::<PinRefused>().is_some());
}

#[test]
fn a_failed_validation_keeps_the_previous_copy() {
    let root = tempfile::tempdir().unwrap();
    current_copy(root.path(), "1.0.0", b"the old tarball");
    let steps = FakeSteps {
        validation: Err("the agent did not answer initialize"),
        ..FakeSteps::installing("1.1.0")
    };
    let pinned = locked("1.1.0", "1.0.0", steps.tarball);

    let error = install_pinned(root.path(), &pinned, &launch(), &steps, &idle).unwrap_err();

    assert!(error.to_string().contains("did not answer initialize"));
    assert_eq!(*steps.calls.borrow(), ["fetch", "install", "validate"]);
    let store = PackageStore::new(root.path(), NAME);
    assert_eq!(store.current().unwrap().version, "1.0.0");
    assert_eq!(staged_folders(root.path()), ["v1.0.0-1"]);
    assert_eq!(store.failure().unwrap().kind, FailureKind::Other);
    let (choice, _) = choose_copy(root.path(), &pinned, now_secs(), &idle);
    assert!(matches!(choice, CopyChoice::Use(copy) if copy.version == "1.0.0"));
}

#[test]
fn a_failed_validation_with_no_earlier_copy_leaves_the_declared_launch() {
    let root = tempfile::tempdir().unwrap();
    let steps = FakeSteps {
        validation: Err("the agent did not answer initialize"),
        ..FakeSteps::installing("1.1.0")
    };
    let pinned = locked("1.1.0", "1.0.0", steps.tarball);
    install_pinned(root.path(), &pinned, &launch(), &steps, &idle).unwrap_err();

    let stdio = from_spawn(&format!("npx -y {NAME}@latest --acp"));
    let invocation = parse_npx_invocation(&stdio).unwrap();
    let node = Path::new("node");
    let resolved = resolve_in_store(stdio, &invocation, &pinned, node, root.path()).unwrap();
    // Still `npx`, but at the exact pinned version instead of `@latest`.
    let line = std::iter::once(resolved.command.to_string_lossy().into_owned())
        .chain(resolved.args.iter().cloned())
        .collect::<Vec<_>>()
        .join(" ");
    assert!(
        line.contains(&format!("npx -y {NAME}@1.1.0 --acp")),
        "{line}"
    );
    assert!(!line.contains("@latest"), "{line}");
}

#[test]
fn nothing_is_switched_while_a_session_of_the_agent_runs() {
    let root = tempfile::tempdir().unwrap();
    current_copy(root.path(), "1.0.0", b"the old tarball");
    let steps = FakeSteps::installing("1.1.0");
    let pinned = locked("1.1.0", "1.0.0", steps.tarball);

    let outcome = install_pinned(root.path(), &pinned, &launch(), &steps, &busy).unwrap();

    let InstallOutcome::Pending(staged) = outcome else {
        panic!("a running session must keep its copy current");
    };
    assert_eq!(staged.version, "1.1.0");
    let store = PackageStore::new(root.path(), NAME);
    assert_eq!(store.current().unwrap().version, "1.0.0");
    // While the session runs, new starts stay on the old copy and no second
    // install of the same version is started.
    let (choice, install) = choose_copy(root.path(), &pinned, now_secs(), &busy);
    assert!(matches!(choice, CopyChoice::Use(copy) if copy.version == "1.0.0"));
    assert!(!install);
    assert_eq!(store.current().unwrap().version, "1.0.0");
    // The first start after the sessions ended switches over.
    let (choice, install) = choose_copy(root.path(), &pinned, now_secs(), &idle);
    assert_eq!(choice, CopyChoice::Use(staged));
    assert!(!install);
    assert_eq!(store.current().unwrap().version, "1.1.0");
    assert_eq!(store.previous().unwrap().version, "1.0.0");
    assert!(store.pending().is_none());
}

#[test]
fn a_session_lease_marks_its_package_as_running_until_it_is_dropped() {
    let package = "lease-test-package";
    assert!(!sessions_running(package));
    let first = SessionLease::for_package(Some(package.to_owned()));
    let second = SessionLease::for_package(Some(package.to_owned()));
    assert!(sessions_running(package));
    drop(first);
    assert!(sessions_running(package));
    drop(second);
    assert!(!sessions_running(package));
    // A launch that is not an npm package holds nothing.
    drop(SessionLease::for_spawn("hermes acp"));
    assert!(!sessions_running("hermes"));
}

#[test]
fn a_copy_from_before_pins_runs_only_when_it_meets_the_floor() {
    let pinned = pin(NAME, "1.1.0", Some("1.0.0"));
    for (legacy_version, usable) in [("1.0.5", true), ("0.9.0", false)] {
        let root = tempfile::tempdir().unwrap();
        let legacy_key = format!("{NAME}@latest");
        let folder = "1700000000";
        let prefix = root.path().join(spec_key(&legacy_key)).join(folder);
        write_package(&prefix, NAME, legacy_version, true);
        std::fs::write(
            root.path().join(spec_key(&legacy_key)).join(CURRENT_FILE),
            folder,
        )
        .unwrap();

        let (choice, install) = choose_copy(root.path(), &pinned, now_secs(), &idle);

        assert!(
            install,
            "the pinned version is still installed in the background"
        );
        match choice {
            CopyChoice::Use(copy) => {
                assert!(usable, "{legacy_version} is below the floor");
                assert_eq!(copy.version, legacy_version);
            }
            CopyChoice::Declared => assert!(!usable, "{legacy_version} meets the floor"),
            CopyChoice::Refused(reason) => panic!("{reason}"),
        }
    }
}

#[test]
fn the_installed_tree_must_hold_the_pinned_version_and_its_requirements() {
    let root = tempfile::tempdir().unwrap();
    let wrong_version = FakeSteps::installing("1.0.9");
    let pinned = locked("1.1.0", "1.0.0", wrong_version.tarball);
    let error = install_pinned(root.path(), &pinned, &launch(), &wrong_version, &idle).unwrap_err();
    assert!(
        error.to_string().contains("not the pinned 1.1.0"),
        "{error}"
    );

    let mut needs_engine = pinned.clone();
    needs_engine.requires = vec![pins::Requirement {
        package: "@scope/engine".to_owned(),
        min_version: "0.5.0".to_owned(),
    }];
    for (engine, accepted) in [(None, false), (Some("0.4.9"), false), (Some("0.5.0"), true)] {
        let root = tempfile::tempdir().unwrap();
        let steps = FakeSteps {
            extra_packages: engine
                .map(|version| ("@scope/engine", version))
                .into_iter()
                .collect(),
            ..FakeSteps::installing("1.1.0")
        };
        let result = install_pinned(root.path(), &needs_engine, &launch(), &steps, &idle);
        assert_eq!(result.is_ok(), accepted, "engine {engine:?}");
        if !accepted {
            assert!(!steps.calls.borrow().contains(&"validate"));
        }
    }
}

#[test]
fn a_package_without_a_node_bin_stays_on_npx_and_is_not_installed_again() {
    let root = tempfile::tempdir().unwrap();
    let steps = FakeSteps {
        node_bin: false,
        ..FakeSteps::installing("1.1.0")
    };
    let pinned = locked("1.1.0", "1.0.0", steps.tarball);

    install_pinned(root.path(), &pinned, &launch(), &steps, &idle).unwrap_err();

    let store = PackageStore::new(root.path(), NAME);
    assert_eq!(store.failure().unwrap().kind, FailureKind::NoNodeBin);
    let much_later = now_secs() + 10 * RETRY_AFTER.as_secs();
    assert_eq!(
        choose_copy(root.path(), &pinned, much_later, &idle),
        (CopyChoice::Declared, false)
    );
}

#[test]
fn the_installer_refuses_a_spec_that_fixes_no_version() {
    for spec in ["some-agent", "some-agent@latest", "some-agent@^1.0.0"] {
        assert!(pins::resolve_npm_spec(spec).is_err(), "{spec}");
        assert!(
            pinned_launch_of(&format!("npx -y {spec} --acp")).is_none(),
            "{spec} must never reach the installer"
        );
    }
    let (pinned, shape) = pinned_launch_of("npx -y some-agent@1.2.3 --acp").unwrap();
    assert_eq!(pinned.spec(), "some-agent@1.2.3");
    assert_eq!(shape.args, ["--acp"]);
}
