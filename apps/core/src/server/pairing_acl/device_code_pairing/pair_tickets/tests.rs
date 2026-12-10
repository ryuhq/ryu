//! Tests of the ticket table and of what a redeemed ticket turns into.
//!
//! Every test that touches the process-wide ticket table or the paired-client
//! store holds [`lock_tickets_for_test`] and removes the devices it paired.
//! The clock is the `now` argument, so no test sleeps. The HTTP side is in
//! `routes_tests.rs`.

use super::*;
use crate::authorization::RequestBindings;

pub(super) mod http;
pub(super) mod support;

use support::{assert_holds_no_secret, capture_logs, PairedDevices};

fn chat_grant(now: u64) -> TicketGrant {
    grant_for(PairTicketRequest::default(), now)
        .ok()
        .expect("an empty request is a chat ticket")
}

pub(super) fn chat_ticket(now: u64) -> String {
    create_ticket(chat_grant(now), now).expect("a ticket fits in an empty table")
}

fn redeemed(
    ticket: &str,
    name: Option<&str>,
    now: u64,
    devices: &mut PairedDevices,
) -> RedeemedDevice {
    let device = redeem_ticket(ticket, name, now)
        .ok()
        .expect("a live ticket is redeemed");
    devices.track(&device.client_id);
    device
}

fn stored_client(client_id: &str) -> Option<PairedClient> {
    crate::pairing::load_paired_clients()
        .clients
        .into_iter()
        .find(|client| client.id == client_id)
}

fn unknown_ticket() -> String {
    format!("{TICKET_PREFIX}{}", "0".repeat(64))
}

#[test]
fn a_ticket_is_32_random_bytes_behind_its_prefix() {
    let _lock = lock_tickets_for_test();
    let now = crate::pairing::now_secs();
    let first = chat_ticket(now);
    let second = chat_ticket(now);
    assert!(first.starts_with("rypt_"));
    assert_eq!(first.len(), "rypt_".len() + 64);
    assert!(first["rypt_".len()..]
        .chars()
        .all(|character| character.is_ascii_hexdigit()));
    assert_ne!(first, second);
}

#[test]
fn the_table_keeps_only_the_hash_of_a_ticket() {
    let _lock = lock_tickets_for_test();
    let now = crate::pairing::now_secs();
    let ticket = chat_ticket(now);
    let kept: Vec<String> = with_tickets(|tickets| {
        tickets
            .iter()
            .map(|waiting| waiting.ticket_sha256.clone())
            .collect()
    });
    assert_eq!(kept, vec![crate::pairing::hash_token(&ticket)]);
    assert_holds_no_secret(&kept.join(" "), &ticket, "the ticket");
}

#[test]
fn a_ticket_lives_120_seconds() {
    let _lock = lock_tickets_for_test();
    let mut devices = PairedDevices::default();
    let now = crate::pairing::now_secs();
    assert_eq!(PAIR_TICKET_TTL_SECS, 120);

    let in_time = chat_ticket(now);
    redeemed(&in_time, None, now + 119, &mut devices);

    let too_late = chat_ticket(now);
    assert_eq!(
        redeem_ticket(&too_late, None, now + 120).err(),
        Some(RedeemError::Invalid)
    );
    // An expired ticket is dropped, not kept for a later try.
    assert_eq!(with_tickets(|tickets| tickets.len()), 0);
    assert_eq!(
        redeem_ticket(&too_late, None, now).err(),
        Some(RedeemError::Invalid)
    );
}

#[test]
fn a_ticket_works_once() {
    let _lock = lock_tickets_for_test();
    let mut devices = PairedDevices::default();
    let now = crate::pairing::now_secs();
    let ticket = chat_ticket(now);
    let device = redeemed(&ticket, Some("Phone"), now, &mut devices);
    assert_eq!(
        redeem_ticket(&ticket, Some("Second phone"), now).err(),
        Some(RedeemError::Invalid)
    );
    let clients = crate::pairing::load_paired_clients().clients;
    assert_eq!(
        clients
            .iter()
            .filter(|client| client.id == device.client_id)
            .count(),
        1
    );
    assert!(!clients.iter().any(|client| client.name == "Second phone"));
}

