//! A kernel that the group signal tests script: a process table that a test
//! changes at an exact call, and a record of every call made.
use super::super::{GroupKernel, ProcessStat};
use std::cell::{Cell, RefCell};

pub(super) const GROUP: u32 = 100;
/// The task the leader handle pins.
pub(super) const LEADER: u64 = 1;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Call {
    GroupSignal(i32),
    Signal(u64, i32),
    Pin(u32),
    List,
    Stat(u32),
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Life {
    Running,
    Zombie,
    Reaped,
}

/// One process object. `id` stands for the pidfd that pins it; `pid` is only
/// the number, which another task can hold later.
pub(super) struct Task {
    pub(super) id: u64,
    pub(super) pid: u32,
    pub(super) group: u32,
    pub(super) start_time: u64,
    pub(super) life: Life,
    /// The errno every signal through this task's own pidfd answers with
    /// while the task is not reaped; `None` delivers. The scripted group signal
    /// does not read it.
    pub(super) error: Option<i32>,
    pub(super) received: Vec<i32>,
}

pub(super) fn task(id: u64, pid: u32, group: u32) -> Task {
    Task {
        id,
        pid,
        group,
        start_time: id,
        life: Life::Running,
        error: None,
        received: Vec::new(),
    }
}

type Hook = Box<dyn FnMut(Call, &mut Vec<Task>)>;

#[derive(Default)]
pub(super) struct ScriptedKernel {
    pub(super) tasks: RefCell<Vec<Task>>,
    /// The errno the group flag answers with; `None` delivers to the group.
    pub(super) group_flag: Cell<Option<i32>>,
    /// The errno every pin answers with; `None` pins the holder of the PID.
    pub(super) pin_error: Cell<Option<i32>>,
    calls: RefCell<Vec<Call>>,
    /// Runs before each call takes effect, to change the process table under
    /// the walk at an exact step.
    hook: RefCell<Option<Hook>>,
}

impl ScriptedKernel {
    /// A kernel before 6.9 with the leader, one child and one stranger.
    pub(super) fn old() -> Self {
        let kernel = Self::default();
        *kernel.tasks.borrow_mut() = vec![
            task(LEADER, GROUP, GROUP),
            task(2, 101, GROUP),
            task(3, 200, 200),
        ];
        kernel.group_flag.set(Some(libc::EINVAL));
        kernel
    }

    pub(super) fn on(&self, hook: impl FnMut(Call, &mut Vec<Task>) + 'static) {
        *self.hook.borrow_mut() = Some(Box::new(hook));
    }

    fn enter(&self, call: Call) {
        self.calls.borrow_mut().push(call);
        let hook = self.hook.borrow_mut().take();
        if let Some(mut hook) = hook {
            hook(call, &mut self.tasks.borrow_mut());
            *self.hook.borrow_mut() = Some(hook);
        }
    }

    pub(super) fn received(&self, id: u64) -> Vec<i32> {
        let tasks = self.tasks.borrow();
        tasks
            .iter()
            .find(|task| task.id == id)
            .map(|task| task.received.clone())
            .unwrap()
    }

    pub(super) fn count(&self, wanted: impl Fn(&Call) -> bool) -> usize {
        self.calls
            .borrow()
            .iter()
            .filter(|call| wanted(call))
            .count()
    }

    pub(super) fn position(&self, wanted: Call) -> usize {
        let calls = self.calls.borrow();
        calls.iter().position(|call| *call == wanted).unwrap()
    }

    /// The task that holds `pid` now, running or zombie.
    fn holder(&self, pid: u32) -> Option<(u64, ProcessStat)> {
        let tasks = self.tasks.borrow();
        tasks
            .iter()
            .find(|task| task.pid == pid && task.life != Life::Reaped)
            .map(|task| {
                let stat = ProcessStat {
                    live: task.life == Life::Running,
                    group: task.group,
                    start_time: task.start_time,
                };
                (task.id, stat)
            })
    }
}

fn errno(code: i32) -> std::io::Error {
    std::io::Error::from_raw_os_error(code)
}

impl GroupKernel for ScriptedKernel {
    type Process = u64;

    fn signal_group(&self, leader: &u64, signal: i32) -> std::io::Result<()> {
        self.enter(Call::GroupSignal(signal));
        if let Some(code) = self.group_flag.get() {
            return Err(errno(code));
        }
        let mut tasks = self.tasks.borrow_mut();
        let group = tasks.iter().find(|task| task.id == *leader).unwrap().group;
        for task in tasks.iter_mut().filter(|task| task.group == group) {
            task.received.push(signal);
        }
        Ok(())
    }

    fn signal_process(&self, process: &u64, signal: i32) -> std::io::Result<()> {
        self.enter(Call::Signal(*process, signal));
        let mut tasks = self.tasks.borrow_mut();
        let task = tasks.iter_mut().find(|task| task.id == *process).unwrap();
        if task.life == Life::Reaped {
            return Err(errno(libc::ESRCH));
        }
        if let Some(code) = task.error {
            return Err(errno(code));
        }
        if signal != 0 {
            task.received.push(signal);
        }
        // A killed task is reaped at once: the hardest case for the walk, since
        // nothing proves the group number once the leader is reaped.
        if signal == libc::SIGKILL {
            task.life = Life::Reaped;
        }
        Ok(())
    }

    fn pin(&self, pid: u32) -> std::io::Result<u64> {
        self.enter(Call::Pin(pid));
        if let Some(code) = self.pin_error.get() {
            return Err(errno(code));
        }
        self.holder(pid)
            .map(|(id, _)| id)
            .ok_or_else(|| errno(libc::ESRCH))
    }

    fn process_ids(&self) -> std::io::Result<Vec<u32>> {
        self.enter(Call::List);
        let tasks = self.tasks.borrow();
        Ok(tasks
            .iter()
            .filter(|task| task.life != Life::Reaped)
            .map(|task| task.pid)
            .collect())
    }

    fn stat(&self, pid: u32) -> Option<ProcessStat> {
        self.enter(Call::Stat(pid));
        self.holder(pid).map(|(_, stat)| stat)
    }
}
