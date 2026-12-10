use super::tests::*;
use super::*;

#[tokio::test]
async fn lifecycle_lease_excludes_competing_launchers_and_releases_on_drop() {
    let (_temporary, config, _) = stopped_worker_fixture();
    let lease = lifecycle_lease(&config.data_dir, Duration::from_secs(1))
        .await
        .unwrap();
    let competing = lifecycle_lease(&config.data_dir, Duration::from_millis(40)).await;
    assert!(
        competing.is_err(),
        "a second launcher cannot acquire ownership"
    );
    drop(lease);
    assert!(lifecycle_lease(&config.data_dir, Duration::from_secs(1))
        .await
        .is_ok());
}

#[test]
fn stale_stopper_keeps_replacement_receipt() {
    let (_temporary, config, original) = stopped_worker_fixture();
    let mut replacement = original.clone();
    replacement.start_time += 1;
    persist_record(&replacement).unwrap();
    assert!(remove_stopped_record(&original).is_err());
    assert_eq!(
        read_record(&config.data_dir).unwrap(),
        Some(replacement.clone())
    );
    remove_stopped_record(&replacement).unwrap();
    remove_stopped_record(&replacement).unwrap();
    assert!(read_record(&config.data_dir).unwrap().is_none());
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn protected_legacy_receipt_cannot_replace_or_forget_live_host() {
    let (_temporary, config, original) = protected_fixture("execution_host_fixture").await;
    let mut legacy = original.clone();
    legacy.version = 2;
    persist_record(&legacy).unwrap();
    assert!(ensure_worker(&config)
        .await
        .unwrap_err()
        .to_string()
        .contains("legacy"));
    assert!(stop_worker(&config)
        .await
        .unwrap_err()
        .to_string()
        .contains("legacy"));
    assert_eq!(read_record(&config.data_dir).unwrap(), Some(legacy));
    assert!(worker_is_alive(&original));
    persist_record(&original).unwrap();
    stop_worker(&config).await.unwrap();
}

#[test]
fn process_display_path_matches_its_canonical_execution_directory() {
    let temporary = tempfile::tempdir().unwrap();
    let host_dir = execution_root(temporary.path());
    std::fs::create_dir_all(&host_dir).unwrap();
    let host = host_dir.join("host.exe");
    std::fs::write(&host, b"synthetic executable").unwrap();
    let config = ExecutionConfig {
        data_dir: std::fs::canonicalize(temporary.path()).unwrap(),
        public_bind: "127.0.0.1:8980".parse().unwrap(),
        executable: PathBuf::from("core"),
        args: vec![],
    };
    let record = WorkerRecord {
        version: RECORD_VERSION,
        pid: std::process::id(),
        executable: host,
        start_time: 1,
        private_bind: "127.0.0.1:12345".parse().unwrap(),
        data_dir: config.data_dir.clone(),
        public_bind: config.public_bind,
        proof_key: "0".repeat(64),
    };
    assert!(validate_record(&record, &config).is_ok());
    assert_eq!(
        normalized_path(&record.executable),
        std::fs::canonicalize(&record.executable).unwrap()
    );
    let mut outside = record.clone();
    outside.executable = host_dir.join("../outside.exe");
    std::fs::write(&outside.executable, b"outside execution directory").unwrap();
    assert!(validate_record(&outside, &config).is_err());
}
#[test]
fn mismatched_node_or_public_worker_fails_closed() {
    let config = ExecutionConfig {
        data_dir: PathBuf::from("node-a"),
        public_bind: "127.0.0.1:8980".parse().unwrap(),
        executable: PathBuf::from("core"),
        args: vec![],
    };
    let mut record = WorkerRecord {
        version: RECORD_VERSION,
        pid: std::process::id(),
        executable: execution_root(&config.data_dir).join("host"),
        start_time: 1,
        private_bind: "127.0.0.1:12345".parse().unwrap(),
        data_dir: config.data_dir.clone(),
        public_bind: config.public_bind,
        proof_key: "0".repeat(64),
    };
    assert!(validate_record(&record, &config).is_ok());
    record.private_bind = "0.0.0.0:12345".parse().unwrap();
    assert!(validate_record(&record, &config).is_err());
    record.private_bind = "127.0.0.1:12345".parse().unwrap();
    record.data_dir = PathBuf::from("node-b");
    assert!(validate_record(&record, &config).is_err());
    assert!(!worker_is_alive(&record));
}