#[test]
fn only_one_of_many_redeems_at_once_gets_a_token() {
    let _lock = lock_tickets_for_test();
    let mut devices = PairedDevices::default();
    let now = crate::pairing::now_secs();
    let ticket = chat_ticket(now);
    let start = std::sync::Arc::new(std::sync::Barrier::new(8));
    let racers: Vec<_> = (0..8)
        .map(|_| {
            let ticket = ticket.clone();
            let start = start.clone();
            std::thread::spawn(move || {
                start.wait();
                redeem_ticket(&ticket, Some("Racer"), now)
                    .ok()
                    .map(|device| device.client_id)
            })
        })
        .collect();
    let winners: Vec<String> = racers
        .into_iter()
        .filter_map(|racer| racer.join().expect("a racer does not panic"))
        .collect();
    for client_id in &winners {
        devices.track(client_id);
    }
    assert_eq!(winners.len(), 1, "exactly one redeem wins");
}

#[test]
fn wrong_expired_and_used_tickets_fail_the_same_way() {
    let _lock = lock_tickets_for_test();
    let mut devices = PairedDevices::default();
    let now = crate::pairing::now_secs();

    let wrong = redeem_ticket(&unknown_ticket(), None, now).err();

    let expired_ticket = chat_ticket(now);
    let expired = redeem_ticket(&expired_ticket, None, now + PAIR_TICKET_TTL_SECS).err();

    let used_ticket = chat_ticket(now);
    redeemed(&used_ticket, None, now, &mut devices);
    let used = redeem_ticket(&used_ticket, None, now).err();

    assert_eq!(wrong, Some(RedeemError::Invalid));
    assert_eq!(expired, wrong);
    assert_eq!(used, wrong);
    // Not a ticket at all is the same answer too.
    assert_eq!(redeem_ticket("", None, now).err(), wrong);
    assert_eq!(redeem_ticket("rypt_", None, now).err(), wrong);
}

#[test]
fn the_place_of_a_ticket_in_the_table_does_not_matter() {
    let _lock = lock_tickets_for_test();
    let mut devices = PairedDevices::default();
    let now = crate::pairing::now_secs();
    let tickets: Vec<String> = (0..5).map(|_| chat_ticket(now)).collect();
    for index in [4, 0, 2] {
        redeemed(&tickets[index], None, now, &mut devices);
    }
    assert_eq!(with_tickets(|waiting| waiting.len()), 2);
}

#[test]
fn digests_match_only_when_they_are_identical() {
    let digest = crate::pairing::hash_token("one");
    assert!(digests_match(&digest, &crate::pairing::hash_token("one")));
    assert!(!digests_match(&digest, &crate::pairing::hash_token("two")));
    // One differing character anywhere, first or last, is a mismatch.
    let mut last_differs = digest.clone();
    last_differs.pop();
    last_differs.push(if digest.ends_with('0') { '1' } else { '0' });
    assert!(!digests_match(&digest, &last_differs));
    assert!(!digests_match(&digest, &digest[..32]));
    assert!(!digests_match("", &digest));
}

#[test]
fn waiting_tickets_are_capped_and_none_is_pushed_out() {
    let _lock = lock_tickets_for_test();
    let mut devices = PairedDevices::default();
    let now = crate::pairing::now_secs();
    let first = chat_ticket(now);
    for _ in 1..MAX_PENDING_TICKETS {
        chat_ticket(now);
    }
    assert_eq!(
        create_ticket(chat_grant(now), now).err(),
        Some(CreateTicketError::TooManyPending)
    );
    assert_eq!(with_tickets(|tickets| tickets.len()), MAX_PENDING_TICKETS);

    // The oldest ticket was not dropped to make room, and using it frees a place.
    redeemed(&first, None, now, &mut devices);
    assert!(create_ticket(chat_grant(now), now).is_ok());
    assert_eq!(
        create_ticket(chat_grant(now), now).err(),
        Some(CreateTicketError::TooManyPending)
    );

    // Expired tickets stop counting.
    let later = now + PAIR_TICKET_TTL_SECS;
    assert!(create_ticket(chat_grant(later), later).is_ok());
    assert_eq!(with_tickets(|tickets| tickets.len()), 1);
}

