import {
	CheckmarkCircle02Icon,
	PlusSignIcon,
	Refresh01Icon,
	Time04Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useLiteralMessages } from "@ryu/i18n/react";
import { Button } from "@ryu/ui/components/button.tsx";
import {
	RunStatusTimeline,
	RunStatusTimelineLegend,
} from "@ryu/ui/components/run-status-timeline.tsx";
import { useMemo } from "react";
import { ErrorLine } from "@/src/components/agents/shared/error-line.tsx";
import { QuietEmpty } from "@/src/components/agents/shared/quiet-empty.tsx";
import { RoutineListRow } from "@/src/components/routines/routine-list-row.tsx";
import { useRoutineActions } from "@/src/components/routines/use-routine-actions.tsx";
import { useRoutineEditor } from "@/src/components/routines/use-routine-editor.tsx";
import { SettingsSection } from "@/src/components/settings/shared/settings-items.tsx";
import { useTabSelector } from "@/src/contexts/TabsContext.tsx";
import { useSchedules } from "@/src/hooks/useSchedules.ts";
import {
	buildCalendarEvents,
	buildRunStatusTimelineEntries,
	groupEventsByJob,
} from "@/src/lib/calendar/events.ts";
import {
	filterRoutinesByAgent,
	nextRunAt,
} from "@/src/lib/routines/routines-model.ts";
import {
	type RoutineStatus,
	statusForJob,
} from "./AgentRoutinesPanel-model.ts";
import { StatusPill } from "./AgentRoutinesPanel-status-pill.tsx";

