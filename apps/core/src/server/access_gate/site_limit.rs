//! The plan limit on published sites, which Core reports to the Sites app.
//!
//! The Sites app serves the sites of this node and refuses to publish one more
//! than the plan allows. It cannot verify a user token, so Core reads the
//! number from the signed `ryu_limits.sites` claim of the user's token and
//! reports it in the `identity.current` host call ([`reported`]).
//!
//! The numbers belong to `KERNEL_QUOTAS.maxPublishedSitesPerSeat` and
//! `publishedSitesLimit` in
//! `packages/auth/src/lib/plan-quotas.ts`. Core cannot import that file, so the
//! free number is mirrored here, and
//! `packages/auth/src/lib/plan-quotas.core-drift.test.ts` fails when the two
//! differ. A paid plan or a license raises the limit through the claim; Core
//! holds no second number for it.
//!
//! Core only reports the number. The Sites app counts and refuses, and it
//! refuses only a site that is not published yet: sites that are already
//! published keep working when a node holds more than the limit. Core is open
//! source, so this is a limit for honest use, not a security boundary.

use serde_json::{json, Value};
#[cfg(test)]
use std::cell::RefCell;
use std::collections::HashMap;
#[cfg(not(test))]
use std::sync::{LazyLock, Mutex};

/// Sites this node may publish with no plan and no license.
pub(crate) const FREE_PUBLISHED_SITES: usize = 1;

/// How long a verified plan limit keeps applying after the last request that
/// carried it. The same window as the account limit in `plan_limits`, because
/// a user token lives 15 minutes and a signed-in desktop sends one with its
/// requests.
const CLAIM_SECONDS: u64 = 15 * 60;

/// The site limit one user's newest verified token carried.
#[derive(Debug, Clone, Copy)]
struct Lift {
    limit: usize,
    /// When the token was seen, in seconds since the Unix epoch.
    seen: u64,
}

/// The limits verified tokens carried, by user id. A test thread has its own,
/// so tests never change the limit another test is counting against.
type Lifts = HashMap<String, Lift>;
#[cfg(not(test))]
static LIFTS: LazyLock<Mutex<Lifts>> = LazyLock::new(Mutex::default);
#[cfg(test)]
thread_local! {
    static LIFTS: RefCell<Lifts> = RefCell::default();
}

fn with_lifts<T>(apply: impl FnOnce(&mut Lifts) -> T) -> T {
    #[cfg(not(test))]
    return apply(
        &mut LIFTS
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner),
    );
    #[cfg(test)]
    return LIFTS.with(|lifts| apply(&mut lifts.borrow_mut()));
}

/// `ryu_limits.sites` of a user token: the plan's number, signed by the
/// control plane (`publishedSitesLimit(plan, seats)`).
///
/// The caller has ALREADY verified this token's signature, issuer, audience
/// and expiry. This reads one more field of the same signed payload, so it
/// must never be given a token that did not verify.
fn claimed_sites(verified_token: &str) -> Option<usize> {
    use base64::Engine as _;
    let payload = verified_token.split('.').nth(1)?;
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(payload)
        .ok()?;
    let claims: Value = serde_json::from_slice(&bytes).ok()?;
    let limit = claims.get("ryu_limits")?.get("sites")?.as_u64()?;
    usize::try_from(limit).ok().filter(|limit| *limit > 0)
}

/// Remember the site limit of a user token that just verified. Called by
/// `plan_limits::note_verified_token`, after it has dropped a token whose plan
/// claims were evaluated for another org than this node's. A token with no
/// `sites` number changes nothing.
pub(crate) fn note_verified_token(user_id: &str, verified_token: &str) {
    let Some(limit) = claimed_sites(verified_token) else {
        return;
    };
    let now = crate::pairing::now_secs();
    with_lifts(|lifts| {
        lifts.retain(|_, lift| is_fresh(lift, now));
        lifts.insert(user_id.to_owned(), Lift { limit, seen: now });
    });
}

fn is_fresh(lift: &Lift, now: u64) -> bool {
    now.saturating_sub(lift.seen) < CLAIM_SECONDS
}

/// The most sites this node may publish right now: the highest limit a
/// verified token carried in the last 15 minutes, and never less than the free
/// limit. With no such token (signed out, offline, a node that never saw a
/// user token) it is the free limit.
pub(crate) fn site_limit() -> usize {
    let now = crate::pairing::now_secs();
    with_lifts(|lifts| {
        lifts
            .values()
            .filter(|lift| is_fresh(lift, now))
            .map(|lift| lift.limit)
            .max()
    })
    .map_or(FREE_PUBLISHED_SITES, |limit| {
        limit.max(FREE_PUBLISHED_SITES)
    })
}

