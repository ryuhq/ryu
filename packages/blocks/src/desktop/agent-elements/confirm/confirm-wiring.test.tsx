// Where the confirm card meets the shared transcript code: the tool renderer
// draws it, the composer question bar leaves it alone, and the row that hides
// Question parts while that bar is open does not hide it.

import { describe, expect, test } from "bun:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { findPendingQuestion } from "../agent-chat-helpers.tsx";
import { pushAssistantToolPart } from "../assistant-tool-parts.tsx";
import { ToolRenderer } from "../tools/tool-renderer.tsx";
import type { AgentChatProps } from "../types.ts";

type Messages = AgentChatProps["messages"];
type ToolPartContext = Parameters<typeof pushAssistantToolPart>[0];
type ToolPart = Parameters<typeof pushAssistantToolPart>[1];

const QUESTION = {
	kind: "single",
	options: [
		{ id: "confirm", label: "Confirm" },
		{ id: "cancel", label: "Cancel" },
	],
	title: "Archive the project?",
};

// No preview: static markup cannot wait for the lazy Markdown renderer.
const CONFIRM_PART = {
	input: {
		async: false,
		confirm: {
			buttons: [
				{ id: "confirm", label: "Confirm", style: "primary" },
				{ id: "cancel", label: "Cancel", style: "ghost" },
			],
			danger: false,
			fields: [{ label: "Project", value: "Atlas" }],
			title: "Archive the project?",
		},
		questions: [QUESTION],
	},
	state: "input-available",
	toolCallId: "confirm-1",
	type: "tool-Question",
};

const PLAIN_PART = {
	input: { questions: [QUESTION] },
	state: "input-available",
	toolCallId: "question-1",
	type: "tool-Question",
};

function transcript(part: unknown): Messages {
	// SAFETY: test fixtures model Core's wire parts, which the AI SDK types narrowly.
	return [
		{ id: "a1", parts: [part], role: "assistant" },
	] as unknown as Messages;
}

/** Draw one tool part the way AssistantParts does while the bar is open. */
function drawnWhileBarIsOpen(part: unknown): ReactNode[] {
	const drawn: ReactNode[] = [];
	// SAFETY: only the fields the single-part path reads are supplied.
	const context = {
		expandCommands: false,
		expandFileEdits: false,
		groupToolUses: false,
		hideToolDetail: false,
		isLast: true,
		isStreaming: false,
		msg: { id: "a1", parts: [part], role: "assistant" },
		nestedToolIds: new Set<string>(),
		nestedToolsMap: new Map(),
		parts: [part],
		pushPart: (node: ReactNode) => {
			drawn.push(node);
		},
		sentAt: undefined,
		suppressQuestionTool: true,
		ToolRendererComponent: ToolRenderer,
	} as unknown as ToolPartContext;
	const next = pushAssistantToolPart(context, part as ToolPart, 0);
	if (next !== 1) {
		throw new Error("one part is one step");
	}
	return drawn;
}

describe("the tool renderer", () => {
	test("draws a confirm card for a Question part that carries one", () => {
		const markup = renderToStaticMarkup(<ToolRenderer part={CONFIRM_PART} />);
		expect(markup).toContain('data-testid="confirm-card"');
		expect(markup).toContain("Archive the project?");
		expect(markup).toContain("Atlas");
		// Outside a chat nothing can deliver an answer, and a card that is not
		// in the newest turn is not waiting.
		expect(markup).toContain('data-state="unanswered"');
	});

	test("a streaming turn shows the card waiting, with its buttons", () => {
		const markup = renderToStaticMarkup(
			<ToolRenderer chatStatus="streaming" part={CONFIRM_PART} />
		);
		expect(markup).toContain('data-state="waiting"');
		expect(markup).toContain('data-button-id="confirm"');
		expect(markup).toContain('data-button-id="cancel"');
	});
});

describe("the composer question bar", () => {
	test("never takes a confirm card", () => {
		const none = new Set<string>();
		expect(
			findPendingQuestion(transcript(CONFIRM_PART), undefined, none)
		).toBeNull();
		expect(
			findPendingQuestion(transcript(PLAIN_PART), undefined, none)?.toolCallId
		).toBe("question-1");
	});

	test("hides plain Question rows while it is open, not confirm cards", () => {
		expect(drawnWhileBarIsOpen(PLAIN_PART)).toHaveLength(0);
		expect(drawnWhileBarIsOpen(CONFIRM_PART)).toHaveLength(1);
	});
});
