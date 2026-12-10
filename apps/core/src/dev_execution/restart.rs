//! Replacing the execution host once its running turns are idle.
use super::*;

pub(super) fn restart_idle_wait() -> Duration {
    std::env::var(RESTART_IDLE_WAIT_ENV)
        .ok()
        .and_then(|seconds| seconds.trim().parse().ok())
        .map(Duration::from_secs)
        .unwrap_or(DEFAULT_RESTART_IDLE_WAIT)
}
pub(super) const IDLE_POLL: Duration = Duration::from_secs(2);
pub(super) const IDLE_REPORT_EVERY: Duration = Duration::from_secs(30);
/// Replace the host with one built from this executable, so Core code changes
/// apply without a full stack restart. Running turns finish first: the wait
/// polls the host until it reports no live turn twice in a row, or until
/// `idle_wait` runs out. The facade attaches to the new host on its next
/// connection, and clients reattach through `/api/chat/stream/resume`.
pub async fn restart_worker(config: &ExecutionConfig, idle_wait: Duration) -> Result<()> {
    let observed = read_record(&config.data_dir)?;
    if let Some(record) = observed.as_ref() {
        validate_record(record, config)?;
        if record.version == RECORD_VERSION && worker_is_alive(record) {
            wait_until_idle(record, idle_wait).await;
        }
    }
    // Another restart may have replaced the host while this one waited; that
    // replacement already runs the newest build, so restarting again would only
    // interrupt the turns that started on it.
    let current = read_record(&config.data_dir)?;
    if current != observed && current.as_ref().is_some_and(worker_is_alive) {
        eprintln!("[dev] execution host was already replaced; nothing to restart");
        return Ok(());
    }
    stop_worker(config).await?;
    let record = ensure_worker(config).await?;
    crate::log_rotation::write_diagnostic(format!(
        "[dev] execution host restarted as PID {} at {}",
        record.pid, record.private_bind
    ));
    eprintln!(
        "[dev] execution host restarted as PID {}; open chats reattach on their own",
        record.pid
    );
    Ok(())
}
pub(super) async fn wait_until_idle(record: &WorkerRecord, idle_wait: Duration) {
    if idle_wait.is_zero() {
        return;
    }
    let deadline = tokio::time::Instant::now() + idle_wait;
    let mut next_report = tokio::time::Instant::now();
    let mut idle_polls = 0;
    while tokio::time::Instant::now() < deadline {
        if !worker_is_alive(record) {
            return;
        }
        match query_activity(record).await {
            Ok(0) => {
                idle_polls += 1;
                if idle_polls >= 2 {
                    return;
                }
            }
            Ok(active) => {
                idle_polls = 0;
                if tokio::time::Instant::now() >= next_report {
                    eprintln!(
                        "[dev] waiting for {active} running turn(s) to finish before restarting Core"
                    );
                    next_report = tokio::time::Instant::now() + IDLE_REPORT_EVERY;
                }
            }
            // A host too old to answer cannot report its turns; the wait still
            // bounds the restart, so treat it as busy rather than idle.
            Err(error) => {
                idle_polls = 0;
                if tokio::time::Instant::now() >= next_report {
                    eprintln!("[dev] execution host activity unavailable ({error:#}); waiting");
                    next_report = tokio::time::Instant::now() + IDLE_REPORT_EVERY;
                }
            }
        }
        tokio::time::sleep(IDLE_POLL).await;
    }
    eprintln!(
        "[dev] restarting Core with turns still running; boot recovery resumes interrupted threads"
    );
}
