//! Fixtures shared by the dev execution tests: a real protected host subprocess.
use super::*;

pub(super) fn stopped_worker_fixture() -> (tempfile::TempDir, ExecutionConfig, WorkerRecord) {
    let temporary = tempfile::tempdir().unwrap();
    let data_dir = std::fs::canonicalize(temporary.path()).unwrap();
    let root = execution_root(&data_dir);
    std::fs::create_dir_all(&root).unwrap();
    let executable = root.join("host.exe");
    std::fs::write(&executable, b"stopped host fixture").unwrap();
    let config = ExecutionConfig {
        data_dir: data_dir.clone(),
        public_bind: "127.0.0.1:8980".parse().unwrap(),
        executable: executable.clone(),
        args: vec![],
    };
    let record = WorkerRecord {
        version: RECORD_VERSION,
        pid: u32::MAX,
        executable,
        start_time: 1,
        private_bind: "127.0.0.1:12345".parse().unwrap(),
        data_dir,
        public_bind: config.public_bind,
        proof_key: "0".repeat(64),
    };
    (temporary, config, record)
}

#[test]
#[ignore = "real protected execution subprocess fixture"]
fn execution_host_fixture() {
    protected_execution_fixture(false);
}

#[test]
#[ignore = "real protected execution subprocess with a TERM-resistant child"]
fn execution_host_with_resistant_child_fixture() {
    protected_execution_fixture(true);
}

#[test]
#[ignore = "protected child sends a receipt for a different bootstrap nonce"]
fn execution_host_invalid_nonce_fixture() {
    invalid_bootstrap_fixture(true);
}

#[test]
#[ignore = "protected child sends a receipt for a different data directory"]
fn execution_host_invalid_directory_fixture() {
    invalid_bootstrap_fixture(false);
}

fn invalid_bootstrap_fixture(nonce: bool) {
    ryu_gw_credentials::protect_process_environment().unwrap();
    let data_dir = crate::paths::ryu_dir();
    std::fs::write(
        data_dir.join("invalid-bootstrap.pid"),
        std::process::id().to_string(),
    )
    .unwrap();
    if nonce {
        std::env::set_var(BOOTSTRAP_NONCE_ENV, "0".repeat(64));
    }
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    runtime.block_on(async {
        publish_worker_identity(&if nonce {
            data_dir
        } else {
            data_dir.join("wrong-directory")
        })
        .await
        .unwrap();
        // Remain alive so the parent must actually reap rejected startup.
        tokio::time::sleep(Duration::from_secs(30)).await;
    });
}

fn protected_execution_fixture(resistant_child: bool) {
    // Read first, so that a test process that dies while this host starts is
    // seen as gone. One that died before this read is not: the bound in
    // `launcher_gone` ends the host then.
    let launcher = launcher_id();
    ryu_gw_credentials::protect_process_environment().unwrap();
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    runtime.block_on(async {
        assert!(!run_if_enabled().await.unwrap());
        #[cfg(target_os = "linux")]
        assert_eq!(unsafe { libc::prctl(libc::PR_GET_DUMPABLE) }, 0);
        if resistant_child {
            let marker = crate::paths::state_path("resistant-child.pid");
            let mut command = Command::new("sh");
            command
                .args([
                    "-c",
                    "trap '' TERM; printf '%s' \"$$\" > \"$1\"; exec sleep 30",
                    "fixture",
                ])
                .arg(marker)
                .env_remove(PROOF_ENV)
                .env_remove(BOOTSTRAP_NONCE_ENV)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            let _child = command.spawn().unwrap();
        }
        let listener = TcpListener::bind(std::env::var("RYU_BIND").unwrap())
            .await
            .unwrap();
        let router = axum::Router::new()
            .route(
                "/internal/dev-execution/peer-proof",
                axum::routing::get(peer_proof_handler),
            )
            .route(
                "/internal/dev-execution/stop",
                axum::routing::post(stop_handler),
            )
            .route(
                ACTIVITY_PATH,
                axum::routing::get(
                    |axum::extract::Query(query): axum::extract::Query<
                        std::collections::HashMap<String, String>,
                    >| async move {
                        activity_response(&query, FIXTURE_RUNNING_TURNS)
                    },
                ),
            );
        tokio::select! {
            served = async { axum::serve(listener, router).await } => served.unwrap(),
            () = launcher_gone(launcher) => {}
        }
    });
}

