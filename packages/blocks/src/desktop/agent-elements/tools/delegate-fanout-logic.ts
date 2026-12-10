import { unwrapMcpOutput } from "../utils/unwrap-mcp-output.ts";

// `delegate.fanout` (apps/core/src/sidecar/mcp/delegate.rs) hands several
// self-contained tasks to sub-agents in parallel and returns when all ended:
//   input  { tasks: [{ task, agent_id?, system_prompt?, model?, tools? }], ... }
//   output { ok, results: [{ index, output, error }], count }
// This module turns one stored call into one row per task.

export interface DelegateFanoutPart {
	errorText?: any;
	input?: any;
	output?: any;
	result?: any;
	state?: string;
	toolCallId?: string;
	toolName?: string;
	type?: string;
}

/** Recognize both the MCP wire part and the AI SDK's dynamic-tool form. */
export function isDelegateFanoutPart(
	partType: string,
	toolName?: string
): boolean {
	return (
		toolName === "delegate.fanout" ||
		partType === "tool-delegate.fanout" ||
		partType.endsWith(".delegate.fanout")
	);
}

/**
 * - `running` means the call has not returned.
 * - `done` means the sub-agent returned a result.
 * - `failed` means the sub-agent, or the whole call, ended with an error.
 * - `stopped` means the turn ended before the call returned.
 */
export type DelegateTaskState = "done" | "failed" | "running" | "stopped";

export interface DelegateTaskRow {
	/** The registered agent the task named; absent for the default or an inline one. */
	agentId?: string;
	error?: string;
	index: number;
	/** True when the call defined the sub-agent itself (`system_prompt`). */
	inline: boolean;
	output?: string;
	state: DelegateTaskState;
	task: string;
}

export interface DelegateFanoutView {
	done: number;
	/** The error of the call itself, when it did not run at all. */
	error?: string;
	failed: number;
	rows: DelegateTaskRow[];
	state: DelegateTaskState;
}

function text(value: any): string | undefined {
	return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function record(value: any): Record<string, any> | null {
	return value !== null && typeof value === "object" && !Array.isArray(value)
		? value
		: null;
}

function list(value: any): any[] {
	return Array.isArray(value) ? value : [];
}

/** A result value as display text: strings as they are, anything else as JSON. */
function resultText(value: any): string | undefined {
	if (typeof value === "string" || value === null || value === undefined) {
		return text(value);
	}
	try {
		return JSON.stringify(value, null, 2);
	} catch {
		return String(value);
	}
}

function callState(
	part: DelegateFanoutPart,
	chatStatus?: string
): DelegateTaskState {
	if (part.state === "output-error") {
		return "failed";
	}
	if (part.state === "output-available") {
		return "done";
	}
	return chatStatus === "streaming" ? "running" : "stopped";
}

/** One row per task of a stored `delegate.fanout` call, with the call's own state. */
export function readDelegateFanout(
	part: DelegateFanoutPart,
	chatStatus?: string
): DelegateFanoutView {
	const input = record(unwrapMcpOutput(part.input));
	const output = record(unwrapMcpOutput(part.output ?? part.result));
	const results = new Map<number, Record<string, any>>();
	for (const [position, entry] of list(output?.results).entries()) {
		const result = record(entry);
		if (result) {
			results.set(
				typeof result.index === "number" ? result.index : position,
				result
			);
		}
	}
	let state = callState(part, chatStatus);
	// Core answers a refused fan-out with `ok:false` on a completed call.
	const refused = state === "done" && output?.ok === false;
	if (refused) {
		state = "failed";
	}
	const callError =
		state === "failed"
			? (text(part.errorText) ?? text(output?.error) ?? text(output?.message))
			: undefined;

	const rows: DelegateTaskRow[] = [];
	for (const [index, entry] of list(input?.tasks).entries()) {
		const spec = record(entry);
		const task = text(spec?.task);
		if (!task) {
			continue;
		}
		const inline = Boolean(text(spec?.system_prompt));
		const result = results.get(index);
		const error = text(result?.error);
		let rowState: DelegateTaskState = state;
		if (state === "done") {
			rowState = error || !result ? "failed" : "done";
		}
		rows.push({
			agentId: inline ? undefined : text(spec?.agent_id),
			error,
			index,
			inline,
			output: resultText(result?.output),
			state: rowState,
			task,
		});
	}
	const failed = rows.filter((row) => row.state === "failed").length;
	return {
		done: rows.filter((row) => row.state === "done").length,
		error: callError,
		failed,
		rows,
		state,
	};
}
