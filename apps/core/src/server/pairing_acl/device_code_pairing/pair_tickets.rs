//! Pairing tickets: a short-lived, single-use secret an owner hands to a new
//! device (in a QR code or a link), which the device trades for its own token.
//!
//! Device-code pairing ([`crate::pairing`]) starts on the new device and waits
//! for a human to approve it. A ticket runs the other way round: the owner is
//! already signed in to this node, asks it for a ticket, and shows that to the
//! device. The approval happened when the ticket was made, so the device needs
//! one call and no second confirmation.
//!
//! - `POST /api/pair/tickets` is protected and owner only. It records what the
//!   ticket may grant and returns the ticket once.
//! - `POST /api/pair/redeem` is public, because the device has no credential
//!   yet. It consumes the ticket and returns a token of the same kind
//!   device-code pairing issues: its own [`PairedClient`] record, stored only as
//!   a hash, listed in `GET /api/pair/clients` and revoked on its own.
//!
//! A ticket is 32 random bytes, lives [`PAIR_TICKET_TTL_SECS`] and works once.
//! Only its SHA-256 is kept, in memory: a ticket that does not survive a
//! restart is correct, because the owner can ask for another.
//!
//! This module sits beside the device-code handlers and uses only the public
//! functions of [`crate::pairing`]. Saving a new client is therefore a load
//! followed by a save (two lock takes). Redeems are serialized among
//! themselves by [`ISSUE_LOCK`].

use crate::authorization::{Capability, CapabilitySet, GrantConstraints};
use crate::pairing::{PairedClient, PAIRED_CLIENT_SCHEMA_VERSION};
use std::sync::Mutex;

mod rate_limit;
mod routes;
#[cfg(test)]
mod routes_tests;
#[cfg(test)]
mod tests;

pub(in crate::server) use routes::*;

/// How long a ticket can be redeemed, in seconds. Long enough to point a phone
/// at a QR code, short enough that a photo of the code is soon worthless.
const PAIR_TICKET_TTL_SECS: u64 = 120;

/// Cap on tickets waiting to be redeemed, the same idea as
/// `pairing::MAX_PENDING_REQUESTS`. A new ticket is refused at the cap instead
/// of pushing out one that a person may be scanning right now.
const MAX_PENDING_TICKETS: usize = 32;

const TICKET_PREFIX: &str = "rypt_";
/// Device tokens carry the prefix device-code pairing uses, so every paired
/// client presents the same kind of bearer.
const TOKEN_PREFIX: &str = "ryup_";
const UNKNOWN_CLIENT_NAME: &str = "Unknown client";
const MAX_CLIENT_NAME_CHARS: usize = 64;

/// The two access classes a ticket can ask for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
enum PairTicketAccess {
    /// Chat, workflows and tools. Node settings stay with the owner.
    Chat,
    /// Full owner access for one device. Not issued yet, see [`grant_for`].
    OwnerDevice,
}

/// Body of `POST /api/pair/tickets`. Every field is optional: an empty object
/// asks for a chat ticket with every chat capability and no expiry.
#[derive(Debug, Default, serde::Deserialize)]
pub(in crate::server) struct PairTicketRequest {
    #[serde(default)]
    access: Option<PairTicketAccess>,
    /// Capabilities for the device. May narrow the access class, never widen it.
    #[serde(default)]
    scopes: Option<CapabilitySet>,
    #[serde(default)]
    constraints: Option<GrantConstraints>,
    /// Unix seconds at which the device token stops working. Not the lifetime
    /// of the ticket, which is always [`PAIR_TICKET_TTL_SECS`].
    #[serde(default)]
    expires_at: Option<u64>,
    /// Name for the device when the device itself sends none.
    #[serde(default)]
    client_hint: Option<String>,
}

/// What the device gets when it redeems the ticket.
#[derive(Clone)]
struct TicketGrant {
    scopes: CapabilitySet,
    constraints: GrantConstraints,
    expires_at: Option<u64>,
    client_hint: Option<String>,
}

struct PendingTicket {
    /// SHA-256 hex of the ticket. The plaintext exists only in the reply to
    /// the owner who asked for it.
    ticket_sha256: String,
    created_at: u64,
    grant: TicketGrant,
}

impl PendingTicket {
    fn is_expired(&self, now: u64) -> bool {
        now.saturating_sub(self.created_at) >= PAIR_TICKET_TTL_SECS
    }
}

