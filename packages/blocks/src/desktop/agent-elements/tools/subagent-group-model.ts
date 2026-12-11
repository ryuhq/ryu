// The subagent group of the transcript, as data.
//
// A turn that delegates work leaves these parts in the stored message:
//   - `tool-Task` / `tool-Agent` with id P: the call (description, prompt,
//     subagent type; Core stamps its start and end);
//   - `P:<n>` child parts: the steps the subagent took, and `P:agent-<n>`
//     lifecycle rows, one per child process of a parallel call;
//   - `P:out`, a `tool-TaskOutput` part: the final reply;
//   - the call's own output, whose `details.results[n]` records each child.
//
// Everything a row shows is derived from those parts plus one fact about the
// present: whether this message is still streaming. Nothing else is kept, so a
// reloaded conversation draws the same rows, and a call that never closed
// reads as stopped instead of running forever.
//
// Pure: no React, so `bun test` covers every rule.

import {
	type ChildResult,
	childResults,
	envelopeStatus,
	type Loose,
	looseList,
	looseRecord,
	looseText,
	outputText,
	subagentTitle,
} from "./subagent-group-read.ts";
import { toolRegistry } from "./tool-registry.ts";
import { readToolTiming } from "./tool-timing.tsx";

export type SubagentStatus = "working" | "done" | "failed" | "stopped";

export interface SubagentStep {
	/** One line of what the step acted on (a path, a command, a query). */
	detail: string;
	id: string;
	/** The tool's own title, in the reader's language. */
	label: string;
	state: "working" | "done" | "failed";
}

export interface SubagentRow {
	/** Core's measured run time, when the call closed. */
	durationMs: number | null;
	/** Why it failed or stopped, when the producer said so. */
	error: string;
	id: string;
	/** The subagent kind (`subagent_type`); empty when none was declared. */
	kind: string;
	/** The task the subagent was given. */
	prompt: string;
	/** The final reply, as Markdown. Empty until there is one. */
	reply: string;
	/** Epoch ms of the call's opening frame, when Core stamped it. */
	startedAt: number | null;
	status: SubagentStatus;
	steps: SubagentStep[];
	/** Empty when the call carried neither a description nor a prompt. */
	title: string;
}

export interface SubagentGroupModel {
	/** How many rows ended well. */
	done: number;
	/** How many rows are no longer running, however they ended. */
	finished: number;
	rows: SubagentRow[];
	/** True while at least one row is still running. */
	working: boolean;
}

const CALL_TYPES = new Set(["tool-Task", "tool-Agent"]);
const IN_PROGRESS = new Set(["in_progress", "pending", "running"]);
const FAILED = new Set(["failed", "error"]);
const LIFECYCLE_SUFFIX_RE = /^agent-(\d+)$/;
const STOPPED_RE = /\babort(?:ed)?\b|\bcancell?ed\b|\binterrupted\b/i;
const TOOL_PREFIX_RE = /^tool-/;
const WHITESPACE_RE = /\s+/g;
const DETAIL_MAX_CHARS = 80;
const DETAIL_KEYS = [
	"file_path",
	"path",
	"command",
	"pattern",
	"query",
	"url",
	"description",
] as const;

/** Registry keys by lower-cased name: Pi's own tools are lowercase (`read`). */
const REGISTRY_KEYS = new Map(
	Object.keys(toolRegistry).map((key) => [key.toLowerCase(), key])
);

function partType(part: Loose | null): string {
	return typeof part?.type === "string" ? part.type : "";
}

function partId(part: Loose | null): string {
	return typeof part?.toolCallId === "string" ? part.toolCallId : "";
}

/** A top-level Task or Agent call: the start of one or more subagents. */
export function isSubagentCallPart(part: unknown): boolean {
	const record = looseRecord(part);
	const id = partId(record);
	return CALL_TYPES.has(partType(record)) && id !== "" && !id.includes(":");
}

/** Whether `part` hangs off one of `callIds`, or is a final-reply part. */
function belongsToCalls(part: Loose | null, callIds: Set<string>): boolean {
	const type = partType(part);
	if (!(type.startsWith("tool-") || type === "dynamic-tool")) {
		return false;
	}
	if (type === "tool-TaskOutput") {
		return true;
	}
	const id = partId(part);
	const separator = id.indexOf(":");
	return separator > 0 && callIds.has(id.slice(0, separator));
}

/**
 * The run of subagent calls that starts at `start`: every following call, as
 * long as only parts of those calls sit between them. Prose or another tool
 * ends the run, so the group never swallows what the agent said in between.
 * `nextIndex` is where the transcript goes on.
 */
