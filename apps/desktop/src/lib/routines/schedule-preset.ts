// apps/desktop/src/lib/routines/schedule-preset.ts
//
// The friendly schedule choices of the one routine editor ("Every day at
// 09:00", "Weekdays at 09:00") and the plain sentence a routine row shows.
// A preset is only a view of Core's `Schedule`, read back from a saved
// cron expression, and anything it cannot express stays a custom cron.
// Clock times come from Intl in the UI locale, never a hand-written format.
// A clock time is the routine's own wall clock: when the routine's zone is not
// the zone the page shows its times in, the sentence names the routine's zone.

import { dateFormatter } from "@ryu/i18n/format-intl";
import type { LiteralMessage } from "@ryu/i18n/react";
import { effectiveTimeZone, getDisplayLocale } from "@ryu/ui/lib/timezone.ts";
import type { Schedule } from "@/src/lib/api/schedules.ts";
import { describeSchedule } from "@/src/lib/calendar/schedule-label.ts";

export const SCHEDULE_PRESETS = [
	"hourly",
	"daily",
	"weekdays",
	"weekends",
	"weekly",
	"interval",
	"custom",
] as const;

export type SchedulePreset = (typeof SCHEDULE_PRESETS)[number];

/** Weekday keys in cron order (0 = Sunday). */
export const CRON_WEEKDAYS = [
	"sunday",
	"monday",
	"tuesday",
	"wednesday",
	"thursday",
	"friday",
	"saturday",
] as const;

/** The editor's schedule fields: the preset and the details it reads. */
export interface PresetFields {
	cron: string;
	interval: string;
	preset: SchedulePreset;
	/** `HH:MM`, read by daily, weekdays, weekends and weekly. */
	time: string;
	/** A {@link CRON_WEEKDAYS} key, read by weekly. */
	weekday: string;
}

const HOURLY_INTERVALS = new Set(["1h", "60m", "3600", "3600s"]);
const PRESET_CRON = /^(\d{1,2}) (\d{1,2}) \* \* (\*|1-5|0,6|[0-6])$/;

export function isSchedulePreset(value: string): value is SchedulePreset {
	return SCHEDULE_PRESETS.some((preset) => preset === value);
}

function pad(value: number): string {
	return String(value).padStart(2, "0");
}

interface ParsedPresetCron {
	days: string;
	hour: number;
	minute: number;
}

function parsePresetCron(expr: string): ParsedPresetCron | null {
	const match = PRESET_CRON.exec(expr.trim());
	if (!match) {
		return null;
	}
	const minute = Number(match[1]);
	const hour = Number(match[2]);
	if (minute > 59 || hour > 23) {
		return null;
	}
	return { days: match[3], hour, minute };
}

function presetForDays(days: string): SchedulePreset {
	if (days === "*") {
		return "daily";
	}
	if (days === "1-5") {
		return "weekdays";
	}
	if (days === "0,6") {
		return "weekends";
	}
	return "weekly";
}

/** Reads a saved schedule back into the editor's preset fields. */
export function presetFromSchedule(schedule: Schedule): PresetFields {
	const base: PresetFields = {
		cron: "",
		interval: "1h",
		preset: "daily",
		time: "09:00",
		weekday: "monday",
	};
	if (schedule.kind === "every") {
		const interval = schedule.interval.trim();
		return HOURLY_INTERVALS.has(interval)
			? { ...base, interval, preset: "hourly" }
			: { ...base, interval, preset: "interval" };
	}
	const parsed = parsePresetCron(schedule.expr);
	if (!parsed) {
		return { ...base, cron: schedule.expr.trim(), preset: "custom" };
	}
	const preset = presetForDays(parsed.days);
	return {
		...base,
		cron: schedule.expr.trim(),
		preset,
		time: `${pad(parsed.hour)}:${pad(parsed.minute)}`,
		weekday:
			preset === "weekly"
				? (CRON_WEEKDAYS[Number(parsed.days)] ?? "monday")
				: base.weekday,
	};
}

function clockParts(time: string): [number, number] {
	const [rawHour, rawMinute] = time.split(":");
	const hour = Number(rawHour);
	const minute = Number(rawMinute);
	return [
		Number.isInteger(hour) && hour >= 0 && hour <= 23 && rawHour !== ""
			? hour
			: 9,
		Number.isInteger(minute) && minute >= 0 && minute <= 59 && rawMinute
			? minute
			: 0,
	];
}

/**
 * The Core schedule the preset fields describe. Clock presets are read in
 * `timezone` (an IANA zone), so "09:00" stays 09:00 across DST changes.
 */
