import { UserGroupIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type LiteralMessage, useLiteralMessages } from "@ryu/i18n/react";
import { Marker, MarkerContent, MarkerIcon } from "@ryu/ui/components/marker";
import { cn } from "@ryu/ui/lib/utils";
import { memo, useMemo } from "react";
import type { AgentMessageContext } from "../types.ts";
import { ClampedText } from "./agent-message-rows.tsx";
import { IdentityAvatar, identityFor } from "./agent-message-tool.tsx";
import {
	type DelegateFanoutPart,
	type DelegateFanoutView,
	type DelegateTaskRow,
	type DelegateTaskState,
	readDelegateFanout,
} from "./delegate-fanout-logic.ts";

function stateLabel(tl: LiteralMessage, state: DelegateTaskState): string {
	switch (state) {
		case "running":
			return tl("Running");
		case "failed":
			return tl("Failed");
		case "stopped":
			return tl("Stopped");
		default:
			return tl("Done");
	}
}

const STATE_TONE: Record<DelegateTaskState, string> = {
	done: "bg-success/10 text-status-success",
	failed: "bg-destructive/10 text-status-destructive",
	running: "bg-muted text-muted-foreground",
	stopped: "bg-muted text-muted-foreground",
};

function title(tl: LiteralMessage, view: DelegateFanoutView): string {
	const count = view.rows.length;
	if (count === 0) {
		if (view.state === "running") {
			return tl("Delegating tasks…");
		}
		return view.state === "done"
			? tl("Delegated tasks")
			: tl("Couldn't delegate the tasks");
	}
	switch (view.state) {
		case "running":
			return tl(
				"{count, plural, one {Delegating # task} other {Delegating # tasks}}",
				{ count }
			);
		case "stopped":
			return tl(
				"{count, plural, one {Delegation of # task stopped} other {Delegation of # tasks stopped}}",
				{ count }
			);
		case "failed":
			return tl(
				"{count, plural, one {Couldn't delegate # task} other {Couldn't delegate # tasks}}",
				{ count }
			);
		default:
			return tl(
				"{count, plural, one {Delegated # task} other {Delegated # tasks}}",
				{ count }
			);
	}
}

function TaskRow({
	context,
	row,
}: {
	context?: AgentMessageContext;
	row: DelegateTaskRow;
}) {
	const tl = useLiteralMessages();
	const identity = row.agentId ? identityFor(row.agentId, context) : null;
	const name =
		identity?.name ??
		tl("Sub-agent {number}", { number: String(row.index + 1) });
	return (
		<li
			className="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-card px-3 py-2.5"
			data-state={row.state}
			data-testid="delegate-fanout-row"
		>
			<div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
				<span className="flex min-w-0 items-center gap-1.5">
					<IdentityAvatar
						className="size-5"
						identity={identity ?? { id: `sub-agent-${row.index + 1}`, name }}
					/>
					<span className="truncate font-medium text-foreground text-sm">
						{name}
					</span>
				</span>
				<span
					className={cn(
						"ms-auto shrink-0 rounded-full px-2 py-0.5 font-medium text-xs",
						STATE_TONE[row.state],
						row.state === "running" && "motion-safe:animate-pulse"
					)}
					data-testid="delegate-fanout-state"
				>
					{stateLabel(tl, row.state)}
				</span>
			</div>
			<p
				className="wrap-break-word line-clamp-3 min-w-0 whitespace-pre-wrap text-muted-foreground text-xs"
				data-testid="delegate-fanout-task"
				dir="auto"
				title={row.task}
			>
				{row.task}
			</p>
			{row.output ? (
				<div className="min-w-0 border-border border-s-2 ps-3">
					<ClampedText testId="delegate-fanout-result" text={row.output} />
				</div>
			) : null}
			{row.error ? (
				<p
					className="wrap-break-word min-w-0 whitespace-pre-wrap text-status-destructive text-xs"
					data-testid="delegate-fanout-error"
					dir="auto"
				>
					{row.error}
				</p>
			) : null}
		</li>
	);
}

/**
 * A `delegate.fanout` call in the transcript: a line that says how many tasks
 * were handed out and how they ended, and one row per task with the sub-agent,
 * the task, its state and its result or error.
 */
export const DelegateFanoutTool = memo(function DelegateFanoutTool({
	chatStatus,
	context,
	part,
}: {
	chatStatus?: string;
	context?: AgentMessageContext;
	part: DelegateFanoutPart;
}) {
	const tl = useLiteralMessages();
	const view = useMemo(
		() => readDelegateFanout(part, chatStatus),
		[part, chatStatus]
	);
	const partlyFailed = view.state === "done" && view.failed > 0;
	return (
		<div
			className="flex min-w-0 flex-col gap-1.5"
			data-state={view.state}
			data-testid="delegate-fanout"
		>
			<Marker
				size="compact"
				spacing="activity"
				tone={view.state === "failed" ? "destructive" : "default"}
			>
				<MarkerIcon>
					<HugeiconsIcon className="size-3.5" icon={UserGroupIcon} />
				</MarkerIcon>
				<MarkerContent
					className="flex min-w-0 flex-wrap items-center"
					spacing="compact"
				>
					<span>{title(tl, view)}</span>
					{partlyFailed ? (
						<span className="text-status-destructive">
							{tl("· {failed} failed", { failed: view.failed })}
						</span>
					) : null}
				</MarkerContent>
			</Marker>
			{view.error ? (
				<p
					className="wrap-break-word min-w-0 ps-6 text-status-destructive text-xs"
					data-testid="delegate-fanout-call-error"
					dir="auto"
				>
					{view.error}
				</p>
			) : null}
			{view.rows.length > 0 ? (
				<ul
					aria-label={tl("Delegated tasks")}
					className="m-0 flex min-w-0 list-none flex-col gap-1.5 p-0 ps-6"
				>
					{view.rows.map((row) => (
						<TaskRow context={context} key={row.index} row={row} />
					))}
				</ul>
			) : null}
		</div>
	);
});
