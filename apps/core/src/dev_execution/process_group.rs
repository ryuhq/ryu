//! Signals bound to the execution host's pinned process handle (Linux).
use super::*;

/// The authenticated execution host, pinned by a pidfd, and the process group
/// it leads. The group number means nothing without the pidfd beside it: it is
/// taken at open time, when the pinned process is proven to lead that group.
pub(super) struct WorkerGroupHandle {
    pub(super) leader: File,
    pub(super) group: u32,
}

/// The fields of `/proc/<pid>/stat` that identify a process and its group.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct ProcessStat {
    /// False for a dead entry and for a zombie with no thread left: nothing
    /// runs and nothing can take a signal. A zombie entry that still counts
    /// more than one thread is a process whose first thread exited while
    /// others run. It is live, and a signal through its pidfd reaches it.
    pub(super) live: bool,
    pub(super) group: u32,
    /// Start ticks since boot. With the PID this is the kernel generation of a
    /// process: a later process that reuses the PID has a later start time.
    pub(super) start_time: u64,
}

pub(super) fn parse_process_stat(stat: &str) -> Option<ProcessStat> {
    // The command name may hold spaces and parentheses, so the numbered fields
    // are read after its last closing parenthesis: the state, the parent, the
    // group, then the thread count 17 and the start time 19 fields after the
    // state.
    let fields = stat
        .rsplit_once(')')?
        .1
        .split_whitespace()
        .collect::<Vec<_>>();
    let threads: u32 = fields.get(17)?.parse().ok()?;
    Some(ProcessStat {
        live: match *fields.first()? {
            "X" => false,
            "Z" => threads > 1,
            _ => true,
        },
        group: fields.get(2)?.parse().ok()?,
        start_time: fields.get(19)?.parse().ok()?,
    })
}

pub(super) fn process_stat(pid: u32) -> Option<ProcessStat> {
    parse_process_stat(&std::fs::read_to_string(format!("/proc/{pid}/stat")).ok()?)
}

pub(super) fn process_ids() -> std::io::Result<Vec<u32>> {
    let mut ids = Vec::new();
    for entry in std::fs::read_dir("/proc")? {
        if let Some(pid) = entry?
            .file_name()
            .to_str()
            .and_then(|name| name.parse().ok())
        {
            ids.push(pid);
        }
    }
    Ok(ids)
}

/// `pidfd_open`: pins whichever process holds `pid` at this instant.
pub(super) fn pidfd_open(pid: u32) -> std::io::Result<File> {
    use std::os::fd::FromRawFd;
    let descriptor = unsafe { libc::syscall(libc::SYS_pidfd_open, pid, 0) };
    if descriptor < 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(unsafe { File::from_raw_fd(descriptor as i32) })
}

/// `pidfd_send_signal` without a siginfo. A signal of zero only checks.
pub(super) fn pidfd_send_signal(
    handle: &File,
    signal: i32,
    flags: libc::c_uint,
) -> std::io::Result<()> {
    use std::os::fd::AsRawFd;
    let result = unsafe {
        libc::syscall(
            libc::SYS_pidfd_send_signal,
            handle.as_raw_fd(),
            signal,
            std::ptr::null::<libc::siginfo_t>(),
            flags,
        )
    };
    if result == 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
}

pub(super) fn open_worker_handle(record: &WorkerRecord) -> Result<WorkerGroupHandle> {
    let leader =
        pidfd_open(record.pid).context("open execution process handle; ownership retained")?;
    if !worker_is_alive(record) || unsafe { libc::getpgid(record.pid as i32) } != record.pid as i32
    {
        bail!("execution process generation changed; refusing shutdown");
    }
    Ok(WorkerGroupHandle {
        leader,
        group: record.pid,
    })
}

pub(super) fn signal_process(handle: &File, signal: i32) -> Result<bool> {
    match pidfd_send_signal(handle, signal, 0) {
        Ok(()) => Ok(true),
        Err(error) if error.raw_os_error() == Some(libc::ESRCH) => Ok(false),
        Err(error) => Err(error).context(PROCESS_SIGNAL_FAILED),
    }
}

/// Whether this kernel signals a whole group through a pidfd (Linux 6.9 and
/// later). Asked once; the answer is kept for the life of the process.
pub(super) fn kernel_signals_groups(handle: &WorkerGroupHandle) -> Result<bool> {
    native_group_signal(&LinuxKernel, &KERNEL_GROUP_SIGNAL, &handle.leader)
}

/// Signals every member of the execution host's group, on every kernel. A
/// pidfd pins the authenticated process, so PID reuse cannot redirect an
/// escalation to another process group after the original worker exits.
/// `Ok(false)` means the group is gone. Both paths are in `group_signal.rs`.
pub(super) fn signal_worker_group(handle: &WorkerGroupHandle, signal: i32) -> Result<bool> {
    signal_group(
        &LinuxKernel,
        &KERNEL_GROUP_SIGNAL,
        &handle.leader,
        handle.group,
        signal,
    )
}

pub(super) fn worker_group_is_alive(handle: &WorkerGroupHandle) -> Result<bool> {
    // Signal zero first asks the pinned kernel group, not a potentially reused
    // numeric PGID. If only zombies remain, no execution survives to stop.
    // Where the kernel cannot ask the group and the leader is gone, only the
    // number is left to read. Nothing is signalled here, so a reused number
    // can only report a live group and keep ownership.
    if !signal_worker_group(handle, 0)? {
        return Ok(false);
    }
    process_group_has_live_members(handle.group)
}

pub(super) fn process_group_has_live_members(group: u32) -> Result<bool> {
    Ok(!live_members(&LinuxKernel, group)?.is_empty())
}
