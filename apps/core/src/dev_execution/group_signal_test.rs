//! The group signal decision and the member walk, on a scripted kernel. The
//! real kernel runs the same code in `process_group_test.rs`.
use super::*;

mod kernel;
use kernel::*;

const UNAVAILABLE: &str = "identity-bound execution group shutdown unavailable; ownership retained";
const LEADER_EXITED: &str = "execution leader exited but its process group remains";
const SIGNAL_FAILED: &str = "execution process signal failed; ownership retained";
const MEMBER_HANDLE_FAILED: &str = "open execution group member handle; ownership retained";

fn send(kernel: &ScriptedKernel, support: &GroupSignalSupport, signal: i32) -> Result<bool> {
    signal_group(kernel, support, &LEADER, GROUP, signal)
}

/// Sends with nothing known about the kernel yet. An `old()` kernel answers
/// `EINVAL` to the flag once and the members are walked.
fn walk(kernel: &ScriptedKernel, signal: i32) -> Result<bool> {
    let support = GroupSignalSupport::unknown();
    send(kernel, &support, signal)
}

fn proof(kernel: &ScriptedKernel, member: (u32, u64)) -> &'static str {
    match prove_member(kernel, &LEADER, GROUP, member).unwrap() {
        MemberProof::Member(_) => "member",
        MemberProof::NotMember => "not a member",
        MemberProof::LeaderGone => "leader gone",
    }
}

#[test]
fn a_kernel_without_the_group_flag_is_asked_once_and_members_are_signalled_one_by_one() {
    let kernel = ScriptedKernel::old();
    let support = GroupSignalSupport::unknown();
    assert!(send(&kernel, &support, libc::SIGTERM).unwrap());
    assert_eq!(support.known(), Some(false));
    assert!(send(&kernel, &support, 0).unwrap());
    assert!(send(&kernel, &support, libc::SIGKILL).unwrap());
    assert_eq!(kernel.count(|call| matches!(call, Call::GroupSignal(_))), 1);
    assert_eq!(kernel.received(2), [libc::SIGTERM, libc::SIGKILL]);
    assert_eq!(kernel.received(LEADER), [libc::SIGTERM, libc::SIGKILL]);
    assert!(
        kernel.received(3).is_empty(),
        "a process outside the group was signalled"
    );
    // The leader is signalled after the member that its presence proves.
    assert!(
        kernel.position(Call::Signal(2, libc::SIGTERM))
            < kernel.position(Call::Signal(LEADER, libc::SIGTERM))
    );
    // Every member is reaped now: no such group is left.
    assert!(!send(&kernel, &support, libc::SIGKILL).unwrap());
    assert!(!send(&kernel, &support, 0).unwrap());
}

#[test]
fn a_kernel_with_the_group_flag_never_walks_members() {
    let kernel = ScriptedKernel::old();
    kernel.group_flag.set(None);
    let support = GroupSignalSupport::unknown();
    assert!(send(&kernel, &support, libc::SIGTERM).unwrap());
    assert_eq!(support.known(), Some(true));
    assert_eq!(kernel.received(2), [0, libc::SIGTERM]);
    assert!(kernel.received(3).is_empty());
    // Once the flag is proven, `EINVAL` is an error of that call and not a
    // reason to walk the members.
    kernel.group_flag.set(Some(libc::EINVAL));
    let error = send(&kernel, &support, libc::SIGKILL).unwrap_err();
    assert!(format!("{error:#}").contains(UNAVAILABLE), "{error:#}");
    assert_eq!(support.known(), Some(true));
    assert_eq!(
        kernel.count(|call| !matches!(call, Call::GroupSignal(_))),
        0
    );
}

#[test]
fn a_group_that_is_gone_reports_false_on_both_paths() {
    let kernel = ScriptedKernel::old();
    kernel.group_flag.set(Some(libc::ESRCH));
    let support = GroupSignalSupport::unknown();
    assert!(!send(&kernel, &support, libc::SIGKILL).unwrap());
    assert_eq!(support.known(), Some(true));

    let kernel = ScriptedKernel::old();
    kernel.tasks.borrow_mut().truncate(1);
    kernel.tasks.borrow_mut()[0].life = Life::Reaped;
    assert!(!walk(&kernel, libc::SIGKILL).unwrap());
    assert!(!walk(&kernel, 0).unwrap());
}

