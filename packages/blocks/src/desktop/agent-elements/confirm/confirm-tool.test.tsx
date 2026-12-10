import { afterAll, afterEach, describe, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { formatAsyncQuestionAnswer } from "../question/async-question.ts";
import type { AgentChatProps } from "../types.ts";

const registeredDom = globalThis.document === undefined;
if (registeredDom) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
afterAll(async () => {
	if (registeredDom) {
		await GlobalRegistrator.unregister();
	}
});

mock.module("../markdown.tsx", () => ({
	Markdown: ({ content }: { content: string }) => (
		<div data-testid="markdown">{content}</div>
	),
}));

const { ConfirmCardHostProvider } = await import("./confirm-host-context.tsx");
const { ConfirmTool } = await import("./confirm-tool.tsx");

type QuestionTool = NonNullable<AgentChatProps["questionTool"]>;
type Answers = Parameters<NonNullable<QuestionTool["onAnswers"]>>[0];
type Messages = AgentChatProps["messages"];

const CONFIRM = {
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
	fields: [{ label: "To", value: "dana@example.com" }],
	preview: "Hi Dana, the invoice is attached.",
	title: "Send this email to Dana?",
};

const QUESTION = {
	kind: "single" as const,
	options: [
		{ id: "send", label: "Send" },
		{ id: "edit", label: "Edit" },
		{ id: "keep_draft", label: "Keep draft" },
	],
	title: "Send this email to Dana?",
};

function confirmPart(toolCallId: string, extra: Record<string, unknown> = {}) {
	return {
		input: { async: false, confirm: CONFIRM, questions: [QUESTION] },
		state: "input-available",
		toolCallId,
		type: "tool-Question",
		...extra,
	};
}

/** A transcript whose newest assistant message holds `parts`. */
function transcript(parts: unknown[], after: unknown[] = []): Messages {
	// SAFETY: test fixtures model Core's wire parts, which the AI SDK types narrowly.
	return [
		{ id: "u1", parts: [{ text: "Reply to Dana", type: "text" }], role: "user" },
		{ id: "a1", parts, role: "assistant" },
		...after,
	] as unknown as Messages;
}

const mounted: { container: HTMLElement; root: Root }[] = [];
afterEach(async () => {
	for (const { container, root } of mounted.splice(0)) {
		await act(async () => root.unmount());
		container.remove();
	}
});

async function mount(node: ReactNode) {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	mounted.push({ container, root });
	await act(async () => root.render(node));
	return container;
}

async function mountChat({
	chatStatus,
	messages,
	part,
	withHost = true,
}: {
	chatStatus?: string;
	messages: Messages;
	part: ReturnType<typeof confirmPart>;
	withHost?: boolean;
}) {
	const answers: Answers[] = [];
	const single: string[] = [];
	const questionTool: QuestionTool | undefined = withHost
		? {
				onAnswer: ({ answer }) => {
					single.push(answer.selectedIds?.[0] ?? "");
				},
				onAnswers: (payload) => {
					answers.push(payload);
				},
			}
		: undefined;
	const container = await mount(
		<ConfirmCardHostProvider messages={messages} questionTool={questionTool}>
			<ConfirmTool chatStatus={chatStatus} part={part} />
		</ConfirmCardHostProvider>
	);
	return { answers, container, single };
}

function cardState(container: HTMLElement) {
	return container
		.querySelector('[data-testid="confirm-card"]')
		?.getAttribute("data-state");
}

function buttonByText(container: HTMLElement, text: string) {
	return [...container.querySelectorAll("button")].find(
		(button) => button.textContent?.trim() === text
	);
}

async function click(container: HTMLElement, text: string) {
	const button = buttonByText(container, text);
	if (!button) {
		throw new Error(`no button "${text}"`);
	}
	await act(async () => button.click());
}

describe("a blocking card", () => {
	test("answers the waiting tool call and freezes at once", async () => {
		const part = confirmPart("confirm-1");
		const { answers, container, single } = await mountChat({
			messages: transcript([part]),
			part,
		});
		expect(cardState(container)).toBe("waiting");

		await click(container, "Send");
		expect(answers).toEqual([
			{
				answers: [{ kind: "single", selectedIds: ["send"] }],
				async: false,
				questions: [QUESTION],
				toolCallId: "confirm-1",
			},
		]);
		expect(single).toEqual(["send"]);
		expect(cardState(container)).toBe("answered");
		expect(
			container.querySelector('[data-testid="confirm-chosen"]')?.textContent
		).toBe("Send");
		expect(container.querySelectorAll("button")).toHaveLength(0);
	});

	test("shows Core's record after a reload", async () => {
		const part = confirmPart("confirm-1", {
			output: {
				output: {
					answers: [{ kind: "single", selectedIds: ["keep_draft"] }],
					confirm: {
						answeredAt: "2026-11-19T13:00:00+00:00",
						buttonId: "keep_draft",
						label: "Keep draft",
						style: "ghost",
					},
				},
				status: "completed",
			},
			state: "output-available",
		});
		const { container } = await mountChat({
			messages: transcript([part]),
			part,
		});
		expect(cardState(container)).toBe("answered");
		expect(
			container.querySelector('[data-testid="confirm-chosen"]')?.textContent
		).toBe("Keep draft");
		expect(container.querySelectorAll("button")).toHaveLength(0);
	});

	test("is not answered once its turn is over", async () => {
		const part = confirmPart("confirm-1");
		const later = [
			{ id: "u2", parts: [{ text: "never mind", type: "text" }], role: "user" },
			{ id: "a2", parts: [{ text: "Okay.", type: "text" }], role: "assistant" },
		];
		const { container } = await mountChat({
			messages: transcript([part], later),
			part,
		});
		expect(cardState(container)).toBe("unanswered");
		expect(container.textContent).toContain("Not answered");
		expect(container.querySelectorAll("button")).toHaveLength(0);
	});

	test("still waits while its own turn streams", async () => {
		const part = confirmPart("confirm-1");
		const { container } = await mountChat({
			chatStatus: "streaming",
			// The page's message list can lag behind the live transcript.
			messages: transcript([]),
			part,
		});
		expect(cardState(container)).toBe("waiting");
	});

	test("in a chat that cannot answer the buttons are disabled", async () => {
		const part = confirmPart("confirm-1");
		const { container } = await mountChat({
			messages: transcript([part]),
			part,
			withHost: false,
		});
		expect(cardState(container)).toBe("waiting");
		const buttons = [...container.querySelectorAll("button")];
		expect(buttons).toHaveLength(3);
		expect(buttons.every((button) => button.disabled)).toBe(true);
	});
});

describe("a deferred card", () => {
	const deferred = (toolCallId: string) =>
		confirmPart(toolCallId, {
			input: { async: true, confirm: CONFIRM, questions: [QUESTION] },
			output: { deferred: true, message: "The user is not available." },
			state: "output-available",
		});

	test("stays open in an older turn and answers as a message", async () => {
		const part = deferred("confirm-9");
		const later = [
			{ id: "a2", parts: [{ text: "Meanwhile…", type: "text" }], role: "assistant" },
		];
		const { answers, container } = await mountChat({
			messages: transcript([part], later),
			part,
		});
		expect(cardState(container)).toBe("waiting");
		expect(
			container
				.querySelector('[data-testid="confirm-card"]')
				?.getAttribute("data-deferred")
		).toBe("true");

		await click(container, "Keep draft");
		expect(answers).toHaveLength(1);
		expect(answers[0]?.async).toBe(true);
		expect(answers[0]?.answers).toEqual([
			{ kind: "single", selectedIds: ["keep_draft"] },
		]);
		expect(cardState(container)).toBe("answered");
	});

	test("is frozen after a reload by the message that answered it", async () => {
		const part = deferred("confirm-9");
		const answer = formatAsyncQuestionAnswer(
			"confirm-9",
			[QUESTION],
			[{ kind: "single", selectedIds: ["edit"], text: "Shorter, please." }]
		);
		const later = [
			{ id: "u2", parts: [{ text: answer, type: "text" }], role: "user" },
		];
		const { container } = await mountChat({
			messages: transcript([part], later),
			part,
		});
		expect(cardState(container)).toBe("answered");
		expect(
			container.querySelector('[data-testid="confirm-chosen"]')?.textContent
		).toBe("Edit");
		expect(container.textContent).toContain("Shorter, please.");
		expect(container.querySelectorAll("button")).toHaveLength(0);
	});
});

test("a plain Question part draws nothing here", async () => {
	const plain = {
		input: { questions: [QUESTION] },
		toolCallId: "question-1",
		type: "tool-Question",
	};
	const container = await mount(<ConfirmTool part={plain} />);
	expect(container.querySelector('[data-testid="confirm-card"]')).toBeNull();
});
