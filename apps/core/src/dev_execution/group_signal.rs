//! One signal for the execution host's whole process group, on every Linux kernel.
//!
//! Linux 6.9 added `PIDFD_SIGNAL_PROCESS_GROUP`: the kernel signals the group of
//! the process a pidfd pins. Older kernels answer `EINVAL` to the flag. There
//! the group is signalled member by member, each member through its own pidfd,
//! and no numeric `kill` is sent at all.
//!
//! # Why not check the leader and then `kill(-pgid)`
//!
//! Nothing holds the number between the check and the kill. The host is
//! detached when it starts (`spawn.rs` drops the child without waiting), so the
//! launcher's runtime, or init once the launcher is gone, reaps it at any
//! moment. The process that sends the signal is usually another one (a stop
//! command, a reattaching facade) and cannot keep the leader unreaped. A pidfd
//! pins the kernel's process object, not its number: when the leader and every
//! member are reaped the number is free, and once the PID counter wraps a new
//! process can receive it and lead a group of its own. A numeric kill would
//! reach that foreign group. The window needs a full wrap, but it is open.
//!
//! # What is proven before a member is signalled
//!
//! A number names one kernel process object for as long as any task is
//! attached to it, as a process or as a group. So for each listed member:
//!
//! 1. `pidfd_open` pins whichever process holds the PID now.
//! 2. `/proc/<pid>/stat` is read again: live, in this group, and the start time
//!    of the listing.
//! 3. Signal zero through the member pidfd finds the process: the pinned
//!    process still exists, so it held the PID from step 1 to here and step 2
//!    read its entry.
//! 4. Signal zero through the leader pidfd finds the leader: running or an
//!    unreaped zombie, it still holds the number, so at step 2 that number was
//!    the leader's group and not a reused one.
//!
//! "Finds" means success or `EPERM`, a refusal about a process that is there.
//! `ESRCH` means gone. Any other answer is an error and ends the walk.
//!
//! The signal then goes through the member pidfd, to that exact process. The
//! leader is signalled last, through the handle that authenticated it, because
//! only its presence proves the others. Passes repeat until a listing shows no
//! member that has not been signalled, so a process forked during the walk is
//! reached too.
//!
//! With the leader gone and members left, the members still hold the number,
//! but the sender holds nothing that proves it: a listing cannot tell them from
//! a later group that received the same number. The signal is refused and
//! ownership is retained, as before.
//!
//! The listing and step 2 read `/proc`, and `pidfd_open` takes a number of this
//! process's PID namespace. Both must name the same namespace; nothing checks
//! it, and `process_generation` already relies on it for every record.
//!
//! What a walk cannot match is the kernel's single pass under its own lock. A
//! proven member that leaves the group between its proof and its signal is
//! still signalled: it is the same process, in this group an instant earlier,
//! never a reused PID. The leader is signalled last, so it can still fork
//! between the last listing and its own signal. That child is found on the
//! next pass and, if the leader is gone by then, refused: the signal fails
//! closed and never reports the group gone.
use super::*;
use std::sync::atomic::{AtomicU8, Ordering};

pub(super) const PROCESS_SIGNAL_FAILED: &str =
    "execution process signal failed; ownership retained";
const GROUP_SIGNAL_UNAVAILABLE: &str =
    "identity-bound execution group shutdown unavailable; ownership retained";
pub(super) const LEADER_GONE: &str = "execution leader exited but its process group remains; refusing unverified child shutdown; ownership retained";
const GROUP_UNSETTLED: &str =
    "execution group kept gaining members during an identity-bound signal; ownership retained";
const PIDFD_SIGNAL_PROCESS_GROUP: libc::c_uint = 1 << 2;
/// Listings of the group before a signal that keeps finding new members fails.
const MEMBER_PASSES: usize = 32;

/// The kernel calls a group signal is built from. Tests script them.
pub(super) trait GroupKernel {
    /// A pinned process: a pidfd.
    type Process;
    /// `pidfd_send_signal` to the group of the pinned leader (Linux 6.9).
    fn signal_group(&self, leader: &Self::Process, signal: i32) -> std::io::Result<()>;
    /// `pidfd_send_signal` to exactly the pinned process.
    fn signal_process(&self, process: &Self::Process, signal: i32) -> std::io::Result<()>;
    /// `pidfd_open`: pins whichever process holds `pid` at this instant.
    fn pin(&self, pid: u32) -> std::io::Result<Self::Process>;
    fn process_ids(&self) -> std::io::Result<Vec<u32>>;
    fn stat(&self, pid: u32) -> Option<ProcessStat>;
}

