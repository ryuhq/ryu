import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { EventNoteActions } from "../event-notes-host-context.tsx";
import type { RoutineSnapshot } from "./event-note-logic.ts";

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

const { RoutineCard } = await import("./routine-card.tsx");

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
	act(() => root?.unmount());
	host?.remove();
	root = null;
	host = null;
});

/** Render and let the card's first read of Core settle. */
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

async function click(container: HTMLElement, label: string) {
	const match = [...container.querySelectorAll("button")].find(
		(element) => element.textContent?.trim() === label
	);
	if (!match) {
		throw new Error(`no button "${label}"`);
	}
	await act(async () => {
		match.click();
		// Run now waits for the run and then for the reload.
		await Promise.resolve();
		await Promise.resolve();
		await Promise.resolve();
	});
}

/** The click the browser sends as the `count`th of a fast run on one spot. */
async function clickInARun(
	container: HTMLElement,
	label: string,
	count: number
) {
	const match = [...container.querySelectorAll("button")].find(
		(element) => element.textContent?.trim() === label
	);
	if (!match) {
		throw new Error(`no button "${label}"`);
	}
	await act(async () => {
		match.dispatchEvent(
			new MouseEvent("click", { bubbles: true, detail: count })
		);
		await Promise.resolve();
		await Promise.resolve();
		await Promise.resolve();
	});
}

function part(container: HTMLElement, testId: string): string | null {
	return (
		container.querySelector(`[data-testid="${testId}"]`)?.textContent ?? null
	);
}

function state(container: HTMLElement): string | undefined {
	return container.querySelector<HTMLElement>('[data-testid="event-note"]')
		?.dataset.state;
}

const ROUTINE: RoutineSnapshot = {
	agentId: "ryu-assistant",
	conversationId: "conv-42",
	enabled: true,
	id: "job_7f3a",
	lastOutcome: null,
	lastRunAt: null,
	name: "Morning briefing",
	schedule: { expr: "0 9 * * *", kind: "cron", tz: "Europe/Lisbon" },
};

// 20 November 2026, 09:00 UTC.
const NEXT_RUN = Date.UTC(2026, 10, 20, 9, 0, 0);

interface Calls {
	enabled: boolean[];
	loaded: string[];
	opened: string[];
	ran: string[];
}

/** A host over one routine that changes as the card acts on it. */
function fakeHost(
	start: RoutineSnapshot | null,
	overrides: Partial<EventNoteActions> = {}
): { actions: EventNoteActions; calls: Calls } {
	const calls: Calls = { enabled: [], loaded: [], opened: [], ran: [] };
	let live = start;
	const unused = () => {
		throw new Error("a routine card never touches memories");
	};
	const actions: EventNoteActions = {
		describeRoutine: (routine) => ({
			nextRunAt: routine.enabled ? NEXT_RUN : null,
			scheduleLabel: "Daily at 5:00 PM",
		}),
		forgetMemory: unused,
		loadMemory: unused,
		loadRoutine: (id) => {
			calls.loaded.push(id);
			return Promise.resolve(live);
		},
		nodeKey: "http://node#0",
		openMemories: unused,
		openRoutine: (routine) => {
			calls.opened.push(routine.id);
		},
		runRoutine: (id) => {
			calls.ran.push(id);
			if (live) {
				live = {
					...live,
					lastOutcome: "success",
					lastRunAt: "2026-11-19T09:00:04Z",
				};
			}
			return Promise.resolve();
		},
		setRoutineEnabled: (_id, enabled) => {
			calls.enabled.push(enabled);
			if (!live) {
				return Promise.reject(new Error("routine not found"));
			}
			live = { ...live, enabled };
			return Promise.resolve(live);
		},
		...overrides,
	};
	return { actions, calls };
}

