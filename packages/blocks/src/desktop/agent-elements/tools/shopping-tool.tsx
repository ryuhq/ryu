import { useLiteralMessages } from "@ryu/i18n/react";
import { memo } from "react";
import { GenericTool } from "./generic-tool.tsx";
import { ShortlistCard, type ShortlistFollowUp } from "./shopping-card.tsx";
import { shortlistFromInput } from "./shopping-tool.ts";

export { isShoppingShortlistPart } from "./shopping-tool.ts";

/**
 * Inline card for `shopping.shortlist`, the products the agent found, for the
 * user to compare. The user's choice goes back to the agent through
 * `onFollowUp` as their next message, and the user opens the store and pays
 * there themselves. Without a follow-up channel the card is read-only.
 */
export const ShoppingTool = memo(function ShoppingTool({
	onFollowUp,
	part,
}: {
	onFollowUp?: ShortlistFollowUp;
	part: { input?: unknown; state?: string; toolCallId?: string };
}) {
	const tl = useLiteralMessages();
	const streaming = part.state === "input-streaming";
	// Core rejected the call (the agent sees the error), for example for a link
	// that is not a public https store page: never offer links Core refused.
	const rejected = part.state === "output-error";
	const shortlist =
		streaming || rejected ? null : shortlistFromInput(part.input);
	if (!shortlist) {
		if (streaming) {
			return (
				<GenericTool isPending title={tl("Putting together a shortlist")} />
			);
		}
		// Core rejects the same malformed shapes, so the agent already sees the
		// error; keep the row quiet rather than drawing a half card.
		return (
			<GenericTool
				isError={rejected}
				isPending={false}
				title={tl("Shopping shortlist")}
			/>
		);
	}
	return (
		<ShortlistCard
			onFollowUp={onFollowUp}
			shortlist={shortlist}
			toolCallId={part.toolCallId}
		/>
	);
});