/// What `identity.current` tells the Sites app: the limit, and whether a plan
/// or a license raised it above the free number. The app picks its sentence
/// from `licensed`, so it holds no copy of the free number.
pub(crate) fn reported() -> Value {
    let limit = site_limit();
    json!({ "limit": limit, "licensed": limit > FREE_PUBLISHED_SITES })
}

/// Forget every remembered limit, so a test starts from the free limit even
/// when the test runner reuses its thread.
#[cfg(test)]
pub(crate) fn forget_claims_for_test() {
    with_lifts(Lifts::clear);
}

#[cfg(test)]
mod tests {
    use super::super::plan_limits;
    use super::super::plan_limits::unsigned_token_for_test;
    use super::*;

    fn token(limits: Value) -> String {
        unsigned_token_for_test(&json!({ "id": "user-1", "ryu_limits": limits }))
    }

    fn licensed(sites: usize) -> String {
        token(json!({ "accountsPerProvider": 50, "sites": sites }))
    }

    fn age_claims(seconds: u64) {
        with_lifts(|lifts| {
            for lift in lifts.values_mut() {
                lift.seen = lift.seen.saturating_sub(seconds);
            }
        });
    }

    #[test]
    fn the_claim_is_read_only_as_a_whole_positive_number() {
        assert_eq!(claimed_sites(&licensed(3)), Some(3));
        for malformed in [
            json!({ "accountsPerProvider": 50 }),
            json!({ "sites": 0 }),
            json!({ "sites": -3 }),
            json!({ "sites": 3.5 }),
            json!({ "sites": "3" }),
            json!({ "sites": null }),
            json!(3),
            Value::Null,
        ] {
            assert_eq!(
                claimed_sites(&token(malformed.clone())),
                None,
                "{malformed}"
            );
        }
        let no_claim = unsigned_token_for_test(&json!({ "id": "user-1" }));
        assert_eq!(claimed_sites(&no_claim), None);
        for garbage in ["", "not-a-token", "a.b.c", "a.!!!.c"] {
            assert_eq!(claimed_sites(garbage), None, "{garbage}");
        }
    }

    #[test]
    fn no_token_means_the_free_limit_and_a_plan_token_raises_it() {
        forget_claims_for_test();
        // Signed out, offline, or a node that never saw a user token.
        assert_eq!(site_limit(), FREE_PUBLISHED_SITES);
        assert_eq!(reported(), json!({ "limit": 1, "licensed": false }));

        // One licensed person: three sites.
        note_verified_token("licensed-user", &licensed(3));
        assert_eq!(site_limit(), 3);
        assert_eq!(reported(), json!({ "limit": 3, "licensed": true }));

        // A paid team of ten seats: the control plane signed 30.
        note_verified_token("team-member", &licensed(30));
        assert_eq!(site_limit(), 30);

        // A token without the number, or a free user's token, does not lower
        // it for the people who are still signed in on this node.
        let no_claim = unsigned_token_for_test(&json!({ "id": "other-user" }));
        note_verified_token("other-user", &no_claim);
        note_verified_token("free-user", &licensed(FREE_PUBLISHED_SITES));
        assert_eq!(site_limit(), 30);

        // Their own next tokens say free: the plan and the license lapsed.
        note_verified_token("team-member", &licensed(FREE_PUBLISHED_SITES));
        assert_eq!(site_limit(), 3);
        note_verified_token("licensed-user", &licensed(FREE_PUBLISHED_SITES));
        assert_eq!(site_limit(), FREE_PUBLISHED_SITES);
        assert_eq!(reported(), json!({ "limit": 1, "licensed": false }));
        forget_claims_for_test();
    }

    #[test]
    fn a_remembered_limit_expires_and_never_goes_below_the_free_limit() {
        forget_claims_for_test();
        note_verified_token("licensed-user", &licensed(3));
        age_claims(CLAIM_SECONDS - 60);
        assert_eq!(site_limit(), 3, "still inside the window");
        age_claims(60);
        assert_eq!(site_limit(), FREE_PUBLISHED_SITES, "no fresh token");

        // Expired entries are dropped when the next token arrives.
        note_verified_token("other-user", &licensed(6));
        with_lifts(|lifts| assert_eq!(lifts.len(), 1));
        assert_eq!(site_limit(), 6);
        forget_claims_for_test();
    }

    #[test]
    fn the_account_limit_hook_feeds_the_site_limit() {
        forget_claims_for_test();
        plan_limits::forget_claims_for_test();
        plan_limits::note_verified_token("licensed-user", None, &licensed(3));
        assert_eq!(site_limit(), 3);
        // A token that carries the site number alone is still read.
        let sites_only = token(json!({ "sites": 9 }));
        plan_limits::note_verified_token("team-member", None, &sites_only);
        assert_eq!(site_limit(), 9);
        forget_claims_for_test();
        plan_limits::forget_claims_for_test();
    }
}