#[test]
fn owner_device_access_is_refused_and_leaves_no_ticket() {
    let _lock = lock_tickets_for_test();
    let now = crate::pairing::now_secs();
    let request: PairTicketRequest =
        serde_json::from_value(serde_json::json!({ "access": "owner_device" }))
            .expect("owner_device is a known access class");
    assert_eq!(
        grant_for(request, now).err(),
        Some(CreateTicketError::OwnerDeviceUnavailable)
    );
    assert_eq!(with_tickets(|tickets| tickets.len()), 0);
    // An access class nobody defined is not read as chat.
    assert!(
        serde_json::from_value::<PairTicketRequest>(serde_json::json!({ "access": "admin" }))
            .is_err()
    );
}

#[test]
fn chat_access_never_includes_node_management() {
    let chat = chat_access_scopes();
    for capability in [
        Capability::AgentsManage,
        Capability::WorkflowsManage,
        Capability::NodeSandboxRead,
        Capability::VaultWrite,
    ] {
        assert!(
            !chat.contains(capability),
            "{capability} is not chat access"
        );
    }
    assert!(chat.contains(Capability::ChatWrite));
    assert_eq!(chat.iter().count(), 12);
}

#[test]
fn scopes_may_narrow_chat_access_but_never_widen_it() {
    let _lock = lock_tickets_for_test();
    let mut devices = PairedDevices::default();
    let now = crate::pairing::now_secs();

    let narrow: PairTicketRequest =
        serde_json::from_value(serde_json::json!({ "access": "chat", "scopes": ["chat:read"] }))
            .expect("a chat ticket with one scope");
    let grant = grant_for(narrow, now)
        .ok()
        .expect("a narrower grant is fine");
    let ticket = create_ticket(grant, now).expect("room for one ticket");
    let device = redeemed(&ticket, None, now, &mut devices);
    let stored = stored_client(&device.client_id).expect("the device is stored");
    assert_eq!(
        stored.granted_scopes,
        CapabilitySet::new([Capability::ChatRead])
    );

    for wider in [
        serde_json::json!({ "scopes": ["chat:read", "vault:write"] }),
        serde_json::json!({ "scopes": ["agents:manage"] }),
        serde_json::json!({ "scopes": [] }),
    ] {
        let request: PairTicketRequest =
            serde_json::from_value(wider).expect("known capability names");
        assert_eq!(
            grant_for(request, now).err(),
            Some(CreateTicketError::ScopesNotAllowed)
        );
    }
}

#[test]
fn the_end_of_the_device_access_must_be_in_the_future() {
    let _lock = lock_tickets_for_test();
    let now = crate::pairing::now_secs();
    for expires_at in [0, now - 1, now] {
        let request = PairTicketRequest {
            expires_at: Some(expires_at),
            ..PairTicketRequest::default()
        };
        assert_eq!(
            grant_for(request, now).err(),
            Some(CreateTicketError::ExpiryInPast)
        );
    }

    // Access that ends while the ticket waits is not handed out any more.
    let request = PairTicketRequest {
        expires_at: Some(now + 30),
        ..PairTicketRequest::default()
    };
    let grant = grant_for(request, now)
        .ok()
        .expect("30 seconds ahead is fine");
    let ticket = create_ticket(grant, now).expect("room for one ticket");
    assert_eq!(
        redeem_ticket(&ticket, None, now + 30).err(),
        Some(RedeemError::Invalid)
    );
}

#[test]
fn a_redeemed_token_is_a_paired_chat_device_stored_as_a_hash() {
    let _lock = lock_tickets_for_test();
    let mut devices = PairedDevices::default();
    let now = crate::pairing::now_secs();
    let ticket = chat_ticket(now);
    let device = redeemed(&ticket, Some("Phone"), now, &mut devices);

    assert!(device.token.starts_with("ryup_"));
    assert_eq!(device.token.len(), "ryup_".len() + 64);
    assert_ne!(device.token, ticket);

    let stored = stored_client(&device.client_id).expect("the device is stored");
    assert_eq!(
        stored.token_sha256,
        crate::pairing::hash_token(&device.token)
    );
    assert_eq!(stored.name, "Phone");
    assert_eq!(stored.granted_scopes, chat_access_scopes());
    assert_eq!(
        stored.schema_version,
        crate::pairing::PAIRED_CLIENT_SCHEMA_VERSION
    );
    assert_eq!(stored.revoked_at, None);

    // Neither secret is in the file a backup or another program can read.
    let on_disk = std::fs::read_to_string(crate::pairing::paired_clients_path())
        .expect("the paired-client store was written");
    assert!(on_disk.contains(&stored.token_sha256));
    assert_holds_no_secret(&on_disk, &device.token, "the device token");
    assert_holds_no_secret(&on_disk, &ticket, "the ticket");

    // The token signs in as a paired client with the chat capabilities, never
    // as the owner.
    let context = crate::pairing::resolve_paired_token(&device.token, &RequestBindings::default())
        .expect("the new token resolves");
    assert!(!context.is_owner());
    assert_eq!(context.capabilities, chat_access_scopes());
    // The ticket itself is not a credential.
    assert!(crate::pairing::resolve_paired_token(&ticket, &RequestBindings::default()).is_none());
}

