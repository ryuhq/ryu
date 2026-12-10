import { describe, expect, test } from "bun:test";
import {
	CONFIRM_MAX_NOTE,
	type ConfirmOutcome,
	confirmAnswerFor,
	confirmCardFromPart,
	confirmCardState,
	confirmOutcomeFromAnswer,
	confirmOutcomeFromOutput,
	confirmQuestionFor,
	isConfirmCardPart,
	isDeferredConfirmPart,
} from "./confirm-card-model.ts";

const AT = "2026-11-19T13:00:00+00:00";

const EMAIL = {
	buttons: [
		{ confirm: false, id: "send", label: "Send", note: false, style: "primary" },
		{ confirm: false, id: "edit", label: "Edit", note: true, style: "secondary" },
		{
			confirm: false,
			id: "keep_draft",
			label: "Keep draft",
			note: false,
			style: "ghost",
		},
	],
	danger: false,
	description: "Reply to her question about the invoice.",
	fields: [
		{ label: "To", value: "dana@example.com" },
		{ label: "Subject", value: "Invoice 42" },
	],
	preview: "Hi Dana,\n\nthe invoice is **attached**.",
	title: "Send this email to Dana?",
};

function part(confirm: unknown, extra: Record<string, unknown> = {}) {
	return {
		input: {
			async: false,
			confirm,
			questions: [{ id: "q-0", kind: "single", title: "Send?" }],
			toolCallId: "confirm-1",
		},
		state: "input-available",
		toolCallId: "confirm-1",
		type: "tool-Question",
		...extra,
	};
}

function emailCard() {
	const card = confirmCardFromPart(part(EMAIL));
	if (!card) {
		throw new Error("the email card must parse");
	}
	return card;
}

describe("confirmCardFromPart", () => {
	test("reads the card Core posts on a Question part", () => {
		const card = emailCard();
		expect(card.title).toBe("Send this email to Dana?");
		expect(card.fields).toHaveLength(2);
		expect(card.buttons.map((button) => button.id)).toEqual([
			"send",
			"edit",
			"keep_draft",
		]);
		expect(card.buttons[1]?.note).toBe(true);
		expect(card.preview).toContain("**attached**");
		expect(card.danger).toBe(false);
		expect(isConfirmCardPart(part(EMAIL))).toBe(true);
	});

	test("a plain Question part is not a confirm card", () => {
		const plain = {
			input: { questions: [{ kind: "single", title: "Which one?" }] },
			type: "tool-Question",
		};
		expect(confirmCardFromPart(plain)).toBeNull();
		expect(isConfirmCardPart(plain)).toBe(false);
		expect(isConfirmCardPart({ ...part(EMAIL), type: "tool-Bash" })).toBe(
			false
		);
		expect(isConfirmCardPart({ type: "tool-Question" })).toBe(false);
	});

	test("a payload outside Core's limits is not drawn as a card", () => {
		const button = (id: string) => ({ id, label: id });
		const five = ["a", "b", "c", "d", "e"].map(button);
		const nineFields = Array.from({ length: 9 }, (_, index) => ({
			label: String(index),
			value: "x",
		}));
		for (const bad of [
			{ ...EMAIL, buttons: [] },
			{ ...EMAIL, buttons: five },
			{ ...EMAIL, fields: nineFields },
			{ ...EMAIL, title: "" },
			{ ...EMAIL, buttons: [button("go"), button("go")] },
			"Send it",
			null,
		]) {
			expect(confirmCardFromPart(part(bad))).toBeNull();
		}
	});

	test("a danger button always needs a second press", () => {
		const card = confirmCardFromPart(
			part({
				buttons: [
					{ confirm: false, id: "delete", label: "Delete", style: "danger" },
					{ id: "keep", label: "Keep", style: "sparkly" },
				],
				danger: true,
				title: "Delete 3 files?",
			})
		);
		expect(card?.danger).toBe(true);
		expect(card?.buttons[0]?.confirm).toBe(true);
		// An unknown style falls back to the quiet one.
		expect(card?.buttons[1]?.style).toBe("secondary");
		expect(card?.buttons[1]?.confirm).toBe(false);
		expect(card?.fields).toEqual([]);
		expect(card?.preview).toBeNull();
	});
});

