use super::tests::*;
use super::*;

#[test]
fn host_start_prunes_only_earlier_version_copies() {
    let temporary = tempfile::tempdir().unwrap();
    let root = temporary.path();
    let keep = root.join(uuid::Uuid::new_v4().to_string());
    let stale = root.join(uuid::Uuid::new_v4().to_string());
    for directory in [&keep, &stale, &root.join("not-a-version")] {
        std::fs::create_dir(directory).unwrap();
        std::fs::write(directory.join("ryu-execution-host"), b"copy").unwrap();
    }
    std::fs::write(root.join("execution.log"), b"log").unwrap();
    prune_stale_versions(root, &keep);
    assert!(keep.join("ryu-execution-host").exists());
    assert!(!stale.exists());
    assert!(root.join("not-a-version").exists());
    assert!(root.join("execution.log").exists());
}

#[tokio::test]
async fn a_failed_host_start_leaves_no_version_copy_behind() {
    let temporary = tempfile::tempdir().unwrap();
    let config = ExecutionConfig {
        data_dir: temporary.path().to_path_buf(),
        public_bind: "127.0.0.1:8980".parse().unwrap(),
        // The copy of a missing executable fails after the directory exists.
        executable: temporary.path().join("missing-core"),
        args: vec![],
    };
    let error = attach_or_spawn(&config, Respawn::Always, Duration::from_secs(5)).await;
    assert!(error.is_err());
    let leftovers = std::fs::read_dir(execution_root(&config.data_dir))
        .unwrap()
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .count();
    assert_eq!(leftovers, 0, "the version directory must be removed");
}

#[tokio::test]
async fn protected_host_bootstrap_reconnect_and_verified_shutdown() {
    let (_temporary, config, record) = protected_fixture("execution_host_fixture").await;
    assert_eq!(process_generation(record.pid), Some(record.start_time));
    #[cfg(target_os = "linux")]
    if unsafe { libc::geteuid() } != 0 {
        assert_eq!(
            std::fs::read_link(format!("/proc/{}/exe", record.pid))
                .unwrap_err()
                .kind(),
            std::io::ErrorKind::PermissionDenied
        );
    }
    assert_eq!(ensure_worker(&config).await.unwrap(), record);
    stop_worker(&config).await.unwrap();
    assert!(!worker_is_alive(&record));
    assert!(read_record(&config.data_dir).unwrap().is_none());
    stop_worker(&config).await.unwrap();
}
