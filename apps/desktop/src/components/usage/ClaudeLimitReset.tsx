"use client";

// The "Reset limit on Claude" action of a Claude subscription account that is
// at its five hour or weekly limit. A reset can be used only on Claude's own
// signed-in page, so this opens that page in the browser and says so. Ryu
// cannot see whether the account has a reset, so it shows no count. When the
// user comes back, "Check again" lets Core read the account's usage from
// Claude once more; only a reading without a used-up window brings the
// account back. The same block serves the usage row, the pool view and chat.

import { useLiteralMessages } from "@ryu/i18n/react";
import { Button } from "@ryu/ui/components/button.tsx";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { openExternal } from "@/lib/tauri-bridge.ts";
import { useActiveNode } from "@/src/hooks/useActiveNode.ts";
import {
	CLAUDE_USAGE_URL,
	type LimitRecheck,
	recheckAccountLimit,
} from "@/src/lib/api/claude-limit-reset.ts";
import { toTarget } from "@/src/lib/api/client.ts";
import { subscriptionQueryKeys } from "@/src/lib/api/usage.ts";
import { formatExpiryDate } from "@/src/lib/expiry.ts";

type Translate = ReturnType<typeof useLiteralMessages>;

/** The sentence for what Claude reported, or for a check that failed. */
export function recheckMessage(
	result: LimitRecheck | null,
	tl: Translate
): string {
	if (result?.state === "usable") {
		return tl(
			"Claude reports usage left for this account. Ryu uses it again from the next message."
		);
	}
	if (result?.state === "limited") {
		return result.limitedUntil
			? tl(
					"Claude still reports this account at its limit, until {time}. Nothing was changed.",
					{ time: formatExpiryDate(result.limitedUntil) }
				)
			: tl(
					"Claude still reports this account at its limit. Nothing was changed."
				);
	}
	return tl(
		"Ryu could not read this account's usage from Claude. Nothing was changed. Try again in a moment."
	);
}

export function ClaudeLimitReset({
	accountId,
	accountLabel,
	openUrl = openExternal,
	providerId,
}: {
	accountId: string;
	accountLabel: string;
	/** Opens a page in the user's browser; tests pass their own. */
	openUrl?: (url: string) => Promise<void>;
	providerId: string;
}) {
	const tl = useLiteralMessages();
	const node = useActiveNode();
	const target = useMemo(
		() => toTarget(node),
		[node.token, node.url, node.userJwt]
	);
	const queryClient = useQueryClient();
	const [opened, setOpened] = useState(false);
	const [openFailed, setOpenFailed] = useState(false);
	const check = useMutation({
		mutationFn: () => recheckAccountLimit(target, providerId, accountId),
		onSuccess: (result) => {
			if (result.state !== "usable") {
				return;
			}
			// Every surface that shows this account reads its usage again: the
			// provider lists and the one account's reading in chat.
			for (const queryKey of [
				subscriptionQueryKeys.all(target),
				subscriptionQueryKeys.reading(target, providerId, accountId),
			]) {
				queryClient.invalidateQueries({ queryKey }).catch(() => undefined);
			}
		},
	});
	const open = async () => {
		check.reset();
		try {
			await openUrl(CLAUDE_USAGE_URL);
			setOpenFailed(false);
		} catch {
			setOpenFailed(true);
		}
		// The check stays available either way: the page can be opened by hand.
		setOpened(true);
	};
	const settled = check.isSuccess || check.isError;
	return (
		<div
			className="flex flex-col gap-2 rounded-md border border-border p-3"
			data-testid={`claude-limit-reset-${accountId}`}
		>
			<p className="text-muted-foreground text-xs">
				{tl(
					"A limit reset can be used only on Claude's own page. This opens Claude's usage settings in your browser. Sign in there as {account} and choose \"Reset for free\" if Claude offers it. Ryu cannot see whether this account has a reset left.",
					{ account: accountLabel }
				)}
			</p>
			<div className="flex flex-wrap items-center gap-2">
				<Button
					disabled={check.isPending}
					onClick={() => {
						open().catch(() => undefined);
					}}
					size="sm"
					type="button"
					variant="outline"
				>
					{tl("Reset limit on Claude")}
				</Button>
				{opened ? (
					<Button
						disabled={check.isPending}
						onClick={() => check.mutate()}
						size="sm"
						type="button"
					>
						{tl("Check again")}
					</Button>
				) : null}
			</div>
			{openFailed ? (
				<p className="text-status-destructive text-xs" role="alert">
					{tl("Could not open your browser. Go to {url} yourself.", {
						url: CLAUDE_USAGE_URL,
					})}
				</p>
			) : null}
			{settled ? (
				<p
					className={
						check.data?.state === "usable"
							? "text-status-success text-xs"
							: "text-muted-foreground text-xs"
					}
					data-testid="claude-limit-reset-result"
					role="status"
				>
					{recheckMessage(check.data ?? null, tl)}
				</p>
			) : null}
		</div>
	);
}