export function scheduleFromPreset(
	fields: PresetFields,
	timezone: string
): Schedule {
	const tz = timezone.trim() || null;
	switch (fields.preset) {
		case "hourly":
			return { kind: "every", interval: "1h" };
		case "interval":
			return { kind: "every", interval: fields.interval.trim() };
		case "custom":
			return { kind: "cron", expr: fields.cron.trim(), tz };
		default: {
			const [hour, minute] = clockParts(fields.time);
			const days =
				fields.preset === "weekdays"
					? "1-5"
					: fields.preset === "weekends"
						? "0,6"
						: fields.preset === "weekly"
							? String(
									Math.max(
										0,
										CRON_WEEKDAYS.findIndex((day) => day === fields.weekday)
									)
								)
							: "*";
			return { kind: "cron", expr: `${minute} ${hour} * * ${days}`, tz };
		}
	}
}

/** Core reads a cron that carries no zone in UTC. */
const ZONELESS = "UTC";

/** The IANA zone a schedule's clock is read in; an interval has none. */
export function scheduleZone(schedule: Schedule): string | null {
	if (schedule.kind !== "cron") {
		return null;
	}
	return schedule.tz?.trim() || ZONELESS;
}

/**
 * The IANA names of the zone with no offset and no daylight time. A runtime
 * may hand any of them back unchanged, so they are folded to "UTC" here.
 */
const UTC_ALIASES = new Set([
	"etc/gmt",
	"etc/gmt+0",
	"etc/gmt-0",
	"etc/gmt0",
	"etc/greenwich",
	"etc/uct",
	"etc/universal",
	"etc/utc",
	"etc/zulu",
	"gmt",
	"gmt+0",
	"gmt-0",
	"gmt0",
	"greenwich",
	"uct",
	"universal",
	"utc",
	"zulu",
]);

/** One spelling per zone, so "Etc/UTC" and "UTC" compare equal. */
function canonicalZone(zone: string): string {
	if (UTC_ALIASES.has(zone.trim().toLowerCase())) {
		return ZONELESS;
	}
	try {
		return dateFormatter("en", { timeZone: zone }).resolvedOptions().timeZone;
	} catch {
		// Not a zone this runtime knows: compare it as written.
		return zone;
	}
}

/**
 * The zone to name beside a schedule's clock: the routine's own zone when it
 * is not `displayZone` (the zone of the page's "Times in ..." line), else null.
 */
export function namedScheduleZone(
	schedule: Schedule,
	displayZone: string = effectiveTimeZone()
): string | null {
	const zone = scheduleZone(schedule);
	if (zone === null || canonicalZone(zone) === canonicalZone(displayZone)) {
		return null;
	}
	return zone;
}

/**
 * The row's hover text: the raw cron expression or interval, with the
 * routine's zone in brackets when the sentence names it too.
 */
export function routineScheduleTitle(
	schedule: Schedule,
	displayZone: string = effectiveTimeZone()
): string {
	if (schedule.kind !== "cron") {
		return schedule.interval;
	}
	const zone = namedScheduleZone(schedule, displayZone);
	return zone ? `${schedule.expr} (${zone})` : schedule.expr;
}

/** A wall-clock time ("9:00 AM", "09:00", "9:00") in the UI locale. */
function clockLabel(hour: number, minute: number): string {
	return dateFormatter(getDisplayLocale(), {
		hour: "numeric",
		minute: "2-digit",
		timeZone: "UTC",
	}).format(new Date(Date.UTC(2000, 0, 1, hour, minute)));
}

/** A cron weekday (0 = Sunday) in the UI locale. 2 January 2000 was a Sunday. */
function weekdayLabel(day: number): string {
	return dateFormatter(getDisplayLocale(), {
		timeZone: "UTC",
		weekday: "long",
	}).format(new Date(Date.UTC(2000, 0, 2 + day)));
}

/**
 * The plain sentence for a routine's schedule. A cron the presets cannot read
 * says "Custom schedule"; the row puts the expression in its title, so raw
 * cron is never the only text.
 *
 * The time is the routine's own wall clock. A routine whose zone is not
 * `displayZone` says so after the time ("Every day at 9:00 AM UTC"); a cron
 * saved without a zone runs in UTC.
 */
export function routineScheduleSentence(
	schedule: Schedule,
	tl: LiteralMessage,
	displayZone: string = effectiveTimeZone()
): string {
	if (schedule.kind === "every") {
		return describeSchedule(schedule, tl);
	}
	const parsed = parsePresetCron(schedule.expr);
	if (!parsed) {
		return tl("Custom schedule");
	}
	const zone = namedScheduleZone(schedule, displayZone);
	const clock = clockLabel(parsed.hour, parsed.minute);
	const time = zone ? `${clock} ${zone}` : clock;
	switch (presetForDays(parsed.days)) {
		case "daily":
			return tl("Every day at {time}", { time });
		case "weekdays":
			return tl("Weekdays at {time}", { time });
		case "weekends":
			return tl("Weekends at {time}", { time });
		default:
			return tl("Every {day} at {time}", {
				day: weekdayLabel(Number(parsed.days)),
				time,
			});
	}
}
