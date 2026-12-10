//! English sources for the refusals of the pairing ticket routes
//! (`POST /api/pair/tickets` and `POST /api/pair/redeem`).
//!
//! Same shape as the templates in [`super`]: each `*_MESSAGE` is a
//! [`Template`](crate::i18n::Template) built with `format!`, written as a whole
//! sentence. They are re-exported from [`super`], so callers keep using
//! `i18n::messages::NAME_MESSAGE`.
//!
//! The handlers render them in the caller's language into the `error` field
//! and send a stable `code` beside it, so a client can also show its own copy.
//! None of them takes an argument: a refusal never repeats the ticket, the
//! token or the device name it was given.
#![allow(clippy::useless_format)]

use super::Template;

/// One answer for a wrong, an expired and an already used ticket, so the reply
/// does not tell a guesser whether a ticket ever existed.
pub const PAIRING_TICKET_INVALID_MESSAGE: Template = |_| {
    format!(
        "This pairing code is not valid. It may have expired or already been used. Get a new code on the computer and try again."
    )
};
pub const PAIRING_TICKET_RATE_LIMITED_MESSAGE: Template =
    |_| format!("Too many pairing attempts. Wait a minute and try again.");
pub const PAIRING_TICKET_TOO_MANY_PENDING_MESSAGE: Template =
    |_| format!("Too many pairing codes are waiting to be used. Wait two minutes and try again.");
pub const PAIRING_TICKET_OWNER_DEVICE_UNAVAILABLE_MESSAGE: Template = |_| {
    format!(
        "Full access for a paired device is not available yet. Pair the device with chat access instead."
    )
};
pub const PAIRING_TICKET_SCOPES_NOT_ALLOWED_MESSAGE: Template =
    |_| format!("Chat access cannot include the requested permissions.");
pub const PAIRING_TICKET_EXPIRY_IN_PAST_MESSAGE: Template =
    |_| format!("The end time for the device access must be in the future.");
pub const PAIRING_TICKET_NOT_SAVED_MESSAGE: Template =
    |_| format!("The paired device could not be saved. Try again.");

/// Every template in this module, for the catalog round-trip test; add each
/// new `*_MESSAGE` here too.
#[cfg(test)]
pub(super) const ALL: &[Template] = &[
    PAIRING_TICKET_INVALID_MESSAGE,
    PAIRING_TICKET_RATE_LIMITED_MESSAGE,
    PAIRING_TICKET_TOO_MANY_PENDING_MESSAGE,
    PAIRING_TICKET_OWNER_DEVICE_UNAVAILABLE_MESSAGE,
    PAIRING_TICKET_SCOPES_NOT_ALLOWED_MESSAGE,
    PAIRING_TICKET_EXPIRY_IN_PAST_MESSAGE,
    PAIRING_TICKET_NOT_SAVED_MESSAGE,
];
