import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { EventNoteActions } from "../event-notes-host-context.tsx";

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

const { MemoryNote } = await import("./memory-note.tsx");

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
	act(() => root?.unmount());
	host?.remove();
	root = null;
	host = null;
});

/** Render and let the note's first read of Core settle. */
async function render(node: React.ReactNode): Promise<HTMLElement> {
	const container = document.createElement("div");
	document.body.append(container);
	host = container;
	root = createRoot(container);
	await act(async () => {
		root?.render(node);
		await Promise.resolve();
	});
	return container;
}

function buttons(container: HTMLElement): string[] {
	return [...container.querySelectorAll("button")].map(
		(element) => element.textContent?.trim() ?? ""
	);
}

async function click(container: HTMLElement, label: string, nth = 0) {
	const match = [...container.querySelectorAll("button")].filter(
		(element) => element.textContent?.trim() === label
	)[nth];
	if (!match) {
		throw new Error(`no button "${label}"`);
	}
	await act(async () => {
		match.click();
		await Promise.resolve();
	});
}

function note(container: HTMLElement): HTMLElement {
	const element = container.querySelector<HTMLElement>(
		'[data-testid="event-note"]'
	);
	if (!element) {
		throw new Error("no note rendered");
	}
	return element;
}

interface Calls {
	forgotten: string[];
	opened: number;
	read: string[];
}

function fakeActions(overrides: Partial<EventNoteActions> = {}): {
	actions: EventNoteActions;
	calls: Calls;
} {
	const calls: Calls = { forgotten: [], opened: 0, read: [] };
	const unused = () => {
		throw new Error("a memory note never touches routines");
	};
	const actions: EventNoteActions = {
		describeRoutine: unused,
		forgetMemory: (id) => {
			calls.forgotten.push(id);
			return Promise.resolve();
		},
		loadMemory: (id) => {
			calls.read.push(id);
			return Promise.resolve(TEXT);
		},
		loadRoutine: unused,
		nodeKey: "http://node#0",
		openMemories: () => {
			calls.opened += 1;
		},
		openRoutine: unused,
		runRoutine: unused,
		setRoutineEnabled: unused,
		...overrides,
	};
	return { actions, calls };
}

const TEXT = "Prefers metric units.";

