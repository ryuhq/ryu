//! Per-routine rate limit for webhook started runs.
//!
//! Counted only for requests that passed the signature check and the delivery
//! id guard, so an unsigned caller cannot spend a routine's allowance. In
//! memory: a Core restart starts every routine with a full allowance.

use std::collections::{HashMap, VecDeque};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

/// How many webhook started runs one routine may begin per [`WINDOW`].
pub(crate) const MAX_RUNS_PER_WINDOW: usize = 10;

/// The sliding window [`MAX_RUNS_PER_WINDOW`] is counted over.
pub(crate) const WINDOW: Duration = Duration::from_secs(60);

/// Sliding window counter, one window per routine id.
#[derive(Default)]
pub(crate) struct RateLimiter {
    admitted: HashMap<String, VecDeque<Instant>>,
}

impl RateLimiter {
    /// Count one run of `id` at `now`. `false` when the routine already began
    /// [`MAX_RUNS_PER_WINDOW`] runs inside the last [`WINDOW`]; a refused
    /// request is not counted.
    pub(crate) fn admit(&mut self, id: &str, now: Instant) -> bool {
        // Drop routines whose window emptied, so the map holds only active ones.
        self.admitted.retain(|_, times| {
            while times
                .front()
                .is_some_and(|first| now.duration_since(*first) >= WINDOW)
            {
                times.pop_front();
            }
            !times.is_empty()
        });
        let times = self.admitted.entry(id.to_owned()).or_default();
        if times.len() >= MAX_RUNS_PER_WINDOW {
            return false;
        }
        times.push_back(now);
        true
    }
}

static LIMITER: LazyLock<Mutex<RateLimiter>> = LazyLock::new(Mutex::default);

/// Count one webhook started run of routine `id` now, or refuse it.
pub(crate) fn admit(id: &str) -> bool {
    LIMITER
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .admit(id, Instant::now())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_routine_is_refused_past_its_allowance_and_admitted_again_after_the_window() {
        let mut limiter = RateLimiter::default();
        let start = Instant::now();
        for run in 0..MAX_RUNS_PER_WINDOW {
            assert!(
                limiter.admit("a", start),
                "run {run} is inside the allowance"
            );
        }
        assert!(!limiter.admit("a", start));
        assert!(!limiter.admit("a", start + WINDOW - Duration::from_millis(1)));
        assert!(limiter.admit("a", start + WINDOW));
    }

    #[test]
    fn one_routine_does_not_spend_the_allowance_of_another() {
        let mut limiter = RateLimiter::default();
        let now = Instant::now();
        for _ in 0..MAX_RUNS_PER_WINDOW {
            assert!(limiter.admit("a", now));
        }
        assert!(!limiter.admit("a", now));
        assert!(limiter.admit("b", now));
    }

    #[test]
    fn a_refused_request_is_not_counted() {
        let mut limiter = RateLimiter::default();
        let start = Instant::now();
        for _ in 0..MAX_RUNS_PER_WINDOW {
            assert!(limiter.admit("a", start));
        }
        // Refusals just before the window ends must not extend it.
        for _ in 0..50 {
            assert!(!limiter.admit("a", start + WINDOW - Duration::from_millis(1)));
        }
        assert!(limiter.admit("a", start + WINDOW));
    }

    #[test]
    fn idle_routines_are_forgotten() {
        let mut limiter = RateLimiter::default();
        let start = Instant::now();
        assert!(limiter.admit("a", start));
        assert!(limiter.admit("b", start + WINDOW));
        assert!(!limiter.admitted.contains_key("a"));
    }
}
