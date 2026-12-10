// apps/desktop/src/components/settings/AccountPoolLiveSessions.tsx
//
// Live sessions per account of one pool: how many conversations and subagents
// Core has on each account right now. With subagents spread over a pool the
// numbers are close to each other; one account that carries nearly all of them
// is the account that reaches its usage limit first. Core counts a session on
// an account for 15 minutes after its last request and reports only accounts
// that have one, so an account that is absent from the report shows 0.
//
// Shown only on a Core that reports the counts (`liveSessions` in the pool
// list). The count belongs to the account, not to the pool: an account that
// sits in two pools shows the same number in both.

import { formatNumber } from "@ryu/ui/lib/number-format.ts";
import {
	type AccountPool,
	type AccountPoolCatalog,
	type AccountPoolMember,
	liveSessionsOn,
	memberKey,
} from "@/src/lib/api/account-pools.ts";

/** One line of the list: an account of the pool and its live sessions. */
export interface PoolLiveSessions {
	key: string;
	label: string;
	sessions: number;
}

/**
 * Every account of `pool` in the pool's own order with its live sessions.
 * `labelOf` names a saved account; an account that is no longer saved keeps
 * its id as the name, so its sessions stay visible.
 */
export function poolLiveSessions(
	catalog: AccountPoolCatalog,
	pool: AccountPool,
	labelOf: (member: AccountPoolMember) => string | undefined
): PoolLiveSessions[] {
	return pool.accounts.map((member) => ({
		key: memberKey(member),
		label: labelOf(member) ?? member.accountId,
		sessions: liveSessionsOn(catalog, member),
	}));
}

export function AccountPoolLiveSessions({
	catalog,
	labelOf,
	pool,
}: {
	catalog: AccountPoolCatalog;
	labelOf: (member: AccountPoolMember) => string | undefined;
	pool: AccountPool;
}) {
	if (!Array.isArray(catalog.liveSessions) || pool.accounts.length === 0) {
		return null;
	}
	const rows = poolLiveSessions(catalog, pool, labelOf);
	return (
		<div className="mt-1 text-muted-foreground text-xs" data-live-sessions="">
			<p>Live sessions per account</p>
			<dl className="flex flex-wrap gap-x-3 gap-y-0.5">
				{rows.map((row) => (
					<div className="flex min-w-0 max-w-full gap-1" key={row.key}>
						<dt className="truncate" data-ryu-i18n="off" translate="no">
							{row.label}
						</dt>
						<dd
							className={
								row.sessions > 0
									? "font-medium text-foreground tabular-nums"
									: "tabular-nums"
							}
						>
							{formatNumber(row.sessions)}
						</dd>
					</div>
				))}
			</dl>
		</div>
	);
}
