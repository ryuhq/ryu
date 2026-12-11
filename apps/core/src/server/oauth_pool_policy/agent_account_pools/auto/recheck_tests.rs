//! What a usage reading may clear after a limit reset on Claude's page.
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use super::memory::{Candidate, Memory};
use super::recheck::{limited_until, verdict, Verdict, PROVIDER_ID};

const OPUS: &str = "claude-opus-4-5";

fn window(used: f64, resets_at: Option<&str>) -> Value {
    json!({ "label": "5h", "usedPercent": used, "resetsAt": resets_at })
}

#[test]
fn only_a_fresh_reading_with_no_used_up_window_counts_as_usable() {
    let open = [window(12.0, None), window(99.9, None)];
    assert_eq!(verdict(true, false, &open), Verdict::Usable);
    // A cached reading may be older than the reset and proves nothing.
    assert_eq!(verdict(true, true, &open), Verdict::Unknown);
    // A failed reading, and one without any window, prove nothing.
    assert_eq!(verdict(false, false, &open), Verdict::Unknown);
    assert_eq!(verdict(true, false, &[]), Verdict::Unknown);
}

#[test]
fn one_used_up_window_keeps_the_account_limited_even_for_a_single_model() {
    let weekly = [window(40.0, None), window(100.0, None)];
    assert_eq!(verdict(true, false, &weekly), Verdict::Limited);
    let model = [
        window(10.0, None),
        json!({ "label": "Weekly", "model": "fable", "usedPercent": 100.0 }),
    ];
    assert_eq!(verdict(true, false, &model), Verdict::Limited);
}

#[test]
fn a_window_core_cannot_read_never_clears_a_limit() {
    let broken = [window(10.0, None), json!({ "label": "5h" })];
    assert_eq!(verdict(true, false, &broken), Verdict::Unknown);
    let text = [json!({ "label": "5h", "usedPercent": "12" })];
    assert_eq!(verdict(true, false, &text), Verdict::Unknown);
}

#[test]
fn limited_until_is_the_latest_reset_of_the_used_up_windows_only() {
    let windows = [
        window(100.0, Some("2026-11-25T10:00:00Z")),
        window(100.0, Some("2026-11-27T08:30:00+08:00")),
        window(30.0, Some("2026-12-01T00:00:00Z")),
        window(100.0, Some("not a date")),
    ];
    let until = limited_until(&windows).expect("a reset");
    assert_eq!(until.to_rfc3339(), "2026-11-27T00:30:00+00:00");
    let open = [window(30.0, Some("2026-12-01T00:00:00Z"))];
    assert_eq!(limited_until(&open), None);
}

#[test]
fn a_usable_verdict_is_what_lets_auto_try_the_account_again() {
    let mut memory = Memory::default();
    let account = [Candidate {
        id: "a".to_owned(),
        priority: 0,
        active: true,
    }];
    let now = Instant::now();
    memory.limit(PROVIDER_ID, "a", OPUS, now + Duration::from_secs(3600));
    assert!(memory
        .order(PROVIDER_ID, None, OPUS, &account, true, now)
        .is_empty());
    // Limited and unknown readings leave the limit alone.
    for reading in [[window(100.0, None)], [json!({ "label": "5h" })]] {
        if verdict(true, false, &reading) == Verdict::Usable {
            memory.clear_limits(PROVIDER_ID, "a");
        }
    }
    assert!(memory
        .order(PROVIDER_ID, None, OPUS, &account, true, now)
        .is_empty());
    if verdict(true, false, &[window(3.0, None)]) == Verdict::Usable {
        memory.clear_limits(PROVIDER_ID, "a");
    }
    assert_eq!(
        memory.order(PROVIDER_ID, None, OPUS, &account, true, now),
        ["a"]
    );
}
