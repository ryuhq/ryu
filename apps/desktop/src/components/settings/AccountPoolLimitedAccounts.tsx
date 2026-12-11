// apps/desktop/src/components/settings/AccountPoolLimitedAccounts.tsx
//
// Under one account pool: the Claude subscription accounts of that pool whose
// latest usage reading has a used-up window, each with the "Reset limit on
// Claude" action. A pool without such an account shows nothing here. The
// reading comes from Core's subscriptions snapshot in `cached` mode, so
// opening the pool settings never waits on Claude.

import { useLiteralMessages } from "@ryu/i18n/react";
import { ClaudeLimitReset } from "@/src/components/usage/ClaudeLimitReset.tsx";
import { useSubscriptions } from "@/src/hooks/useSubscriptions.ts";
import type { AccountPoolMember } from "@/src/lib/api/account-pools.ts";
import {
	CLAUDE_SUBSCRIPTION_PROVIDER_ID,
	type LimitedAccount,
	limitedAccounts,
} from "@/src/lib/api/claude-limit-reset.ts";
import type { SubscriptionsSnapshot } from "@/src/lib/api/usage.ts";

/** The pool's Claude subscription accounts that are at a limit right now. */
export function limitedPoolAccounts(
	members: AccountPoolMember[],
	snapshot: SubscriptionsSnapshot | undefined
): LimitedAccount[] {
	return limitedAccounts(snapshot, (providerId, accountId) =>
		members.some(
			(member) =>
				member.providerId === providerId && member.accountId === accountId
		)
	);
}

export function AccountPoolLimitedAccounts({
	members,
}: {
	members: AccountPoolMember[];
}) {
	const tl = useLiteralMessages();
	const query = useSubscriptions({
		enabled: members.some(
			(member) => member.providerId === CLAUDE_SUBSCRIPTION_PROVIDER_ID
		),
		providerId: CLAUDE_SUBSCRIPTION_PROVIDER_ID,
		usage: "cached",
	});
	const limited = limitedPoolAccounts(members, query.data);
	if (limited.length === 0) {
		return null;
	}
	return (
		<ul className="flex w-full flex-col gap-2">
			{limited.map((account) => (
				<li className="flex flex-col gap-1.5" key={account.accountId}>
					<p className="text-status-destructive text-xs">
						{tl("{account} is at its usage limit.", { account: account.label })}
					</p>
					<ClaudeLimitReset
						accountId={account.accountId}
						accountLabel={account.label}
						providerId={account.providerId}
					/>
				</li>
			))}
		</ul>
	);
}