/// Ends when the test process that started this fixture host is gone, or after
/// a bound that no test comes near. The fixture directory's drop cannot run
/// when the test process is killed, and a host is in a process group of its
/// own, so without this it would outlive its test run for good.
async fn launcher_gone(launcher: Option<u32>) {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(120);
    while launcher_id() == launcher && tokio::time::Instant::now() < deadline {
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

/// The parent of this process: the test process, until it exits and the host
/// is handed to a reaper. `None` where a process cannot ask for its parent.
fn launcher_id() -> Option<u32> {
    #[cfg(unix)]
    {
        Some(std::os::unix::process::parent_id())
    }
    #[cfg(not(unix))]
    {
        None
    }
}

pub(super) struct ProtectedFixtureDirectory {
    _directory: tempfile::TempDir,
    #[cfg(target_os = "linux")]
    pub(super) host: WorkerGroupHandle,
    #[cfg(target_os = "linux")]
    config: ExecutionConfig,
}
#[cfg(target_os = "linux")]
impl ProtectedFixtureDirectory {
    /// The host the receipt names now, when it is not the first one: a test
    /// that replaced its host, on purpose or through the failure it is about
    /// to report. A new host starts only once the one before it is gone, so
    /// the receipt names the only other host this directory can still have.
    fn receipt_host(&self) -> Option<WorkerGroupHandle> {
        let record = read_record(&self.config.data_dir).ok()??;
        // Tests rewrite the receipt. It is followed only when its fields are
        // valid for this directory and it does not name this test process. The
        // process is then opened by PID, start time and group leadership.
        if record.pid == std::process::id() || validate_record(&record, &self.config).is_err() {
            return None;
        }
        open_worker_handle(&record).ok()
    }
}
impl Drop for ProtectedFixtureDirectory {
    fn drop(&mut self) {
        // Preserve the already authenticated, original kernel handle so an
        // assertion panic cannot leak a protected host or target a reused PID.
        #[cfg(target_os = "linux")]
        {
            let _ = signal_worker_group(&self.host, libc::SIGKILL);
            if let Some(replacement) = self.receipt_host() {
                let _ = signal_worker_group(&replacement, libc::SIGKILL);
            }
        }
    }
}

pub(super) async fn protected_fixture(
    name: &str,
) -> (ProtectedFixtureDirectory, ExecutionConfig, WorkerRecord) {
    let (temporary, mut config, _) = stopped_worker_fixture();
    config.executable = std::env::current_exe().unwrap();
    config.args = vec![
        "--exact".into(),
        format!("dev_execution::tests::{name}").into(),
        "--ignored".into(),
        "--nocapture".into(),
    ];
    let record = ensure_worker(&config).await.unwrap();
    // The guard exists before the first assertion, so a host that never
    // becomes ready is stopped as well.
    let directory = ProtectedFixtureDirectory {
        _directory: temporary,
        #[cfg(target_os = "linux")]
        host: open_worker_handle(&record).unwrap(),
        #[cfg(target_os = "linux")]
        config: config.clone(),
    };
    wait_until_ready(&record).await;
    (directory, config, record)
}

pub(super) async fn wait_until_ready(record: &WorkerRecord) {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    loop {
        if authenticate_worker(record).await.is_ok() {
            break;
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "protected host failed to become ready"
        );
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

/// The protected fixture host always reports this many live turns.
pub(super) const FIXTURE_RUNNING_TURNS: usize = 3;

#[cfg(target_os = "linux")]
pub(super) async fn resistant_child_fixture() -> (
    ProtectedFixtureDirectory,
    ExecutionConfig,
    WorkerRecord,
    u32,
) {
    let (temporary, config, record) =
        protected_fixture("execution_host_with_resistant_child_fixture").await;
    let deadline = tokio::time::Instant::now() + Duration::from_secs(3);
    loop {
        if let Ok(text) = std::fs::read_to_string(ryu_sidecar_runtime::layout::state_path(
            &config.data_dir,
            "resistant-child.pid",
        )) {
            if let Ok(pid) = text.parse::<u32>() {
                if process_generation(pid).is_some() {
                    return (temporary, config, record, pid);
                }
            }
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "resistant child never became ready"
        );
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}
