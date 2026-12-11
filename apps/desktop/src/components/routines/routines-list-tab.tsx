// apps/desktop/src/components/routines/routines-list-tab.tsx
//
// The Routines tab: every routine of every agent in one list, in two groups
// (Active, Paused), with one agent filter when more than one agent has
// routines. No search and no other filter, on purpose.

import { PlusSignIcon, Time04Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Button } from "@ryu/ui/components/button.tsx";
import { Label } from "@ryu/ui/components/label.tsx";
import {
	NativeSelect,
	NativeSelectOption,
} from "@ryu/ui/components/native-select.tsx";
import { useMemo, useState } from "react";
import {
	type RoutineStatus,
	statusForJob,
} from "@/src/components/agents/AgentRoutinesPanel-model.ts";
import { QuietEmpty } from "@/src/components/agents/shared/quiet-empty.tsx";
import { AgentAvatar, engineForAgent } from "@/src/lib/agent-logos.tsx";
import type { AgentSummary } from "@/src/lib/api/agents.ts";
import type { ScheduledJob } from "@/src/lib/api/schedules.ts";
import {
	filterRoutinesByAgent,
	groupRoutines,
	nextRunAt,
	routineAgentId,
	routineAgentIds,
	routineKind,
} from "@/src/lib/routines/routines-model.ts";
import { RoutineListRow } from "./routine-list-row.tsx";
import type { RoutineActions } from "./use-routine-actions.tsx";

const ALL_AGENTS = "";
const MINUTE_MS = 60_000;

function rowStatus(job: ScheduledJob, nextRun: Date | null): RoutineStatus {
	const status = statusForJob(job, []);
	return status === "none" && nextRun ? "scheduled" : status;
}

export function RoutinesListTab({
	actions,
	agentsById,
	jobs,
	onEdit,
	onNew,
	workflowNames,
}: {
	actions: RoutineActions;
	agentsById: ReadonlyMap<string, AgentSummary>;
	/** The routines to list, system jobs already filtered by the page. */
	jobs: readonly ScheduledJob[];
	onEdit: (job: ScheduledJob) => void;
	onNew: () => void;
	workflowNames: ReadonlyMap<string, string>;
}) {
	const [agentFilter, setAgentFilter] = useState(ALL_AGENTS);
	const agentIds = useMemo(() => routineAgentIds(jobs), [jobs]);
	const filter = agentIds.includes(agentFilter) ? agentFilter : ALL_AGENTS;
	const groups = useMemo(
		() =>
			groupRoutines(
				filterRoutinesByAgent(jobs, filter === ALL_AGENTS ? null : filter)
			),
		[jobs, filter]
	);
	// Finding a cron's next fire is the costly part of a row, so it is worked
	// out once per list and minute, not on every render of the page (typing in
	// the open editor renders the page on each keystroke).
	const minute = Math.floor(Date.now() / MINUTE_MS);
	const nextRuns = useMemo(() => {
		const now = new Date(minute * MINUTE_MS);
		return new Map(
			jobs.map((job): [string, Date | null] => [job.id, nextRunAt(job, now)])
		);
	}, [jobs, minute]);
	// Group headings show only when both groups exist; one group needs none.
	const bothGroups = groups.active.length > 0 && groups.paused.length > 0;

	if (jobs.length === 0) {
		return (
			<QuietEmpty
				action={
					<Button onClick={onNew} size="sm" variant="outline">
						<HugeiconsIcon className="size-4" icon={PlusSignIcon} />
						New routine
					</Button>
				}
				description="Let an agent work on its own, on a schedule you choose."
				icon={Time04Icon}
				title="No routines yet."
			/>
		);
	}

	const renderRow = (job: ScheduledJob) => {
		const kind = routineKind(job);
		const agentId = routineAgentId(job);
		const agent = agentId ? agentsById.get(agentId) : undefined;
		const nextRun = nextRuns.get(job.id) ?? null;
		return (
			<RoutineListRow
				agent={
					agent
						? {
								avatar: (
									<AgentAvatar
										className="size-4 shrink-0 rounded-full"
										engine={engineForAgent(agent)}
										glyph={agent.avatarGlyph}
										size="16px"
									/>
								),
								name: agent.name,
							}
						: null
				}
				job={job}
				key={job.id}
				kind={kind}
				nextRun={nextRun}
				onDelete={() => actions.requestDelete(job)}
				onEdit={() => onEdit(job)}
				onEnabledChange={(enabled) => actions.setEnabled(job, enabled)}
				onRun={() => actions.run(job)}
				running={actions.runningIds.has(job.id)}
				status={rowStatus(job, nextRun)}
				toggling={actions.togglingIds.has(job.id)}
				workflowName={
					job.target.type === "workflow"
						? workflowNames.get(job.target.workflowId)
						: undefined
				}
			/>
		);
	};

	return (
		<div className="flex flex-col gap-5" data-testid="routines-list">
			{agentIds.length > 1 ? (
				<div className="flex items-center gap-2">
					<Label htmlFor="routines-agent-filter">Agent</Label>
					<NativeSelect
						className="w-56 max-w-full"
						id="routines-agent-filter"
						onChange={(event) => setAgentFilter(event.target.value)}
						value={filter}
					>
						<NativeSelectOption value={ALL_AGENTS}>
							All agents
						</NativeSelectOption>
						{agentIds.map((id) => (
							<NativeSelectOption key={id} value={id}>
								{agentsById.get(id)?.name ?? id}
							</NativeSelectOption>
						))}
					</NativeSelect>
				</div>
			) : null}
			{groups.active.length > 0 ? (
				<section aria-labelledby="routines-group-active">
					<h2
						className={
							bothGroups
								? "mb-1 font-medium text-muted-foreground text-xs"
								: "sr-only"
						}
						id="routines-group-active"
					>
						Active
					</h2>
					<div className="flex flex-col" role="list">
						{groups.active.map(renderRow)}
					</div>
				</section>
			) : null}
			{groups.paused.length > 0 ? (
				<section aria-labelledby="routines-group-paused">
					<h2
						className={
							bothGroups
								? "mb-1 font-medium text-muted-foreground text-xs"
								: "sr-only"
						}
						id="routines-group-paused"
					>
						Paused
					</h2>
					<div className="flex flex-col" role="list">
						{groups.paused.map(renderRow)}
					</div>
				</section>
			) : null}
		</div>
	);
}
