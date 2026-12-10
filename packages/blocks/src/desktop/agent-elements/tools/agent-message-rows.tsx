import {
	ArrowDown01Icon,
	ArrowRight02Icon,
	RefreshIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type LiteralMessage, useLiteralMessages } from "@ryu/i18n/react";
import { Button } from "@ryu/ui/components/button.tsx";
import { cn } from "@ryu/ui/lib/utils";
import { memo, useState } from "react";
import type { AgentMessageContext, AgentMessageIdentity } from "../types.ts";
import type {
	AgentExchangeRow,
	AgentExchangeState,
} from "./agent-message-thread.ts";
import { IdentityAvatar, identityFor } from "./agent-message-tool.tsx";

/** Text longer than this folds behind "Show all". */
const LONG_TEXT = 280;

function stateLabel(tl: LiteralMessage, state: AgentExchangeState): string {
	switch (state) {
		case "sending":
			return tl("Sending…");
		case "failed":
			return tl("Not delivered");
		case "queued":
			return tl("Queued");
		case "no-reply":
			return tl("No reply yet");
		case "waiting":
			return tl("Waiting for a reply");
		case "replied":
			return tl("Replied");
		default:
			return tl("Delivered");
	}
}

/** The longer line under the names: what the state means for this recipient. */
function stateDetail(
	tl: LiteralMessage,
	row: AgentExchangeRow,
	recipient: string
): string | null {
	switch (row.view.state) {
		case "failed":
			return row.entry.payload.refused === "hop_limit"
				? tl(
						"This message was not sent: it would have been one more relay between agents than the limit allows."
					)
				: tl("This message did not reach {recipient}.", { recipient });
		case "queued":
			return tl("{recipient} reads it at the start of its next turn.", {
				recipient,
			});
		case "no-reply":
			return tl("{recipient} has read it and has not replied.", { recipient });
		case "waiting":
			return tl("{recipient} has not replied yet.", { recipient });
		default:
			return null;
	}
}

const STATE_TONE: Record<AgentExchangeState, string> = {
	delivered: "bg-muted text-muted-foreground",
	failed: "bg-destructive/10 text-status-destructive",
	"no-reply": "bg-muted text-muted-foreground",
	queued: "bg-muted text-muted-foreground",
	replied: "bg-success/10 text-status-success",
	sending: "bg-muted text-muted-foreground",
	waiting: "bg-warning/10 text-status-warning",
};

function StateChip({ state }: { state: AgentExchangeState }) {
	const tl = useLiteralMessages();
	return (
		<span
			className={cn(
				"ms-auto shrink-0 rounded-full px-2 py-0.5 font-medium text-xs",
				STATE_TONE[state],
				state === "sending" && "motion-safe:animate-pulse"
			)}
			data-testid="agent-message-state"
		>
			{stateLabel(tl, state)}
		</span>
	);
}

function Party({ identity }: { identity: AgentMessageIdentity }) {
	return (
		<span
			className="flex min-w-0 items-center gap-1.5"
			data-agent-id={identity.id}
		>
			<IdentityAvatar className="size-5" identity={identity} />
			<span className="truncate font-medium text-foreground text-sm">
				{identity.name}
			</span>
		</span>
	);
}

/** Text written by an agent, as written; a long one folds to three lines
 * behind "Show all". */
export function ClampedText({
	testId,
	text,
}: {
	testId?: string;
	text: string;
}) {
	const tl = useLiteralMessages();
	const long = text.length > LONG_TEXT;
	const [open, setOpen] = useState(false);
	return (
		<div className="flex min-w-0 flex-col items-start gap-1">
			<p
				className={cn(
					"wrap-break-word w-full min-w-0 whitespace-pre-wrap text-foreground text-sm",
					long && !open && "line-clamp-3"
				)}
				data-testid={testId}
				dir="auto"
			>
				{text}
			</p>
			{long ? (
				<Button
					aria-expanded={open}
					onClick={() => setOpen((value) => !value)}
					radius="pill"
					size="micro"
					variant="ghost-muted"
				>
					{open ? tl("Show less") : tl("Show all")}
				</Button>
			) : null}
		</div>
	);
}

/**
 * One agent-to-agent message in the transcript: who sent it to whom, what it
 * said, where it is now, and the reply once the peer has sent one.
 */
