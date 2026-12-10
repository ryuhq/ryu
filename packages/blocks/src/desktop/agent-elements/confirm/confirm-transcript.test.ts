import { describe, expect, test } from "bun:test";
import { formatAsyncQuestionAnswer } from "../question/async-question.ts";
import {
	type ConfirmCardData,
	confirmAnswerFor,
	confirmQuestionFor,
} from "./confirm-card-model.ts";
import {
	confirmOutcomeFromAnswerText,
	scanConfirmTranscript,
} from "./confirm-transcript.ts";

const CARD: ConfirmCardData = {
	buttons: [
		{ confirm: false, id: "send", label: "Send", note: false, style: "primary" },
		{
			confirm: false,
			id: "send_later",
			label: "Send later",
			note: false,
			style: "secondary",
		},
		{ confirm: false, id: "edit", label: "Edit", note: true, style: "ghost" },
	],
	danger: false,
	description: null,
	fields: [],
	preview: null,
	title: "Send this email to Dana?",
};

/** The user message the desktop sends for a card that stopped blocking. */
function answerMessage(cardId: string, buttonIndex: number, note = "") {
	const button = CARD.buttons[buttonIndex];
	if (!button) {
		throw new Error("no such button");
	}
	return formatAsyncQuestionAnswer(
		cardId,
		[confirmQuestionFor(CARD)],
		[confirmAnswerFor(button, note)]
	);
}

const question = (toolCallId: string) => ({
	input: { questions: [] },
	toolCallId,
	type: "tool-Question",
});

describe("scanConfirmTranscript", () => {
	test("only the newest assistant message holds cards a turn can wait on", () => {
		const scan = scanConfirmTranscript([
			{ parts: [question("confirm-old")], role: "assistant" },
			{ parts: [{ text: "never mind", type: "text" }], role: "user" },
			{
				parts: [
					{ text: "Here is the draft.", type: "text" },
					question("confirm-new"),
					{ toolCallId: "bash-1", type: "tool-Bash" },
				],
				role: "assistant",
			},
		]);
		expect([...scan.liveIds]).toEqual(["confirm-new"]);
		expect(scan.laterAnswers.size).toBe(0);
	});

	test("an empty transcript has no cards", () => {
		const scan = scanConfirmTranscript([]);
		expect(scan.liveIds.size).toBe(0);
		expect(scan.laterAnswers.size).toBe(0);
	});

	test("finds the message that answered a deferred card", () => {
		const first = answerMessage("confirm-1", 0);
		const second = answerMessage("confirm-2", 2, "shorter please");
		const scan = scanConfirmTranscript([
			{ parts: [question("confirm-1")], role: "assistant" },
			{ content: first, role: "user" },
			{ parts: [question("confirm-2")], role: "assistant" },
			{ parts: [{ text: second, type: "text" }], role: "user" },
			// An assistant message that quotes a marker answers nothing.
			{ parts: [{ text: first, type: "text" }], role: "assistant" },
		]);
		expect(scan.laterAnswers.get("confirm-1")).toBe(first);
		expect(scan.laterAnswers.get("confirm-2")).toBe(second);
		expect(scan.laterAnswers.size).toBe(2);
	});
});

describe("confirmOutcomeFromAnswerText", () => {
	test("reads the pressed button back from the answer message", () => {
		const outcome = confirmOutcomeFromAnswerText(
			CARD,
			answerMessage("confirm-1", 0)
		);
		expect(outcome).toEqual({
			answeredAt: null,
			buttonId: "send",
			dismissed: false,
			label: "Send",
			note: null,
			style: "primary",
		});
	});

	test("the longest label wins, so Send later is not read as Send", () => {
		const outcome = confirmOutcomeFromAnswerText(
			CARD,
			answerMessage("confirm-1", 1)
		);
		expect(outcome.buttonId).toBe("send_later");
	});

	test("keeps the note of an Edit answer", () => {
		const outcome = confirmOutcomeFromAnswerText(
			CARD,
			answerMessage("confirm-1", 2, "shorter, and friendlier")
		);
		expect(outcome.buttonId).toBe("edit");
		expect(outcome.note).toBe("shorter, and friendlier");
	});

	test("an answer that names no button is answered, but with no button", () => {
		for (const text of [
			"Answer to your earlier question:\n- Send this email to Dana?: yes do it",
			"- Another card: Send",
			"",
		]) {
			const outcome = confirmOutcomeFromAnswerText(CARD, text);
			expect(outcome.buttonId).toBeNull();
			expect(outcome.label).toBeNull();
			expect(outcome.dismissed).toBe(false);
		}
	});
});
