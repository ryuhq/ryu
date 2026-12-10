use super::tests::*;
use super::*;

#[tokio::test]
async fn rejected_bootstrap_reaps_real_protected_child_without_publishing_owner() {
    for name in [
        "execution_host_invalid_nonce_fixture",
        "execution_host_invalid_directory_fixture",
    ] {
        let (_temporary, mut config, _) = stopped_worker_fixture();
        config.executable = std::env::current_exe().unwrap();
        config.args = vec![
            "--exact".into(),
            format!("dev_execution::tests::{name}").into(),
            "--ignored".into(),
            "--nocapture".into(),
        ];
        let error = ensure_worker(&config).await.unwrap_err();
        assert!(error.to_string().contains("bootstrap"), "{error:#}");
        assert!(read_record(&config.data_dir).unwrap().is_none());
        let pid = std::fs::read_to_string(config.data_dir.join("invalid-bootstrap.pid"))
            .unwrap()
            .parse::<u32>()
            .unwrap();
        assert!(
            process_generation(pid).is_none(),
            "rejected protected child survived startup"
        );
    }
}

#[tokio::test]
async fn protected_host_rejects_mixed_identity_and_retains_ownership() {
    let (_temporary, config, original) = protected_fixture("execution_host_fixture").await;
    let original_bytes = std::fs::read(record_path(&config.data_dir)).unwrap();
    for field in [
        "executable",
        "public_bind",
        "private_bind",
        "data_dir",
        "start_time",
        "proof_key",
    ] {
        let mut altered = original.clone();
        match field {
            "executable" => {
                altered.executable = original.executable.parent().unwrap().join("other-core")
            }
            "public_bind" => altered
                .public_bind
                .set_port(original.public_bind.port() + 1),
            "private_bind" => altered.private_bind.set_port(0),
            "data_dir" => altered.data_dir = config.data_dir.join("other-data"),
            "start_time" => altered.start_time += 1,
            "proof_key" => altered.proof_key = "f".repeat(64),
            _ => unreachable!(),
        }
        let mut stream = TcpStream::connect(original.private_bind).await.unwrap();
        assert!(
            verify_peer_identity(&mut stream, &altered.proof_key, Some(&altered))
                .await
                .is_err(),
            "real protected host authenticated mixed {field}"
        );
        // Corrupted bytes cannot authorize either replacement or shutdown.
        let mut value: serde_json::Value = serde_json::from_slice(&original_bytes).unwrap();
        value["identity"] = serde_json::to_value(&altered).unwrap();
        let bytes = serde_json::to_vec(&value).unwrap();
        std::fs::write(record_path(&config.data_dir), &bytes).unwrap();
        assert!(
            ensure_worker(&config).await.is_err(),
            "accepted corrupted {field}"
        );
        assert!(
            stop_worker(&config).await.is_err(),
            "stopped with corrupted {field}"
        );
        assert_eq!(std::fs::read(record_path(&config.data_dir)).unwrap(), bytes);
        assert!(worker_is_alive(&original));
        // Even a correctly encoded local receipt cannot make the real host
        // authenticate a different executable or key.
        if matches!(field, "executable" | "proof_key") {
            persist_record(&altered).unwrap();
            assert!(ensure_worker(&config).await.is_err());
            assert!(stop_worker(&config).await.is_err());
            assert!(worker_is_alive(&original));
        }
    }
    std::fs::write(record_path(&config.data_dir), &original_bytes).unwrap();
    stop_worker(&config).await.unwrap();
}