#[test]
fn a_revoked_device_token_stops_working() {
    let _lock = lock_tickets_for_test();
    let mut devices = PairedDevices::default();
    let now = crate::pairing::now_secs();
    let ticket = chat_ticket(now);
    let device = redeemed(&ticket, Some("Phone"), now, &mut devices);
    let bindings = RequestBindings::default();
    assert!(crate::pairing::resolve_paired_token(&device.token, &bindings).is_some());

    assert!(crate::pairing::revoke(&device.client_id).expect("the revocation is saved"));
    assert!(crate::pairing::resolve_paired_token(&device.token, &bindings).is_none());
    // The spent ticket does not bring the device back.
    assert_eq!(
        redeem_ticket(&ticket, Some("Phone"), now).err(),
        Some(RedeemError::Invalid)
    );
}

#[test]
fn the_device_name_is_cleaned_and_falls_back_to_the_hint() {
    assert_eq!(
        clean_client_name("  Jia\u{202e}'s\u{0007} phone \n").as_deref(),
        Some("Jia's phone")
    );
    assert_eq!(clean_client_name(" \u{200f}\t ").as_deref(), None);
    assert_eq!(
        clean_client_name(&"n".repeat(200)).map(|name| name.chars().count()),
        Some(MAX_CLIENT_NAME_CHARS)
    );

    let _lock = lock_tickets_for_test();
    let mut devices = PairedDevices::default();
    let now = crate::pairing::now_secs();
    let with_hint = || {
        let request = PairTicketRequest {
            client_hint: Some("Kitchen tablet".to_owned()),
            ..PairTicketRequest::default()
        };
        let grant = grant_for(request, now).ok().expect("a hint is fine");
        create_ticket(grant, now).expect("room for one ticket")
    };

    let named = redeemed(&with_hint(), Some("Own name"), now, &mut devices);
    let hinted = redeemed(&with_hint(), Some(" \u{0007} "), now, &mut devices);
    let unnamed = redeemed(&chat_ticket(now), None, now, &mut devices);
    let name_of = |device: &RedeemedDevice| {
        stored_client(&device.client_id)
            .expect("the device is stored")
            .name
    };
    assert_eq!(name_of(&named), "Own name");
    assert_eq!(name_of(&hinted), "Kitchen tablet");
    assert_eq!(name_of(&unnamed), "Unknown client");
}

#[test]
fn the_log_never_holds_a_ticket_or_a_token() {
    let _lock = lock_tickets_for_test();
    let mut devices = PairedDevices::default();
    let now = crate::pairing::now_secs();
    let ((ticket, token, client_id), log) = capture_logs(|| {
        let ticket = chat_ticket(now);
        assert!(redeem_ticket(&unknown_ticket(), None, now).is_err());
        let device = redeem_ticket(&ticket, Some("Phone"), now)
            .ok()
            .expect("a live ticket is redeemed");
        // A second try with the spent ticket is refused and must not log it.
        assert!(redeem_ticket(&ticket, Some("Phone"), now).is_err());
        (ticket, device.token, device.client_id)
    });
    devices.track(&client_id);
    assert!(
        log.contains("ticket redeemed"),
        "the capture saw the line written for a redeem, so an empty log is not the reason this passes"
    );
    assert!(log.contains(&client_id));
    assert_holds_no_secret(&log, &ticket, "the ticket");
    assert_holds_no_secret(&log, &token, "the device token");
}