describe("MemoryNote", () => {
	test("without a host it shows the saved text and no buttons", async () => {
		const container = await render(
			<MemoryNote actions={null} id="mem_91" text={TEXT} />
		);
		expect(note(container).dataset.state).toBe("saved");
		expect(container.textContent).toContain("Saved to memory");
		expect(
			container.querySelector('[data-testid="memory-note-text"]')?.textContent
		).toBe(TEXT);
		expect(buttons(container)).toEqual([]);
	});

	test("the text is marked as the user's own, in its own direction", async () => {
		const container = await render(
			<MemoryNote actions={null} id={null} text="يفضل النظام المتري" />
		);
		const text = container.querySelector('[data-testid="memory-note-text"]');
		expect(text?.getAttribute("dir")).toBe("auto");
		expect(text?.getAttribute("data-ryu-i18n")).toBe("off");
	});

	test("a memory with no id has nothing to act on", async () => {
		const { actions, calls } = fakeActions();
		const container = await render(
			<MemoryNote actions={actions} id={null} text={TEXT} />
		);
		expect(buttons(container)).toEqual([]);
		expect(calls.read).toEqual([]);
	});

	test("Open goes to the memories", async () => {
		const { actions, calls } = fakeActions();
		const container = await render(
			<MemoryNote actions={actions} id="mem_91" text={TEXT} />
		);
		expect(calls.read).toEqual(["mem_91"]);
		expect(buttons(container)).toEqual(["Open", "Forget"]);
		await click(container, "Open");
		expect(calls.opened).toBe(1);
	});

	test("Forget asks first, and Cancel keeps the memory", async () => {
		const { actions, calls } = fakeActions();
		const container = await render(
			<MemoryNote actions={actions} id="mem_91" text={TEXT} />
		);
		await click(container, "Forget");
		expect(note(container).dataset.state).toBe("confirming");
		expect(container.textContent).toContain("Forget this memory?");
		expect(calls.forgotten).toEqual([]);
		await click(container, "Cancel");
		expect(note(container).dataset.state).toBe("saved");
		expect(calls.forgotten).toEqual([]);
		expect(buttons(container)).toEqual(["Open", "Forget"]);
	});

	test("the question takes the keyboard focus on Cancel, and Escape cancels", async () => {
		const { actions, calls } = fakeActions();
		const container = await render(
			<MemoryNote actions={actions} id="mem_91" text={TEXT} />
		);
		await click(container, "Forget");
		const question = container.querySelector(
			'[data-testid="inline-confirm-question"]'
		);
		expect(question?.textContent).toBe(
			"Forget this memory? This can't be undone."
		);
		expect(buttons(container)).toEqual(["Cancel", "Forget"]);
		const focused = document.activeElement;
		expect(focused?.textContent?.trim()).toBe("Cancel");
		await act(async () => {
			focused?.dispatchEvent(
				new KeyboardEvent("keydown", { bubbles: true, key: "Escape" })
			);
			await Promise.resolve();
		});
		expect(calls.forgotten).toEqual([]);
		expect(note(container).dataset.state).toBe("saved");
		expect(buttons(container)).toEqual(["Open", "Forget"]);
		// The keyboard is back on the button that asked.
		expect(document.activeElement?.textContent?.trim()).toBe("Forget");
	});

	test("confirming deletes the memory and freezes the note", async () => {
		const { actions, calls } = fakeActions();
		const container = await render(
			<MemoryNote actions={actions} id="mem_91" text={TEXT} />
		);
		await click(container, "Forget");
		await click(container, "Forget");
		expect(calls.forgotten).toEqual(["mem_91"]);
		expect(note(container).dataset.state).toBe("forgotten");
		expect(container.textContent).toContain("This memory was forgotten.");
		expect(container.textContent).not.toContain("Saved to memory");
		expect(buttons(container)).toEqual([]);
	});

	test("a failed delete says so and keeps the memory", async () => {
		const { actions } = fakeActions({
			forgetMemory: () => Promise.reject(new Error("Core refused the delete")),
		});
		const container = await render(
			<MemoryNote actions={actions} id="mem_91" text={TEXT} />
		);
		await click(container, "Forget");
		await click(container, "Forget");
		expect(note(container).dataset.state).toBe("saved");
		expect(container.querySelector('[role="alert"]')?.textContent).toContain(
			"Core refused the delete"
		);
		expect(buttons(container)).toEqual(["Open", "Forget"]);
	});

	test("a reopened chat shows a memory Core no longer has as forgotten", async () => {
		const { actions } = fakeActions({
			loadMemory: () => Promise.resolve(null),
		});
		const container = await render(
			<MemoryNote actions={actions} id="mem_91" text={TEXT} />
		);
		expect(note(container).dataset.state).toBe("forgotten");
		expect(container.textContent).toContain("This memory was forgotten.");
		expect(buttons(container)).toEqual([]);
	});

	test("when Core cannot be asked the note stays as saved, with no buttons", async () => {
		const { actions } = fakeActions({
			loadMemory: () => Promise.reject(new Error("offline")),
		});
		const container = await render(
			<MemoryNote actions={actions} id="mem_91" text={TEXT} />
		);
		expect(note(container).dataset.state).toBe("saved");
		expect(container.textContent).toContain(TEXT);
		expect(buttons(container)).toEqual([]);
	});

	test("the note shows the text Core has under the id, which Forget deletes", async () => {
		const { actions, calls } = fakeActions({
			loadMemory: () => Promise.resolve("Prefers imperial units."),
		});
		const container = await render(
			<MemoryNote actions={actions} id="mem_91" text={TEXT} />
		);
		expect(
			container.querySelector('[data-testid="memory-note-text"]')?.textContent
		).toBe("Prefers imperial units.");
		await click(container, "Forget");
		await click(container, "Forget");
		expect(calls.forgotten).toEqual(["mem_91"]);
	});
});