export function collectSubagentRun(
	parts: readonly unknown[],
	start: number
): { calls: Loose[]; nextIndex: number } {
	const calls: Loose[] = [];
	const callIds = new Set<string>();
	let nextIndex = start;
	for (let index = start; index < parts.length; index += 1) {
		const part = looseRecord(parts[index]);
		if (part && isSubagentCallPart(part)) {
			calls.push(part);
			callIds.add(partId(part));
			nextIndex = index + 1;
			continue;
		}
		if (!belongsToCalls(part, callIds)) {
			break;
		}
	}
	return { calls, nextIndex };
}

/** "ok" or "failed" once the part has closed; null while it has not. */
function settled(part: Loose | null): "ok" | "failed" | null {
	if (!part) {
		return null;
	}
	if (part.state === "output-error") {
		return "failed";
	}
	if (part.state !== "output-available") {
		return null;
	}
	// Core writes `output-available` for progress updates too; the wrapper's
	// own status says whether the call is really over.
	const status = envelopeStatus(part.output);
	if (IN_PROGRESS.has(status)) {
		return null;
	}
	return FAILED.has(status) ? "failed" : "ok";
}

function inputDetail(input: Loose): string {
	for (const key of DETAIL_KEYS) {
		const value = looseText(input[key]).replace(WHITESPACE_RE, " ");
		if (value) {
			return value.length > DETAIL_MAX_CHARS
				? `${value.slice(0, DETAIL_MAX_CHARS - 1)}…`
				: value;
		}
	}
	return "";
}

/** One step line from a tool part, or from a producer step given part shape. */
function stepLine(
	id: string,
	part: { input: unknown; output: unknown; state: string; type: string },
	fallbackName: string,
	state: SubagentStep["state"]
): SubagentStep {
	const input = looseRecord(part.input) ?? {};
	const key = REGISTRY_KEYS.get(part.type.toLowerCase());
	const meta = key ? toolRegistry[key] : undefined;
	const shaped = { ...part, input, type: key ?? part.type };
	return {
		detail: meta?.subtitle?.(shaped) || inputDetail(input),
		id,
		label:
			meta?.title(shaped) ||
			fallbackName ||
			part.type.replace(TOOL_PREFIX_RE, ""),
		state,
	};
}

function stepStateOfPart(part: Loose): SubagentStep["state"] {
	const outcome = settled(part);
	if (outcome === null) {
		return "working";
	}
	return outcome === "failed" ? "failed" : "done";
}

/** Whether a producer step is the row of a child process, not a tool it ran. */
function isLifecycleStep(step: Loose): boolean {
	const name = looseText(step.name).toLowerCase();
	return (
		(name === "agent" || name === "task") &&
		LIFECYCLE_SUFFIX_RE.test(looseText(step.id))
	);
}

function stepsOfResult(rowId: string, result: ChildResult): SubagentStep[] {
	const steps: SubagentStep[] = [];
	for (const [index, step] of result.steps.entries()) {
		if (isLifecycleStep(step)) {
			continue;
		}
		const status = looseText(step.status).toLowerCase();
		const name = looseText(step.name);
		let state: SubagentStep["state"] = "working";
		if (status === "completed") {
			state = "done";
		} else if (FAILED.has(status)) {
			state = "failed";
		}
		steps.push(
			stepLine(
				`${rowId}:step-${index}`,
				{
					input: step.input,
					output: step.output,
					state: state === "working" ? "input-available" : "output-available",
					type: `tool-${name}`,
				},
				name,
				state
			)
		);
	}
	return steps;
}

interface CallChildren {
	/** Lifecycle rows by child index (`P:agent-<n>`). */
	lifecycle: Map<number, Loose>;
	/** The `P:out` final reply text. */
	reply: string;
	/** The fanned out tool steps of the call. */
	steps: Loose[];
}

function childrenOf(callId: string, parts: readonly unknown[]): CallChildren {
	const children: CallChildren = {
		lifecycle: new Map(),
		reply: "",
		steps: [],
	};
	const prefix = `${callId}:`;
	for (const entry of parts) {
		const part = looseRecord(entry);
		const id = partId(part);
		if (!(part && id.startsWith(prefix))) {
			continue;
		}
		const suffix = id.slice(prefix.length);
		const type = partType(part);
		if (type === "tool-TaskOutput" || suffix === "out") {
			children.reply += outputText(part.output ?? part.input);
			continue;
		}
		if (CALL_TYPES.has(type)) {
			const match = LIFECYCLE_SUFFIX_RE.exec(suffix);
			children.lifecycle.set(
				match ? Number(match[1]) : children.lifecycle.size,
				part
			);
			continue;
		}
		children.steps.push(part);
	}
	return children;
}

