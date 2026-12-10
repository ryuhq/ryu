import { z } from "zod";
import type { NativeSdkValue } from "../utils/native-sdk-observation.ts";
import { unwrapMcpOutput } from "../utils/unwrap-mcp-output.ts";

// Pure helpers for the transcript's event notes: what a finished memory or
// routine tool call becomes in the chat. A saved memory, a created or changed
// routine and a routine run are events the user cares about, so they read as a
// note or a card with the real text and state, not as a generic tool row.
//
// Everything here reads the tool part Core already stores (input, output,
// state, Core's timing stamp). Nothing is invented: a call that is still
// running, was refused, failed or waits for approval yields `null`, and the
// transcript keeps the row it showed before.

/** The fields of a stored tool part this module reads. */
export interface EventNotePart {
	callProviderMetadata?: NativeSdkValue;
	errorText?: NativeSdkValue;
	input?: NativeSdkValue;
	output?: NativeSdkValue;
	result?: NativeSdkValue;
	state?: string;
	toolCallId?: string;
	toolName?: string;
	type?: string;
}

/**
 * Core tool ids and the note each one becomes.
 *
 * `memory.store` and `memory.forget` are the capability verbs the model calls;
 * with the built-in provider they forward to `memorystore.save` and
 * `memorystore.delete`, which an agent can also call directly. Core has no
 * tool that edits a long-term memory: the only update a model can make is the
 * working-memory scratchpad.
 */
const EVENT_NOTE_TOOLS = {
	"memory.forget": "memory-forgotten",
	"memory.store": "memory-saved",
	"memorystore.delete": "memory-forgotten",
	"memorystore.save": "memory-saved",
	"routines.create": "routine-created",
	"routines.delete": "routine-deleted",
	"routines.run_now": "routine-run",
	"routines.update": "routine-updated",
	"working_memory.update_working_memory": "working-memory",
} as const;

type EventNoteToolId = keyof typeof EVENT_NOTE_TOOLS;
export type EventNoteTool = (typeof EVENT_NOTE_TOOLS)[EventNoteToolId];

const EVENT_NOTE_TOOL_IDS: readonly EventNoteToolId[] = [
	"memory.forget",
	"memory.store",
	"memorystore.delete",
	"memorystore.save",
	"routines.create",
	"routines.delete",
	"routines.run_now",
	"routines.update",
	"working_memory.update_working_memory",
];

/** Whether `candidate` names the tool `id` as the registry id (`memory.store`),
 * the typed part form (`tool-memory.store`), an id behind a server prefix
 * (`ryu.memory.store`) or the legacy double underscore form
 * (`mcp__memory__store`). A longer server name that merely ends the same way
 * (`working_memory.store`) is a different tool. */
function namesTool(candidate: string, id: EventNoteToolId): boolean {
	for (const form of [id, id.replace(".", "__")]) {
		if (candidate === form) {
			return true;
		}
		if (!candidate.endsWith(form)) {
			continue;
		}
		const prefix = candidate.slice(0, candidate.length - form.length);
		if (prefix.endsWith(".") || prefix.endsWith("-") || prefix.endsWith("__")) {
			return true;
		}
	}
	return false;
}

/** The note a tool part can become, by its name alone. */
export function eventNoteTool(
	partType: string,
	toolName?: string
): EventNoteTool | null {
	for (const candidate of [toolName ?? "", partType]) {
		if (!candidate) {
			continue;
		}
		for (const id of EVENT_NOTE_TOOL_IDS) {
			if (namesTool(candidate, id)) {
				return EVENT_NOTE_TOOLS[id];
			}
		}
	}
	return null;
}

/** How a routine is scheduled, as Core stores it. */
export type RoutineSchedule =
	| { expr: string; kind: "cron"; tz: string | null }
	| { interval: string; kind: "every" };

export type RoutineRunOutcome = "failure" | "success";

/** A routine as the tool call returned it. Live state comes from the host. */
export interface RoutineSnapshot {
	agentId: string | null;
	/** The chat each firing posts to, when the routine has one. */
	conversationId: string | null;
	enabled: boolean;
	id: string;
	lastOutcome: RoutineRunOutcome | null;
	/** RFC 3339 instant of the last run, as Core wrote it. */
	lastRunAt: string | null;
	name: string;
	schedule: RoutineSchedule | null;
}

export type EventNoteModel =
	| {
			/** Null when the memory provider returned no id; the note then has
			 * no buttons, because nothing could address the memory. */
			id: string | null;
			kind: "memory-saved";
			text: string;
	  }
	| { kind: "memory-forgotten" }
	| { kind: "working-memory"; text: string | null }
	| { change: "created" | "updated"; kind: "routine"; routine: RoutineSnapshot }
	| { kind: "routine-deleted" }
	| {
			error: string | null;
			kind: "routine-run";
			ok: boolean;
			/** Epoch milliseconds Core stamped on the finished call. */
			ranAt: number | null;
			routine: RoutineSnapshot | null;
	  };

const looseObjectSchema = z.looseObject({});
type LooseObject = z.infer<typeof looseObjectSchema>;
const textSchema = z.string();
const instantSchema = z.number();

/** The value as a plain object, or an empty one. Arrays and scalars are not
 * objects here. */
