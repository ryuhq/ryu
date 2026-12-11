// apps/desktop/src/components/chat/ChatClaudeLimitReset.tsx
//
// The limit message of a chat. When the conversation runs on a Claude
// subscription account whose usage reading has a used-up window, this names
// the account and offers the "Reset limit on Claude" action under the
// composer. It reads state, not error text: Core says which account the
// conversation runs on, and the account's own usage reading says whether it is
// at a limit. Anything else (another provider, an API key, an account with
// usage left, an account Core cannot name) shows nothing.

import { useLiteralMessages } from "@ryu/i18n/react";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { ClaudeLimitReset } from "@/src/components/usage/ClaudeLimitReset.tsx";
import { useActiveNode } from "@/src/hooks/useActiveNode.ts";
import {
	useConversationProviderAccount,
	useProviderAccountUsage,
} from "@/src/hooks/useProviderAccountUsage.ts";
import { useSubscriptions } from "@/src/hooks/useSubscriptions.ts";
import {
	CLAUDE_SUBSCRIPTION_PROVIDER_ID,
	type LimitedAccount,
	limitResetOffered,
} from "@/src/lib/api/claude-limit-reset.ts";
import { toTarget } from "@/src/lib/api/client.ts";
import {
	type ConversationProviderAccount,
	type ProviderUsageReading,
	type SubscriptionsSnapshot,
	subscriptionQueryKeys,
	usageSnapshotFromReading,
} from "@/src/lib/api/usage.ts";

/** The saved Claude account id a conversation runs on, when Core names one. */
export function chatClaudeAccountId(
	account: ConversationProviderAccount | null
): string | null {
	return account?.providerId === CLAUDE_SUBSCRIPTION_PROVIDER_ID &&
		account.source !== "unknown"
		? account.accountId
		: null;
}

/**
 * The account to offer the reset action for in a chat, or `null`. The saved
 * account's kind comes from the account list, its limit from its own reading.
 */
export function chatLimitedAccount(
	accountId: string | null,
	snapshot: SubscriptionsSnapshot | undefined,
	reading: ProviderUsageReading | null
): LimitedAccount | null {
	if (!(accountId && reading)) {
		return null;
	}
	const saved = snapshot?.providers
		.find(
			(provider) => provider.providerId === CLAUDE_SUBSCRIPTION_PROVIDER_ID
		)
		?.accounts.find((account) => account.accountId === accountId);
	if (
		!(
			saved &&
			limitResetOffered({
				kind: saved.kind,
				providerId: CLAUDE_SUBSCRIPTION_PROVIDER_ID,
				snapshot: usageSnapshotFromReading(reading),
			})
		)
	) {
		return null;
	}
	return {
		accountId,
		label: saved.label ?? reading.accountLabel ?? accountId,
		providerId: CLAUDE_SUBSCRIPTION_PROVIDER_ID,
	};
}

export function ChatClaudeLimitReset({
	conversationId,
	enabled,
	turnFailed,
}: {
	conversationId: string | null;
	enabled: boolean;
	/** The last turn ended in an error, which may have been a limit answer. */
	turnFailed: boolean;
}) {
	const tl = useLiteralMessages();
	const node = useActiveNode();
	const target = useMemo(
		() => toTarget(node),
		[node.token, node.url, node.userJwt]
	);
	const queryClient = useQueryClient();
	const accountId = chatClaudeAccountId(
		useConversationProviderAccount(conversationId, enabled)
	);
	const onClaude = enabled && accountId !== null;
	const accounts = useSubscriptions({
		enabled: onClaude,
		providerId: CLAUDE_SUBSCRIPTION_PROVIDER_ID,
		usage: "none",
	});
	const reading = useProviderAccountUsage(
		onClaude ? CLAUDE_SUBSCRIPTION_PROVIDER_ID : null,
		accountId,
		onClaude
	);
	// A failed turn may have been the limit answer: read the account again.
	useEffect(() => {
		if (!(turnFailed && accountId)) {
			return;
		}
		queryClient
			.invalidateQueries({
				queryKey: subscriptionQueryKeys.reading(
					target,
					CLAUDE_SUBSCRIPTION_PROVIDER_ID,
					accountId
				),
			})
			.catch(() => undefined);
	}, [accountId, queryClient, target, turnFailed]);
	const limited = chatLimitedAccount(accountId, accounts.data, reading);
	if (!limited) {
		return null;
	}
	return (
		<div
			className="flex shrink-0 flex-col gap-1.5 px-4 pb-3"
			data-testid="chat-claude-limit-reset"
		>
			<p className="text-status-destructive text-xs" role="status">
				{tl("{account} is at its usage limit.", { account: limited.label })}
			</p>
			<ClaudeLimitReset
				accountId={limited.accountId}
				accountLabel={limited.label}
				providerId={limited.providerId}
			/>
		</div>
	);
}
