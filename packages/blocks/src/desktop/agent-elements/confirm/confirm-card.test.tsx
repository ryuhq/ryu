import { afterAll, afterEach, describe, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type {
	ConfirmButton,
	ConfirmCardData,
	ConfirmCardState,
} from "./confirm-card-model.ts";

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

// The real renderer is a lazy multi-megabyte chunk; the card only hands it the
// preview text, which is what these tests read.
mock.module("../markdown.tsx", () => ({
	Markdown: ({ content }: { content: string }) => (
		<div data-testid="markdown">{content}</div>
	),
}));

const { CONFIRM_ARM_DELAY_MS, ConfirmCard } = await import(
	"./confirm-card.tsx"
);

const EMAIL: ConfirmCardData = {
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

const DELETE: ConfirmCardData = {
	buttons: [
		{
			confirm: true,
			id: "delete",
			label: "Delete",
			note: false,
			style: "danger",
		},
		{ confirm: false, id: "keep", label: "Keep", note: false, style: "ghost" },
	],
	danger: true,
	description: null,
	fields: [],
	preview: null,
	title: "Delete 3 files?",
};

const WAITING: ConfirmCardState = { deferred: false, kind: "waiting" };

interface Press {
	id: string;
	note: string;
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

async function mountCard(
	card: ConfirmCardData,
	state: ConfirmCardState = WAITING,
	readOnly = false
) {
	const presses: Press[] = [];
	const onPress = (button: ConfirmButton, note: string) => {
		presses.push({ id: button.id, note });
	};
	const container = await mount(
		<ConfirmCard
			card={card}
			onPress={readOnly ? undefined : onPress}
			state={state}
		/>
	);
	return { container, presses };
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

function cardOf(container: HTMLElement) {
	return container.querySelector('[data-testid="confirm-card"]');
}

async function typeInto(field: HTMLTextAreaElement, value: string) {
	const setter = Object.getOwnPropertyDescriptor(
		HTMLTextAreaElement.prototype,
		"value"
	)?.set;
	await act(async () => {
		field.focus();
		setter?.call(field, value);
		field.dispatchEvent(new Event("input", { bubbles: true }));
		field.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true }));
	});
}

const wait = (ms: number) =>
	act(async () => {
		await new Promise((resolve) => setTimeout(resolve, ms));
	});

describe("a waiting card", () => {
	test("shows the title, the facts, the preview and the agent's buttons", async () => {
		const { container } = await mountCard(EMAIL);
		const card = cardOf(container);
		expect(card?.getAttribute("data-state")).toBe("waiting");
		expect(card?.getAttribute("aria-label")).toBe("Send this email to Dana?");
		const text = container.textContent ?? "";
		for (const shown of [
			"Send this email to Dana?",
			"Reply to her question about the invoice.",
			"dana@example.com",
			"Invoice 42",
			"the invoice is **attached**.",
			"Waiting for your decision",
		]) {
			expect(text).toContain(shown);
		}
		const labels = [...container.querySelectorAll("button")].map((button) =>
			button.textContent?.trim()
		);
		expect(labels).toEqual(["Send", "Edit", "Keep draft"]);
	});

	test("a press hands the button to the host, once", async () => {
		const { container, presses } = await mountCard(EMAIL);
		await click(container, "Send");
		await click(container, "Send");
		await click(container, "Keep draft");
		expect(presses).toEqual([{ id: "send", note: "" }]);
	});

	test("without a host the buttons are shown but cannot be pressed", async () => {
		const { container, presses } = await mountCard(EMAIL, WAITING, true);
		const buttons = [...container.querySelectorAll("button")];
		expect(buttons).toHaveLength(3);
		expect(buttons.every((button) => button.disabled)).toBe(true);
		await click(container, "Send");
		expect(presses).toEqual([]);
	});

	test("a short preview has no fold, a long one opens and closes", async () => {
		const short = await mountCard(EMAIL);
		expect(buttonByText(short.container, "Show all")).toBeUndefined();

		const long = await mountCard({ ...EMAIL, preview: "word ".repeat(400) });
		const preview = () =>
			long.container.querySelector('[data-testid="confirm-preview"]');
		expect(preview()?.getAttribute("data-folded")).toBe("true");
		await click(long.container, "Show all");
		expect(preview()?.getAttribute("data-folded")).toBe("false");
		await click(long.container, "Show less");
		expect(preview()?.getAttribute("data-folded")).toBe("true");
	});
});

describe("a danger button", () => {
	test("needs a second, separate press", async () => {
		const { container, presses } = await mountCard(DELETE);
		expect(cardOf(container)?.getAttribute("data-danger")).toBe("true");

		await click(container, "Delete");
		expect(presses).toEqual([]);
		expect(container.textContent).toContain("Click again to confirm");
		expect(
			buttonByText(container, "Delete")?.getAttribute("data-armed")
		).toBe("true");

		// The second half of a double click does not count.
		await click(container, "Delete");
		expect(presses).toEqual([]);

		await wait(CONFIRM_ARM_DELAY_MS + 60);
		await click(container, "Delete");
		expect(presses).toEqual([{ id: "delete", note: "" }]);
	});

	test("the other button still answers with one press", async () => {
		const { container, presses } = await mountCard(DELETE);
		await click(container, "Delete");
		await click(container, "Keep");
		expect(presses).toEqual([{ id: "keep", note: "" }]);
	});
});

describe("a note button", () => {
	test("asks what should change and sends the note with the button", async () => {
		const { container, presses } = await mountCard(EMAIL);
		await click(container, "Edit");
		expect(presses).toEqual([]);
		expect(container.textContent).toContain("What should change?");
		const field = container.querySelector("textarea");
		if (!field) {
			throw new Error("the note box must open");
		}
		expect(buttonByText(container, "Send to agent")?.disabled).toBe(true);

		await typeInto(field, "Shorter, please.");
		expect(buttonByText(container, "Send to agent")?.disabled).toBe(false);
		await click(container, "Send to agent");
		expect(presses).toEqual([{ id: "edit", note: "Shorter, please." }]);
	});

	test("Back returns to the buttons and sends nothing", async () => {
		const { container, presses } = await mountCard(EMAIL);
		await click(container, "Edit");
		await click(container, "Back");
		expect(container.querySelector("textarea")).toBeNull();
		expect(buttonByText(container, "Keep draft")).toBeDefined();
		expect(presses).toEqual([]);
	});
});

describe("a frozen card", () => {
	test("says which button was pressed, keeps the note and offers no buttons", async () => {
		const { container } = await mountCard(EMAIL, {
			kind: "answered",
			outcome: {
				answeredAt: "2026-11-19T13:00:00+00:00",
				buttonId: "edit",
				dismissed: false,
				label: "Edit",
				note: "Shorter, please.",
				style: "secondary",
			},
		});
		expect(cardOf(container)?.getAttribute("data-state")).toBe("answered");
		expect(container.querySelectorAll("button")).toHaveLength(0);
		const record = container.querySelector('[data-testid="confirm-record"]');
		expect(record?.textContent).toContain("Your answer");
		expect(
			container.querySelector('[data-testid="confirm-chosen"]')?.textContent
		).toBe("Edit");
		expect(record?.textContent).toContain("Your note");
		expect(record?.textContent).toContain("Shorter, please.");
		expect(record?.querySelector("time")?.getAttribute("datetime")).toBe(
			"2026-11-19T13:00:00+00:00"
		);
		// What was approved stays on the card.
		expect(container.textContent).toContain("dana@example.com");
		expect(container.textContent).toContain("the invoice is **attached**.");
	});

	test("an answer that named no button reads as answered, not as a button", async () => {
		const { container } = await mountCard(EMAIL, {
			kind: "answered",
			outcome: {
				answeredAt: null,
				buttonId: null,
				dismissed: false,
				label: null,
				note: null,
				style: null,
			},
		});
		const record = container.querySelector('[data-testid="confirm-record"]');
		expect(record?.textContent).toContain("Answered");
		expect(
			container.querySelector('[data-testid="confirm-chosen"]')
		).toBeNull();
		expect(record?.querySelector("time")).toBeNull();
	});

	test("a dismissed or unanswered card says so and offers no buttons", async () => {
		const dismissed = await mountCard(EMAIL, {
			kind: "dismissed",
			outcome: {
				answeredAt: null,
				buttonId: null,
				dismissed: true,
				label: null,
				note: null,
				style: null,
			},
		});
		const unanswered = await mountCard(DELETE, { kind: "unanswered" });
		for (const { container } of [dismissed, unanswered]) {
			expect(container.textContent).toContain("Not answered");
			expect(container.querySelectorAll("button")).toHaveLength(0);
		}
		expect(cardOf(unanswered.container)?.getAttribute("data-state")).toBe(
			"unanswered"
		);
	});
});