function timing(part: Loose | null | undefined) {
	const stamp = part ? readToolTiming(part) : null;
	return {
		durationMs: stamp?.durationMs ?? null,
		startedAt: stamp?.startedAt ?? null,
	};
}

function fanOutSteps(children: CallChildren): SubagentStep[] {
	return children.steps.map((part, index) =>
		stepLine(
			partId(part) || `step-${index}`,
			{
				input: part.input,
				output: part.output,
				state: typeof part.state === "string" ? part.state : "",
				type: partType(part),
			},
			looseText(part.toolName),
			stepStateOfPart(part)
		)
	);
}

/** The one row of a call whose output records no child processes. */
function rowOfCall(
	call: Loose,
	children: CallChildren,
	live: boolean
): SubagentRow {
	const input = looseRecord(call.input) ?? {};
	const outcome = settled(call);
	const lifecycle = [...children.lifecycle.values()];
	const failedChild = lifecycle.find((part) => settled(part) === "failed");
	const failureText =
		outputText(failedChild?.output) ||
		looseText(failedChild?.errorText) ||
		looseText(call.errorText);
	let status: SubagentStatus = "done";
	if (outcome === null) {
		status = live ? "working" : "stopped";
	} else if (outcome === "failed" || failedChild) {
		status = "failed";
	}
	const finalText =
		outcome === null ? "" : children.reply || outputText(call.output);
	const ended = status === "failed" || status === "stopped";
	const error = ended ? failureText || finalText : "";
	if (status === "failed" && STOPPED_RE.test(error)) {
		status = "stopped";
	}
	return {
		...timing(call),
		error,
		id: partId(call),
		kind: looseText(input.subagent_type),
		prompt: looseText(input.prompt),
		reply: ended ? "" : finalText,
		status,
		steps: fanOutSteps(children),
		title: subagentTitle(input.description, input.prompt),
	};
}

function resultStatus(
	result: ChildResult,
	callSettled: boolean,
	live: boolean
): SubagentStatus {
	if (result.stopReason === "aborted") {
		return "stopped";
	}
	if (result.exitCode === null) {
		return live && !callSettled ? "working" : "stopped";
	}
	return result.exitCode === 0 && result.stopReason !== "error"
		? "done"
		: "failed";
}

/** One row per child process the call's output records. */
function rowsOfResults(
	call: Loose,
	results: ChildResult[],
	children: CallChildren,
	live: boolean
): SubagentRow[] {
	const input = looseRecord(call.input) ?? {};
	const tasks = looseList(input.tasks).map(
		(task) => looseRecord(task) ?? ({} satisfies Loose)
	);
	const single = results.length === 1 && tasks.length === 0;
	const callSettled = settled(call) !== null;
	const callId = partId(call);
	return results.map((result, index) => {
		const task: Loose = tasks[index] ?? {};
		const lifecycle = children.lifecycle.get(index);
		const id = single ? callId : `${callId}:agent-${index}`;
		const status = resultStatus(result, callSettled, live);
		const ended = status === "failed" || status === "stopped";
		const steps = stepsOfResult(id, result);
		const stamp = timing(lifecycle ?? (single ? call : null));
		const wholeReply = single ? children.reply : "";
		return {
			durationMs: stamp.durationMs,
			error: ended
				? result.error ||
					outputText(
						settled(lifecycle ?? null) === "failed" && lifecycle?.output
					) ||
					(result.reply ? "" : wholeReply)
				: "",
			id,
			kind:
				result.agent ||
				looseText(task.subagent_type) ||
				looseText(input.subagent_type),
			prompt: result.task || looseText(task.prompt) || looseText(input.prompt),
			reply: result.reply || (status === "done" ? wholeReply : ""),
			// A parallel child without its own stamp still started with the call.
			startedAt:
				stamp.startedAt ??
				(status === "working" ? timing(call).startedAt : null),
			status,
			steps: steps.length > 0 || !single ? steps : fanOutSteps(children),
			title: single
				? subagentTitle(input.description, input.prompt || result.task)
				: subagentTitle(task.description, result.task || task.prompt),
		};
	});
}

/**
 * The rows of one group. `live` is whether the message these parts belong to
 * is streaming right now; it is false for every stored message.
 */
export function buildSubagentGroup(
	calls: readonly Loose[],
	parts: readonly unknown[],
	live: boolean
): SubagentGroupModel {
	const rows = calls.flatMap((call) => {
		const children = childrenOf(partId(call), parts);
		const results = childResults(call.output);
		return results.length > 0
			? rowsOfResults(call, results, children, live)
			: [rowOfCall(call, children, live)];
	});
	return {
		done: rows.filter((row) => row.status === "done").length,
		finished: rows.filter((row) => row.status !== "working").length,
		rows,
		working: rows.some((row) => row.status === "working"),
	};
}