pub(super) struct LinuxKernel;

impl GroupKernel for LinuxKernel {
    type Process = File;
    fn signal_group(&self, leader: &File, signal: i32) -> std::io::Result<()> {
        pidfd_send_signal(leader, signal, PIDFD_SIGNAL_PROCESS_GROUP)
    }
    fn signal_process(&self, process: &File, signal: i32) -> std::io::Result<()> {
        pidfd_send_signal(process, signal, 0)
    }
    fn pin(&self, pid: u32) -> std::io::Result<File> {
        pidfd_open(pid)
    }
    fn process_ids(&self) -> std::io::Result<Vec<u32>> {
        process_ids()
    }
    fn stat(&self, pid: u32) -> Option<ProcessStat> {
        process_stat(pid)
    }
}

/// Whether the kernel signals a group through a pidfd: asked once, then kept.
pub(super) struct GroupSignalSupport(AtomicU8);

impl GroupSignalSupport {
    const UNKNOWN: u8 = 0;
    const NATIVE: u8 = 1;
    const MEMBERS: u8 = 2;

    pub(super) const fn unknown() -> Self {
        Self(AtomicU8::new(Self::UNKNOWN))
    }

    /// `Some(true)`: the kernel signals groups. `Some(false)`: members are
    /// signalled one by one. `None`: not asked yet.
    pub(super) fn known(&self) -> Option<bool> {
        match self.0.load(Ordering::Relaxed) {
            Self::NATIVE => Some(true),
            Self::MEMBERS => Some(false),
            _ => None,
        }
    }

    fn learn(&self, native: bool) {
        let state = if native { Self::NATIVE } else { Self::MEMBERS };
        self.0.store(state, Ordering::Relaxed);
    }
}

pub(super) static KERNEL_GROUP_SIGNAL: GroupSignalSupport = GroupSignalSupport::unknown();

/// Asks the kernel once whether it takes the group flag.
pub(super) fn native_group_signal<K: GroupKernel>(
    kernel: &K,
    support: &GroupSignalSupport,
    leader: &K::Process,
) -> Result<bool> {
    if let Some(native) = support.known() {
        return Ok(native);
    }
    // Signal zero is valid on every kernel, and a pidfd opened by number names
    // a process of this PID namespace, so `EINVAL` can only mean the flag.
    // Kernels before 6.9 reject any flag before they look at the pidfd, so the
    // answer does not depend on the leader. `ESRCH` is only reached past the
    // flag check and proves the flag too. Any other error decides nothing.
    let native = match kernel.signal_group(leader, 0) {
        Ok(()) => true,
        Err(error) => match error.raw_os_error() {
            Some(libc::ESRCH) => true,
            Some(libc::EINVAL) => false,
            _ => return Err(error).context(GROUP_SIGNAL_UNAVAILABLE),
        },
    };
    support.learn(native);
    Ok(native)
}

/// Signals every member of the group the pinned `leader` leads. `Ok(false)`:
/// no such group is left. A `signal` of zero only asks whether one is.
pub(super) fn signal_group<K: GroupKernel>(
    kernel: &K,
    support: &GroupSignalSupport,
    leader: &K::Process,
    group: u32,
    signal: i32,
) -> Result<bool> {
    if !native_group_signal(kernel, support, leader)? {
        return signal_members(kernel, leader, group, signal);
    }
    match kernel.signal_group(leader, signal) {
        Ok(()) => Ok(true),
        Err(error) if error.raw_os_error() == Some(libc::ESRCH) => Ok(false),
        Err(error) => Err(error).context(GROUP_SIGNAL_UNAVAILABLE),
    }
}

/// Whether the pinned process still exists, running or as an unreaped zombie.
fn exists<K: GroupKernel>(kernel: &K, process: &K::Process) -> Result<bool> {
    match kernel.signal_process(process, 0) {
        Ok(()) => Ok(true),
        Err(error) => match error.raw_os_error() {
            Some(libc::ESRCH) => Ok(false),
            // A refusal is about a process that is there.
            Some(libc::EPERM) => Ok(true),
            _ => Err(error).context(PROCESS_SIGNAL_FAILED),
        },
    }
}

