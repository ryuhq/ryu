// apps/desktop/src/components/agents/AgentRoutinesPanel-editor-schedule.tsx
//
// The Schedule field of the routine editor: a preset ("Every day", "Weekdays"),
// the time and weekday it reads, or an interval or custom cron, plus the time
// zone clock presets are read in.

import { Input } from "@ryu/ui/components/input.tsx";
import { Label } from "@ryu/ui/components/label.tsx";
import {
	NativeSelect,
	NativeSelectOption,
} from "@ryu/ui/components/native-select.tsx";
import {
	isSchedulePreset,
	type SchedulePreset,
} from "@/src/lib/routines/schedule-preset.ts";
import type { RoutineDraft } from "./AgentRoutinesPanel-model.ts";

const PRESET_OPTIONS: { value: SchedulePreset; label: string }[] = [
	{ value: "hourly", label: "Every hour" },
	{ value: "daily", label: "Daily" },
	{ value: "weekdays", label: "Weekdays" },
	{ value: "weekends", label: "Weekends" },
	{ value: "weekly", label: "Weekly" },
	{ value: "interval", label: "Every interval" },
	{ value: "custom", label: "Custom cron" },
];

const WEEKDAY_OPTIONS = [
	{ value: "monday", label: "Monday" },
	{ value: "tuesday", label: "Tuesday" },
	{ value: "wednesday", label: "Wednesday" },
	{ value: "thursday", label: "Thursday" },
	{ value: "friday", label: "Friday" },
	{ value: "saturday", label: "Saturday" },
	{ value: "sunday", label: "Sunday" },
];

const CLOCK_PRESETS = new Set<SchedulePreset>([
	"daily",
	"weekdays",
	"weekends",
	"weekly",
]);

export function RoutineScheduleFields({
	disabled,
	draft,
	onChange,
}: {
	disabled: boolean;
	draft: RoutineDraft;
	onChange: (patch: Partial<RoutineDraft>) => void;
}) {
	const clock = CLOCK_PRESETS.has(draft.preset);
	return (
		<>
			<div className="grid gap-3 sm:grid-cols-[minmax(0,12rem)_1fr]">
				<div className="flex flex-col gap-1.5">
					<Label htmlFor="agent-routine-schedule">Schedule</Label>
					<NativeSelect
						className="w-full"
						disabled={disabled}
						id="agent-routine-schedule"
						onChange={(event) => {
							const next = event.target.value;
							if (isSchedulePreset(next)) {
								onChange({ preset: next });
							}
						}}
						value={draft.preset}
					>
						{PRESET_OPTIONS.map((option) => (
							<NativeSelectOption key={option.value} value={option.value}>
								{option.label}
							</NativeSelectOption>
						))}
					</NativeSelect>
				</div>
				{draft.preset === "interval" ? (
					<div className="flex flex-col gap-1.5">
						<Label htmlFor="agent-routine-interval">Interval</Label>
						<Input
							disabled={disabled}
							id="agent-routine-interval"
							onChange={(event) => onChange({ interval: event.target.value })}
							placeholder="1h"
							value={draft.interval}
							variant="code"
						/>
					</div>
				) : null}
				{draft.preset === "custom" ? (
					<div className="flex flex-col gap-1.5">
						<Label htmlFor="agent-routine-cron">Cron expression</Label>
						<Input
							disabled={disabled}
							id="agent-routine-cron"
							onChange={(event) => onChange({ cron: event.target.value })}
							placeholder="0 9 * * 1-5"
							value={draft.cron}
							variant="code"
						/>
					</div>
				) : null}
				{clock && draft.preset !== "weekly" ? (
					<div className="flex flex-col gap-1.5">
						<Label htmlFor="agent-routine-time">Time</Label>
						<Input
							disabled={disabled}
							id="agent-routine-time"
							onChange={(event) => onChange({ time: event.target.value })}
							type="time"
							value={draft.time}
						/>
					</div>
				) : null}
			</div>

			{draft.preset === "weekly" ? (
				<div className="grid gap-3 sm:grid-cols-2">
					<div className="flex flex-col gap-1.5">
						<Label htmlFor="agent-routine-weekday">Day of week</Label>
						<NativeSelect
							className="w-full"
							disabled={disabled}
							id="agent-routine-weekday"
							onChange={(event) => onChange({ weekday: event.target.value })}
							value={draft.weekday}
						>
							{WEEKDAY_OPTIONS.map((option) => (
								<NativeSelectOption key={option.value} value={option.value}>
									{option.label}
								</NativeSelectOption>
							))}
						</NativeSelect>
					</div>
					<div className="flex flex-col gap-1.5">
						<Label htmlFor="agent-routine-time">Time</Label>
						<Input
							disabled={disabled}
							id="agent-routine-time"
							onChange={(event) => onChange({ time: event.target.value })}
							type="time"
							value={draft.time}
						/>
					</div>
				</div>
			) : null}

			{clock || draft.preset === "custom" ? (
				<div className="flex flex-col gap-1.5">
					<Label htmlFor="agent-routine-timezone">Time zone</Label>
					<Input
						disabled={disabled}
						id="agent-routine-timezone"
						onChange={(event) => onChange({ timezone: event.target.value })}
						placeholder="UTC"
						value={draft.timezone}
					/>
				</div>
			) : null}
		</>
	);
}
