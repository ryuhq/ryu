"use client";

// The subagent group of the transcript: one card for a run of delegated work,
// a row per subagent, and each row opens to that subagent's task, final reply
// and steps.
//
// Everything on screen comes from `buildSubagentGroup`, which reads the stored
// message parts. The only state this file keeps is which rows are open, so a
// reloaded conversation shows the same rows with the same replies.

import {
	ArrowDown01Icon,
	Cancel01Icon,
	Loading03Icon,
	StopIcon,
	Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type LiteralMessage, useLiteralMessages } from "@ryu/i18n/react";
import { cn } from "@ryu/ui/lib/utils";
import { useId, useMemo, useState } from "react";
import { Markdown } from "../markdown.tsx";
import {
	buildSubagentGroup,
	type SubagentRow,
	type SubagentStatus,
	type SubagentStep,
} from "./subagent-group-model.ts";
import type { Loose } from "./subagent-group-read.ts";
import { formatToolDuration, useToolElapsed } from "./tool-timing.tsx";

export interface SubagentGroupProps {
	/** The Task and Agent call parts of this run, in transcript order. */
	calls: readonly Loose[];
	/** "streaming" while the message these parts belong to is still arriving. */
	chatStatus?: string;
	/** Every part of the message: the calls' steps and replies are among them. */
	parts: readonly unknown[];
}

function statusWord(tl: LiteralMessage, status: SubagentStatus): string {
	if (status === "working") {
		return tl("Working");
	}
	if (status === "done") {
		return tl("Done");
	}
	return status === "failed" ? tl("Failed") : tl("Stopped");
}

function StatusMark({ status }: { status: SubagentStatus }) {
	if (status === "working") {
		return (
			<HugeiconsIcon
				aria-hidden="true"
				className="size-4 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none"
				icon={Loading03Icon}
			/>
		);
	}
	if (status === "done") {
		return (
			<HugeiconsIcon
				aria-hidden="true"
				className="size-4 shrink-0 text-status-success"
				icon={Tick02Icon}
			/>
		);
	}
	return (
		<HugeiconsIcon
			aria-hidden="true"
			className={cn(
				"size-4 shrink-0",
				status === "failed"
					? "text-status-destructive"
					: "text-muted-foreground"
			)}
			icon={status === "failed" ? Cancel01Icon : StopIcon}
		/>
	);
}

function StepLine({ step }: { step: SubagentStep }) {
	return (
		<li
			className="flex min-w-0 items-baseline gap-2 text-xs"
			data-state={step.state}
			data-testid="subagent-group-step"
		>
			<span
				className={cn(
					"shrink-0 font-medium",
					step.state === "failed"
						? "text-status-destructive"
						: "text-foreground"
				)}
			>
				{step.label}
			</span>
			{step.detail ? (
				<span
					className="wrap-break-word min-w-0 text-muted-foreground"
					data-ryu-i18n="off"
				>
					{step.detail}
				</span>
			) : null}
			{step.state === "failed" ? <span className="sr-only">Failed</span> : null}
		</li>
	);
}

/** What an opened row shows: the task, the reply or the error, the steps. */
function SubagentDetail({ id, row }: { id: string; row: SubagentRow }) {
	const tl = useLiteralMessages();
	const ended = row.status !== "working";
	return (
		<div
			className="ms-4 flex min-w-0 flex-col gap-3 border-border border-s ps-4 pt-1 pb-3"
			data-testid="subagent-group-detail"
			id={id}
		>
			{row.prompt ? (
				<div className="flex min-w-0 flex-col gap-1">
					<p className="font-medium text-muted-foreground text-xs">Task</p>
					<p
						className="wrap-break-word max-h-40 overflow-y-auto whitespace-pre-wrap text-sm"
						data-ryu-i18n="off"
						data-testid="subagent-group-task"
					>
						{row.prompt}
					</p>
				</div>
			) : null}
			{row.reply ? (
				<div className="flex min-w-0 flex-col gap-1">
					<p className="font-medium text-muted-foreground text-xs">Reply</p>
					<div className="min-w-0 text-sm" data-testid="subagent-group-reply">
						<Markdown content={row.reply} />
					</div>
				</div>
			) : null}
			{row.error ? (
				<p
					className="wrap-break-word whitespace-pre-wrap text-sm text-status-destructive"
					data-ryu-i18n="off"
					data-testid="subagent-group-error"
				>
					{row.error}
				</p>
			) : null}
			{ended && !(row.reply || row.error) ? (
				<p
					className="text-muted-foreground text-sm"
					data-testid="subagent-group-note"
				>
					{row.status === "done"
						? tl("The subagent finished without a reply.")
						: tl("The subagent stopped before it finished.")}
				</p>
			) : null}
			{row.steps.length > 0 ? (
				<div className="flex min-w-0 flex-col gap-1">
					<p className="font-medium text-muted-foreground text-xs">
						{tl("{count, plural, one {# step} other {# steps}}", {
							count: row.steps.length,
						})}
					</p>
					<ol className="m-0 flex list-none flex-col gap-1 p-0">
						{row.steps.map((step) => (
							<StepLine key={step.id} step={step} />
						))}
					</ol>
				</div>
			) : null}
		</div>
	);
}

