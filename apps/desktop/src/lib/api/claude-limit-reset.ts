// apps/desktop/src/lib/api/claude-limit-reset.ts
//
// The limit reset of a Claude subscription, as far as Ryu can take part in it.
//
// Anthropic gives eligible plans a limit reset now and then. It can be used
// only on a signed-in Claude surface (Settings, Usage, "Reset for free" on the
// web, in Claude Desktop or in the mobile apps). There is no API for it, and
// nothing outside that page shows whether an account has one, how many, or
// when it expires. So Ryu never claims a reset happened and never counts them.
// It opens Claude's usage page, and afterwards asks Core to read the account's
// usage again (`POST .../limit-recheck`). Core forgets the account's limit
// only when that fresh reading shows no used-up window.

import { z } from "zod";
import { type ApiTarget, request } from "./client.ts";
import {
	type SubscriptionsSnapshot,
	type UsageSnapshot,
	usageSnapshotFromReading,
} from "./usage.ts";

/** The only provider whose accounts can hold a limit reset. */
export const CLAUDE_SUBSCRIPTION_PROVIDER_ID = "claude-pro-max";

/** Claude's own usage settings, where "Reset for free" is offered. */
export const CLAUDE_USAGE_URL = "https://claude.ai/settings/usage";

/**
 * What Claude reports right now: `usable` (no used-up window, Core cleared
 * the limit), `limited` (still at a limit, nothing changed) or `unknown` (no
 * fresh reading, nothing changed).
 */
export type LimitRecheckState = "usable" | "limited" | "unknown";

export interface LimitRecheck {
	cleared: boolean;
	/** RFC 3339 reset of the used-up window, when Claude names one. */
	limitedUntil: string | null;
	state: LimitRecheckState;
}

const recheckSchema = z.looseObject({
	cleared: z.boolean().catch(false),
	limitedUntil: z.string().nullish(),
	state: z.enum(["usable", "limited", "unknown"]).catch("unknown"),
});

interface LimitResetCandidate {
	kind: string;
	providerId: string;
	snapshot: Pick<UsageSnapshot, "available" | "windows"> | null;
}

/**
 * Whether the reset action is shown for an account: a Claude subscription
 * login whose latest reading has a used-up window. Everything else hides it:
 * other providers, API keys, and accounts that are not at a limit.
 */
export function limitResetOffered(account: LimitResetCandidate): boolean {
	return (
		account.providerId === CLAUDE_SUBSCRIPTION_PROVIDER_ID &&
		account.kind === "oauth" &&
		account.snapshot?.available === true &&
		account.snapshot.windows.some((window) => window.usedPercent >= 100)
	);
}

/** One account the reset action is offered for, with the label to show. */
export interface LimitedAccount {
	accountId: string;
	label: string;
	providerId: string;
}

/**
 * The accounts of a subscriptions snapshot the reset action is offered for,
 * narrowed by `wanted` (the members of a pool, or the account of a chat). An
 * account without a usage reading is never listed: nothing is known about it.
 */
export function limitedAccounts(
	snapshot: SubscriptionsSnapshot | undefined,
	wanted: (providerId: string, accountId: string) => boolean
): LimitedAccount[] {
	const limited: LimitedAccount[] = [];
	for (const provider of snapshot?.providers ?? []) {
		for (const account of provider.accounts) {
			if (
				wanted(provider.providerId, account.accountId) &&
				account.usage &&
				limitResetOffered({
					kind: account.kind,
					providerId: provider.providerId,
					snapshot: usageSnapshotFromReading(account.usage),
				})
			) {
				limited.push({
					accountId: account.accountId,
					label: account.label ?? account.accountId,
					providerId: provider.providerId,
				});
			}
		}
	}
	return limited;
}

/**
 * Ask Core to read the account's usage from Claude again. A node whose Core
 * has no such route answers 404, which the caller shows as "could not check".
 */
export async function recheckAccountLimit(
	target: ApiTarget,
	providerId: string,
	accountId: string,
	signal?: AbortSignal
): Promise<LimitRecheck> {
	const parsed = await request(
		target,
		`/api/pi-config/providers/${encodeURIComponent(providerId)}/accounts/${encodeURIComponent(accountId)}/limit-recheck`,
		{ method: "POST", signal },
		recheckSchema
	);
	return {
		cleared: parsed.state === "usable" && parsed.cleared,
		limitedUntil: parsed.limitedUntil ?? null,
		state: parsed.state,
	};
}