/// Live processes whose group number is `group`, each as (PID, start time).
/// The number alone proves nothing: see [`prove_member`].
pub(super) fn live_members<K: GroupKernel>(kernel: &K, group: u32) -> Result<Vec<(u32, u64)>> {
    let ids = kernel
        .process_ids()
        .context("read the process table; ownership retained")?;
    Ok(ids
        .into_iter()
        .filter_map(|pid| {
            let stat = kernel.stat(pid)?;
            (stat.live && stat.group == group).then_some((pid, stat.start_time))
        })
        .collect())
}

pub(super) enum MemberProof<P> {
    /// The pinned process is a live member of the leader's group.
    Member(P),
    /// The listed process exited, left the group, or its PID changed hands.
    NotMember,
    /// The leader vanished during the proof, so nothing proves the group number.
    LeaderGone,
}

/// Steps 1 to 4 of the module comment for one listed `(PID, start time)`.
pub(super) fn prove_member<K: GroupKernel>(
    kernel: &K,
    leader: &K::Process,
    group: u32,
    (pid, start_time): (u32, u64),
) -> Result<MemberProof<K::Process>> {
    let process = match kernel.pin(pid) {
        Ok(process) => process,
        // Gone, or the number now names a thread: no process to signal.
        Err(error) if matches!(error.raw_os_error(), Some(libc::ESRCH | libc::EINVAL)) => {
            return Ok(MemberProof::NotMember);
        }
        Err(error) => {
            return Err(error).context("open execution group member handle; ownership retained");
        }
    };
    let unchanged = kernel
        .stat(pid)
        .is_some_and(|stat| stat.live && stat.group == group && stat.start_time == start_time);
    if !unchanged || !exists(kernel, &process)? {
        return Ok(MemberProof::NotMember);
    }
    if !exists(kernel, leader)? {
        return Ok(MemberProof::LeaderGone);
    }
    Ok(MemberProof::Member(process))
}

/// What a walk delivered, by the rule of the kernel's own group walk: one
/// delivery makes the signal a success, and a refusal counts only without one.
#[derive(Default)]
struct Delivery {
    delivered: bool,
    refused: Option<std::io::Error>,
}

impl Delivery {
    fn record(&mut self, result: std::io::Result<()>) -> Result<()> {
        match result {
            Ok(()) => self.delivered = true,
            Err(error) => match error.raw_os_error() {
                // It exited after its proof: nothing is left to signal.
                Some(libc::ESRCH) => {}
                Some(libc::EPERM) => self.refused = Some(error),
                _ => return Err(error).context(PROCESS_SIGNAL_FAILED),
            },
        }
        Ok(())
    }

    fn finish(self, group_seen: bool) -> Result<bool> {
        match self.refused {
            Some(error) if !self.delivered => Err(error).context(PROCESS_SIGNAL_FAILED),
            _ => Ok(self.delivered || group_seen),
        }
    }
}

/// The group signal for kernels without the flag. See the module comment.
fn signal_members<K: GroupKernel>(
    kernel: &K,
    leader: &K::Process,
    group: u32,
    signal: i32,
) -> Result<bool> {
    if signal == 0 {
        return Ok(exists(kernel, leader)? || !live_members(kernel, group)?.is_empty());
    }
    let mut signalled = Vec::new();
    let mut delivery = Delivery::default();
    let mut group_seen = false;
    for _ in 0..MEMBER_PASSES {
        // The leader is asked before the listing: a group that is listed after
        // the leader was seen gone may already be another group.
        let leader_exists = exists(kernel, leader)?;
        let mut pending = live_members(kernel, group)?;
        pending.retain(|member| !signalled.contains(member));
        if !leader_exists {
            if !pending.is_empty() {
                bail!(LEADER_GONE);
            }
            return delivery.finish(group_seen);
        }
        group_seen = true;
        // While the leader exists, the process whose PID is the group number is
        // the leader itself. It waits until no other member is left to signal.
        let others = pending
            .iter()
            .copied()
            .filter(|&(pid, _)| pid != group)
            .collect::<Vec<_>>();
        if others.is_empty() {
            let Some(&leader_member) = pending.first() else {
                return delivery.finish(group_seen);
            };
            signalled.push(leader_member);
            delivery.record(kernel.signal_process(leader, signal))?;
            continue;
        }
        for member in others {
            match prove_member(kernel, leader, group, member)? {
                MemberProof::Member(process) => {
                    signalled.push(member);
                    delivery.record(kernel.signal_process(&process, signal))?;
                }
                MemberProof::NotMember => {}
                MemberProof::LeaderGone => break,
            }
        }
    }
    bail!(GROUP_UNSETTLED)
}
