use super::tests::*;
use super::*;

#[tokio::test]
async fn reused_generation_cannot_open_shutdown_handle() {
    let (_temporary, config, original) = protected_fixture("execution_host_fixture").await;
    let mut reused = original.clone();
    reused.start_time += 1;
    assert!(open_worker_handle(&reused).is_err());
    assert!(worker_is_alive(&original));
    stop_worker(&config).await.unwrap();
}

// The group number travels with a pidfd only when the pinned process leads
// that group. A live member of the host's group is not its leader.
#[tokio::test]
async fn a_process_that_does_not_lead_its_group_cannot_open_a_shutdown_handle() {
    let (_temporary, config, record, child) = resistant_child_fixture().await;
    let mut member = record.clone();
    member.pid = child;
    member.start_time = process_generation(child).unwrap();
    assert!(worker_is_alive(&member));
    assert!(open_worker_handle(&member).is_err());
    stop_worker(&config).await.unwrap();
}

#[test]
fn process_stat_reads_the_fields_after_the_command_name() {
    // A command name may hold spaces and parentheses of its own.
    let line =
        "4242 (a b) c)) S 1 4200 4199 0 -1 4194560 100 0 0 0 1 2 0 0 20 0 3 0 987654 1000 10";
    let stat = ProcessStat {
        live: true,
        group: 4200,
        start_time: 987654,
    };
    assert_eq!(parse_process_stat(line), Some(stat));
    // The line has three threads. A zombie entry with more than one thread is
    // a process whose first thread exited while the others still run.
    let state = |state: &str, threads: u32| {
        let line = line
            .replace(") S ", &format!(") {state} "))
            .replace(" 20 0 3 0 ", &format!(" 20 0 {threads} 0 "));
        parse_process_stat(&line).unwrap().live
    };
    assert!(state("Z", 3));
    assert!(!state("Z", 1));
    assert!(!state("X", 1));
    assert!(state("S", 1));
    assert_eq!(parse_process_stat("4242 (cut short) S 1 4200"), None);
    assert_eq!(parse_process_stat("no command name"), None);

    let own = process_stat(std::process::id()).unwrap();
    assert!(own.live);
    assert_eq!(own.group, unsafe { libc::getpgrp() } as u32);
    assert_eq!(process_generation(std::process::id()), Some(own.start_time));
    assert!(process_ids().unwrap().contains(&std::process::id()));
}