#[test]
fn other_errors_of_the_group_flag_stay_errors_and_decide_nothing() {
    let kernel = ScriptedKernel::old();
    kernel.group_flag.set(Some(libc::EPERM));
    let support = GroupSignalSupport::unknown();
    for signal in [0, libc::SIGKILL] {
        let error = send(&kernel, &support, signal).unwrap_err();
        assert!(format!("{error:#}").contains(UNAVAILABLE), "{error:#}");
    }
    assert_eq!(support.known(), None);
    assert_eq!(
        kernel.count(|call| !matches!(call, Call::GroupSignal(_))),
        0
    );
    assert!(kernel.received(LEADER).is_empty() && kernel.received(2).is_empty());
}

#[test]
fn a_listed_pid_with_another_start_time_or_group_is_refused() {
    let kernel = ScriptedKernel::old();
    assert_eq!(proof(&kernel, (101, 2)), "member");
    // The PID was reused after the listing: its holder has another start time.
    assert_eq!(proof(&kernel, (101, 7)), "not a member");
    assert_eq!(proof(&kernel, (555, 2)), "not a member");
    kernel.tasks.borrow_mut()[1].group = 200;
    assert_eq!(proof(&kernel, (101, 2)), "not a member");
    kernel.tasks.borrow_mut()[1].group = GROUP;
    kernel.tasks.borrow_mut()[1].life = Life::Zombie;
    assert_eq!(proof(&kernel, (101, 2)), "not a member");
    kernel.tasks.borrow_mut()[1].life = Life::Running;
    kernel.tasks.borrow_mut()[0].life = Life::Reaped;
    assert_eq!(proof(&kernel, (101, 2)), "leader gone");
}

#[test]
fn a_member_that_leaves_the_group_after_the_listing_is_not_signalled() {
    let kernel = ScriptedKernel::old();
    // Between the listing and the pin the child moves to a group of its own.
    kernel.on(|call, tasks| {
        if call == Call::Pin(101) {
            tasks[1].group = 101;
        }
    });
    assert!(walk(&kernel, libc::SIGTERM).unwrap());
    assert!(
        kernel.received(2).is_empty(),
        "a process of another group was signalled"
    );
    assert_eq!(kernel.received(LEADER), [libc::SIGTERM]);
}

#[test]
fn a_pid_that_changes_hands_between_the_pin_and_the_read_is_refused() {
    let kernel = ScriptedKernel::old();
    // After the pin the child is reaped and a stranger takes PID 101 with the
    // same group number and start time: every reading matches the listing.
    kernel.on(|call, tasks| {
        if call == Call::Stat(101) && tasks[1].life == Life::Running {
            tasks[1].life = Life::Reaped;
            let mut stranger = task(9, 101, GROUP);
            stranger.start_time = 2;
            tasks.push(stranger);
        }
    });
    assert_eq!(proof(&kernel, (101, 2)), "not a member");
    // The pinned child answered for itself with "gone", which ended the proof:
    // the stranger was never asked and the leader was not needed.
    assert_eq!(kernel.count(|call| *call == Call::Signal(2, 0)), 1);
    assert_eq!(kernel.count(|call| matches!(call, Call::Signal(9, _))), 0);
    assert_eq!(kernel.count(|call| *call == Call::Signal(LEADER, 0)), 0);
}

#[test]
fn the_walk_never_signals_a_stranger_that_took_a_listed_pid() {
    let kernel = ScriptedKernel::old();
    // Between the listing and the pin the child exits and a process of another
    // group receives its PID.
    kernel.on(|call, tasks| {
        if call == Call::Pin(101) && tasks[1].life == Life::Running {
            tasks[1].life = Life::Reaped;
            tasks.push(task(9, 101, 300));
        }
    });
    assert!(walk(&kernel, libc::SIGKILL).unwrap());
    assert!(kernel.received(9).is_empty(), "a reused PID was signalled");
    assert_eq!(kernel.received(LEADER), [libc::SIGKILL]);
}