export function AgentRoutinesPanel({
	agentId,
	disabled = false,
}: {
	agentId: string;
	disabled?: boolean;
}) {
	const tl = useLiteralMessages();
	const openTab = useTabSelector((state) => state.openTab);
	const { create, error, jobs, loading, reload, remove, runNow, update } =
		useSchedules();
	const editor = useRoutineEditor({
		create,
		disabled,
		fixedAgentId: agentId,
		update,
	});
	const actions = useRoutineActions({ remove, runNow, update });

	// The same routines the Routines page lists for this agent.
	const routines = useMemo(
		() => filterRoutinesByAgent(jobs, agentId),
		[agentId, jobs]
	);
	const { events, eventsByJob, overview, windowEnd, windowStart } =
		useMemo(() => {
			const now = new Date();
			const start = new Date(now.getTime() - 24 * 60 * 60 * 1000);
			const eventList = buildCalendarEvents(routines, start, now, tl);
			const grouped = groupEventsByJob(eventList);
			const statuses = routines.map((job) =>
				statusForJob(job, grouped.get(job.id) ?? [])
			);
			return {
				events: eventList,
				eventsByJob: grouped,
				overview: {
					failed: statuses.filter((status) => status === "failed").length,
					none: statuses.filter((status) => status === "none").length,
					operational: statuses.filter((status) => status === "operational")
						.length,
					paused: statuses.filter((status) => status === "paused").length,
					runs: eventList.filter((event) => event.kind === "past").length,
					scheduled: statuses.filter((status) => status === "scheduled").length,
				},
				windowEnd: now,
				windowStart: start,
			};
		}, [routines, tl]);
	const overallStatus: RoutineStatus =
		overview.failed > 0
			? "failed"
			: routines.length > 0 && overview.paused === routines.length
				? "paused"
				: overview.failed === 0 && overview.operational > 0
					? "operational"
					: overview.scheduled > 0
						? "scheduled"
						: "none";

	const openNew = () => editor.openNew();
	const openAllRoutines = () => openTab("/routines");

	return (
		<>
			<SettingsSection
				caption="Each run starts a fresh chat or appends to one persistent conversation."
				headerAction={
					<div className="flex items-center gap-1">
						<Button
							disabled={disabled || loading}
							onClick={() => reload()}
							size="sm"
							variant="ghost"
						>
							<HugeiconsIcon className="size-4" icon={Refresh01Icon} />
							Refresh
						</Button>
						<Button onClick={openAllRoutines} size="sm" variant="ghost">
							All routines
						</Button>
						<Button
							disabled={disabled}
							onClick={openNew}
							size="sm"
							variant="outline"
						>
							<HugeiconsIcon className="size-4" icon={PlusSignIcon} />
							New routine
						</Button>
					</div>
				}
				title="Routines"
			>
				<div className="flex flex-col gap-4" data-testid="agent-routines-panel">
					<div data-testid="agent-routines-overview">
						<div className="flex flex-col gap-3">
							<div className="flex flex-wrap items-start justify-between gap-3">
								<div>
									<div className="flex items-center gap-2">
										{overallStatus === "operational" ? (
											<HugeiconsIcon
												className="size-4 text-status-success"
												icon={CheckmarkCircle02Icon}
											/>
										) : null}
										<p className="font-medium text-sm">Routine health</p>
										<StatusPill status={overallStatus} />
									</div>
									<p className="mt-0.5 text-detail text-muted-foreground">
										{tl(
											"{routineCountLabel} {routineCount, plural, one {routine} other {routines}} · {runs} runs in the last 24 hours",
											{
												routineCount: routines.length,
												routineCountLabel: String(routines.length),
												runs: String(overview.runs),
											}
										)}
									</p>
								</div>
								<RunStatusTimelineLegend />
							</div>
							{(() => {
								return (
									<RunStatusTimeline
										ariaLabel="All agent routine status for the last 24 hours"
										endAt={windowEnd.getTime()}
										entries={buildRunStatusTimelineEntries(
											windowStart,
											windowEnd,
											events,
											tl
										)}
										nowAt={windowEnd.getTime()}
										showScale
										startAt={windowStart.getTime()}
									/>
								);
							})()}
							<p className="flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground text-xs tabular-nums">
								{overview.operational > 0 ? (
									<span>
										{tl("{operational} operational", {
											operational: String(overview.operational),
										})}
									</span>
								) : null}
								{overview.failed > 0 ? (
									<span className="text-status-destructive">
										{tl("{failed} failed", { failed: String(overview.failed) })}
									</span>
								) : null}
								{overview.paused > 0 ? (
									<span>
										{tl("{paused} paused", { paused: String(overview.paused) })}
									</span>
								) : null}
							</p>
						</div>
					</div>

					{error ? <ErrorLine message={error} /> : null}
					{routines.length === 0 ? (
						<QuietEmpty
							action={
								<Button
									disabled={disabled}
									onClick={openNew}
									size="sm"
									variant="outline"
								>
									<HugeiconsIcon className="size-4" icon={PlusSignIcon} />
									New routine
								</Button>
							}
							description="Let this agent work on its own, with every result traceable."
							icon={Time04Icon}
							title="No routines yet."
						/>
					) : (
						<div className="flex flex-col gap-2" role="list">
							{routines.map((job) => {
								const jobEvents = eventsByJob.get(job.id) ?? [];
								const status = statusForJob(job, jobEvents);
								return (
									<RoutineListRow
										disabled={disabled}
										job={job}
										key={job.id}
										kind="agent"
										nextRun={nextRunAt(job, windowEnd)}
										onDelete={() => actions.requestDelete(job)}
										onEdit={() => editor.openEdit(job)}
										onEnabledChange={(enabled) =>
											actions.setEnabled(job, enabled)
										}
										onRun={() => actions.run(job)}
										running={actions.runningIds.has(job.id)}
										status={status}
										testId="agent-routine-row"
										timeline={
											<RunStatusTimeline
												ariaLabel={tl(
													"{name} run status for the last 24 hours",
													{ name: job.name }
												)}
												endAt={windowEnd.getTime()}
												entries={buildRunStatusTimelineEntries(
													windowStart,
													windowEnd,
													jobEvents,
													tl
												)}
												startAt={windowStart.getTime()}
											/>
										}
										toggling={actions.togglingIds.has(job.id)}
									/>
								);
							})}
						</div>
					)}
				</div>
			</SettingsSection>

			{editor.editor}
			{actions.deleteDialog}
		</>
	);
}