function loose(value: NativeSdkValue): LooseObject {
	const parsed = looseObjectSchema.safeParse(value);
	return parsed.success ? parsed.data : {};
}

/** Trimmed text, or null for anything that is not non-blank text. */
function text(value: NativeSdkValue): string | null {
	const parsed = textSchema.safeParse(value);
	const trimmed = parsed.success ? parsed.data.trim() : "";
	return trimmed ? trimmed : null;
}

/** The tool result as an object: peels the MCP text envelope, in its bare
 * form and inside `{ content: [...] }`, and parses the JSON it carries. */
function outputOf(part: EventNotePart): LooseObject {
	const raw = part.output ?? part.result;
	const direct = loose(raw);
	if (Array.isArray(direct.content)) {
		return loose(unwrapMcpOutput(direct.content));
	}
	return loose(unwrapMcpOutput(raw));
}

function scheduleOf(value: NativeSdkValue): RoutineSchedule | null {
	const schedule = loose(value);
	if (schedule.kind === "cron") {
		const expr = text(schedule.expr);
		return expr ? { expr, kind: "cron", tz: text(schedule.tz) } : null;
	}
	if (schedule.kind === "every") {
		const interval = text(schedule.interval);
		return interval ? { interval, kind: "every" } : null;
	}
	return null;
}

function outcomeOf(value: NativeSdkValue): RoutineRunOutcome | null {
	return value === "success" || value === "failure" ? value : null;
}

/** Read Core's `ScheduledJob` JSON. Null without an id and a name. */
export function routineSnapshot(value: NativeSdkValue): RoutineSnapshot | null {
	const routine = loose(value);
	const id = text(routine.id);
	const name = text(routine.name);
	if (!(id && name)) {
		return null;
	}
	const target = loose(routine.target);
	return {
		agentId: text(target.agent_id),
		conversationId: text(target.conversation_id),
		enabled: routine.enabled !== false,
		id,
		lastOutcome: outcomeOf(routine.last_outcome),
		lastRunAt: text(routine.last_run_at),
		name,
		schedule: scheduleOf(routine.schedule),
	};
}

/** When Core closed the call, from its timing stamp on the part. */
function completedAt(part: EventNotePart): number | null {
	const stamp = loose(loose(part.callProviderMetadata).ryu).completedAt;
	const parsed = instantSchema.safeParse(stamp);
	return parsed.success && Number.isFinite(parsed.data) && parsed.data > 0
		? parsed.data
		: null;
}

/** Whether the tool itself reported a failure inside a successful call. */
function reportsFailure(output: LooseObject): boolean {
	return (
		output.ok === false ||
		output.success === false ||
		output.isError === true ||
		text(output.error) !== null
	);
}

function savedMemory(
	input: LooseObject,
	output: LooseObject
): EventNoteModel | null {
	const memory = loose(output.memory);
	const content = text(memory.content) ?? text(input.content);
	return content
		? { id: text(memory.id), kind: "memory-saved", text: content }
		: null;
}

function routineRun(
	part: EventNotePart,
	output: LooseObject
): EventNoteModel | null {
	// `run_now` answers `ok: false` for a run that started and failed. That is
	// a result to show, not a refused call, so it is read before any failure
	// check. A reply without either flag is not a run result.
	const ran = output.success === true || output.ok === true;
	const failed = output.success === false || output.ok === false;
	if (!(ran || failed)) {
		return null;
	}
	return {
		error: text(output.error),
		kind: "routine-run",
		ok: ran && !failed,
		ranAt: completedAt(part),
		routine: routineSnapshot(output.routine),
	};
}

/**
 * The note for a tool part, or null when the part is not one of the event
 * tools or its call has not ended well. Null keeps the generic row, so the
 * approval strip and the failed row stay exactly as they were.
 */
export function eventNoteModel(part: EventNotePart): EventNoteModel | null {
	const tool = eventNoteTool(part.type ?? "", part.toolName);
	if (!tool || part.state !== "output-available" || text(part.errorText)) {
		return null;
	}
	const input = loose(part.input);
	const output = outputOf(part);
	if (tool === "routine-run") {
		return routineRun(part, output);
	}
	if (reportsFailure(output)) {
		return null;
	}
	if (tool === "memory-saved") {
		return savedMemory(input, output);
	}
	if (tool === "memory-forgotten") {
		// Core answers `removed: false` when no such memory existed.
		return output.removed === false ? null : { kind: "memory-forgotten" };
	}
	if (tool === "working-memory") {
		return { kind: "working-memory", text: text(input.content) };
	}
	if (tool === "routine-deleted") {
		return output.deleted === true ? { kind: "routine-deleted" } : null;
	}
	const routine = routineSnapshot(output.routine);
	return routine
		? {
				change: tool === "routine-created" ? "created" : "updated",
				kind: "routine",
				routine,
			}
		: null;
}

/** The schedule exactly as Core stores it, for a chat with no host to put it
 * into words: the cron expression with its zone (UTC when it has none), or
 * the interval. */
export function storedScheduleText(
	schedule: RoutineSchedule | null
): string | null {
	if (!schedule) {
		return null;
	}
	return schedule.kind === "cron"
		? `${schedule.expr} (${schedule.tz ?? "UTC"})`
		: schedule.interval;
}
