use super::tests::*;
use super::*;

#[tokio::test]
async fn stop_waits_for_receipt_publication_and_duplicate_stop_succeeds() {
    let (_temporary, config, record) = stopped_worker_fixture();
    // A launcher owns the lease before it publishes worker.json. Stop must
    // wait rather than treat this publication window as "no worker".
    let launching = lifecycle_lease(&config.data_dir, Duration::from_secs(1))
        .await
        .unwrap();
    let stop_config = config.clone();
    let first = tokio::spawn(async move { stop_worker(&stop_config).await });
    tokio::time::sleep(Duration::from_millis(60)).await;
    assert!(
        !first.is_finished(),
        "stop must wait for the launcher lease"
    );
    persist_record(&record).unwrap();
    drop(launching);
    let second = stop_worker(&config);
    let (first, second) = tokio::join!(first, second);
    first.unwrap().unwrap();
    second.unwrap();
    assert!(read_record(&config.data_dir).unwrap().is_none());
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn stop_escalates_resistant_child_after_leader_exits() {
    let (_temporary, config, record, child) = resistant_child_fixture().await;
    stop_worker(&config).await.unwrap();
    assert!(
        process_generation(child).is_none(),
        "TERM-resistant execution survived leader exit"
    );
    assert!(!worker_is_alive(&record));
    assert!(read_record(&config.data_dir).unwrap().is_none());
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn crashed_leader_with_live_tools_cannot_be_replaced_or_forgotten() {
    let (_temporary, config, record, child) = resistant_child_fixture().await;
    let handle = open_worker_handle(&record).unwrap();
    let child_handle = pidfd_open(child).unwrap();
    assert_eq!(unsafe { libc::getpgid(child as i32) }, record.pid as i32);
    signal_process(&handle.leader, libc::SIGKILL).unwrap();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(2);
    while worker_is_alive(&record) {
        assert!(tokio::time::Instant::now() < deadline);
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert!(process_generation(child).is_some());
    assert!(ensure_worker(&config).await.is_err());
    assert!(stop_worker(&config).await.is_err());
    assert_eq!(read_record(&config.data_dir).unwrap(), Some(record.clone()));
    // The test retained its original child handle before the crash.
    signal_process(&child_handle, libc::SIGKILL).unwrap();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(2);
    while process_generation(child).is_some() {
        assert!(tokio::time::Instant::now() < deadline);
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    stop_worker(&config).await.unwrap();
    assert!(read_record(&config.data_dir).unwrap().is_none());
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn protected_stop_rejects_peer_oracle_and_mixed_identity_then_replay() {
    let (_temporary, config, original, child) = resistant_child_fixture().await;
    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(3))
        .build()
        .unwrap();
    let nonce = "a".repeat(64);
    let base = format!("http://{}", original.private_bind);
    let peer = client
        .get(format!(
            "{base}/internal/dev-execution/peer-proof?nonce={nonce}"
        ))
        .send()
        .await
        .unwrap()
        .text()
        .await
        .unwrap();
    for _ in 0..2 {
        assert_eq!(
            client
                .post(format!(
                    "{base}/internal/dev-execution/stop?nonce={nonce}&proof={peer}"
                ))
                .send()
                .await
                .unwrap()
                .status(),
            reqwest::StatusCode::FORBIDDEN
        );
        assert!(worker_is_alive(&original));
        assert!(process_generation(child).is_some());
    }
    for field in [
        "pid",
        "executable",
        "private_bind",
        "public_bind",
        "data_dir",
        "start_time",
        "proof_key",
    ] {
        let mut wrong = original.clone();
        match field {
            "pid" => wrong.pid += 1,
            "executable" => wrong.executable = wrong.executable.with_extension("other"),
            "private_bind" => wrong.private_bind.set_port(0),
            "public_bind" => wrong.public_bind.set_port(0),
            "data_dir" => wrong.data_dir = wrong.data_dir.join("other"),
            "start_time" => wrong.start_time += 1,
            "proof_key" => wrong.proof_key = "0".repeat(64),
            _ => unreachable!(),
        }
        let proof = signed_identity(&wrong, "stop", &nonce);
        assert_eq!(
            client
                .post(format!(
                    "{base}/internal/dev-execution/stop?nonce={nonce}&proof={proof}"
                ))
                .send()
                .await
                .unwrap()
                .status(),
            reqwest::StatusCode::FORBIDDEN,
            "accepted mixed {field}"
        );
        assert!(worker_is_alive(&original));
    }
    let proof = signed_identity(&original, "stop", &nonce);
    assert!(
        client
            .post(format!(
                "{base}/internal/dev-execution/stop?nonce={nonce}&proof={proof}"
            ))
            .send()
            .await
            .is_err(),
        "synchronous group kill should close without an HTTP response"
    );
    let deadline = tokio::time::Instant::now() + Duration::from_secs(2);
    while worker_is_alive(&original) || process_generation(child).is_some() {
        assert!(tokio::time::Instant::now() < deadline);
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let replacement = ensure_worker(&config).await.unwrap();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    while authenticate_worker(&replacement).await.is_err() {
        assert!(tokio::time::Instant::now() < deadline);
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert_ne!(replacement.proof_key, original.proof_key);
    assert_eq!(
        client
            .post(format!(
                "http://{}/internal/dev-execution/stop?nonce={nonce}&proof={proof}",
                replacement.private_bind
            ))
            .send()
            .await
            .unwrap()
            .status(),
        reqwest::StatusCode::FORBIDDEN
    );
    assert!(worker_is_alive(&replacement));
    stop_worker(&config).await.unwrap();
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn older_kernel_pinned_members_shutdown_kills_resistant_child() {
    let (_temporary, config, record, child) = resistant_child_fixture().await;
    let handle = open_worker_handle(&record).unwrap();
    authenticate_worker(&record).await.unwrap();
    stop_worker_group_legacy(&handle.leader, &record)
        .await
        .unwrap();
    assert!(process_generation(child).is_none());
    assert!(!worker_is_alive(&record));
    remove_stopped_record(&record).unwrap();
    assert!(read_record(&config.data_dir).unwrap().is_none());
}
