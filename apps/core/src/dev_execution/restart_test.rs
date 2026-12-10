use super::tests::*;
use super::*;

#[tokio::test]
async fn restart_waits_for_bounded_idle_then_facade_reattaches_to_new_host() {
    let (_temporary, config, record) = protected_fixture("execution_host_fixture").await;
    let target = std::sync::Arc::new(ForwardTarget {
        config: config.clone(),
        current: tokio::sync::Mutex::new(record.clone()),
        respawn: std::sync::Mutex::new(RespawnBackoff::default()),
    });
    // The fixture never goes idle, so the restart proceeds at the bound.
    let started = tokio::time::Instant::now();
    restart_worker(&config, Duration::from_secs(3))
        .await
        .unwrap();
    assert!(started.elapsed() >= Duration::from_secs(3));
    assert!(!worker_is_alive(&record));
    let replacement = read_record(&config.data_dir).unwrap().unwrap();
    assert_ne!(replacement, record);
    assert!(worker_is_alive(&replacement));
    // The facade adopts the replacement only once it passes authentication.
    wait_until_ready(&replacement).await;
    assert_eq!(target.live_worker().await.unwrap(), replacement);
    assert_eq!(
        query_activity(&replacement).await.unwrap(),
        FIXTURE_RUNNING_TURNS
    );
    stop_worker(&config).await.unwrap();
    assert!(!worker_is_alive(&replacement));
}
