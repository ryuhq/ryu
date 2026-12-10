use super::tests::*;
use super::*;

#[tokio::test]
async fn activity_is_reported_only_to_the_receipt_holder() {
    let (_temporary, config, record) = protected_fixture("execution_host_fixture").await;
    assert_eq!(
        query_activity(&record).await.unwrap(),
        FIXTURE_RUNNING_TURNS
    );
    let mut forged = record.clone();
    forged.proof_key = "f".repeat(64);
    assert!(query_activity(&forged).await.is_err());
    stop_worker(&config).await.unwrap();
}
