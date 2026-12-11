/**
 * Pure model of the approval card in the transcript. Kept free of React so
 * the pairing of a prompt with its outcome, and the state a card shows, are
 * unit-testable on their own.
 *
 * Two message parts feed the card:
 *
 * - `data-ryu-permission` is the live prompt. Core streams it when an agent
 *   asks before it runs a tool; it is never stored.
 * - `data-ryu-permission-result` is the record Core stores with the reply:
 *   `pending` while the prompt is open, then the outcome. Its `status` uses
 *   the words of the approvals inbox (`ApprovalStatus` in Core).
 *
 * While a turn runs, a message holds the prompt and later its record. After a
 * reload it holds only the record.
 */

export const APPROVAL_PROMPT_PART = "data-ryu-permission";
export const APPROVAL_RECORD_PART = "data-ryu-permission-result";

/** One choice the agent offered, straight off the ACP permission request. */
export interface ApprovalOption {
	/** `allow_once`, `allow_always`, `reject_once` or `reject_always`. */
	kind: string;
	name: string;
	optionId: string;
}

export interface ApprovalRequest {
	options: ApprovalOption[];
	requestId: string;
	/** The tool call as Core sent it. Read with `approvalAsk`. */
	toolCall: unknown;
}

export type ApprovalRecordStatus =
	| "pending"
	| "approved"
	| "rejected"
	| "expired"
	| "cancelled";

/** Core's stored record of one prompt. */
export interface ApprovalRecord extends ApprovalRequest {
	/** The kind of the option the user chose, when they chose one. */
	optionKind: string | null;
	status: ApprovalRecordStatus;
}

/** What the request is about, read from its tool call. */
export interface ApprovalAsk {
	command: string | null;
	/** Core dropped a large input from the stored record. */
	inputTruncated: boolean;
	kind: string | null;
	paths: string[];
	title: string | null;
}

/**
 * What the card shows.
 *
 * - `pending` means the user can answer here, the card has its buttons.
 * - `waiting` means the request is open but this surface cannot answer it.
 * - `unanswered` means the turn ended and no outcome was recorded.
 */
export type ApprovalCardState =
	| "pending"
	| "waiting"
	| "allowed"
	| "always_allowed"
	| "denied"
	| "expired"
	| "unanswered";

/** What the surface knows about a request beyond Core's record. */
export interface ApprovalLiveView {
	/** The host can answer this request right now. */
	active: boolean;
	/**
	 * What this window answered (an option id, or `null` for a dismissal),
	 * known before Core's record arrives. `undefined` when it did not answer.
	 */
	answer: string | null | undefined;
	/** The turn that asked is still running. */
	streaming: boolean;
}

const RECORD_STATUSES: readonly ApprovalRecordStatus[] = [
	"pending",
	"approved",
	"rejected",
	"expired",
	"cancelled",
];
const COMMAND_KEYS = ["command", "cmd", "script"];
const PATH_KEYS = ["path", "file_path", "filePath"];
const FILE_KINDS = new Set(["edit", "delete", "move"]);

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
	return typeof value === "string" && value.trim() ? value : null;
}

function recordStatus(value: unknown): ApprovalRecordStatus | null {
	return RECORD_STATUSES.find((status) => status === value) ?? null;
}

function readOptions(value: unknown): ApprovalOption[] {
	if (!Array.isArray(value)) {
		return [];
	}
	const options: ApprovalOption[] = [];
	for (const entry of value) {
		if (!isRecord(entry)) {
			continue;
		}
		const optionId = text(entry.optionId);
		if (!optionId) {
			continue;
		}
		options.push({
			kind: text(entry.kind) ?? "",
			name: text(entry.name) ?? optionId,
			optionId,
		});
	}
	return options;
}

function partData(part: unknown, type: string): Record<string, unknown> | null {
	if (!isRecord(part) || part.type !== type || !isRecord(part.data)) {
		return null;
	}
	return part.data;
}