export const AgentMessageRow = memo(function AgentMessageRow({
	context,
	row,
	sender,
}: {
	context?: AgentMessageContext;
	row: AgentExchangeRow;
	sender: AgentMessageIdentity;
}) {
	const tl = useLiteralMessages();
	const recipient = identityFor(row.peer, context);
	const detail = stateDetail(tl, row, recipient.name);
	return (
		<li
			className="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-card px-3 py-2.5"
			data-state={row.view.state}
			data-testid="agent-message-row"
		>
			<div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
				<span className="sr-only">
					{tl("Message from {sender} to {recipient}", {
						recipient: recipient.name,
						sender: sender.name,
					})}
				</span>
				<span
					aria-hidden="true"
					className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"
				>
					<Party identity={sender} />
					<HugeiconsIcon
						className="size-3.5 shrink-0 text-muted-foreground rtl:-scale-x-100"
						icon={ArrowRight02Icon}
					/>
					<Party identity={recipient} />
				</span>
				<StateChip state={row.view.state} />
			</div>
			<ClampedText testId="agent-message-text" text={row.entry.payload.text} />
			{detail ? (
				<p
					className={cn(
						"wrap-break-word text-xs",
						row.view.state === "failed"
							? "text-status-destructive"
							: "text-muted-foreground"
					)}
					data-testid="agent-message-detail"
				>
					{detail}
				</p>
			) : null}
			{row.view.replies.map((reply) => (
				<div
					className="flex min-w-0 flex-col gap-1 border-border border-s-2 ps-3"
					data-testid="agent-message-reply-row"
					key={`${reply.seq}:${reply.text}`}
				>
					<span className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs">
						<IdentityAvatar className="size-4" identity={recipient} />
						<span className="truncate">
							{tl("{recipient} replied", { recipient: recipient.name })}
						</span>
					</span>
					<p
						className="wrap-break-word min-w-0 whitespace-pre-wrap text-foreground text-sm"
						dir="auto"
					>
						{reply.text}
					</p>
				</div>
			))}
		</li>
	);
});

/** The "Show messages" switch that sits beside the line of a folded run. */
export function AgentMessageRowsToggle({
	controls,
	expanded,
	onToggle,
}: {
	controls: string;
	expanded: boolean;
	onToggle: () => void;
}) {
	const tl = useLiteralMessages();
	return (
		<Button
			aria-controls={controls}
			aria-expanded={expanded}
			data-testid="agent-messages-toggle"
			onClick={onToggle}
			radius="pill"
			size="micro"
			variant="ghost-muted"
		>
			<span>{expanded ? tl("Hide messages") : tl("Show messages")}</span>
			<HugeiconsIcon
				aria-hidden="true"
				className={cn(
					"size-3.5 transition-transform motion-reduce:transition-none",
					expanded && "rotate-180"
				)}
				icon={ArrowDown01Icon}
			/>
		</Button>
	);
}

/** The rows of one run, as a list the "Messaged N agents" line opens in place. */
export function AgentMessageRows({
	context,
	id,
	loading = false,
	onRefresh,
	rows,
}: {
	context?: AgentMessageContext;
	id?: string;
	loading?: boolean;
	/** Reads the stored replies again; absent when nothing can still change. */
	onRefresh?: () => void;
	rows: readonly AgentExchangeRow[];
}) {
	const tl = useLiteralMessages();
	return (
		<div
			className="flex min-w-0 flex-col items-start gap-1.5 ps-6"
			data-testid="agent-message-rows"
			id={id}
		>
			<ul
				aria-label={tl("Messages to other agents")}
				className="m-0 flex w-full min-w-0 list-none flex-col gap-1.5 p-0"
			>
				{rows.map((row) => (
					<AgentMessageRow
						context={context}
						key={row.entry.key}
						row={row}
						sender={identityFor(row.self, context)}
					/>
				))}
			</ul>
			{onRefresh ? (
				<Button
					data-testid="agent-messages-refresh"
					disabled={loading}
					onClick={onRefresh}
					radius="pill"
					size="micro"
					variant="ghost-muted"
				>
					<HugeiconsIcon
						aria-hidden="true"
						className={cn("size-3.5", loading && "motion-safe:animate-spin")}
						icon={RefreshIcon}
					/>
					<span>{tl("Check for replies")}</span>
				</Button>
			) : null}
		</div>
	);
}