async fn wait_until(what: &str, limit: Duration, mut done: impl FnMut() -> bool) {
    let deadline = tokio::time::Instant::now() + limit;
    while !done() {
        assert!(tokio::time::Instant::now() < deadline, "{what}");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

/// Reaps the killed host through its pidfd. This test process started it, so
/// only this process, or the runtime that spawned it, can.
async fn reap(host: &File) {
    use std::os::fd::AsRawFd;
    wait_until(
        "killed host was never reaped",
        Duration::from_secs(5),
        || {
            let mut info: libc::siginfo_t = unsafe { std::mem::zeroed() };
            let result = unsafe {
                libc::waitid(
                    libc::P_PIDFD,
                    host.as_raw_fd() as libc::id_t,
                    &mut info,
                    libc::WEXITED | libc::WNOHANG,
                )
            };
            // `ECHILD`: the runtime reaped it first. A zero PID: not exited yet.
            result != 0 || unsafe { info.si_pid() } != 0
        },
    )
    .await;
}

// A test that fails must not leave its host running (on build-1 a leaked host
// once kept the build lock). The fixture's drop is that guarantee, on every
// kernel, for the host it started.
#[tokio::test]
async fn dropped_fixture_ends_its_host() {
    let (directory, _config, record) = protected_fixture("execution_host_fixture").await;
    let host = open_worker_handle(&record).unwrap();
    assert!(worker_group_is_alive(&host).unwrap());
    drop(directory);
    wait_until(
        "dropped fixture left its host running",
        Duration::from_secs(5),
        || !worker_group_is_alive(&host).unwrap(),
    )
    .await;
    assert!(!worker_is_alive(&record));
}

// The same guarantee for a host that replaced the first one during the test:
// the drop finds it through the receipt.
#[tokio::test]
async fn dropped_fixture_ends_a_replacement_host() {
    let (directory, config, record) = protected_fixture("execution_host_fixture").await;
    assert!(signal_worker_group(&directory.host, libc::SIGKILL).unwrap());
    wait_until("host survived SIGKILL", Duration::from_secs(5), || {
        !worker_group_is_alive(&directory.host).unwrap()
    })
    .await;
    let replacement = ensure_worker(&config).await.unwrap();
    assert_ne!(replacement, record);
    let host = open_worker_handle(&replacement).unwrap();
    assert!(worker_group_is_alive(&host).unwrap());
    drop(directory);
    wait_until(
        "dropped fixture left its replacement running",
        Duration::from_secs(5),
        || !worker_group_is_alive(&host).unwrap(),
    )
    .await;
    assert!(!worker_is_alive(&replacement));
}

// On a kernel before 6.9 this is the member walk, on later kernels the group
// flag: one call must stop the host and a child that ignores SIGTERM.
#[tokio::test]
async fn one_group_signal_stops_the_host_and_its_resistant_child() {
    let (directory, config, record, child) = resistant_child_fixture().await;
    assert!(worker_group_is_alive(&directory.host).unwrap());
    assert!(signal_worker_group(&directory.host, libc::SIGKILL).unwrap());
    assert!(KERNEL_GROUP_SIGNAL.known().is_some());
    wait_until(
        "execution group survived SIGKILL",
        Duration::from_secs(5),
        || !worker_group_is_alive(&directory.host).unwrap(),
    )
    .await;
    assert!(process_generation(child).is_none());
    assert!(!worker_is_alive(&record));
    stop_worker(&config).await.unwrap();
    assert!(read_record(&config.data_dir).unwrap().is_none());
}

/// Ends the pinned process when the test ends, also by a failing assertion.
struct EndedOnDrop(File);

impl Drop for EndedOnDrop {
    fn drop(&mut self) {
        let _ = signal_process(&self.0, libc::SIGKILL);
    }
}

// Once the leader is reaped the sender holds nothing that proves its number. A
// kernel with the group flag still holds the group of the pinned leader;
// without the flag the group must be refused, since the number could by then
// name another group.
#[tokio::test]
async fn a_reaped_leader_leaves_its_group_unsignalled_without_the_kernel_group_signal() {
    let (directory, config, record, child) = resistant_child_fixture().await;
    let child_handle = pidfd_open(child).unwrap();
    assert_eq!(process_stat(child).map(|stat| stat.group), Some(record.pid));
    // The leader still exists after that read, so the group number was its
    // own and a pinned child that is still alive is the fixture's.
    assert!(signal_process(&directory.host.leader, 0).unwrap());
    // Without the kernel group flag the fixture's drop cannot reach this child
    // once its leader is reaped. The guard is armed only after that proof.
    let child_handle = EndedOnDrop(child_handle);
    signal_process(&directory.host.leader, libc::SIGKILL).unwrap();
    reap(&directory.host.leader).await;
    assert!(!signal_process(&directory.host.leader, 0).unwrap());
    assert!(process_generation(child).is_some());
    assert!(worker_group_is_alive(&directory.host).unwrap());
    let native = kernel_signals_groups(&directory.host).unwrap();
    if native {
        assert!(signal_worker_group(&directory.host, libc::SIGKILL).unwrap());
    } else {
        let error = signal_worker_group(&directory.host, libc::SIGKILL).unwrap_err();
        assert!(
            error
                .to_string()
                .contains("execution leader exited but its process group remains"),
            "{error:#}"
        );
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(
            process_generation(child).is_some(),
            "a member that could not be proven was signalled"
        );
        // The test kept the child's own handle from before the crash.
        signal_process(&child_handle.0, libc::SIGKILL).unwrap();
    }
    wait_until(
        "resistant child survived SIGKILL",
        Duration::from_secs(5),
        || process_generation(child).is_none(),
    )
    .await;
    assert!(!worker_group_is_alive(&directory.host).unwrap());
    if !native {
        assert!(!signal_worker_group(&directory.host, libc::SIGKILL).unwrap());
    }
    stop_worker(&config).await.unwrap();
    assert!(read_record(&config.data_dir).unwrap().is_none());
}