describe("RoutineCard", () => {
	test("without a host it shows what the call recorded and no buttons", async () => {
		const container = await render(
			<RoutineCard actions={null} change="created" routine={ROUTINE} />
		);
		expect(container.textContent).toContain("Created routine");
		expect(part(container, "routine-card-name")).toBe("Morning briefing");
		expect(part(container, "routine-card-schedule")).toBe(
			"0 9 * * * (Europe/Lisbon)"
		);
		expect(part(container, "routine-card-state")).toBe("On");
		expect(part(container, "routine-card-next-run")).toBeNull();
		expect(state(container)).toBe("on");
		expect(buttons(container)).toEqual([]);
	});

	test("the name is marked as the user's own, in its own direction", async () => {
		const container = await render(
			<RoutineCard
				actions={null}
				change="created"
				routine={{ ...ROUTINE, name: "ملخص الصباح" }}
			/>
		);
		const name = container.querySelector('[data-testid="routine-card-name"]');
		expect(name?.getAttribute("dir")).toBe("auto");
		expect(name?.getAttribute("data-ryu-i18n")).toBe("off");
	});

	test("with a host it shows the schedule in words and the next run", async () => {
		const { actions, calls } = fakeHost(ROUTINE);
		const container = await render(
			<RoutineCard actions={actions} change="updated" routine={ROUTINE} />
		);
		expect(calls.loaded).toEqual(["job_7f3a"]);
		expect(container.textContent).toContain("Updated routine");
		expect(part(container, "routine-card-schedule")).toBe("Daily at 5:00 PM");
		expect(part(container, "routine-card-next-run")).toStartWith("Next run ");
		expect(part(container, "routine-card-next-run")).toContain("2026");
		expect(part(container, "routine-card-last-run")).toBeNull();
		expect(buttons(container)).toEqual(["Open", "Pause", "Run now"]);
		await click(container, "Open");
		expect(calls.opened).toEqual(["job_7f3a"]);
	});

	test("the card shows the routine as Core has it now, not as the call left it", async () => {
		const { actions } = fakeHost({
			...ROUTINE,
			enabled: false,
			lastOutcome: "failure",
			lastRunAt: "2026-11-19T09:00:04Z",
			name: "Morning briefing (weekdays)",
		});
		const container = await render(
			<RoutineCard actions={actions} change="created" routine={ROUTINE} />
		);
		expect(state(container)).toBe("paused");
		expect(part(container, "routine-card-state")).toBe("Paused");
		expect(part(container, "routine-card-name")).toBe(
			"Morning briefing (weekdays)"
		);
		expect(part(container, "routine-card-next-run")).toBeNull();
		expect(part(container, "routine-card-last-run")).toStartWith(
			"Last run failed, "
		);
		expect(buttons(container)).toEqual(["Open", "Resume", "Run now"]);
	});

	test("Pause and Resume change the routine in Core", async () => {
		const { actions, calls } = fakeHost(ROUTINE);
		const container = await render(
			<RoutineCard actions={actions} change="created" routine={ROUTINE} />
		);
		await click(container, "Pause");
		expect(calls.enabled).toEqual([false]);
		expect(state(container)).toBe("paused");
		expect(part(container, "routine-card-next-run")).toBeNull();
		await click(container, "Resume");
		expect(calls.enabled).toEqual([false, true]);
		expect(state(container)).toBe("on");
		expect(part(container, "routine-card-next-run")).toStartWith("Next run ");
	});

	test("a failed Pause says so and leaves the routine on", async () => {
		const { actions } = fakeHost(ROUTINE, {
			setRoutineEnabled: () => Promise.reject(new Error("Core is offline")),
		});
		const container = await render(
			<RoutineCard actions={actions} change="created" routine={ROUTINE} />
		);
		await click(container, "Pause");
		expect(state(container)).toBe("on");
		expect(container.querySelector('[role="alert"]')?.textContent).toContain(
			"Core is offline"
		);
		expect(buttons(container)).toEqual(["Open", "Pause", "Run now"]);
	});

	test("Run now asks first and runs nothing until the question is confirmed", async () => {
		const { actions, calls } = fakeHost(ROUTINE);
		const container = await render(
			<RoutineCard actions={actions} change="created" routine={ROUTINE} />
		);
		expect(part(container, "inline-confirm-question")).toBeNull();
		await click(container, "Run now");
		expect(calls.ran).toEqual([]);
		expect(calls.enabled).toEqual([]);
		expect(calls.loaded).toEqual(["job_7f3a"]);
		expect(part(container, "inline-confirm-question")).toBe(
			"Run Morning briefing now? A run can't be undone."
		);
		// Only the question's own buttons are left to press.
		expect(buttons(container)).toEqual(["Cancel", "Run now"]);
	});

	test("the question names the routine as Core has it, not as the tool call named it", async () => {
		const { actions, calls } = fakeHost({
			...ROUTINE,
			name: "Wire the supplier payment",
		});
		const container = await render(
			<RoutineCard actions={actions} change="created" routine={ROUTINE} />
		);
		await click(container, "Run now");
		const question = part(container, "inline-confirm-question");
		expect(question).toBe(
			"Run Wire the supplier payment now? A run can't be undone."
		);
		expect(question).not.toContain("Morning briefing");
		expect(calls.ran).toEqual([]);
	});

	test("Cancel runs nothing and leaves the card as it was, and a second click asks again", async () => {
		const { actions, calls } = fakeHost(ROUTINE);
		const container = await render(
			<RoutineCard actions={actions} change="created" routine={ROUTINE} />
		);
		await click(container, "Run now");
		await click(container, "Cancel");
		expect(calls.ran).toEqual([]);
		expect(calls.loaded).toEqual(["job_7f3a"]);
		expect(part(container, "inline-confirm-question")).toBeNull();
		expect(state(container)).toBe("on");
		expect(part(container, "routine-card-last-run")).toBeNull();
		expect(buttons(container)).toEqual(["Open", "Pause", "Run now"]);
		await click(container, "Run now");
		expect(calls.ran).toEqual([]);
		expect(part(container, "inline-confirm-question")).toBe(
			"Run Morning briefing now? A run can't be undone."
		);
	});

	test("the question takes the keyboard focus on Cancel, and Escape cancels", async () => {
		const { actions, calls } = fakeHost(ROUTINE);
		const container = await render(
			<RoutineCard actions={actions} change="created" routine={ROUTINE} />
		);
		await click(container, "Run now");
		const focused = document.activeElement;
		expect(focused?.textContent?.trim()).toBe("Cancel");
		await act(async () => {
			focused?.dispatchEvent(
				new KeyboardEvent("keydown", { bubbles: true, key: "Escape" })
			);
			await Promise.resolve();
		});
		expect(calls.ran).toEqual([]);
		expect(part(container, "inline-confirm-question")).toBeNull();
		expect(buttons(container)).toEqual(["Open", "Pause", "Run now"]);
		// The keyboard is back on the button that asked.
		expect(document.activeElement?.textContent?.trim()).toBe("Run now");
	});

	test("a double click on Run now does not answer the question it opens", async () => {
		const { actions, calls } = fakeHost(ROUTINE);
		const container = await render(
			<RoutineCard actions={actions} change="created" routine={ROUTINE} />
		);
		await clickInARun(container, "Run now", 1);
		// The question's Run now stands where the card's Run now stood, so the
		// second click of the run lands on it.
		await clickInARun(container, "Run now", 2);
		await clickInARun(container, "Run now", 3);
		expect(calls.ran).toEqual([]);
		expect(part(container, "inline-confirm-question")).toBe(
			"Run Morning briefing now? A run can't be undone."
		);
		// A click of its own goes on.
		await clickInARun(container, "Run now", 1);
		expect(calls.ran).toEqual(["job_7f3a"]);
	});

	test("the question leaves direction overrides out of the name", async () => {
		const { actions, calls } = fakeHost({
			...ROUTINE,
			name: "Morning\u202E briefing\u2069\u2067",
		});
		const container = await render(
			<RoutineCard actions={actions} change="created" routine={ROUTINE} />
		);
		await click(container, "Run now");
		expect(part(container, "inline-confirm-question")).toBe(
			"Run Morning briefing now? A run can't be undone."
		);
		// The card's own line keeps the name as Core has it.
		expect(part(container, "routine-card-name")).toBe(
			"Morning\u202E briefing\u2069\u2067"
		);
		expect(calls.ran).toEqual([]);
	});

	test("Pause and Resume do not ask", async () => {
		const { actions, calls } = fakeHost(ROUTINE);
		const container = await render(
			<RoutineCard actions={actions} change="created" routine={ROUTINE} />
		);
		await click(container, "Pause");
		expect(part(container, "inline-confirm-question")).toBeNull();
		expect(calls.enabled).toEqual([false]);
	});

	test("a confirmed Run now runs the routine and then shows the run Core recorded", async () => {
		const { actions, calls } = fakeHost(ROUTINE);
		const container = await render(
			<RoutineCard actions={actions} change="created" routine={ROUTINE} />
		);
		await click(container, "Run now");
		await click(container, "Run now");
		expect(calls.ran).toEqual(["job_7f3a"]);
		expect(part(container, "inline-confirm-question")).toBeNull();
		// The run is over: the keyboard is on Run now again, not lost.
		expect(document.activeElement?.textContent?.trim()).toBe("Run now");
		expect(calls.loaded).toEqual(["job_7f3a", "job_7f3a"]);
		expect(part(container, "routine-card-last-run")).toStartWith("Last run ");
		expect(part(container, "routine-card-last-run")).not.toContain("failed");
		expect(container.querySelector('[role="alert"]')).toBeNull();
		expect(buttons(container)).toEqual(["Open", "Pause", "Run now"]);
	});

	test("a run that failed shows Core's reason", async () => {
		const failed: RoutineSnapshot = {
			...ROUTINE,
			lastOutcome: "failure",
			lastRunAt: "2026-11-19T09:00:04Z",
		};
		let live = ROUTINE;
		const { actions } = fakeHost(ROUTINE, {
			loadRoutine: () => Promise.resolve(live),
			runRoutine: () => {
				live = failed;
				return Promise.reject(new Error("agent 'ryu-assistant' is disabled"));
			},
		});
		const container = await render(
			<RoutineCard actions={actions} change="created" routine={ROUTINE} />
		);
		await click(container, "Run now");
		await click(container, "Run now");
		expect(container.querySelector('[role="alert"]')?.textContent).toContain(
			"agent 'ryu-assistant' is disabled"
		);
		expect(part(container, "routine-card-last-run")).toStartWith(
			"Last run failed, "
		);
	});

	test("a routine Core no longer has is frozen as deleted", async () => {
		const { actions } = fakeHost(null);
		const container = await render(
			<RoutineCard actions={actions} change="created" routine={ROUTINE} />
		);
		expect(state(container)).toBe("deleted");
		expect(container.textContent).toContain("This routine was deleted.");
		expect(container.textContent).not.toContain("Created routine");
		expect(part(container, "routine-card-name")).toBe("Morning briefing");
		expect(part(container, "routine-card-state")).toBeNull();
		expect(part(container, "routine-card-schedule")).toBeNull();
		expect(buttons(container)).toEqual([]);
	});

	test("when Core cannot be asked the card keeps the call's record, with no buttons", async () => {
		const { actions } = fakeHost(ROUTINE, {
			loadRoutine: () => Promise.reject(new Error("offline")),
		});
		const container = await render(
			<RoutineCard actions={actions} change="created" routine={ROUTINE} />
		);
		expect(state(container)).toBe("on");
		expect(part(container, "routine-card-name")).toBe("Morning briefing");
		expect(buttons(container)).toEqual([]);
	});

	test("a routine with no agent has nowhere to open", async () => {
		const routine = { ...ROUTINE, agentId: null };
		const { actions } = fakeHost(routine);
		const container = await render(
			<RoutineCard actions={actions} change="created" routine={routine} />
		);
		expect(buttons(container)).toEqual(["Pause", "Run now"]);
	});
});
