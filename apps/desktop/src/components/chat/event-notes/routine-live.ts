import type { RoutineScheduleView } from "@ryu/blocks/desktop/agent-elements/event-notes-host-context.tsx";
import {
	type RoutineSchedule,
	type RoutineSnapshot,
	storedScheduleText,
} from "@ryu/blocks/desktop/agent-elements/tools/event-note-logic.ts";
import type { LiteralMessage } from "@ryu/i18n/react";
import { formatDate, formatTime } from "@ryu/ui/lib/timezone.ts";
import { CronExpressionParser } from "cron-parser";
import type { ScheduledJob } from "@/src/lib/api/schedules.ts";
import { describeSchedule } from "@/src/lib/calendar/schedule-label.ts";

// The words on the in-chat routine card: a routine's schedule and its next
// run, for the person reading the chat.
//
// Core reads a cron expression in the routine's own zone (UTC when it has
// none). The reader may live elsewhere, so the clock time on the card is the
// next firing's time in the reader's display zone, not the hour written in the
// expression. A routine set for 09:00 in Lisbon reads "Daily at 5:00 PM" to
// someone in Singapore.

/** A routine that fires once a day at a fixed minute and hour. */
const DAILY_CRON = /^\d{1,2} \d{1,2} \* \* \*$/;
/** A routine that fires once a week at a fixed minute, hour and weekday. */
const WEEKLY_CRON = /^\d{1,2} \d{1,2} \* \* [0-7]$/;
const CLOCK: Intl.DateTimeFormatOptions = {
	hour: "numeric",
	minute: "2-digit",
};
const WEEKDAY: Intl.DateTimeFormatOptions = { weekday: "long" };

/** Core's scheduled job as the note model the card draws. */
export function routineSnapshotFromJob(job: ScheduledJob): RoutineSnapshot {
	const agent = job.target.type === "agent" ? job.target : null;
	const schedule: RoutineSchedule =
		job.schedule.kind === "cron"
			? { expr: job.schedule.expr, kind: "cron", tz: job.schedule.tz ?? null }
			: { interval: job.schedule.interval, kind: "every" };
	return {
		agentId: agent?.agentId ? agent.agentId : null,
		conversationId: agent?.conversationId ?? null,
		enabled: job.enabled,
		id: job.id,
		lastOutcome: job.lastOutcome,
		lastRunAt: job.lastRunAt,
		name: job.name,
		schedule,
	};
}

/**
 * The first firing of a cron schedule after `now`, in epoch milliseconds, read
 * in the schedule's zone exactly as Core's scheduler reads it. Null for an
 * expression or a zone the parser does not accept.
 */
export function nextCronFire(
	schedule: Extract<RoutineSchedule, { kind: "cron" }>,
	now: number
): number | null {
	try {
		const next = CronExpressionParser.parse(schedule.expr, {
			currentDate: new Date(now),
			tz: schedule.tz ?? "UTC",
		})
			.next()
			.toDate()
			.getTime();
		return Number.isFinite(next) ? next : null;
	} catch {
		return null;
	}
}

/**
 * The schedule in words and the next run.
 *
 * Daily and weekly expressions read as a sentence with the reader's clock
 * time. Any other expression is shown as written with its zone, because a
 * wrong sentence is worse than the expression itself; the next run still tells
 * the reader when it fires. An interval has no next run here: Core counts it
 * from the routine's last firing, which the card does not guess.
 */
export function describeRoutineSchedule(
	routine: RoutineSnapshot,
	now: number,
	tl: LiteralMessage
): RoutineScheduleView {
	const schedule = routine.schedule;
	if (!schedule) {
		return { nextRunAt: null, scheduleLabel: "" };
	}
	if (schedule.kind === "every") {
		return { nextRunAt: null, scheduleLabel: describeSchedule(schedule, tl) };
	}
	const expr = schedule.expr.trim();
	const next = nextCronFire(schedule, now);
	let scheduleLabel = storedScheduleText(schedule) ?? expr;
	if (next !== null && DAILY_CRON.test(expr)) {
		scheduleLabel = tl("Daily at {time}", { time: formatTime(next, CLOCK) });
	} else if (next !== null && WEEKLY_CRON.test(expr)) {
		scheduleLabel = tl("Weekly on {day} at {time}", {
			day: formatDate(next, WEEKDAY),
			time: formatTime(next, CLOCK),
		});
	}
	return { nextRunAt: routine.enabled ? next : null, scheduleLabel };
}
