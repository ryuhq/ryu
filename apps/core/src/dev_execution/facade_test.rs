use super::tests::*;
use super::*;

#[test]
fn respawn_backoff_grows_only_while_replacements_die_quickly() {
    let start = tokio::time::Instant::now();
    let mut backoff = RespawnBackoff::default();
    assert!(backoff.allows(start));
    backoff.record_attempt(start);
    assert_eq!(backoff.failures, 0);
    assert!(!backoff.allows(start + Duration::from_secs(2)));
    assert!(backoff.allows(start + RESPAWN_BACKOFF));
    // The replacement died within a minute: the next wait doubles.
    let second = start + Duration::from_secs(10);
    backoff.record_attempt(second);
    assert_eq!(backoff.failures, 1);
    assert!(!backoff.allows(second + RESPAWN_BACKOFF));
    assert!(backoff.allows(second + RESPAWN_BACKOFF * 2));
    for step in 0..20 {
        backoff.record_attempt(second + Duration::from_secs(step));
    }
    assert!(backoff.allows(second + Duration::from_secs(19) + MAX_RESPAWN_BACKOFF));
    // A replacement that stayed up resets the count.
    let later = second + Duration::from_secs(19) + RESPAWN_HEALTHY_AFTER;
    backoff.record_attempt(later);
    assert_eq!(backoff.failures, 0);
}

#[tokio::test]
async fn facade_stays_down_after_an_explicit_stop() {
    let (_temporary, config, record) = protected_fixture("execution_host_fixture").await;
    stop_worker(&config).await.unwrap();
    let error = reattach_worker(&config, Respawn::AfterCrash)
        .await
        .unwrap_err();
    assert!(
        error.to_string().contains("stopped explicitly"),
        "{error:#}"
    );
    assert!(read_record(&config.data_dir).unwrap().is_none());
    assert!(!worker_is_alive(&record));
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn facade_respawns_a_crashed_host() {
    let (directory, config, record) = protected_fixture("execution_host_fixture").await;
    signal_worker_group(&directory.host, libc::SIGKILL).unwrap();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    while worker_group_is_alive(&directory.host).unwrap() {
        assert!(
            tokio::time::Instant::now() < deadline,
            "host survived SIGKILL"
        );
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    // While backing off, a crashed host is not replaced.
    assert!(reattach_worker(&config, Respawn::Never).await.is_err());
    assert_eq!(read_record(&config.data_dir).unwrap(), Some(record.clone()));
    let target = std::sync::Arc::new(ForwardTarget {
        config: config.clone(),
        current: tokio::sync::Mutex::new(record.clone()),
        respawn: std::sync::Mutex::new(RespawnBackoff::default()),
    });
    let replacement = target.live_worker().await.unwrap();
    assert_ne!(replacement, record);
    assert!(worker_is_alive(&replacement));
    assert_eq!(
        read_record(&config.data_dir).unwrap(),
        Some(replacement.clone())
    );
    wait_until_ready(&replacement).await;
    stop_worker(&config).await.unwrap();
    assert!(!worker_is_alive(&replacement));
}
