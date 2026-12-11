use super::*;

const NAME: &str = "layout-agent";

#[test]
fn activating_a_folder_keeps_the_one_it_replaces_as_the_previous_copy() {
    let root = tempfile::tempdir().unwrap();
    let pinned = pin(NAME, "1.1.0", None);
    fake_copy(root.path(), NAME, "1.0.0", "v1.0.0-1", None);
    fake_copy(root.path(), NAME, "1.1.0", "v1.1.0-2", Some(&pinned));
    let store = PackageStore::new(root.path(), NAME);
    assert!(store.current().is_none());

    store.activate("v1.0.0-1").unwrap();
    assert_eq!(store.current().unwrap().version, "1.0.0");
    assert!(store.previous().is_none());

    store.activate("v1.1.0-2").unwrap();
    let current = store.current().unwrap();
    assert_eq!(current.version, "1.1.0");
    assert_eq!(current.install.installed_at, 2);
    assert_eq!(store.previous().unwrap().version, "1.0.0");
    assert!(store.is_pinned_copy(&current, &pinned));
    // Activating the same folder again changes nothing.
    store.activate("v1.1.0-2").unwrap();
    assert_eq!(store.previous().unwrap().version, "1.0.0");
}

#[test]
fn a_copy_without_the_install_record_is_never_the_pinned_copy() {
    let root = tempfile::tempdir().unwrap();
    let pinned = pin(NAME, "1.1.0", None);
    // Same version as the pin, but put there by a build from before pins.
    fake_copy(root.path(), NAME, "1.1.0", "1700000000", None);
    point(root.path(), NAME, CURRENT_FILE, "1700000000");
    let store = PackageStore::new(root.path(), NAME);
    let copy = store.current().unwrap();
    assert_eq!(copy.version, "1.1.0");
    assert!(!store.is_pinned_copy(&copy, &pinned));
    // It still runs while the checked copy is staged.
    let (choice, install) = choose_copy(root.path(), &pinned, now_secs(), &|_: &str| false);
    assert_eq!(choice, CopyChoice::Use(copy));
    assert!(install);
}

#[test]
fn a_record_for_another_hash_does_not_satisfy_a_lock_row() {
    let root = tempfile::tempdir().unwrap();
    let unchecked = pin(NAME, "1.1.0", None);
    fake_copy(root.path(), NAME, "1.1.0", "v1.1.0-2", Some(&unchecked));
    point(root.path(), NAME, CURRENT_FILE, "v1.1.0-2");
    let store = PackageStore::new(root.path(), NAME);
    let copy = store.current().unwrap();
    assert!(store.is_pinned_copy(&copy, &unchecked));
    let locked = PinnedSpec {
        integrity: Some("sha512-expected".to_owned()),
        ..unchecked
    };
    assert!(!store.is_pinned_copy(&copy, &locked));
}

#[test]
fn pointer_files_cannot_name_a_folder_outside_the_package_folder() {
    let root = tempfile::tempdir().unwrap();
    fake_copy(root.path(), NAME, "1.0.0", "v1.0.0-1", None);
    fake_copy(root.path(), "other-agent", "9.9.9", "v9.9.9-1", None);
    let store = PackageStore::new(root.path(), NAME);
    for escape in [
        "../other-agent/v9.9.9-1",
        "..",
        ".",
        "",
        "v1.0.0-1/../v1.0.0-1",
        "C:\\elsewhere",
    ] {
        point(root.path(), NAME, CURRENT_FILE, escape);
        assert!(store.current().is_none(), "{escape:?} must be ignored");
    }
    point(root.path(), NAME, CURRENT_FILE, "v1.0.0-1\n");
    assert_eq!(store.current().unwrap().version, "1.0.0");
}

#[test]
fn pruning_removes_only_staged_folders_that_nothing_points_at() {
    let root = tempfile::tempdir().unwrap();
    for (version, folder) in [
        ("1.0.0", "v1.0.0-1"),
        ("1.1.0", "v1.1.0-2"),
        ("1.2.0", "v1.2.0-3"),
        ("0.9.0", "v0.9.0-0"),
        ("0.8.0", "1600000000"),
    ] {
        fake_copy(root.path(), NAME, version, folder, None);
    }
    let dir = root.path().join(spec_key(NAME));
    std::fs::create_dir_all(dir.join("v1.3.0-4.download")).unwrap();
    std::fs::create_dir_all(dir.join("notes")).unwrap();
    point(root.path(), NAME, CURRENT_FILE, "v1.1.0-2");
    point(root.path(), NAME, PREVIOUS_FILE, "v1.0.0-1");
    point(root.path(), NAME, PENDING_FILE, "v1.2.0-3");

    PackageStore::new(root.path(), NAME).prune();

    let mut left: Vec<String> = std::fs::read_dir(&dir)
        .unwrap()
        .flatten()
        .filter(|entry| entry.path().is_dir())
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .collect();
    left.sort();
    assert_eq!(left, ["notes", "v1.0.0-1", "v1.1.0-2", "v1.2.0-3"]);
}

#[test]
fn package_version_reads_only_the_named_package_with_an_exact_version() {
    let root = tempfile::tempdir().unwrap();
    fake_copy(root.path(), "@scope/agent", "2.0.1", "v2.0.1-1", None);
    let prefix = root.path().join(spec_key("@scope/agent")).join("v2.0.1-1");
    assert_eq!(
        package_version(&prefix, "@scope/agent").as_deref(),
        Some("2.0.1")
    );
    assert_eq!(package_version(&prefix, "@scope/other"), None);
    let manifest = prefix.join("node_modules/@scope/agent/package.json");
    std::fs::write(&manifest, r#"{"name":"@scope/agent","version":"latest"}"#).unwrap();
    assert_eq!(package_version(&prefix, "@scope/agent"), None);
    std::fs::write(&manifest, r#"{"name":"@scope/renamed","version":"2.0.1"}"#).unwrap();
    assert_eq!(package_version(&prefix, "@scope/agent"), None);
}
