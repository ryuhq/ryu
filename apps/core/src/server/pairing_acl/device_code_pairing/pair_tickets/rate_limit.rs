//! Limit on redeem attempts per source address.
//!
//! `POST /api/pair/redeem` is public, so anyone who can reach the node can
//! call it. A ticket is 32 random bytes and cannot be guessed, but the route
//! still must not be a free oracle or a cheap way to keep the node busy. Each
//! source gets [`REDEEM_ATTEMPTS_PER_WINDOW`] attempts in a window of
//! [`REDEEM_WINDOW_SECS`] seconds. Every attempt counts, also a correct one.
//!
//! The clock is an argument, so tests move time without sleeping.

use std::collections::BTreeMap;
use std::net::IpAddr;
use std::sync::Mutex;

/// Redeem attempts one source may make inside one window.
pub(super) const REDEEM_ATTEMPTS_PER_WINDOW: u32 = 10;
/// Length of a window in seconds.
pub(super) const REDEEM_WINDOW_SECS: u64 = 60;
/// Cap on the sources tracked at once, so a flood of addresses cannot grow
/// the table without bound.
const MAX_TRACKED_SOURCES: usize = 4096;

/// What a limit is counted against.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum SourceKey {
    /// The connection carried no peer address. All such callers share one
    /// allowance, so a missing address is never a way around the limit.
    Unknown,
    V4([u8; 4]),
    /// The first 64 bits of an IPv6 address. One device usually owns the
    /// whole /64, so its addresses count together.
    V6Network([u8; 8]),
}

fn source_key(source: Option<IpAddr>) -> SourceKey {
    match source {
        None => SourceKey::Unknown,
        Some(IpAddr::V4(address)) => SourceKey::V4(address.octets()),
        Some(IpAddr::V6(address)) => match address.to_ipv4_mapped() {
            Some(mapped) => SourceKey::V4(mapped.octets()),
            None => {
                let octets = address.octets();
                let mut network = [0u8; 8];
                network.copy_from_slice(&octets[..8]);
                SourceKey::V6Network(network)
            }
        },
    }
}

struct Window {
    started_at: u64,
    attempts: u32,
}

impl Window {
    fn is_over(&self, now: u64) -> bool {
        now.saturating_sub(self.started_at) >= REDEEM_WINDOW_SECS
    }
}

/// Fixed-window attempt counter per source.
pub(super) struct RedeemRateLimiter {
    windows: Mutex<BTreeMap<SourceKey, Window>>,
}

impl RedeemRateLimiter {
    pub(super) const fn new() -> Self {
        Self {
            windows: Mutex::new(BTreeMap::new()),
        }
    }

    /// Count one attempt by `source` at `now` (Unix seconds). `false` means
    /// the attempt is over the limit and must be refused before the ticket is
    /// looked at.
    pub(super) fn allow(&self, source: Option<IpAddr>, now: u64) -> bool {
        self.allow_with_capacity(source, now, MAX_TRACKED_SOURCES)
    }

    fn allow_with_capacity(&self, source: Option<IpAddr>, now: u64, capacity: usize) -> bool {
        let key = source_key(source);
        let mut windows = self
            .windows
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if let Some(window) = windows.get_mut(&key) {
            if !window.is_over(now) {
                if window.attempts >= REDEEM_ATTEMPTS_PER_WINDOW {
                    return false;
                }
                window.attempts += 1;
                return true;
            }
        }
        // A new source or a new window. Drop finished windows first.
        windows.retain(|_, window| !window.is_over(now));
        if windows.len() >= capacity {
            // The table is full of sources that are all inside their window.
            // Refuse instead of forgetting one of them, which would hand that
            // source a fresh allowance.
            return false;
        }
        windows.insert(
            key,
            Window {
                started_at: now,
                attempts: 1,
            },
        );
        true
    }

    #[cfg(test)]
    pub(super) fn clear(&self) {
        self.windows
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clear();
    }
}

