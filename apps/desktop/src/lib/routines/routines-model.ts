// apps/desktop/src/lib/routines/routines-model.ts
//
// Pure view logic of the Routines page: which jobs are routines, how they
// group, when they run next, and the run history of all of them. A routine is
// one of Core's scheduled jobs (`/heartbeat/jobs`); "routine" is the user's
// word for it everywhere in the desktop app.

import type { ExecOutcome, ScheduledJob } from "@/src/lib/api/schedules.ts";
import { cronFireTimes } from "@/src/lib/calendar/events.ts";

export const ROUTINES_TABS = ["routines", "calendar", "history"] as const;
export type RoutinesTab = (typeof ROUTINES_TABS)[number];

/** The page's tab for a stored or linked value; unknown values open Routines. */
export function routinesTab(value: string | null | undefined): RoutinesTab {
	return ROUTINES_TABS.find((tab) => tab === value) ?? "routines";
}

/** Core names the jobs it derives from a workflow's Schedule trigger so. */
export const WORKFLOW_TRIGGER_PREFIX = "wf-sched-";

/**
 * `agent` is agent work the user owns and edits here, `workflow` is a
 * workflow's schedule, owned by the workflow and read-only here, and `system`
 * is work Core or an app owns (app jobs, provider account pings, identity
 * health, learning cycle, legacy quests and monitors, Warmup keep-alives),
 * shown read-only on request.
 */
export type RoutineKind = "agent" | "system" | "workflow";

export function routineKind(job: ScheduledJob): RoutineKind {
	if (job.system || job.ownerApp || job.providerAccount) {
		return "system";
	}
	if (
		job.target.type === "workflow" ||
		job.id.startsWith(WORKFLOW_TRIGGER_PREFIX)
	) {
		return "workflow";
	}
	// The client decodes a target type it does not know as an agent target
	// with no agent. Such a job is not the user's routine: nothing here may
	// pause, run or delete it.
	if (job.target.type === "agent" && !job.target.agentId) {
		return "system";
	}
	return "agent";
}

export type RoutineRowAction = "delete" | "edit" | "open-workflow" | "run";

/**
 * What a routine row offers, by kind. Only an agent routine can be paused,
 * resumed, run, edited or deleted from a list. A workflow's schedule trigger
 * belongs to its workflow: the row is read-only and its one action opens the
 * workflow (Core's manual run skips the approval step by design, so a trigger
 * is never run from here). A system job offers nothing.
 */
export function routineRowActions(
	kind: RoutineKind,
	job: ScheduledJob
): { menu: readonly RoutineRowAction[]; toggle: boolean } {
	if (kind === "agent") {
		return { menu: ["run", "edit", "delete"], toggle: true };
	}
	if (kind === "workflow" && job.target.type === "workflow") {
		return { menu: ["open-workflow"], toggle: false };
	}
	return { menu: [], toggle: false };
}

/** The routines a list shows: system jobs only when asked for. */
export function visibleRoutines(
	jobs: readonly ScheduledJob[],
	showSystemJobs: boolean
): ScheduledJob[] {
	return jobs.filter(
		(job) => showSystemJobs || routineKind(job) !== "system"
	);
}

export function hasSystemJobs(jobs: readonly ScheduledJob[]): boolean {
	return jobs.some((job) => routineKind(job) === "system");
}

function byName(a: ScheduledJob, b: ScheduledJob): number {
	return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}

/** Active and Paused groups, each sorted by name. */
export function groupRoutines(jobs: readonly ScheduledJob[]): {
	active: ScheduledJob[];
	paused: ScheduledJob[];
} {
	return {
		active: jobs.filter((job) => job.enabled).sort(byName),
		paused: jobs.filter((job) => !job.enabled).sort(byName),
	};
}

/** The agent a routine runs, or null for workflow and system work. */
export function routineAgentId(job: ScheduledJob): string | null {
	return routineKind(job) === "agent" && job.target.type === "agent"
		? job.target.agentId
		: null;
}