/// Tickets waiting to be redeemed. At most [`MAX_PENDING_TICKETS`] entries.
static TICKETS: Mutex<Vec<PendingTicket>> = Mutex::new(Vec::new());

/// Serializes the load and save of one redeem against other redeems.
static ISSUE_LOCK: Mutex<()> = Mutex::new(());

fn with_tickets<T>(action: impl FnOnce(&mut Vec<PendingTicket>) -> T) -> T {
    let mut tickets = TICKETS.lock().unwrap_or_else(|error| error.into_inner());
    action(&mut tickets)
}

/// The capabilities of the `chat` access class: the set a normal interactive
/// client asks for in device-code pairing (`INTERACTIVE_PAIRING_CAPABILITIES`
/// in `packages/core-client/src/pairing.ts`).
fn chat_access_scopes() -> CapabilitySet {
    CapabilitySet::new([
        Capability::ChatRead,
        Capability::ChatWrite,
        Capability::AgentsRead,
        Capability::WorkflowsRead,
        Capability::WorkflowsRun,
        Capability::ToolsRead,
        Capability::ToolsExec,
        Capability::MemoryRead,
        Capability::MemoryWrite,
        Capability::FilesRead,
        Capability::FilesWrite,
        Capability::GatewayRoute,
    ])
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CreateTicketError {
    OwnerDeviceUnavailable,
    ScopesNotAllowed,
    ExpiryInPast,
    TooManyPending,
}

/// Check a request and turn it into the grant its ticket will carry.
///
/// `owner_device` is refused. A paired token always resolves to a paired
/// principal with a capability set, and owner-only routes accept the owner
/// credential alone, so a device with full access needs a change to the
/// authorization model first.
fn grant_for(request: PairTicketRequest, now: u64) -> Result<TicketGrant, CreateTicketError> {
    if request.access == Some(PairTicketAccess::OwnerDevice) {
        return Err(CreateTicketError::OwnerDeviceUnavailable);
    }
    let ceiling = chat_access_scopes();
    let scopes = request.scopes.unwrap_or_else(|| ceiling.clone());
    if scopes.is_empty() || !scopes.is_subset_of(&ceiling) {
        return Err(CreateTicketError::ScopesNotAllowed);
    }
    if request
        .expires_at
        .is_some_and(|expires_at| expires_at <= now)
    {
        return Err(CreateTicketError::ExpiryInPast);
    }
    Ok(TicketGrant {
        scopes,
        constraints: request.constraints.unwrap_or_default().normalized(),
        expires_at: request.expires_at,
        client_hint: request.client_hint.as_deref().and_then(clean_client_name),
    })
}

/// Record a ticket for `grant` and return its plaintext, the only time it
/// leaves this module.
fn create_ticket(grant: TicketGrant, now: u64) -> Result<String, CreateTicketError> {
    let ticket = random_secret(TICKET_PREFIX);
    let pending = PendingTicket {
        ticket_sha256: crate::pairing::hash_token(&ticket),
        created_at: now,
        grant,
    };
    with_tickets(|tickets| {
        tickets.retain(|waiting| !waiting.is_expired(now));
        if tickets.len() >= MAX_PENDING_TICKETS {
            return Err(CreateTicketError::TooManyPending);
        }
        tickets.push(pending);
        Ok(ticket)
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RedeemError {
    /// Wrong, expired or already used. Callers must not tell these apart.
    Invalid,
    /// The ticket was right but the new client could not be saved.
    NotSaved,
}

/// A freshly paired device. Deliberately not `Debug`, so the token cannot end
/// up in a log line or a panic message by accident.
struct RedeemedDevice {
    token: String,
    client_id: String,
    scopes: CapabilitySet,
    expires_at: Option<u64>,
}

/// Remove and return the live ticket that matches `ticket`, if any.
fn take_ticket(ticket: &str, now: u64) -> Option<PendingTicket> {
    let presented = crate::pairing::hash_token(ticket);
    with_tickets(|tickets| {
        tickets.retain(|waiting| !waiting.is_expired(now));
        let mut found = None;
        // No early exit: every waiting ticket is compared, so the time taken
        // does not show whether or where one matched.
        for (index, waiting) in tickets.iter().enumerate() {
            if digests_match(&waiting.ticket_sha256, &presented) {
                found = Some(index);
            }
        }
        found.map(|index| tickets.remove(index))
    })
}

/// Trade a ticket for a device token. The ticket is consumed before the token
/// exists, so two redeems of one ticket can never both succeed.
fn redeem_ticket(
    ticket: &str,
    client_name: Option<&str>,
    now: u64,
) -> Result<RedeemedDevice, RedeemError> {
    let Some(pending) = take_ticket(ticket, now) else {
        return Err(RedeemError::Invalid);
    };
    // The device access itself can run out while the ticket waits.
    if pending
        .grant
        .expires_at
        .is_some_and(|expires_at| expires_at <= now)
    {
        return Err(RedeemError::Invalid);
    }

    let name = client_name
        .and_then(clean_client_name)
        .or_else(|| pending.grant.client_hint.clone())
        .unwrap_or_else(|| UNKNOWN_CLIENT_NAME.to_owned());
    let token = random_secret(TOKEN_PREFIX);
    let token_sha256 = crate::pairing::hash_token(&token);
    let client_id = format!("pc_{}", &token_sha256[..16]);
    let client = PairedClient {
        schema_version: PAIRED_CLIENT_SCHEMA_VERSION,
        id: client_id.clone(),
        name,
        token_sha256,
        created_at: now,
        last_seen: 0,
        granted_scopes: pending.grant.scopes.clone(),
        constraints: pending.grant.constraints.clone(),
        expires_at: pending.grant.expires_at,
        revoked_at: None,
    };
    if let Err(error) = save_new_client(client) {
        tracing::error!(%error, "pairing: a redeemed ticket was not turned into a device because saving failed");
        // The device got no token, so the ticket goes back and a retry inside
        // its original lifetime still works.
        with_tickets(|tickets| tickets.push(pending));
        return Err(RedeemError::NotSaved);
    }
    tracing::info!(paired_client_id = %client_id, "pairing: ticket redeemed for a new device");
    Ok(RedeemedDevice {
        token,
        client_id,
        scopes: pending.grant.scopes,
        expires_at: pending.grant.expires_at,
    })
}

/// Add one client to the paired-client store.
fn save_new_client(client: PairedClient) -> std::io::Result<()> {
    let _serialized = ISSUE_LOCK.lock().unwrap_or_else(|error| error.into_inner());
    let mut clients = crate::pairing::load_paired_clients();
    clients.clients.push(client);
    crate::pairing::save_paired_clients(&clients)
}

/// A 256-bit random secret, hex-encoded behind `prefix`.
fn random_secret(prefix: &str) -> String {
    use rand::RngCore;
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    let hex: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
    format!("{prefix}{hex}")
}

/// Constant-time comparison of two hex digests.
fn digests_match(left: &str, right: &str) -> bool {
    let (left, right) = (left.as_bytes(), right.as_bytes());
    if left.len() != right.len() {
        return false;
    }
    let mut difference: u8 = 0;
    for (a, b) in left.iter().zip(right.iter()) {
        difference |= a ^ b;
    }
    difference == 0
}

/// A device name fit to show in the Devices list: no control or text-direction
/// characters, at most [`MAX_CLIENT_NAME_CHARS`] characters. `None` when
/// nothing readable is left. The name is display only and never trusted.
fn clean_client_name(value: &str) -> Option<String> {
    let kept: String = value
        .trim()
        .chars()
        .filter(|character| !character.is_control() && !is_direction_control(*character))
        .take(MAX_CLIENT_NAME_CHARS)
        .collect();
    let kept = kept.trim();
    if kept.is_empty() {
        None
    } else {
        Some(kept.to_owned())
    }
}

fn is_direction_control(character: char) -> bool {
    matches!(
        character,
        '\u{061c}' | '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'
    )
}

/// Serialize the tests that drive the process-wide ticket table, and empty it
/// and the attempt counters of the redeem route.
#[cfg(test)]
fn lock_tickets_for_test() -> std::sync::MutexGuard<'static, ()> {
    static TEST_LOCK: Mutex<()> = Mutex::new(());
    let guard = TEST_LOCK.lock().unwrap_or_else(|error| error.into_inner());
    with_tickets(|tickets| tickets.clear());
    rate_limit::REDEEM_LIMITER.clear();
    guard
}