describe("confirmOutcomeFromOutput", () => {
	const record = { answeredAt: AT, buttonId: "send", label: "Send" };

	test("reads Core's record, plain or wrapped", () => {
		const card = emailCard();
		const expected: ConfirmOutcome = {
			answeredAt: AT,
			buttonId: "send",
			dismissed: false,
			label: "Send",
			note: null,
			style: "primary",
		};
		expect(confirmOutcomeFromOutput(card, { confirm: record })).toEqual(
			expected
		);
		expect(
			confirmOutcomeFromOutput(card, {
				output: { answers: [], confirm: record },
				status: "completed",
			})
		).toEqual(expected);
	});

	test("keeps the note of an Edit answer", () => {
		const outcome = confirmOutcomeFromOutput(emailCard(), {
			confirm: { answeredAt: AT, buttonId: "edit", note: " shorter please " },
		});
		expect(outcome?.buttonId).toBe("edit");
		expect(outcome?.note).toBe("shorter please");
	});

	test("a dismissal or an unknown button is never a pressed button", () => {
		const card = emailCard();
		for (const confirm of [
			{ answeredAt: AT, dismissed: true },
			{ answeredAt: AT, buttonId: "approve_everything", label: "Send" },
			{},
		]) {
			const outcome = confirmOutcomeFromOutput(card, { confirm });
			expect(outcome?.dismissed).toBe(true);
			expect(outcome?.buttonId).toBeNull();
			expect(outcome?.label).toBeNull();
		}
	});

	test("an output with only answers is matched against the buttons", () => {
		const card = emailCard();
		const byId = confirmOutcomeFromOutput(card, {
			answers: [{ kind: "single", selectedIds: ["keep_draft"] }],
		});
		expect(byId?.label).toBe("Keep draft");
		const byLabel = confirmOutcomeFromOutput(card, {
			answers: [{ kind: "single", selectedIds: ["keep draft"] }],
		});
		expect(byLabel?.buttonId).toBe("keep_draft");
		const skipped = confirmOutcomeFromOutput(card, {
			answers: [{ kind: "skip" }],
		});
		expect(skipped?.dismissed).toBe(true);
	});

	test("no output, a deferred output and other shapes carry no outcome", () => {
		const card = emailCard();
		expect(confirmOutcomeFromOutput(card, undefined)).toBeNull();
		expect(confirmOutcomeFromOutput(card, "done")).toBeNull();
		expect(
			confirmOutcomeFromOutput(card, { deferred: true, message: "later" })
		).toBeNull();
	});
});

describe("confirmCardState", () => {
	const card = emailCard();
	const pressed = confirmOutcomeFromAnswer(
		card,
		{ kind: "single", selectedIds: ["send"] },
		AT
	);

	test("a card in the newest turn waits, an older one reads as not answered", () => {
		expect(confirmCardState({ card, live: true, part: part(EMAIL) })).toEqual({
			deferred: false,
			kind: "waiting",
		});
		expect(confirmCardState({ card, live: false, part: part(EMAIL) })).toEqual(
			{ kind: "unanswered" }
		);
	});

	test("a failed or foreign output is not answered, even in the newest turn", () => {
		expect(
			confirmCardState({
				card,
				live: true,
				part: part(EMAIL, { state: "output-error" }),
			}).kind
		).toBe("unanswered");
		expect(
			confirmCardState({
				card,
				live: true,
				part: part(EMAIL, { output: "cancelled" }),
			}).kind
		).toBe("unanswered");
	});

	test("a deferred card stays open until it is answered", () => {
		const deferred = part(EMAIL, { output: { deferred: true } });
		expect(isDeferredConfirmPart(deferred)).toBe(true);
		expect(isDeferredConfirmPart(part(EMAIL))).toBe(false);
		expect(confirmCardState({ card, live: false, part: deferred })).toEqual({
			deferred: true,
			kind: "waiting",
		});
		expect(
			confirmCardState({ card, later: pressed, live: false, part: deferred })
		).toEqual({ kind: "answered", outcome: pressed });
	});

	test("Core's record wins over the button pressed in this session", () => {
		const stored = part(EMAIL, {
			output: { confirm: { answeredAt: AT, buttonId: "keep_draft" } },
			state: "output-available",
		});
		const state = confirmCardState({ card, live: true, part: stored, pressed });
		expect(state.kind).toBe("answered");
		expect(state.kind === "answered" && state.outcome.buttonId).toBe(
			"keep_draft"
		);
		expect(
			confirmCardState({ card, live: true, part: part(EMAIL), pressed })
		).toEqual({ kind: "answered", outcome: pressed });
	});

	test("a dismissal is its own state", () => {
		const state = confirmCardState({
			card,
			live: true,
			part: part(EMAIL, { output: { confirm: { dismissed: true } } }),
		});
		expect(state.kind).toBe("dismissed");
	});
});

describe("answers", () => {
	test("a press answers with the button id, and the note only where asked", () => {
		const [send, edit] = emailCard().buttons;
		if (!(send && edit)) {
			throw new Error("the email card has its buttons");
		}
		expect(confirmAnswerFor(send, "ignored")).toEqual({
			kind: "single",
			selectedIds: ["send"],
		});
		expect(confirmAnswerFor(edit, "  shorter please ")).toEqual({
			kind: "single",
			selectedIds: ["edit"],
			text: "shorter please",
		});
		expect(confirmAnswerFor(edit, "   ")).toEqual({
			kind: "single",
			selectedIds: ["edit"],
		});
		const long = confirmAnswerFor(edit, "x".repeat(CONFIRM_MAX_NOTE + 50));
		expect(long.text).toHaveLength(CONFIRM_MAX_NOTE);
	});

	test("the card maps to the one question the answer path expects", () => {
		expect(confirmQuestionFor(emailCard())).toEqual({
			kind: "single",
			options: [
				{ id: "send", label: "Send" },
				{ id: "edit", label: "Edit" },
				{ id: "keep_draft", label: "Keep draft" },
			],
			title: "Send this email to Dana?",
		});
	});

	test("an answer is matched to its button with the time it was given", () => {
		const outcome = confirmOutcomeFromAnswer(
			emailCard(),
			{ kind: "single", selectedIds: ["edit"], text: "shorter" },
			AT
		);
		expect(outcome).toEqual({
			answeredAt: AT,
			buttonId: "edit",
			dismissed: false,
			label: "Edit",
			note: "shorter",
			style: "secondary",
		});
	});
});
