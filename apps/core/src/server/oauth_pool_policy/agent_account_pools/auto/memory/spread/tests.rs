//! The account a child session gets: an even spread over the usable accounts,
//! a binding of its own that never touches the conversation that started it,
//! and a move only for the children of an account that reached its limit.
use std::collections::BTreeMap;
use std::time::{Duration, Instant};

use super::super::{Candidate, Memory, STICKY_TTL};
use super::LIVE_TTL;

const P: &str = "claude-pro-max";
const OPUS: &str = "claude-opus-4-5";
const FIVE_HOURS: Duration = Duration::from_secs(5 * 60 * 60);

fn accounts(count: usize) -> Vec<Candidate> {
    (0..count)
        .map(|n| Candidate {
            id: format!("acct-{n:02}"),
            priority: 0,
            active: n == 0,
        })
        .collect()
}

fn child(n: usize) -> String {
    format!("chat#sub:{n}")
}

/// One request of child `n`, served where it starts. Returns that account.
fn request(memory: &mut Memory, all: &[Candidate], n: usize, now: Instant) -> String {
    let first = memory.child_order(P, &child(n), OPUS, all, false, now)[0].clone();
    memory.served(P, Some(&child(n)), &first, OPUS, now);
    first
}

fn seats(chosen: &[String]) -> BTreeMap<&str, usize> {
    let mut seats = BTreeMap::new();
    for account in chosen {
        *seats.entry(account.as_str()).or_default() += 1;
    }
    seats
}

#[test]
fn fifty_children_that_start_together_spread_evenly_over_one_two_and_ten_accounts() {
    for count in [1, 2, 10] {
        for manual in [false, true] {
            let mut memory = Memory::default();
            let all = accounts(count);
            let now = Instant::now();
            // No request has been answered yet: the seat is taken at the choice.
            let chosen: Vec<String> = (0..50)
                .map(|n| memory.child_order(P, &child(n), OPUS, &all, manual, now)[0].clone())
                .collect();
            let seats = seats(&chosen);
            assert_eq!(seats.len(), count, "{seats:?}");
            assert!(
                seats.values().all(|held| *held == 50 / count),
                "{count} accounts, manual {manual}: {seats:?}"
            );
            let live = memory.live_sessions(now);
            assert_eq!(live.values().sum::<usize>(), 50);
            assert_eq!(live.len(), count);
        }
    }
}

#[test]
fn a_child_keeps_its_account_and_the_conversation_that_started_it_keeps_its_own() {
    for manual in [false, true] {
        let mut memory = Memory::default();
        let all = accounts(3);
        let now = Instant::now();
        memory.served(P, Some("chat"), "acct-00", OPUS, now);
        let bound = memory
            .sticky
            .get(&(P.to_owned(), "chat".to_owned()))
            .cloned();

        // The conversation's own account counts as taken: children go to the
        // others first, then round by round.
        let first: Vec<String> = (0..6).map(|n| request(&mut memory, &all, n, now)).collect();
        assert_eq!(
            first,
            ["acct-01", "acct-02", "acct-00", "acct-01", "acct-02", "acct-00"]
        );
        // Later requests of a child stay where it sits.
        let later = now + Duration::from_secs(60);
        for round in 0..3 {
            for (n, account) in first.iter().enumerate() {
                let order = memory.child_order(P, &child(n), OPUS, &all, manual, later);
                assert_eq!(&order[0], account, "round {round}, child {n}");
                assert_eq!(order.len(), 3);
            }
        }
        // Nothing a child did wrote the conversation's binding.
        assert_eq!(
            memory
                .sticky
                .get(&(P.to_owned(), "chat".to_owned()))
                .cloned(),
            bound
        );
        assert_eq!(
            memory.order(P, Some("chat"), OPUS, &all, manual, later)[0],
            "acct-00"
        );
    }
}