#[test]
fn a_group_number_without_its_pinned_leader_is_never_signalled() {
    // The recorded leader was reaped and its number now names another leader
    // with a group of its own: the PID reuse that the pidfd guards against.
    let kernel = ScriptedKernel::old();
    kernel.tasks.borrow_mut()[0].life = Life::Reaped;
    kernel.tasks.borrow_mut().push(task(8, GROUP, GROUP));
    for signal in [libc::SIGTERM, libc::SIGKILL] {
        let error = walk(&kernel, signal).unwrap_err();
        assert!(error.to_string().contains(LEADER_EXITED), "{error:#}");
    }
    assert!(kernel.received(8).is_empty() && kernel.received(2).is_empty());
    assert_eq!(kernel.count(|call| matches!(call, Call::Pin(_))), 0);
    // Signal zero only reads. It reports a group, which keeps ownership.
    assert!(walk(&kernel, 0).unwrap());
}

#[test]
fn a_leader_that_vanishes_during_a_proof_leaves_the_member_unsignalled() {
    let kernel = ScriptedKernel::old();
    // The leader is reaped right after the member answered for itself.
    kernel.on(|call, tasks| {
        if call == Call::Signal(2, 0) {
            tasks[0].life = Life::Reaped;
        }
    });
    let error = walk(&kernel, libc::SIGKILL).unwrap_err();
    assert!(error.to_string().contains(LEADER_EXITED), "{error:#}");
    assert!(kernel.received(2).is_empty());
}

#[test]
fn a_member_forked_during_the_walk_is_signalled_before_the_leader() {
    let kernel = ScriptedKernel::old();
    kernel.on(|call, tasks| {
        if call == Call::Signal(2, libc::SIGKILL) && tasks.len() == 3 {
            tasks.push(task(4, 102, GROUP));
        }
    });
    assert!(walk(&kernel, libc::SIGKILL).unwrap());
    assert_eq!(kernel.received(4), [libc::SIGKILL]);
    assert!(
        kernel.position(Call::Signal(4, libc::SIGKILL))
            < kernel.position(Call::Signal(LEADER, libc::SIGKILL))
    );
}

#[test]
fn a_member_forked_as_the_leader_is_signalled_is_refused_not_missed() {
    // The leader is signalled last, so it can still fork between the last
    // listing and its own signal. The next pass finds the child with the
    // leader gone: the signal fails closed and never reports the group gone.
    let kernel = ScriptedKernel::old();
    kernel.on(|call, tasks| {
        if call == Call::Signal(LEADER, libc::SIGKILL) && tasks.len() == 3 {
            tasks.push(task(4, 102, GROUP));
        }
    });
    let error = walk(&kernel, libc::SIGKILL).unwrap_err();
    assert!(error.to_string().contains(LEADER_EXITED), "{error:#}");
    assert!(kernel.received(4).is_empty());
    assert_eq!(kernel.received(LEADER), [libc::SIGKILL]);
}

#[test]
fn a_group_that_keeps_forking_fails_closed() {
    let kernel = ScriptedKernel::old();
    kernel.on(|call, tasks| {
        if matches!(call, Call::Signal(id, libc::SIGKILL) if id != LEADER) {
            let next = tasks.len() as u64 + 10;
            tasks.push(task(next, 1000 + next as u32, GROUP));
        }
    });
    let error = walk(&kernel, libc::SIGKILL).unwrap_err();
    assert!(
        error.to_string().contains("kept gaining members"),
        "{error:#}"
    );
    assert!(kernel.received(LEADER).is_empty());
}

#[test]
fn a_refusal_counts_only_when_nothing_was_delivered() {
    let kernel = ScriptedKernel::old();
    kernel.tasks.borrow_mut()[1].error = Some(libc::EPERM);
    assert!(walk(&kernel, libc::SIGTERM).unwrap());
    assert_eq!(kernel.received(LEADER), [libc::SIGTERM]);
    assert!(kernel.received(2).is_empty());
    kernel.tasks.borrow_mut()[0].error = Some(libc::EPERM);
    let error = walk(&kernel, libc::SIGTERM).unwrap_err();
    assert!(format!("{error:#}").contains(SIGNAL_FAILED), "{error:#}");
}

