//! Engine gate for scheduled agent runs.
//!
//! Jobs for agents on Ryu's engine (`ryu`, Jay Jr., Patrol) start the managed Pi
//! engine, or the `acp:pi` fallback through npx. A host with neither, such as
//! the Core server image (no Node, no npx), cannot start that engine, so every
//! firing used to fail with "ACP: No such file or directory". The tick loop asks
//! this gate first: such a job is skipped on that host, with one log line per
//! job per process, and runs again as soon as the engine is installed.

use std::collections::HashSet;
use std::sync::{LazyLock, Mutex};

use super::store::{JobTarget, ScheduledJob};

/// Jobs already reported as skipped, so a skip is logged once per process.
static REPORTED: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(|| Mutex::new(HashSet::new()));

/// The agent `job` runs on Ryu's engine, if it does.
fn ryu_engine_agent(job: &ScheduledJob) -> Option<&str> {
    match &job.target {
        JobTarget::Agent { agent_id, .. } if crate::agents::takes_ryu_engine_route(agent_id) => {
            Some(agent_id)
        }
        _ => None,
    }
}

/// Whether `job` can run on this host. `launchable` is consulted only for jobs
/// on Ryu's engine; every other job always passes.
pub(super) fn may_run(job: &ScheduledJob, launchable: impl FnOnce() -> bool) -> bool {
    may_run_with(job, launchable, &REPORTED)
}

fn may_run_with(
    job: &ScheduledJob,
    launchable: impl FnOnce() -> bool,
    reported: &Mutex<HashSet<String>>,
) -> bool {
    let Some(agent_id) = ryu_engine_agent(job) else {
        return true;
    };
    if launchable() {
        return true;
    }
    let first = reported
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .insert(job.id.clone());
    if first {
        tracing::info!(
            "scheduler: job '{}' for '{agent_id}' is skipped on this host: Ryu's engine (managed Pi with Node, or npx for pi-acp) is not installed here; it runs once the engine is",
            job.name
        );
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scheduler::store::Schedule;

    fn agent_job(id: &str, agent_id: &str) -> ScheduledJob {
        ScheduledJob {
            id: id.to_owned(),
            name: id.to_owned(),
            schedule: Schedule::Every {
                interval: "1h".to_owned(),
            },
            target: JobTarget::Agent {
                agent_id: agent_id.to_owned(),
                prompt: "p".to_owned(),
                model: None,
                conversation_id: None,
            },
            enabled: true,
            require_approval: false,
            owner_app: None,
            owner_user_id: None,
            org_id: None,
            created_at: String::new(),
            updated_at: String::new(),
            last_run_at: None,
            last_outcome: None,
            history: Vec::new(),
        }
    }

    #[test]
    fn engine_jobs_are_skipped_without_a_launchable_engine() {
        let reported = Mutex::new(HashSet::new());
        for agent in ["patrol", "ryu"] {
            let job = agent_job(&format!("{agent}-job"), agent);
            assert!(!may_run_with(&job, || false, &reported), "{agent}");
            assert!(may_run_with(&job, || true, &reported), "{agent}");
        }
        assert_eq!(reported.lock().unwrap().len(), 2);
    }

    #[test]
    fn a_skip_is_reported_once_per_job() {
        let reported = Mutex::new(HashSet::new());
        let job = agent_job("hourly", "patrol");
        assert!(!may_run_with(&job, || false, &reported));
        assert!(!may_run_with(&job, || false, &reported));
        assert_eq!(reported.lock().unwrap().len(), 1);
    }

    #[test]
    fn other_agents_never_ask_for_the_engine() {
        let reported = Mutex::new(HashSet::new());
        let job = agent_job("plain-job", "plain");
        assert!(may_run_with(
            &job,
            || panic!("only Ryu engine jobs check the engine"),
            &reported
        ));
        assert!(reported.lock().unwrap().is_empty());
    }
}