#[test]
fn a_limit_moves_only_the_children_of_that_account_and_they_spread_again() {
    let mut memory = Memory::default();
    let all = accounts(4);
    let now = Instant::now();
    memory.served(P, Some("chat"), "acct-00", OPUS, now);
    let before: Vec<String> = (0..11)
        .map(|n| request(&mut memory, &all, n, now))
        .collect();
    assert!(seats(&before).values().all(|held| *held >= 2), "{before:?}");

    memory.limit(P, "acct-01", OPUS, now + FIVE_HOURS);
    let later = now + Duration::from_secs(60);
    let after: Vec<String> = (0..11)
        .map(|n| request(&mut memory, &all, n, later))
        .collect();
    let mut moved = Vec::new();
    for (n, (old, new)) in before.iter().zip(&after).enumerate() {
        if old == "acct-01" {
            assert_ne!(new, "acct-01", "child {n} left the limited account");
            moved.push(new.as_str());
        } else {
            assert_eq!(old, new, "child {n} sat on another account and stays");
        }
    }
    assert_eq!(moved.len(), 3, "{before:?}");
    moved.sort_unstable();
    moved.dedup();
    assert_eq!(moved.len(), 3, "the moved children spread: {after:?}");
    // The conversation that started them was on another account and stays.
    assert_eq!(
        memory.order(P, Some("chat"), OPUS, &all, false, later)[0],
        "acct-00"
    );
    // A new child skips the limited account until its reset.
    let new = memory.child_order(P, "chat#sub:new", OPUS, &all, false, later);
    assert!(!new.contains(&"acct-01".to_owned()), "{new:?}");
    let at_reset = memory.child_order(P, "chat#sub:late", OPUS, &all, false, now + FIVE_HOURS);
    assert!(at_reset.contains(&"acct-01".to_owned()), "{at_reset:?}");
}

#[test]
fn with_no_usable_account_a_child_gets_none_takes_no_seat_and_the_first_reset_is_known() {
    let mut memory = Memory::default();
    let all = accounts(2);
    let now = Instant::now();
    memory.limit(P, "acct-00", OPUS, now + FIVE_HOURS);
    memory.limit(P, "acct-01", OPUS, now + Duration::from_secs(3600));
    assert!(memory
        .child_order(P, &child(0), OPUS, &all, false, now)
        .is_empty());
    assert!(memory.live_sessions(now).is_empty());
    assert_eq!(
        memory.first_reset(P, &all, &[OPUS.to_owned()], now),
        Some(Duration::from_secs(3600))
    );
}

#[test]
fn a_child_is_never_given_an_account_outside_its_candidates() {
    let mut memory = Memory::default();
    let now = Instant::now();
    // The same session id was served by an account of another agent's pool.
    memory.served(P, Some(&child(0)), "elsewhere", OPUS, now);
    let all = accounts(2);
    for _ in 0..3 {
        let order = memory.child_order(P, &child(0), OPUS, &all, false, now);
        assert_eq!(order.len(), 2);
        assert!(order.iter().all(|id| id.starts_with("acct-")), "{order:?}");
    }
}

#[test]
fn the_first_priority_group_fills_first_and_manual_starts_ties_at_the_active_account() {
    let mut memory = Memory::default();
    let now = Instant::now();
    let mut all = accounts(3);
    all[0].priority = 5;
    all[0].active = false;
    all[2].active = true;
    let chosen: Vec<String> = (0..4)
        .map(|n| memory.child_order(P, &child(n), OPUS, &all, true, now)[0].clone())
        .collect();
    assert_eq!(chosen, ["acct-02", "acct-01", "acct-02", "acct-01"]);
    // The lower group serves only when the first one cannot.
    memory.limit(P, "acct-01", OPUS, now + FIVE_HOURS);
    memory.limit(P, "acct-02", OPUS, now + FIVE_HOURS);
    assert_eq!(
        memory.child_order(P, &child(9), OPUS, &all, true, now),
        ["acct-00"]
    );
}

#[test]
fn a_session_counts_as_live_for_fifteen_minutes_and_keeps_its_account_for_an_hour() {
    let mut memory = Memory::default();
    let all = accounts(2);
    let now = Instant::now();
    assert_eq!(request(&mut memory, &all, 0, now), "acct-00");
    let almost = now + LIVE_TTL - Duration::from_secs(1);
    assert_eq!(
        memory.child_order(P, &child(1), OPUS, &all, false, almost)[0],
        "acct-01"
    );
    // Quiet for fifteen minutes: its seat is free for the next new child.
    let quiet = now + LIVE_TTL;
    assert!(!memory
        .live_sessions(quiet)
        .contains_key(&(P.to_owned(), "acct-00".to_owned())));
    assert_eq!(
        memory.child_order(P, &child(2), OPUS, &all, false, quiet)[0],
        "acct-00"
    );
    // When it comes back within the hour it is still on its account.
    let back = now + STICKY_TTL - Duration::from_secs(1);
    assert_eq!(
        memory.child_order(P, &child(0), OPUS, &all, false, back)[0],
        "acct-00"
    );
}