/// The limiter of the public redeem route.
pub(super) static REDEEM_LIMITER: RedeemRateLimiter = RedeemRateLimiter::new();

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::{Ipv4Addr, Ipv6Addr};

    fn v4(last: u8) -> Option<IpAddr> {
        Some(IpAddr::V4(Ipv4Addr::new(203, 0, 113, last)))
    }

    #[test]
    fn a_source_gets_the_allowance_and_then_is_refused() {
        let limiter = RedeemRateLimiter::new();
        for attempt in 0..REDEEM_ATTEMPTS_PER_WINDOW {
            assert!(limiter.allow(v4(1), 1_000), "attempt {attempt} is inside");
        }
        assert!(!limiter.allow(v4(1), 1_000));
        // Still refused at the last second of the window.
        assert!(!limiter.allow(v4(1), 1_000 + REDEEM_WINDOW_SECS - 1));
    }

    #[test]
    fn the_allowance_returns_when_the_window_ends() {
        let limiter = RedeemRateLimiter::new();
        for _ in 0..REDEEM_ATTEMPTS_PER_WINDOW {
            assert!(limiter.allow(v4(1), 1_000));
        }
        assert!(!limiter.allow(v4(1), 1_000));
        assert!(limiter.allow(v4(1), 1_000 + REDEEM_WINDOW_SECS));
    }

    #[test]
    fn one_source_at_the_limit_does_not_block_another() {
        let limiter = RedeemRateLimiter::new();
        for _ in 0..REDEEM_ATTEMPTS_PER_WINDOW {
            assert!(limiter.allow(v4(1), 1_000));
        }
        assert!(!limiter.allow(v4(1), 1_000));
        assert!(limiter.allow(v4(2), 1_000));
    }

    #[test]
    fn callers_without_an_address_share_one_allowance() {
        let limiter = RedeemRateLimiter::new();
        for _ in 0..REDEEM_ATTEMPTS_PER_WINDOW {
            assert!(limiter.allow(None, 1_000));
        }
        assert!(!limiter.allow(None, 1_000));
    }

    #[test]
    fn addresses_of_one_ipv6_network_count_together() {
        let limiter = RedeemRateLimiter::new();
        let first = Some(IpAddr::V6(Ipv6Addr::new(0x2001, 0xdb8, 1, 2, 0, 0, 0, 1)));
        let second = Some(IpAddr::V6(Ipv6Addr::new(0x2001, 0xdb8, 1, 2, 9, 9, 9, 9)));
        let other_network = Some(IpAddr::V6(Ipv6Addr::new(0x2001, 0xdb8, 1, 3, 0, 0, 0, 1)));
        for _ in 0..REDEEM_ATTEMPTS_PER_WINDOW {
            assert!(limiter.allow(first, 1_000));
        }
        assert!(!limiter.allow(second, 1_000));
        assert!(limiter.allow(other_network, 1_000));
    }

    #[test]
    fn an_ipv4_address_written_as_ipv6_is_the_same_source() {
        let limiter = RedeemRateLimiter::new();
        let mapped = Some(IpAddr::V6(Ipv4Addr::new(203, 0, 113, 1).to_ipv6_mapped()));
        for _ in 0..REDEEM_ATTEMPTS_PER_WINDOW {
            assert!(limiter.allow(v4(1), 1_000));
        }
        assert!(!limiter.allow(mapped, 1_000));
    }

    #[test]
    fn a_full_table_refuses_new_sources_until_a_window_ends() {
        let limiter = RedeemRateLimiter::new();
        assert!(limiter.allow_with_capacity(v4(1), 1_000, 2));
        assert!(limiter.allow_with_capacity(v4(2), 1_000, 2));
        assert!(!limiter.allow_with_capacity(v4(3), 1_000, 2));
        // A source already in the table keeps its own allowance.
        assert!(limiter.allow_with_capacity(v4(1), 1_000, 2));
        // Finished windows make room again.
        assert!(limiter.allow_with_capacity(v4(3), 1_000 + REDEEM_WINDOW_SECS, 2));
    }
}
