// Tolerant readers for what a subagent call leaves in a stored message.
//
// A `tool-Task` part is written by Core, but its payload is whatever the ACP
// agent sent: the managed Pi agent's Task tool stores
// `{ status, output: { content: [{ type: "text", text }], details } }`, where
// `details.results[n]` is one child process (its prompt, exit code, transcript
// and steps). Other producers store a bare string or `{ text }`. Every reader
// here accepts any of these and returns an empty value for the rest, so a
// payload this file has never seen draws a plainer row instead of throwing.
//
// Pure: no React and no i18n, so `bun test` covers every branch.

export type Loose = Record<string, unknown>;

const WHITESPACE_RE = /\s+/g;
const SENTENCE_END_RE = /[.!?](?:\s|$)/;
const TRAILING_STOP_RE = /[.!?]+$/;
const LINE_BREAK_RE = /\r?\n/;
const TITLE_MAX_CHARS = 80;
/** How deep `outputText` follows `output` and `content` wrappers. */
const MAX_TEXT_DEPTH = 6;

export function looseRecord(value: unknown): Loose | null {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Loose)
		: null;
}

/** The trimmed string, or "" for anything that is not one. */
export function looseText(value: unknown): string {
	return typeof value === "string" ? value.trim() : "";
}

export function looseList(value: unknown): unknown[] {
	return Array.isArray(value) ? value : [];
}

/**
 * The text a tool output carries, in any stored shape: a string, `{ text }`,
 * an MCP `{ content: [...] }` envelope, Core's `{ status, output }` wrapper or
 * `{ result }`. `details` is never read: it is data, not prose.
 */
export function outputText(value: unknown, depth = 0): string {
	if (depth > MAX_TEXT_DEPTH || value == null) {
		return "";
	}
	if (typeof value === "string") {
		return value;
	}
	if (Array.isArray(value)) {
		return value
			.map((entry) => outputText(entry, depth + 1))
			.filter(Boolean)
			.join("\n");
	}
	const record = looseRecord(value);
	if (!record) {
		return "";
	}
	if (typeof record.text === "string") {
		return record.text;
	}
	if (record.content !== undefined) {
		return outputText(record.content, depth + 1);
	}
	if (record.output !== undefined) {
		return outputText(record.output, depth + 1);
	}
	return typeof record.result === "string" ? record.result : "";
}

/** The `status` Core wraps a tool result in ("completed", "in_progress", …). */
export function envelopeStatus(output: unknown): string {
	return looseText(looseRecord(output)?.status).toLowerCase();
}

/** The producer's `details` object, with or without Core's wrapper around it. */
export function subagentDetails(output: unknown): Loose | null {
	const record = looseRecord(output);
	if (!record) {
		return null;
	}
	return (
		looseRecord(record.details) ??
		looseRecord(looseRecord(record.output)?.details)
	);
}

/** One child process of a Task call, as the producer recorded it. */
export interface ChildResult {
	/** The subagent kind the child ran as (`subagent_type`). */
	agent: string;
	/** What went wrong, when the producer said so. */
	error: string;
	/** The exit code, or null while the child is still running. */
	exitCode: number | null;
	/** The last assistant text of the child: its final reply. */
	reply: string;
	/** The steps the child took, lifecycle rows included. */
	steps: Loose[];
	stopReason: string;
	/** The prompt the child was given. */
	task: string;
}

/** The last assistant text block of a child's transcript. */
function finalReply(messages: unknown[]): string {
	for (let index = messages.length - 1; index >= 0; index -= 1) {
		const message = looseRecord(messages[index]);
		if (message?.role !== "assistant") {
			continue;
		}
		if (typeof message.content === "string" && message.content.trim()) {
			return message.content;
		}
		for (const block of looseList(message.content)) {
			const record = looseRecord(block);
			if (record?.type === "text" && looseText(record.text)) {
				return String(record.text);
			}
		}
	}
	return "";
}

function exitCodeOf(value: unknown): number | null {
	return typeof value === "number" && Number.isFinite(value) && value !== -1
		? value
		: null;
}

/** Every child process a Task output records, in the order they were asked. */
export function childResults(output: unknown): ChildResult[] {
	const results: ChildResult[] = [];
	for (const entry of looseList(subagentDetails(output)?.results)) {
		const record = looseRecord(entry);
		if (!record) {
			continue;
		}
		results.push({
			agent: looseText(record.agent),
			error: looseText(record.errorMessage) || looseText(record.stderr),
			exitCode: exitCodeOf(record.exitCode),
			reply: finalReply(looseList(record.messages)),
			steps: looseList(record.ryuSteps).flatMap((step) => {
				const stepRecord = looseRecord(step);
				return stepRecord ? [stepRecord] : [];
			}),
			stopReason: looseText(record.stopReason).toLowerCase(),
			task: looseText(record.task),
		});
	}
	return results;
}

/**
 * A row title from the work the subagent owns: the description the caller
 * wrote, else the first sentence of the prompt. Empty when there is neither,
 * so the card can fall back to its own translated wording. A call id never
 * becomes a title.
 */
export function subagentTitle(description: unknown, prompt: unknown): string {
	const source = looseText(description) || looseText(prompt);
	const firstLine = source
		.split(LINE_BREAK_RE)
		.map((line) => line.trim())
		.find(Boolean);
	if (!firstLine) {
		return "";
	}
	const flattened = firstLine.replace(WHITESPACE_RE, " ");
	const sentenceEnd = flattened.search(SENTENCE_END_RE);
	const sentence = (
		sentenceEnd === -1 ? flattened : flattened.slice(0, sentenceEnd + 1)
	).replace(TRAILING_STOP_RE, "");
	const characters = [...(sentence || flattened)];
	return characters.length <= TITLE_MAX_CHARS
		? characters.join("")
		: `${characters
				.slice(0, TITLE_MAX_CHARS - 1)
				.join("")
				.trimEnd()}…`;
}
