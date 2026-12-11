import { describe, expect, test } from "bun:test";
import { formatMessage } from "@ryu/i18n/core";
import type { LiteralMessage } from "@ryu/i18n/react";
import {
	namedScheduleZone,
	presetFromSchedule,
	routineScheduleSentence,
	routineScheduleTitle,
	scheduleFromPreset,
	scheduleZone,
} from "./schedule-preset.ts";

const tl: LiteralMessage = (source, values) => formatMessage(source, values);
const BASE = {
	cron: "",
	interval: "1h",
	time: "09:00",
	weekday: "monday",
};

describe("scheduleFromPreset", () => {
	test("clock presets become a cron in the routine's zone", () => {
		expect(
			scheduleFromPreset({ ...BASE, preset: "daily" }, "Asia/Singapore")
		).toEqual({ kind: "cron", expr: "0 9 * * *", tz: "Asia/Singapore" });
		expect(
			scheduleFromPreset(
				{ ...BASE, preset: "weekdays", time: "14:35" },
				"UTC"
			)
		).toEqual({ kind: "cron", expr: "35 14 * * 1-5", tz: "UTC" });
		expect(
			scheduleFromPreset({ ...BASE, preset: "weekends" }, "UTC")
		).toEqual({ kind: "cron", expr: "0 9 * * 0,6", tz: "UTC" });
		expect(
			scheduleFromPreset(
				{ ...BASE, preset: "weekly", time: "07:45", weekday: "thursday" },
				"UTC"
			)
		).toEqual({ kind: "cron", expr: "45 7 * * 4", tz: "UTC" });
	});

	test("a cleared time falls back to 09:00 instead of an invalid cron", () => {
		expect(
			scheduleFromPreset({ ...BASE, preset: "daily", time: "" }, "UTC")
		).toEqual({ kind: "cron", expr: "0 9 * * *", tz: "UTC" });
	});

	test("hourly, interval and custom keep their own fields", () => {
		expect(scheduleFromPreset({ ...BASE, preset: "hourly" }, "UTC")).toEqual({
			kind: "every",
			interval: "1h",
		});
		expect(
			scheduleFromPreset({ ...BASE, preset: "interval", interval: " 2h " }, "")
		).toEqual({ kind: "every", interval: "2h" });
		expect(
			scheduleFromPreset(
				{ ...BASE, preset: "custom", cron: " 0 9 * * 1-5 " },
				" "
			)
		).toEqual({ kind: "cron", expr: "0 9 * * 1-5", tz: null });
	});
});

describe("presetFromSchedule", () => {
	test("reads each preset back from the cron it wrote", () => {
		expect(
			presetFromSchedule({ kind: "cron", expr: "35 14 * * 1-5" })
		).toMatchObject({ preset: "weekdays", time: "14:35" });
		expect(
			presetFromSchedule({ kind: "cron", expr: "45 07 * * 4" })
		).toMatchObject({ preset: "weekly", time: "07:45", weekday: "thursday" });
		expect(
			presetFromSchedule({ kind: "cron", expr: "0 9 * * 0,6" })
		).toMatchObject({ preset: "weekends", time: "09:00" });
		expect(presetFromSchedule({ kind: "every", interval: "1h" })).toMatchObject(
			{ preset: "hourly" }
		);
		expect(presetFromSchedule({ kind: "every", interval: "2h" })).toMatchObject(
			{ interval: "2h", preset: "interval" }
		);
	});

	test("anything a preset cannot express stays a custom cron", () => {
		expect(
			presetFromSchedule({ kind: "cron", expr: "*/5 * * * *" })
		).toMatchObject({ cron: "*/5 * * * *", preset: "custom" });
		expect(
			presetFromSchedule({ kind: "cron", expr: "0 25 * * *" })
		).toMatchObject({ preset: "custom" });
	});
});

describe("routineScheduleSentence", () => {
	test("says the schedule in plain words", () => {
		const daily = routineScheduleSentence(
			{ kind: "cron", expr: "0 9 * * *" },
			tl,
			"UTC"
		);
		expect(daily.startsWith("Every day at ")).toBe(true);
		expect(daily).toContain("9");
		expect(
			routineScheduleSentence({ kind: "cron", expr: "0 9 * * 1-5" }, tl)
		).toStartWith("Weekdays at ");
		expect(
			routineScheduleSentence({ kind: "cron", expr: "0 9 * * 1" }, tl)
		).toStartWith("Every Monday at ");
		expect(
			routineScheduleSentence({ kind: "every", interval: "1h" }, tl)
		).toBe("Every hour");
	});

	test("names the routine's zone when the page shows another zone", () => {
		const sentence = routineScheduleSentence(
			{ kind: "cron", expr: "0 9 * * *", tz: "UTC" },
			tl,
			"Asia/Singapore"
		);
		expect(sentence).toStartWith("Every day at 9:00");
		expect(sentence).toEndWith(" UTC");
		const weekly = routineScheduleSentence(
			{ kind: "cron", expr: "30 16 * * 5", tz: "Europe/Berlin" },
			tl,
			"UTC"
		);
		expect(weekly).toStartWith("Every Friday at ");
		expect(weekly).toEndWith(" Europe/Berlin");
	});

	test("a routine saved without a zone is UTC", () => {
		const zoneless = { kind: "cron", expr: "30 7 * * 1-5" } as const;
		expect(scheduleZone(zoneless)).toBe("UTC");
		const sentence = routineScheduleSentence(zoneless, tl, "Asia/Singapore");
		expect(sentence).toStartWith("Weekdays at 7:30");
		expect(sentence).toEndWith(" UTC");
		expect(routineScheduleTitle(zoneless, "Asia/Singapore")).toBe(
			"30 7 * * 1-5 (UTC)"
		);
		// Shown in UTC, it needs no zone.
		expect(routineScheduleSentence(zoneless, tl, "UTC")).not.toContain("UTC");
		expect(routineScheduleTitle(zoneless, "UTC")).toBe("30 7 * * 1-5");
	});

	test("a routine in the page's zone names no zone", () => {
		const local = {
			kind: "cron",
			expr: "0 9 * * *",
			tz: "Asia/Singapore",
		} as const;
		expect(namedScheduleZone(local, "Asia/Singapore")).toBeNull();
		expect(
			routineScheduleSentence(local, tl, "Asia/Singapore")
		).not.toContain("Asia/Singapore");
		// Two spellings of one zone are the same zone.
		expect(
			namedScheduleZone({ kind: "cron", expr: "0 9 * * *" }, "Etc/UTC")
		).toBeNull();
		expect(
			namedScheduleZone({ kind: "cron", expr: "0 9 * * *", tz: "UTC" }, "GMT")
		).toBeNull();
		expect(namedScheduleZone(local, "UTC")).toBe("Asia/Singapore");
	});

	test("an interval has no clock and so no zone", () => {
		const hourly = { kind: "every", interval: "1h" } as const;
		expect(scheduleZone(hourly)).toBeNull();
		expect(namedScheduleZone(hourly, "Asia/Singapore")).toBeNull();
		expect(routineScheduleTitle(hourly, "Asia/Singapore")).toBe("1h");
	});

	test("never shows a raw cron as the only text", () => {
		const sentence = routineScheduleSentence(
			{ kind: "cron", expr: "*/5 * * * *" },
			tl
		);
		expect(sentence).toBe("Custom schedule");
		expect(sentence).not.toContain("*");
	});
});
