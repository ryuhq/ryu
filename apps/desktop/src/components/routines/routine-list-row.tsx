// apps/desktop/src/components/routines/routine-list-row.tsx
//
// One routine row, shared by the Routines page and the agent editor's
// Triggers tab: status, name, agent, the schedule in plain words, the next
// and last run, a switch that pauses or resumes without opening the editor,
// and a small menu with Run now, Edit and Delete. The name is the row's
// button: clicking anywhere on the row opens the routine.
//
// Only an agent routine can be paused, run or deleted here. A workflow's
// schedule trigger belongs to its workflow: the row is read-only and its one
// action opens the workflow (a manual run from here would skip the workflow's
// approval step). A system job has no action at all.

import { MoreHorizontalIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useLiteralMessages } from "@ryu/i18n/react";
import { Badge } from "@ryu/ui/components/badge.tsx";
import { Button } from "@ryu/ui/components/button.tsx";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@ryu/ui/components/dropdown-menu.tsx";
import { Switch } from "@ryu/ui/components/switch.tsx";
import { formatDateTime, useTimezoneRevision } from "@ryu/ui/lib/timezone.ts";
import type { ReactNode } from "react";
import {
	formatLastRun,
	type RoutineStatus,
} from "@/src/components/agents/AgentRoutinesPanel-model.ts";
import { StatusPill } from "@/src/components/agents/AgentRoutinesPanel-status-pill.tsx";
import type { ScheduledJob } from "@/src/lib/api/schedules.ts";
import {
	type RoutineKind,
	routineRowActions,
} from "@/src/lib/routines/routines-model.ts";
import {
	routineScheduleSentence,
	routineScheduleTitle,
} from "@/src/lib/routines/schedule-preset.ts";

export interface RoutineListRowProps {
	/** Avatar and name of the agent, when the list spans several agents. */
	agent?: { avatar: ReactNode; name: string } | null;
	disabled?: boolean;
	job: ScheduledJob;
	kind: RoutineKind;
	nextRun: Date | null;
	onDelete: () => void;
	onEdit: () => void;
	onEnabledChange: (enabled: boolean) => void;
	onRun: () => void;
	running: boolean;
	status: RoutineStatus;
	testId?: string;
	/** Extra content under the row, such as the 24-hour run timeline. */
	timeline?: ReactNode;
	toggling: boolean;
	/** The workflow's name for a workflow schedule trigger. */
	workflowName?: string;
}

function Separator() {
	return (
		<span aria-hidden="true" className="text-muted-foreground/60">
			·
		</span>
	);
}

export function RoutineListRow({
	agent,
	disabled = false,
	job,
	kind,
	nextRun,
	onDelete,
	onEdit,
	onEnabledChange,
	onRun,
	running,
	status,
	testId = "routine-row",
	timeline,
	toggling,
	workflowName,
}: RoutineListRowProps) {
	const tl = useLiteralMessages();
	// The sentence names the routine's zone when it is not the display zone.
	useTimezoneRevision();
	const name = kind === "workflow" && workflowName ? workflowName : job.name;
	const { menu, toggle } = routineRowActions(kind, job);
	// The name opens the routine's editor, or a workflow trigger's workflow.
	const canOpen = menu.includes("edit") || menu.includes("open-workflow");
	// The switch also passes its event details; callers get the value only.
	const setEnabled = (enabled: boolean) => onEnabledChange(enabled);
	return (
		<div
			className="group/routine relative border-border border-b py-3 last:border-b-0"
			data-routine-id={job.id}
			data-testid={testId}
			role="listitem"
		>
			<div className="flex items-start gap-3">
				<div className="min-w-0 flex-1">
					<div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
						<button
							className="min-w-0 max-w-full truncate rounded-sm text-start font-medium text-sm outline-none after:absolute after:inset-0 after:content-[''] focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
							disabled={!canOpen}
							onClick={onEdit}
							title={name}
							type="button"
						>
							{name}
						</button>
						{kind === "workflow" ? (
							<Badge variant="secondary">Workflow</Badge>
						) : null}
						{kind === "system" ? (
							<Badge variant="outline">System</Badge>
						) : null}
						<StatusPill status={status} />
						{running ? (
							<span className="text-muted-foreground text-xs">Running…</span>
						) : null}
					</div>
					<p className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 text-detail text-muted-foreground">
						{agent ? (
							<>
								<span className="relative z-10 inline-flex min-w-0 items-center gap-1">
									{agent.avatar}
									<span className="truncate" title={agent.name}>
										{agent.name}
									</span>
								</span>
								<Separator />
							</>
						) : null}
						{/* Above the row's click area, so the raw schedule can be hovered. */}
						<span
							className="relative z-10"
							data-testid="routine-schedule"
							title={routineScheduleTitle(job.schedule)}
						>
							{routineScheduleSentence(job.schedule, tl)}
						</span>
						{job.target.type === "agent" && kind === "agent" ? (
							<>
								<Separator />
								<span>
									{job.target.conversationId
										? "Persistent chat"
										: "New chat each run"}
								</span>
							</>
						) : null}
						{nextRun ? (
							<>
								<Separator />
								<span className="tabular-nums">
									{tl("Next {when}", {
										when: formatDateTime(nextRun, {
											dateStyle: "medium",
											timeStyle: "short",
										}),
									})}
								</span>
							</>
						) : null}
						<Separator />
						<span>{formatLastRun(job)}</span>
					</p>
				</div>
				{toggle || menu.length > 0 ? (
					<div className="relative z-10 flex shrink-0 items-center gap-1">
						{toggle ? (
							<Switch
								aria-label={tl("{name} is active", { name: job.name })}
								checked={job.enabled}
								disabled={disabled || toggling}
								onCheckedChange={setEnabled}
								size="sm"
							/>
						) : null}
						{menu.length > 0 ? (
							<DropdownMenu>
								<DropdownMenuTrigger
									render={
										<Button
											aria-label={tl("Actions for {name}", { name })}
											disabled={disabled}
											size="icon-sm"
											variant="ghost-muted"
										/>
									}
								>
									<HugeiconsIcon icon={MoreHorizontalIcon} size={16} />
								</DropdownMenuTrigger>
								<DropdownMenuContent align="end" className="min-w-40">
									{menu.includes("run") ? (
										<DropdownMenuItem disabled={running} onClick={onRun}>
											Run now
										</DropdownMenuItem>
									) : null}
									{menu.includes("edit") ? (
										<DropdownMenuItem onClick={onEdit}>Edit</DropdownMenuItem>
									) : null}
									{menu.includes("open-workflow") ? (
										<DropdownMenuItem onClick={onEdit}>
											Open workflow
										</DropdownMenuItem>
									) : null}
									{menu.includes("delete") ? (
										<>
											<DropdownMenuSeparator />
											<DropdownMenuItem
												onClick={onDelete}
												variant="destructive"
											>
												Delete
											</DropdownMenuItem>
										</>
									) : null}
								</DropdownMenuContent>
							</DropdownMenu>
						) : null}
					</div>
				) : null}
			</div>
			{timeline ? <div className="relative z-10 mt-2">{timeline}</div> : null}
		</div>
	);
}
