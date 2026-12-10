// apps/desktop/src/lib/compute-share-availability.ts
//
// Release gate for Compute and Share, the exchange surfaces at `/compute` and
// `/share`. No lease, provider-enrollment, metering or payout backend exists
// yet, so the surfaces could only show a preview whose actions do nothing.
// They stay hidden for everyone in this release, including accounts where the
// `ui.compute_share` rollout flag is on: the sidebar buttons, their Customize
// rows and the command palette entries are dropped, and a restored tab or deep
// link that reaches either route moves on to Chat.
//
// Re-enabling is a single flip here once the exchange control plane ships; the
// rollout flag then decides who sees the surfaces again.

/** Whether Compute and Share ship in this release. */
export const COMPUTE_SHARE_ENABLED = false as boolean;