/**
 * The live prompt in `part`, or `null`. A phone action prompt (it carries a
 * `device` block) keeps its own device card and gets no transcript card.
 */
export function readApprovalPrompt(part: unknown): ApprovalRequest | null {
	const data = partData(part, APPROVAL_PROMPT_PART);
	const requestId = text(data?.requestId);
	if (!(data && requestId) || isRecord(data.device)) {
		return null;
	}
	return {
		options: readOptions(data.options),
		requestId,
		toolCall: data.toolCall,
	};
}

/** Core's stored record in `part`, or `null`. */
export function readApprovalRecord(part: unknown): ApprovalRecord | null {
	const data = partData(part, APPROVAL_RECORD_PART);
	const requestId = text(data?.requestId);
	const status = recordStatus(data?.status);
	if (!(data && requestId && status)) {
		return null;
	}
	return {
		optionKind: text(data.optionKind),
		options: readOptions(data.options),
		requestId,
		status,
		toolCall: data.toolCall,
	};
}

/** Where the newest record of `requestId` sits among one message's parts. */
function newestRecordIndex(
	parts: readonly unknown[],
	requestId: string
): number {
	for (let index = parts.length - 1; index >= 0; index--) {
		if (readApprovalRecord(parts[index])?.requestId === requestId) {
			return index;
		}
	}
	return -1;
}

/** Where the live prompt of `requestId` first sits, or -1. */
function promptIndex(parts: readonly unknown[], requestId: string): number {
	return parts.findIndex(
		(part) => readApprovalPrompt(part)?.requestId === requestId
	);
}

/** One card: the request it shows and Core's record of it, if any yet. */
export interface ApprovalCardData {
	record: ApprovalRecord | null;
	request: ApprovalRequest;
}

/**
 * The card the part at `index` draws, or `null`. Each request draws once per
 * message: at its live prompt when the message holds one (the record then
 * only supplies the outcome), otherwise at its newest record.
 */
export function approvalCardAt(
	parts: readonly unknown[],
	index: number
): ApprovalCardData | null {
	const prompt = readApprovalPrompt(parts[index]);
	if (prompt) {
		if (promptIndex(parts, prompt.requestId) !== index) {
			return null;
		}
		const at = newestRecordIndex(parts, prompt.requestId);
		return {
			record: at < 0 ? null : readApprovalRecord(parts[at]),
			request: prompt,
		};
	}
	const record = readApprovalRecord(parts[index]);
	if (
		!record ||
		promptIndex(parts, record.requestId) >= 0 ||
		newestRecordIndex(parts, record.requestId) !== index
	) {
		return null;
	}
	return { record, request: record };
}

function commandText(rawInput: Record<string, unknown>): string | null {
	for (const key of COMMAND_KEYS) {
		const value = rawInput[key];
		const whole = text(value);
		if (whole) {
			return whole;
		}
		// Some agents send the command as its argument list.
		if (Array.isArray(value) && value.length > 0) {
			const words = value.filter(
				(word): word is string => typeof word === "string"
			);
			if (words.length === value.length) {
				return words.join(" ");
			}
		}
	}
	return null;
}

function addPath(paths: string[], value: unknown) {
	const path = text(value);
	if (path && !paths.includes(path)) {
		paths.push(path);
	}
}

/**
 * The fields the card shows. ACP sends the descriptive fields either inline
 * or under `fields`; inline wins, as in the composer prompt.
 */
export function approvalAsk(toolCall: unknown): ApprovalAsk {
	const inline = isRecord(toolCall) ? toolCall : {};
	const nested = isRecord(inline.fields) ? inline.fields : {};
	const field = (name: string) => inline[name] ?? nested[name];
	const rawInput = field("rawInput");
	const locations = field("locations");
	const paths: string[] = [];
	if (Array.isArray(locations)) {
		for (const location of locations) {
			addPath(paths, isRecord(location) ? location.path : null);
		}
	}
	if (isRecord(rawInput)) {
		for (const key of PATH_KEYS) {
			addPath(paths, rawInput[key]);
		}
	}
	return {
		command: isRecord(rawInput) ? commandText(rawInput) : null,
		inputTruncated: inline.inputTruncated === true,
		kind: text(field("kind")),
		paths,
		title: text(field("title"))?.trim() ?? null,
	};
}

