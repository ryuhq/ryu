import { z } from "zod";
import type {
	QuestionAnswer,
	QuestionConfig,
} from "../question/question-prompt.tsx";

/**
 * Pure helpers for the confirm card (Core's `confirm_action` bridge tool).
 *
 * Core posts the card as a normal Question tool part whose input also carries
 * a `confirm` object: title, read-only fields, a Markdown preview and the
 * buttons the agent named. The agent waits for the pressed button, so the card
 * is a record of consent: what was shown, which button the user pressed, when.
 * Kept free of React so the states are unit-testable on their own.
 */

export type ConfirmButtonStyle = "primary" | "secondary" | "ghost" | "danger";

export interface ConfirmButton {
	/** Needs a second press. Always true for a danger button. */
	confirm: boolean;
	id: string;
	label: string;
	/** Opens a text box; the text goes back to the agent with the answer. */
	note: boolean;
	style: ConfirmButtonStyle;
}

export interface ConfirmField {
	label: string;
	value: string;
}

export interface ConfirmCardData {
	buttons: ConfirmButton[];
	danger: boolean;
	description: string | null;
	fields: ConfirmField[];
	preview: string | null;
	title: string;
}

/** What the user did with the card. `buttonId` is null when the answer could
 *  not be matched to a button, which is never shown as a go-ahead. */
export interface ConfirmOutcome {
	answeredAt: string | null;
	buttonId: string | null;
	dismissed: boolean;
	label: string | null;
	note: string | null;
	style: ConfirmButtonStyle | null;
}

export type ConfirmCardState =
	| { kind: "waiting"; deferred: boolean }
	| { kind: "answered"; outcome: ConfirmOutcome }
	| { kind: "dismissed"; outcome: ConfirmOutcome }
	| { kind: "unanswered" };

/** The fields of a tool part this module reads. Everything stays opaque until
 *  it is parsed. */
export interface ConfirmPartLike {
	input?: unknown;
	output?: unknown;
	state?: unknown;
	toolCallId?: unknown;
	type?: unknown;
}

// Mirrors Core's limits (`mcp_bridge/confirm.rs`). Core refuses a card over a
// limit, so a payload outside them did not come from Core and is not drawn.
export const CONFIRM_MAX_FIELDS = 8;
export const CONFIRM_MAX_BUTTONS = 4;
export const CONFIRM_MAX_NOTE = 2000;

const STYLES: readonly ConfirmButtonStyle[] = [
	"primary",
	"secondary",
	"ghost",
	"danger",
];

const buttonSchema = z.object({
	confirm: z.boolean().optional(),
	id: z.string().min(1),
	label: z.string().min(1),
	note: z.boolean().optional(),
	style: z.string().optional(),
});

const cardSchema = z.object({
	buttons: z.array(buttonSchema).min(1).max(CONFIRM_MAX_BUTTONS),
	danger: z.boolean().optional(),
	description: z.string().nullish(),
	fields: z
		.array(z.object({ label: z.string(), value: z.string() }))
		.max(CONFIRM_MAX_FIELDS)
		.optional(),
	preview: z.string().nullish(),
	title: z.string().min(1),
});

const inputSchema = z.object({
	async: z.unknown().optional(),
	confirm: z.unknown(),
});

const outcomeSchema = z.object({
	answeredAt: z.string().optional(),
	buttonId: z.string().optional(),
	dismissed: z.boolean().optional(),
	label: z.string().optional(),
	note: z.string().optional(),
	style: z.string().optional(),
});

const answerSchema = z.object({
	selectedIds: z.array(z.string()).optional(),
	text: z.string().optional(),
});

const outputSchema = z.object({
	answers: z.array(z.unknown()).optional(),
	confirm: z.unknown().optional(),
	deferred: z.unknown().optional(),
	output: z.unknown().optional(),
});

function styleOf(value: string | undefined): ConfirmButtonStyle | null {
	return STYLES.find((style) => style === value) ?? null;
}

export function blankToNull(value: string | null | undefined): string | null {
	const text = value?.trim();
	return text ? text : null;
}

/** The card a Question part carries, or null when it is a plain question. */
export function confirmCardFromPart(
	part: ConfirmPartLike
): ConfirmCardData | null {
	if (part.type !== "tool-Question") {
		return null;
	}
	const input = inputSchema.safeParse(part.input);
	if (!input.success) {
		return null;
	}
	const parsed = cardSchema.safeParse(input.data.confirm);
	if (!parsed.success) {
		return null;
	}
	const ids = new Set(parsed.data.buttons.map((button) => button.id));
	if (ids.size !== parsed.data.buttons.length) {
		return null;
	}
	return {
		buttons: parsed.data.buttons.map((button) => {
			const style = styleOf(button.style) ?? "secondary";
			return {
				// Defense in depth: a danger button needs two presses even if the
				// payload says otherwise.
				confirm: button.confirm === true || style === "danger",
				id: button.id,
				label: button.label,
				note: button.note === true,
				style,
			};
		}),
		danger: parsed.data.danger === true,
		description: blankToNull(parsed.data.description),
		fields: (parsed.data.fields ?? []).filter(
			(field) => field.label.trim() && field.value.trim()
		),
		preview: blankToNull(parsed.data.preview),
		title: parsed.data.title,
	};
}

