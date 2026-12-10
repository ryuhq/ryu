import { z } from "zod";
import { answeredQuestionIds } from "../question/async-question.ts";
import {
	blankToNull,
	type ConfirmCardData,
	type ConfirmOutcome,
	NO_BUTTON,
} from "./confirm-card-model.ts";

/**
 * What a confirm card reads from the transcript around it: which cards a turn
 * can still be waiting on, and how a card that stopped blocking (the user was
 * away, or ten minutes passed) was answered later by a user message.
 */

type TranscriptMessages = Parameters<typeof answeredQuestionIds>[0];
type TranscriptMessage = TranscriptMessages[number];

const textSchema = z.string();
const textPartSchema = z.object({ text: z.string(), type: z.literal("text") });
const questionPartSchema = z.object({
	toolCallId: z.string(),
	type: z.literal("tool-Question"),
});

/** Every text body of one user message. */
function userTexts(message: TranscriptMessage): string[] {
	const texts: string[] = [];
	const content = textSchema.safeParse(message.content);
	if (content.success) {
		texts.push(content.data);
	}
	for (const part of message.parts ?? []) {
		const text = textPartSchema.safeParse(part);
		if (text.success) {
			texts.push(text.data.text);
		}
	}
	return texts;
}

/** The tool call ids of the Question parts of one assistant message. */
function questionIds(message: TranscriptMessage): string[] {
	const ids: string[] = [];
	for (const part of message.parts ?? []) {
		const observed = questionPartSchema.safeParse(part);
		if (observed.success) {
			ids.push(observed.data.toolCallId);
		}
	}
	return ids;
}

/**
 * What the cards of a transcript need to know about it: the ids of the Question
 * parts in the newest assistant message (the only ones a turn can still wait
 * on) and, for each answered deferred card, the text of the answer message.
 */
export function scanConfirmTranscript(messages: TranscriptMessages): {
	laterAnswers: Map<string, string>;
	liveIds: Set<string>;
} {
	const laterAnswers = new Map<string, string>();
	let liveIds: Set<string> | null = null;
	for (let index = messages.length - 1; index >= 0; index -= 1) {
		const message = messages[index];
		if (message?.role === "assistant" && liveIds === null) {
			liveIds = new Set(questionIds(message));
		}
		if (message?.role !== "user") {
			continue;
		}
		for (const body of userTexts(message)) {
			const ids = answeredQuestionIds([{ content: body, role: "user" }]);
			for (const id of ids) {
				// The newest answer wins: the scan runs from the end.
				if (!laterAnswers.has(id)) {
					laterAnswers.set(id, body);
				}
			}
		}
	}
	return { laterAnswers, liveIds: liveIds ?? new Set() };
}

/**
 * The outcome of a deferred card, read back from the user message that
 * delivered its answer (`formatAsyncQuestionAnswer` writes one line per
 * question as "- title: label, note").
 */
export function confirmOutcomeFromAnswerText(
	card: ConfirmCardData,
	text: string
): ConfirmOutcome {
	const prefix = `- ${card.title}: `;
	const line = text.split("\n").find((entry) => entry.startsWith(prefix));
	const rest = line?.slice(prefix.length).trim() ?? "";
	// The longest label first, so "Send later" is not read as "Send".
	const button = [...card.buttons]
		.sort((a, b) => b.label.length - a.label.length)
		.find(
			(candidate) =>
				rest === candidate.label || rest.startsWith(`${candidate.label}, `)
		);
	if (!button) {
		return { ...NO_BUTTON, dismissed: false };
	}
	return {
		answeredAt: null,
		buttonId: button.id,
		dismissed: false,
		label: button.label,
		note: blankToNull(rest.slice(button.label.length + 1)),
		style: button.style,
	};
}
