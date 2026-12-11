// The trailing status slot of a sidebar chat row. A chat list row is text only
// at rest, so this renders nothing for an idle, read chat. It shows one quiet
// mark only while something is actually happening: a small spinner for a live
// run, a status-coloured dot for a run that needs attention, or the accent dot
// for unread messages. On hover or focus it gives way to the row's single "..."
// menu, which holds pin, archive and every other row action.

import { useLiteralMessages } from "@ryu/i18n/react";
import { Spinner } from "@ryu/ui/components/spinner.tsx";
import {
	type ConversationRunStatusMeta,
	conversationRunStatusDescription,
} from "@/src/lib/conversation-run-status.ts";
import type { Conversation } from "@/types/chat.ts";

/** Hidden on hover and focus so the "..." menu takes the same slot. */
const STATUS_SLOT =
	"flex size-5 shrink-0 items-center justify-center group-focus-within/row:hidden group-hover/row:hidden";

export function ChatRowTrailing({
	animationsEnabled,
	conv,
	isRunning,
	isUnread,
	runStatus,
	unreadMessageCount,
}: {
	animationsEnabled: boolean;
	conv: Conversation;
	isRunning: boolean;
	isUnread: boolean;
	runStatus: ConversationRunStatusMeta | null;
	unreadMessageCount: number;
}) {
	const tl = useLiteralMessages();
	if (isRunning) {
		return (
			<span className={`${STATUS_SLOT} text-muted-foreground`}>
				<Spinner
					animated={animationsEnabled}
					aria-label={runStatus?.isRunning ? "Running" : "A session is running"}
					className="size-3"
				/>
			</span>
		);
	}
	if (runStatus?.needsAttention) {
		const description = conversationRunStatusDescription(runStatus, tl);
		return (
			<span className={STATUS_SLOT}>
				<span
					aria-label={description}
					className={`size-1.5 rounded-full ${
						conv.runStatus === "failed" ? "bg-destructive" : "bg-warning"
					}`}
					data-testid={`sidebar-attention-dot-${conv.id}`}
					role="img"
					title={description}
				/>
			</span>
		);
	}
	if (isUnread || unreadMessageCount > 0) {
		const label =
			unreadMessageCount > 0
				? tl(
						"{count, plural, one {# unread message} other {# unread messages}}",
						{ count: unreadMessageCount }
					)
				: tl("Unread");
		return (
			<span className={STATUS_SLOT}>
				<span
					aria-label={label}
					className="size-1.5 rounded-full bg-primary"
					data-testid={`sidebar-unread-dot-${conv.id}`}
					role="img"
					title={label}
				/>
			</span>
		);
	}
	return null;
}