#[test]
fn an_unexpected_error_about_a_member_stays_an_error_and_ends_the_walk() {
    // A second child is listed after the one that fails.
    let two_children = || {
        let kernel = ScriptedKernel::old();
        kernel.tasks.borrow_mut().push(task(4, 102, GROUP));
        kernel
    };
    // The member cannot be pinned, for a reason other than "no such process".
    let pin = two_children();
    pin.pin_error.set(Some(libc::EMFILE));
    // The pinned member cannot be asked whether it still exists.
    let answer = two_children();
    answer.tasks.borrow_mut()[1].error = Some(libc::EIO);
    // The proof passes and the signal itself fails.
    let delivery = two_children();
    delivery.on(|call, tasks| {
        if call == Call::Signal(2, libc::SIGKILL) {
            tasks[1].error = Some(libc::EIO);
        }
    });
    // Each case with its message and how often the member's signal was tried.
    let cases = [
        (pin, MEMBER_HANDLE_FAILED, 0),
        (answer, SIGNAL_FAILED, 0),
        (delivery, SIGNAL_FAILED, 1),
    ];
    for (kernel, message, attempts) in cases {
        let error = walk(&kernel, libc::SIGKILL).unwrap_err();
        assert!(format!("{error:#}").contains(message), "{error:#}");
        let tried = kernel.count(|call| *call == Call::Signal(2, libc::SIGKILL));
        assert_eq!(tried, attempts);
        // The walk ends at the failure: the next member is not even asked and
        // the leader is not signalled, so the group stays provable.
        assert!(kernel.received(2).is_empty() && kernel.received(LEADER).is_empty());
        assert_eq!(kernel.count(|call| matches!(call, Call::Signal(4, _))), 0);
        let leader_signals = kernel.count(|call| *call == Call::Signal(LEADER, libc::SIGKILL));
        assert_eq!(leader_signals, 0);
    }
}

#[test]
fn an_unexpected_error_about_the_leader_stays_an_error() {
    // The leader cannot be asked whether it still exists. Nothing proves the
    // group then: the answer is an error for every signal, zero included, and
    // the process table is not even listed.
    let kernel = ScriptedKernel::old();
    kernel.tasks.borrow_mut()[0].error = Some(libc::EIO);
    for signal in [0, libc::SIGTERM, libc::SIGKILL] {
        let error = walk(&kernel, signal).unwrap_err();
        assert!(format!("{error:#}").contains(SIGNAL_FAILED), "{error:#}");
    }
    assert_eq!(kernel.count(|call| *call == Call::List), 0);
    assert_eq!(kernel.count(|call| matches!(call, Call::Pin(_))), 0);
    assert!(kernel.received(2).is_empty());

    // The member is signalled and then the leader's own signal fails, that
    // one call only: an error, never "delivered" and never "gone".
    let kernel = ScriptedKernel::old();
    kernel.on(|call, tasks| {
        let fails = call == Call::Signal(LEADER, libc::SIGTERM);
        tasks[0].error = fails.then_some(libc::EIO);
    });
    let error = walk(&kernel, libc::SIGTERM).unwrap_err();
    assert!(format!("{error:#}").contains(SIGNAL_FAILED), "{error:#}");
    assert_eq!(kernel.received(2), [libc::SIGTERM]);
    let tried = kernel.count(|call| *call == Call::Signal(LEADER, libc::SIGTERM));
    assert_eq!(tried, 1);
}

#[test]
fn zombies_are_never_pinned_or_signalled() {
    let kernel = ScriptedKernel::old();
    kernel.tasks.borrow_mut()[1].life = Life::Zombie;
    assert!(walk(&kernel, libc::SIGTERM).unwrap());
    assert!(kernel.received(2).is_empty());
    assert_eq!(kernel.count(|call| matches!(call, Call::Pin(_))), 0);
    // A zombie leader without a live member is still a group; nothing in it
    // can take a signal.
    kernel.tasks.borrow_mut()[0].life = Life::Zombie;
    assert!(walk(&kernel, libc::SIGKILL).unwrap());
    assert!(walk(&kernel, 0).unwrap());
    assert_eq!(kernel.received(LEADER), [libc::SIGTERM]);
}