/** Whether a tool part is a confirm card and not a plain Question card. */
export function isConfirmCardPart(part: ConfirmPartLike): boolean {
	return confirmCardFromPart(part) !== null;
}

function outputRecord(output: unknown) {
	const parsed = outputSchema.safeParse(output);
	if (!parsed.success) {
		return null;
	}
	// Core wraps stored tool results as `{ status, output }`.
	const nested = outputSchema.safeParse(parsed.data.output);
	if (nested.success && parsed.data.output !== undefined) {
		return nested.data;
	}
	return parsed.data;
}

function buttonFor(
	card: ConfirmCardData,
	picked: string | undefined
): ConfirmButton | null {
	if (!picked) {
		return null;
	}
	const lowered = picked.toLowerCase();
	return (
		card.buttons.find((button) => button.id === picked) ??
		card.buttons.find((button) => button.label.toLowerCase() === lowered) ??
		null
	);
}

/** An answer that named none of the card's buttons. */
export const NO_BUTTON: ConfirmOutcome = {
	answeredAt: null,
	buttonId: null,
	dismissed: true,
	label: null,
	note: null,
	style: null,
};

/** The outcome of one Question answer, matched against the card's buttons. */
export function confirmOutcomeFromAnswer(
	card: ConfirmCardData,
	answer: unknown,
	answeredAt: string | null
): ConfirmOutcome {
	const parsed = answerSchema.safeParse(answer);
	const note = parsed.success ? blankToNull(parsed.data.text) : null;
	const button = parsed.success
		? buttonFor(card, parsed.data.selectedIds?.[0])
		: null;
	if (!button) {
		return { ...NO_BUTTON, answeredAt, note };
	}
	return {
		answeredAt,
		buttonId: button.id,
		dismissed: false,
		label: button.label,
		note,
		style: button.style,
	};
}

/**
 * The outcome Core stored on the tool part, or null when the part has none.
 * Core's own record wins; an output with only `answers` (an older record) is
 * matched against the card's buttons.
 */
export function confirmOutcomeFromOutput(
	card: ConfirmCardData,
	output: unknown
): ConfirmOutcome | null {
	const record = outputRecord(output);
	if (!record) {
		return null;
	}
	const stored = outcomeSchema.safeParse(record.confirm);
	if (stored.success && record.confirm !== undefined) {
		const answeredAt = stored.data.answeredAt ?? null;
		const note = blankToNull(stored.data.note);
		const button = buttonFor(card, stored.data.buttonId);
		if (stored.data.dismissed === true || !button) {
			return { ...NO_BUTTON, answeredAt, note };
		}
		return {
			answeredAt,
			buttonId: button.id,
			dismissed: false,
			label: button.label,
			note,
			style: button.style,
		};
	}
	if (record.answers) {
		return confirmOutcomeFromAnswer(card, record.answers[0], null);
	}
	return null;
}

/** The card did not block its turn: Core released the agent without an answer. */
export function isDeferredConfirmPart(part: ConfirmPartLike): boolean {
	const input = inputSchema.safeParse(part.input);
	if (input.success && input.data.async === true) {
		return true;
	}
	return outputRecord(part.output)?.deferred === true;
}

/**
 * The card's state. `live` says the turn that posted the card can still be
 * waiting on it (it is in the newest assistant message). A card with no answer
 * whose turn is over is "unanswered": it never reads as consent.
 */
export function confirmCardState({
	card,
	later,
	live,
	part,
	pressed,
}: {
	card: ConfirmCardData;
	/** The outcome read from the user message that answered a deferred card. */
	later?: ConfirmOutcome;
	live: boolean;
	part: ConfirmPartLike;
	/** The button pressed in this session, before Core's record arrives. */
	pressed?: ConfirmOutcome;
}): ConfirmCardState {
	const stored =
		confirmOutcomeFromOutput(card, part.output) ?? pressed ?? later ?? null;
	if (stored) {
		return stored.dismissed
			? { kind: "dismissed", outcome: stored }
			: { kind: "answered", outcome: stored };
	}
	if (isDeferredConfirmPart(part)) {
		return { deferred: true, kind: "waiting" };
	}
	const settled =
		part.state === "output-error" ||
		(part.output !== undefined && part.output !== null);
	if (settled || !live) {
		return { kind: "unanswered" };
	}
	return { deferred: false, kind: "waiting" };
}

/** The Question answer for a pressed button: the button id, plus the note. */
export function confirmAnswerFor(
	button: ConfirmButton,
	note: string
): QuestionAnswer {
	const text = note.trim().slice(0, CONFIRM_MAX_NOTE);
	return {
		kind: "single",
		selectedIds: [button.id],
		...(button.note && text ? { text } : {}),
	};
}

/** The card as the one-question Question the host's answer path expects. */
export function confirmQuestionFor(card: ConfirmCardData): QuestionConfig {
	return {
		kind: "single",
		options: card.buttons.map((button) => ({
			id: button.id,
			label: button.label,
		})),
		title: card.title,
	};
}
