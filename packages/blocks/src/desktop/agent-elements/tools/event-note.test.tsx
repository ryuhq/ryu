import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import type { EventNoteActions } from "../event-notes-host-context.tsx";
import type { EventNoteModel } from "./event-note-logic.ts";
import type { OpenConversationDetail } from "./session-card-tool-logic.ts";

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

const { EventNotesHostContext } = await import(
	"../event-notes-host-context.tsx"
);
const { EventNote } = await import("./event-note.tsx");
const { OPEN_CONVERSATION_EVENT } = await import(
	"./session-card-tool-logic.ts"
);
const { ToolRenderer } = await import("./tool-renderer.tsx");

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
	act(() => root?.unmount());
	host?.remove();
	root = null;
	host = null;
});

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

function note(container: HTMLElement): HTMLElement {
	const element = container.querySelector<HTMLElement>(
		'[data-testid="event-note"]'
	);
	if (!element) {
		throw new Error("no note rendered");
	}
	return element;
}

function part(container: HTMLElement, testId: string): string | null {
	return (
		container.querySelector(`[data-testid="${testId}"]`)?.textContent ?? null
	);
}

function buttons(container: HTMLElement): string[] {
	return [...container.querySelectorAll("button")].map(
		(element) => element.textContent?.trim() ?? ""
	);
}

const JOB = {
	enabled: true,
	id: "job_7f3a",
	name: "Morning briefing",
	schedule: { expr: "0 9 * * *", kind: "cron", tz: "Europe/Lisbon" },
	target: {
		agent_id: "ryu-assistant",
		conversation_id: "conv-42",
		prompt: "Summarise my inbox.",
		type: "agent",
	},
};

const ROUTINE = {
	agentId: "ryu-assistant",
	conversationId: "conv-42",
	enabled: true,
	id: "job_7f3a",
	lastOutcome: null,
	lastRunAt: null,
	name: "Morning briefing",
	schedule: { expr: "0 9 * * *", kind: "cron", tz: "Europe/Lisbon" },
} as const;

const RAN: Extract<EventNoteModel, { kind: "routine-run" }> = {
	error: null,
	kind: "routine-run",
	ok: true,
	ranAt: Date.UTC(2026, 10, 19, 9, 0, 4),
	routine: ROUTINE,
};

describe("quiet event lines", () => {
	test("a forgotten memory, a deleted routine", async () => {
		const forgotten = await render(
			<EventNote model={{ kind: "memory-forgotten" }} />
		);
		expect(note(forgotten).dataset.kind).toBe("memory-forgotten");
		expect(forgotten.textContent).toBe("Forgot a memory");
		expect(buttons(forgotten)).toEqual([]);
		act(() => root?.unmount());
		const deleted = await render(
			<EventNote model={{ kind: "routine-deleted" }} />
		);
		expect(note(deleted).dataset.kind).toBe("routine-deleted");
		expect(deleted.textContent).toBe("Deleted a routine");
	});

	test("a working memory update shows the agent's document as written", async () => {
		const container = await render(
			<EventNote
				model={{ kind: "working-memory", text: "# Trip\n- Flights booked" }}
			/>
		);
		expect(container.textContent).toContain("Updated working memory");
		const detail = container.querySelector('[data-testid="event-note-detail"]');
		expect(detail?.textContent).toBe("# Trip\n- Flights booked");
		expect(detail?.getAttribute("data-ryu-i18n")).toBe("off");
		expect(detail?.getAttribute("dir")).toBe("auto");
		act(() => root?.unmount());
		const patch = await render(
			<EventNote model={{ kind: "working-memory", text: null }} />
		);
		expect(patch.textContent).toBe("Updated working memory");
	});
});

describe("routine run line", () => {
	test("says which routine ran and when, and opens its chat", async () => {
		const container = await render(<EventNote model={RAN} />);
		expect(note(container).dataset.state).toBe("ran");
		expect(part(container, "routine-run-label")).toBe(
			"Ran routine Morning briefing"
		);
		expect(part(container, "routine-run-time")).toContain("2026");
		expect(part(container, "routine-run-error")).toBeNull();
		const opened: OpenConversationDetail[] = [];
		const listen = (event: WindowEventMap["ryu:open-conversation"]) => {
			opened.push(event.detail);
		};
		window.addEventListener(OPEN_CONVERSATION_EVENT, listen);
		try {
			expect(buttons(container)).toEqual(["Open chat"]);
			act(() => container.querySelector("button")?.click());
		} finally {
			window.removeEventListener(OPEN_CONVERSATION_EVENT, listen);
		}
		expect(opened).toEqual([
			{ conversationId: "conv-42", title: "Morning briefing" },
		]);
	});

	test("a failed run says so with Core's reason", async () => {
		const container = await render(
			<EventNote
				model={{
					...RAN,
					error: "agent 'ryu-assistant' is disabled",
					ok: false,
					ranAt: null,
					routine: { ...ROUTINE, conversationId: null },
				}}
			/>
		);
		expect(note(container).dataset.state).toBe("failed");
		expect(part(container, "routine-run-label")).toBe(
			"Routine Morning briefing failed"
		);
		expect(part(container, "routine-run-error")).toBe(
			"agent 'ryu-assistant' is disabled"
		);
		expect(part(container, "routine-run-time")).toBeNull();
		// No chat to open.
		expect(buttons(container)).toEqual([]);
	});

	test("a run whose routine Core did not return still reads as a line", async () => {
		const container = await render(
			<EventNote model={{ ...RAN, routine: null }} />
		);
		expect(part(container, "routine-run-label")).toBe("Ran a routine");
		act(() => root?.unmount());
		const failed = await render(
			<EventNote model={{ ...RAN, ok: false, routine: null }} />
		);
		expect(part(failed, "routine-run-label")).toBe("A routine failed");
	});
});

