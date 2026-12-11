import { translate as tl } from "@ryu/i18n/core";
import { effectiveTimeZone } from "@ryu/ui/lib/timezone.ts";
import type {
	JobTarget,
	Schedule,
	ScheduledJob,
} from "@/src/lib/api/schedules.ts";
import type { buildCalendarEvents } from "@/src/lib/calendar/events.ts";
import {
	type PresetFields,
	presetFromSchedule,
	scheduleFromPreset,
} from "@/src/lib/routines/schedule-preset.ts";
import { relativeTimeAgo } from "@/src/lib/time.ts";

export type RoutineStatus =
	| "failed"
	| "none"
	| "operational"
	| "paused"
	| "scheduled";

export const STATUS_META = {
	failed: {
		className: "text-status-destructive",
		dotClassName: "bg-destructive",
		label: "Failed",
	},
	none: {
		className: "text-muted-foreground",
		dotClassName: "bg-muted-foreground/45",
		label: "No runs",
	},
	operational: {
		className: "text-status-success",
		dotClassName: "bg-success",
		label: "Operational",
	},
	paused: {
		className: "text-muted-foreground",
		dotClassName: "bg-muted-foreground/50",
		label: "Paused",
	},
	scheduled: {
		className: "text-status-warning",
		dotClassName: "bg-warning",
		label: "Scheduled",
	},
} satisfies Record<
	RoutineStatus,
	{ className: string; dotClassName: string; label: string }
>;

export interface RoutineDraft extends PresetFields {
	/** The agent the routine runs; the editor's Agent picker sets it. */
	agentId: string;
	conversationId: string;
	destination: "new" | "existing";
	enabled: boolean;
	name: string;
	prompt: string;
	requireApproval: boolean;
	/** IANA zone the clock presets and a custom cron are read in. */
	timezone: string;
}

export type EditorMode =
	| { kind: "edit"; job: ScheduledJob }
	| { kind: "new" }
	| null;

/**
 * A blank routine. Approval stays off by default, exactly as the old
 * "New automation" dialog and this editor always created routines: the
 * switch value is sent verbatim, never inferred.
 */
export function defaultDraft(
	agentId = "",
	timezone = effectiveTimeZone()
): RoutineDraft {
	return {
		agentId,
		conversationId: "",
		cron: "",
		destination: "new",
		enabled: true,
		interval: "1h",
		name: "",
		preset: "daily",
		prompt: "",
		requireApproval: false,
		time: "09:00",
		timezone,
		weekday: "monday",
	};
}

/**
 * The zone the editor shows for a saved schedule. A cron saved without a zone
 * runs in UTC. An interval has no zone, so a switch to a clock preset starts
 * in the user's zone, as a new routine does.
 */
function draftTimezone(schedule: Schedule): string {
	if (schedule.kind !== "cron") {
		return effectiveTimeZone();
	}
	return schedule.tz?.trim() || "UTC";
}

export function draftFromJob(job: ScheduledJob): RoutineDraft {
	const target = job.target.type === "agent" ? job.target : null;
	return {
		...presetFromSchedule(job.schedule),
		agentId: target?.agentId ?? "",
		conversationId: target?.conversationId ?? "",
		destination: target?.conversationId ? "existing" : "new",
		enabled: job.enabled,
		name: job.name,
		prompt: target?.prompt ?? "",
		requireApproval: job.requireApproval,
		timezone: draftTimezone(job.schedule),
	};
}

export function statusForJob(
	job: ScheduledJob,
	events: ReturnType<typeof buildCalendarEvents>
): RoutineStatus {
	if (!job.enabled) {
		return "paused";
	}
	const latest = [...job.history].sort(
		(a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt)
	)[0];
	if (latest?.outcome === "failure" || job.lastOutcome === "failure") {
		return "failed";
	}
	if (latest?.outcome === "success" || job.lastOutcome === "success") {
		return "operational";
	}
	return events.some((event) => event.kind === "upcoming")
		? "scheduled"
		: "none";
}

export function formatLastRun(job: ScheduledJob): string {
	if (!job.lastRunAt) {
		return "No runs yet";
	}
	const timestamp = Date.parse(job.lastRunAt);
	if (!Number.isFinite(timestamp)) {
		return tl("Last run unavailable");
	}
	return tl("Last run {when}", { when: relativeTimeAgo(timestamp) });
}

export function toSchedule(draft: RoutineDraft): Schedule {
	return scheduleFromPreset(draft, draft.timezone);
}

/** True when the draft's schedule needs a value the user has not typed. */
export function scheduleValueMissing(draft: RoutineDraft): boolean {
	if (draft.preset === "interval") {
		return !draft.interval.trim();
	}
	if (draft.preset === "custom") {
		return !draft.cron.trim();
	}
	return false;
}

export function toTarget(draft: RoutineDraft): JobTarget {
	return {
		type: "agent",
		agentId: draft.agentId,
		conversationId:
			draft.destination === "existing" ? draft.conversationId : null,
		prompt: draft.prompt.trim(),
	};
}