/** Distinct agents that own at least one routine, in first-seen order. */
export function routineAgentIds(jobs: readonly ScheduledJob[]): string[] {
	const ids = new Set<string>();
	for (const job of jobs) {
		const agentId = routineAgentId(job);
		if (agentId) {
			ids.add(agentId);
		}
	}
	return [...ids];
}

/** Narrow to one agent's routines; null keeps every routine. */
export function filterRoutinesByAgent(
	jobs: readonly ScheduledJob[],
	agentId: string | null
): ScheduledJob[] {
	return agentId === null
		? [...jobs]
		: jobs.filter((job) => routineAgentId(job) === agentId);
}

const INTERVAL_RE = /^(\d+)\s*(s|m|h|d)?$/;
const UNIT_SECONDS = new Map([
	["s", 1],
	["m", 60],
	["h", 3600],
	["d", 86_400],
]);

function intervalMs(interval: string): number | null {
	const match = INTERVAL_RE.exec(interval.trim());
	if (!match) {
		return null;
	}
	const value = Number(match[1]);
	const unit = UNIT_SECONDS.get(match[2] ?? "s") ?? 1;
	return value > 0 ? value * unit * 1000 : null;
}

const YEAR_MS = 366 * 24 * 60 * 60 * 1000;

/** The next time an enabled routine fires after `now`, or null. */
export function nextRunAt(job: ScheduledJob, now: Date): Date | null {
	if (!job.enabled) {
		return null;
	}
	if (job.schedule.kind === "cron") {
		return (
			cronFireTimes(job, now, new Date(now.getTime() + YEAR_MS)).find(
				(fire) => fire.getTime() > now.getTime()
			) ?? null
		);
	}
	const step = intervalMs(job.schedule.interval);
	if (step === null) {
		return null;
	}
	const anchor = Date.parse(job.lastRunAt ?? job.createdAt);
	if (!Number.isFinite(anchor)) {
		return null;
	}
	if (anchor > now.getTime()) {
		return new Date(anchor);
	}
	const steps = Math.floor((now.getTime() - anchor) / step) + 1;
	return new Date(anchor + steps * step);
}

/** One finished run of a routine, for the History tab. */
export interface RoutineRun {
	agentId: string | null;
	/** The chat that holds the run's transcript, when there is one. */
	conversationId: string | null;
	error: string | null;
	finishedAt: Date | null;
	id: string;
	jobId: string;
	jobName: string;
	kind: RoutineKind;
	outcome: ExecOutcome;
	startedAt: Date;
	workflowId: string | null;
}

/** Prefix Core gives the fresh conversation of a routine run. */
const AGENT_RUN_PREFIX = "agentrun_";

function runConversation(
	job: ScheduledJob,
	runId: string | null
): string | null {
	if (job.target.type !== "agent") {
		return null;
	}
	if (runId?.startsWith(AGENT_RUN_PREFIX)) {
		return runId;
	}
	return job.target.conversationId || null;
}

/** Every recorded run of the given routines, newest first. */
export function buildRoutineRuns(jobs: readonly ScheduledJob[]): RoutineRun[] {
	const runs: RoutineRun[] = [];
	for (const job of jobs) {
		const kind = routineKind(job);
		job.history.forEach((record, index) => {
			const started = Date.parse(record.startedAt);
			if (!Number.isFinite(started)) {
				return;
			}
			const finished = Date.parse(record.finishedAt);
			runs.push({
				agentId: routineAgentId(job),
				conversationId: runConversation(job, record.runId),
				error: record.error,
				finishedAt: Number.isFinite(finished) ? new Date(finished) : null,
				id: `${job.id}:${index}:${record.startedAt}`,
				jobId: job.id,
				jobName: job.name,
				kind,
				outcome: record.outcome,
				startedAt: new Date(started),
				workflowId:
					job.target.type === "workflow" ? job.target.workflowId : null,
			});
		});
	}
	return runs.sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
}