describe("the host", () => {
	const unused = () => {
		throw new Error("not used by this note");
	};
	const actions: EventNoteActions = {
		describeRoutine: () => ({
			nextRunAt: null,
			scheduleLabel: "Daily at 5:00 PM",
		}),
		forgetMemory: unused,
		loadMemory: () => Promise.resolve("Prefers metric units."),
		loadRoutine: () => Promise.resolve(ROUTINE),
		nodeKey: "http://node#0",
		openMemories: unused,
		openRoutine: unused,
		runRoutine: unused,
		setRoutineEnabled: unused,
	};
	const SAVED: EventNoteModel = {
		id: "mem_91",
		kind: "memory-saved",
		text: "Prefers metric units.",
	};

	test("a mounted host gives the notes their buttons", async () => {
		const hostValue = { useActions: () => actions };
		const memory = await render(
			<EventNotesHostContext.Provider value={hostValue}>
				<EventNote model={SAVED} />
			</EventNotesHostContext.Provider>
		);
		expect(buttons(memory)).toEqual(["Open", "Forget"]);
		act(() => root?.unmount());
		const routine = await render(
			<EventNotesHostContext.Provider value={hostValue}>
				<EventNote
					model={{ change: "created", kind: "routine", routine: ROUTINE }}
				/>
			</EventNotesHostContext.Provider>
		);
		expect(part(routine, "routine-card-schedule")).toBe("Daily at 5:00 PM");
		expect(buttons(routine)).toEqual(["Open", "Pause", "Run now"]);
	});

	test("without a host the notes are a record with no buttons", async () => {
		const memory = await render(<EventNote model={SAVED} />);
		expect(memory.textContent).toContain("Prefers metric units.");
		expect(buttons(memory)).toEqual([]);
	});
});

describe("in the transcript's tool renderer", () => {
	const saved = {
		input: { content: "Prefers metric units.", scope: "user" },
		output: { memory: { content: "Prefers metric units.", id: "mem_91" } },
		state: "output-available",
		toolCallId: "call-1",
		toolName: "memory.store",
		type: "dynamic-tool",
	};

	test("a finished memory.store call renders as the memory note", () => {
		const html = renderToStaticMarkup(<ToolRenderer part={saved} />);
		expect(html).toContain('data-kind="memory-saved"');
		expect(html).toContain("Saved to memory");
		expect(html).toContain("Prefers metric units.");
	});

	test("a finished routines.create call renders as the routine card", () => {
		const html = renderToStaticMarkup(
			<ToolRenderer
				part={{
					input: { name: "Morning briefing" },
					output: [
						{ text: JSON.stringify({ ok: true, routine: JOB }), type: "text" },
					],
					state: "output-available",
					toolCallId: "call-2",
					type: "tool-routines.create",
				}}
			/>
		);
		expect(html).toContain('data-kind="routine"');
		expect(html).toContain("Created routine");
		expect(html).toContain("Morning briefing");
	});

	test("the same call while it runs, or after it failed, keeps its tool row", () => {
		for (const state of ["input-available", "output-error"]) {
			const html = renderToStaticMarkup(
				<ToolRenderer
					part={{ ...saved, errorText: undefined, output: undefined, state }}
				/>
			);
			expect(html).not.toContain('data-testid="event-note"');
			expect(html).not.toContain("Saved to memory");
		}
	});

	test("read-only memory and routine tools keep their tool row", () => {
		const html = renderToStaticMarkup(
			<ToolRenderer
				part={{
					input: {},
					output: { routines: [JOB] },
					state: "output-available",
					toolName: "routines.list",
					type: "dynamic-tool",
				}}
			/>
		);
		expect(html).not.toContain('data-testid="event-note"');
	});
});