/** Which of the three headings fits the request. */
export function approvalAskSubject(
	ask: ApprovalAsk
): "command" | "files" | "other" {
	if (ask.command !== null || ask.kind === "execute") {
		return "command";
	}
	return ask.kind !== null && FILE_KINDS.has(ask.kind) ? "files" : "other";
}

function allowedState(kind: string | null): ApprovalCardState {
	return kind === "allow_always" ? "always_allowed" : "allowed";
}

/**
 * The state of an answer this window gave. An option that was not offered
 * counts as a refusal, as it does in Core.
 */
function answeredState(
	options: readonly ApprovalOption[],
	optionId: string | null
): ApprovalCardState {
	const chosen = options.find((option) => option.optionId === optionId);
	return chosen?.kind.startsWith("allow")
		? allowedState(chosen.kind)
		: "denied";
}

/**
 * The state a card shows. Core's outcome wins; then an open request the host
 * can answer; then what this window already answered; then the open or
 * closed turn.
 */
export function approvalCardState(
	request: ApprovalRequest,
	record: ApprovalRecord | null,
	live: ApprovalLiveView
): ApprovalCardState {
	if (record && record.status !== "pending") {
		if (record.status === "approved") {
			return allowedState(record.optionKind);
		}
		if (record.status === "rejected") {
			return "denied";
		}
		return record.status === "expired" ? "expired" : "unanswered";
	}
	if (live.active) {
		return "pending";
	}
	if (live.answer !== undefined) {
		return answeredState(request.options, live.answer);
	}
	return live.streaming ? "waiting" : "unanswered";
}

/** Render an English ICU source with values in the active locale. */
export type ApprovalTranslate = (
	source: string,
	values?: Record<string, string | number>
) => string;

/** Localized text of one of Ryu's own prompts. */
export interface ApprovalI18n {
	optionLabels: Map<string, string>;
	title: string;
}

const MAX_SOURCE_LENGTH = 500;

function coreMessage(wire: unknown, tl: ApprovalTranslate): string | null {
	if (!isRecord(wire)) {
		return null;
	}
	const source = text(wire.message);
	const args = wire.args ?? {};
	if (!(source && isRecord(args)) || source.length > MAX_SOURCE_LENGTH) {
		return null;
	}
	const values: Record<string, string | number> = {};
	for (const [name, raw] of Object.entries(args)) {
		if (
			typeof raw === "string" ||
			(typeof raw === "number" && Number.isFinite(raw))
		) {
			values[name] = raw;
		} else {
			return null;
		}
	}
	return tl(source, values);
}

/**
 * The localized title and choice labels Core sends with Ryu's own prompts
 * (`toolCall.i18n`, the wire the composer prompt reads too). `null` for a
 * third-party agent's prompt, which keeps its own title and option names.
 */
export function approvalI18n(
	toolCall: unknown,
	tl: ApprovalTranslate
): ApprovalI18n | null {
	const i18n = isRecord(toolCall) ? toolCall.i18n : null;
	if (!isRecord(i18n)) {
		return null;
	}
	const title = coreMessage(i18n.title, tl);
	if (title === null) {
		return null;
	}
	const optionLabels = new Map<string, string>();
	if (isRecord(i18n.options)) {
		for (const [optionId, wire] of Object.entries(i18n.options)) {
			const label = coreMessage(wire, tl);
			if (label !== null) {
				optionLabels.set(optionId, label);
			}
		}
	}
	return { optionLabels, title };
}