function SubagentRowView({
	onToggle,
	open,
	row,
}: {
	onToggle: () => void;
	open: boolean;
	row: SubagentRow;
}) {
	const tl = useLiteralMessages();
	const detailId = useId();
	const working = row.status === "working";
	// Ticks against Core's start stamp while the subagent runs. A closed call
	// shows Core's own measurement, the same number live and after a reload.
	const elapsedMs = useToolElapsed(working, row.startedAt ?? undefined);
	const shownMs = row.durationMs ?? (working ? elapsedMs : null);
	const duration = shownMs === null ? "" : formatToolDuration(shownMs);
	const title =
		row.title || (working ? tl("Running subagent") : tl("Subagent completed"));
	return (
		<li
			className="min-w-0"
			data-status={row.status}
			data-testid="subagent-group-row"
		>
			<button
				aria-controls={open ? detailId : undefined}
				aria-expanded={open}
				className="flex w-full min-w-0 items-start gap-2 rounded-lg px-2 py-1.5 text-start outline-none transition-colors hover:bg-muted focus-visible:bg-muted"
				onClick={onToggle}
				type="button"
			>
				<span className="flex h-5 shrink-0 items-center">
					<StatusMark status={row.status} />
				</span>
				<span className="flex min-w-0 flex-1 flex-col gap-0.5">
					<span
						className="wrap-break-word font-medium text-sm leading-5"
						data-ryu-i18n={row.title ? "off" : undefined}
						data-testid="subagent-group-title"
					>
						{title}
					</span>
					<span className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs">
						<span
							className={
								row.status === "failed"
									? "text-status-destructive"
									: "text-muted-foreground"
							}
							data-testid="subagent-group-status"
						>
							{statusWord(tl, row.status)}
						</span>
						{row.kind ? (
							<span
								className="wrap-break-word min-w-0 text-muted-foreground"
								data-ryu-i18n="off"
								data-testid="subagent-group-kind"
							>
								{row.kind}
							</span>
						) : null}
					</span>
				</span>
				{duration ? (
					<span
						className="flex h-5 shrink-0 items-center whitespace-nowrap text-muted-foreground text-xs tabular-nums"
						data-testid="subagent-group-duration"
					>
						{duration}
					</span>
				) : null}
				<span className="flex h-5 shrink-0 items-center">
					<HugeiconsIcon
						aria-hidden="true"
						className={cn(
							"size-3.5 text-muted-foreground transition-transform motion-reduce:transition-none",
							open ? "rotate-180" : undefined
						)}
						icon={ArrowDown01Icon}
					/>
				</span>
			</button>
			{open ? <SubagentDetail id={detailId} row={row} /> : null}
		</li>
	);
}

/**
 * A run of subagent calls, drawn as one group. Two or more rows get a header
 * that says how many ran and how many have finished; one row stands alone.
 */
export function SubagentGroup({
	calls,
	chatStatus,
	parts,
}: SubagentGroupProps) {
	const tl = useLiteralMessages();
	const live = chatStatus === "streaming";
	const group = useMemo(
		() => buildSubagentGroup(calls, parts, live),
		[calls, parts, live]
	);
	const [openRows, setOpenRows] = useState<ReadonlySet<string>>(new Set());
	const toggle = (id: string) => {
		setOpenRows((current) => {
			const next = new Set(current);
			if (!next.delete(id)) {
				next.add(id);
			}
			return next;
		});
	};

	const count = group.rows.length;
	if (count === 0) {
		return null;
	}
	const summary = group.working
		? tl("Running {count, plural, one {# subagent} other {# subagents}}", {
				count,
			})
		: tl("Ran {count, plural, one {# subagent} other {# subagents}}", {
				count,
			});
	return (
		<section
			aria-label={summary}
			className="w-full min-w-0 rounded-xl border border-border bg-card p-1 text-card-foreground"
			data-state={group.working ? "working" : "settled"}
			data-testid="subagent-group"
		>
			{count > 1 ? (
				<header className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-2 pt-1.5 pb-1">
					<span
						className="font-medium text-sm"
						data-testid="subagent-group-summary"
					>
						{summary}
					</span>
					<span
						className="text-muted-foreground text-xs tabular-nums"
						data-testid="subagent-group-progress"
					>
						{tl(
							"{finished} of {count, plural, one {# subagent} other {# subagents}} finished",
							{ count, finished: group.finished }
						)}
					</span>
				</header>
			) : null}
			<ul className="m-0 flex list-none flex-col p-0">
				{group.rows.map((row) => (
					<SubagentRowView
						key={row.id}
						onToggle={() => toggle(row.id)}
						open={openRows.has(row.id)}
						row={row}
					/>
				))}
			</ul>
		</section>
	);
}
