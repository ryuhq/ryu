// apps/desktop/src/components/routines/routines-history-tab.tsx
//
// The History tab: the recorded runs of every routine, newest first, with
// "Open in chat" when a run has a transcript. Chats a person had with an
// agent are not routine runs and stay out of this list. Each "Open in chat"
// button is named by its visible words and described by its routine's name.

import { Time04Icon } from "@hugeicons/core-free-icons";
import { useLiteralMessages } from "@ryu/i18n/react";
import { Button } from "@ryu/ui/components/button.tsx";
import { formatDateTime } from "@ryu/ui/lib/timezone.ts";
import { cn } from "@ryu/ui/lib/utils.ts";
import { useId, useMemo } from "react";
import { QuietEmpty } from "@/src/components/agents/shared/quiet-empty.tsx";
import { AgentAvatar, engineForAgent } from "@/src/lib/agent-logos.tsx";
import type { AgentSummary } from "@/src/lib/api/agents.ts";
import type { ScheduledJob } from "@/src/lib/api/schedules.ts";
import { buildRoutineRuns } from "@/src/lib/routines/routines-model.ts";

/** Core keeps up to 50 runs per routine; the tab shows the newest 200. */
const MAX_RUNS = 200;

export function RoutinesHistoryTab({
	agentsById,
	jobs,
	onOpenChat,
	workflowNames,
}: {
	agentsById: ReadonlyMap<string, AgentSummary>;
	jobs: readonly ScheduledJob[];
	onOpenChat: (conversationId: string) => void;
	workflowNames: ReadonlyMap<string, string>;
}) {
	const tl = useLiteralMessages();
	const listId = useId();
	const runs = useMemo(() => buildRoutineRuns(jobs).slice(0, MAX_RUNS), [jobs]);

	if (runs.length === 0) {
		return (
			<QuietEmpty
				description="Each time a routine runs, it appears here with a link to its chat."
				icon={Time04Icon}
				title="No runs yet."
			/>
		);
	}

	return (
		<div
			aria-label={tl("Routine runs")}
			className="flex flex-col"
			data-testid="routines-history"
			role="list"
		>
			{runs.map((run, index) => {
				const nameId = `${listId}-run-${index}`;
				const agent = run.agentId ? agentsById.get(run.agentId) : undefined;
				const name =
					(run.workflowId ? workflowNames.get(run.workflowId) : undefined) ??
					run.jobName;
				return (
					<div
						className="flex items-center gap-3 border-border border-b py-2.5 last:border-b-0"
						data-testid="routine-run-row"
						key={run.id}
						role="listitem"
					>
						<div className="min-w-0 flex-1">
							<div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
								<p
									className="truncate font-medium text-sm"
									id={nameId}
									title={name}
								>
									{name}
								</p>
								<span
									className={cn(
										"inline-flex items-center gap-1.5 text-xs",
										run.outcome === "failure"
											? "text-status-destructive"
											: "text-status-success"
									)}
									title={run.error ?? undefined}
								>
									<span
										aria-hidden="true"
										className={cn(
											"size-1.5 rounded-full",
											run.outcome === "failure" ? "bg-destructive" : "bg-success"
										)}
									/>
									{run.outcome === "failure" ? "Failed" : "Completed"}
								</span>
							</div>
							<p className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 text-detail text-muted-foreground">
								<span className="tabular-nums">
									{formatDateTime(run.startedAt, {
										dateStyle: "medium",
										timeStyle: "short",
									})}
								</span>
								{agent ? (
									<span className="inline-flex min-w-0 items-center gap-1">
										<AgentAvatar
											className="size-4 shrink-0 rounded-full"
											engine={engineForAgent(agent)}
											glyph={agent.avatarGlyph}
											size="16px"
										/>
										<span className="truncate" title={agent.name}>
											{agent.name}
										</span>
									</span>
								) : null}
							</p>
						</div>
						{run.conversationId ? (
							<Button
								aria-describedby={nameId}
								onClick={() => {
									if (run.conversationId) {
										onOpenChat(run.conversationId);
									}
								}}
								size="sm"
								variant="ghost"
							>
								Open in chat
							</Button>
						) : null}
					</div>
				);
			})}
		</div>
	);
}
