import { afterAll, afterEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

// The Routines list and its shared row, rendered without a network: the
// switch pauses a routine in place, workflow triggers and system jobs are
// marked and read-only here (a workflow trigger only opens its workflow), a
// raw cron is never the only text, and a routine in another zone says so.
const ownsDom = typeof document === "undefined";
if (ownsDom) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { I18nProvider } = await import("@ryu/i18n/react");
const { resetTimezone, setTimezonePreference } = await import(
	"@ryu/ui/lib/timezone.ts"
);
const { routineKind } = await import("@/src/lib/routines/routines-model.ts");
const { RoutineListRow } = await import("./routine-list-row.tsx");
const { RoutinesListTab } = await import("./routines-list-tab.tsx");
type ScheduledJob = import("@/src/lib/api/schedules.ts").ScheduledJob;
type RoutineActions = import("./use-routine-actions.tsx").RoutineActions;

const CREATED = "2026-11-01T00:00:00.000Z";

function job(overrides: Partial<ScheduledJob> & { id: string }): ScheduledJob {
	return {
		appId: null,
		createdAt: CREATED,
		enabled: true,
		history: [],
		lastOutcome: null,
		lastRunAt: null,
		name: overrides.id,
		ownerApp: null,
		providerAccount: null,
		requireApproval: false,
		schedule: { kind: "cron", expr: "0 9 * * 1-5", tz: "UTC" },
		system: false,
		target: { type: "agent", agentId: "agent-a", prompt: "Run" },
		updatedAt: CREATED,
		...overrides,
	};
}

let unmount: (() => Promise<void>) | undefined;

afterEach(async () => {
	await unmount?.();
	unmount = undefined;
	resetTimezone();
	document.body.innerHTML = "";
});

afterAll(async () => {
	if (ownsDom) {
		await GlobalRegistrator.unregister();
	}
});

async function render(node: import("react").ReactNode): Promise<HTMLElement> {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	await act(async () => {
		root.render(
			<I18nProvider initialLocale="en" initialPackId={null}>
				{node}
			</I18nProvider>
		);
	});
	unmount = async () => {
		await act(async () => root.unmount());
		container.remove();
	};
	return container;
}

function menuItemsOnPage(): HTMLElement[] {
	return [...document.querySelectorAll<HTMLElement>("[role='menuitem']")];
}

/** Opens a row's actions menu and returns the labels of its items. */
async function openMenu(container: HTMLElement): Promise<string[]> {
	const trigger = container.querySelector<HTMLElement>(
		"[aria-label^='Actions for']"
	);
	if (!trigger) {
		throw new Error("the row has no actions menu");
	}
	await act(async () => {
		trigger.click();
	});
	for (let attempt = 0; attempt < 100; attempt += 1) {
		if (menuItemsOnPage().length > 0) {
			break;
		}
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 5));
		});
	}
	return menuItemsOnPage().map((item) => item.textContent?.trim() ?? "");
}

function scheduleOf(container: HTMLElement): Element {
	const schedule = container.querySelector("[data-testid='routine-schedule']");
	if (!schedule) {
		throw new Error("the row shows no schedule");
	}
	return schedule;
}

function rowProps(routine: ScheduledJob) {
	return {
		job: routine,
		nextRun: null,
		onDelete: mock(() => undefined),
		onEdit: mock(() => undefined),
		onEnabledChange: mock((_enabled: boolean) => undefined),
		onRun: mock(() => undefined),
		running: false,
		status: "scheduled" as const,
		toggling: false,
	};
}

test("the switch names its routine and pauses it without the editor", async () => {
	const props = rowProps(job({ id: "brief", name: "Morning brief" }));
	const container = await render(<RoutineListRow {...props} kind="agent" />);
	const toggle = container.querySelector("[role='switch']");
	expect(toggle?.getAttribute("aria-label")).toBe("Morning brief is active");
	await act(async () => {
		(toggle as HTMLElement).click();
	});
	// The switch hands its callback the value and its event details; the row
	// passes on the value alone.
	expect(props.onEnabledChange.mock.calls).toEqual([[false]]);
	expect(props.onEdit).not.toHaveBeenCalled();
	expect(container.textContent).toContain("Weekdays at");
	expect(container.textContent).not.toContain("0 9 * * 1-5");
});

test("clicking the routine's name opens it", async () => {
	const props = rowProps(job({ id: "brief", name: "Morning brief" }));
	const container = await render(<RoutineListRow {...props} kind="agent" />);
	const name = [...container.querySelectorAll("button")].find(
		(button) => button.textContent === "Morning brief"
	);
	await act(async () => {
		name?.click();
	});
	expect(props.onEdit).toHaveBeenCalledTimes(1);
});

test("an agent routine's menu offers Run now, Edit and Delete", async () => {
	const props = rowProps(job({ id: "brief", name: "Morning brief" }));
	const container = await render(<RoutineListRow {...props} kind="agent" />);
	expect(await openMenu(container)).toEqual(["Run now", "Edit", "Delete"]);
});

test("a workflow trigger is read-only: no switch, no run, no delete, only Open workflow", async () => {
	const trigger = job({
		id: "wf-sched-flow-0",
		target: { type: "workflow", workflowId: "flow" },
	});
	expect(routineKind(trigger)).toBe("workflow");
	const props = rowProps(trigger);
	const container = await render(
		<RoutineListRow {...props} kind="workflow" workflowName="Nightly sync" />
	);
	expect(container.textContent).toContain("Nightly sync");
	expect(container.textContent).toContain("Workflow");
	expect(container.querySelector("[role='switch']")).toBeNull();
	expect(await openMenu(container)).toEqual(["Open workflow"]);
	await act(async () => {
		menuItemsOnPage()[0]?.click();
	});
	expect(props.onEdit).toHaveBeenCalledTimes(1);
	expect(props.onRun).not.toHaveBeenCalled();
	expect(props.onDelete).not.toHaveBeenCalled();
	expect(props.onEnabledChange).not.toHaveBeenCalled();
});

test("a system job is read-only", async () => {
	const props = rowProps(job({ id: "core", system: true }));
	const container = await render(<RoutineListRow {...props} kind="system" />);
	expect(container.textContent).toContain("System");
	expect(container.querySelector("[role='switch']")).toBeNull();
	expect(container.querySelector("[aria-label^='Actions for']")).toBeNull();
});

test("a job with no agent to run is a system row: no switch, no menu, not clickable", async () => {
	// What the client makes of a target type it does not know.
	const unknown = job({
		id: "mystery",
		target: { type: "agent", agentId: "", prompt: "" },
	});
	expect(routineKind(unknown)).toBe("system");
	const props = rowProps(unknown);
	const container = await render(
		<RoutineListRow {...props} kind={routineKind(unknown)} />
	);
	expect(container.textContent).toContain("System");
	expect(container.querySelector("[role='switch']")).toBeNull();
	expect(container.querySelector("[aria-label^='Actions for']")).toBeNull();
	const name = [...container.querySelectorAll("button")].find(
		(button) => button.textContent === "mystery"
	);
	expect(name?.disabled).toBe(true);
	await act(async () => {
		name?.click();
	});
	expect(props.onEdit).not.toHaveBeenCalled();
});

test("the row names the routine's zone when it is not the display zone", async () => {
	setTimezonePreference("Asia/Singapore");
	const props = rowProps(
		job({ id: "utc", schedule: { kind: "cron", expr: "0 9 * * *", tz: "UTC" } })
	);
	const container = await render(<RoutineListRow {...props} kind="agent" />);
	const schedule = scheduleOf(container);
	expect(schedule.textContent).toStartWith("Every day at 9:00");
	expect(schedule.textContent).toEndWith(" UTC");
	expect(schedule.getAttribute("title")).toBe("0 9 * * * (UTC)");
	// The title sits above the row's click area, so it can be hovered.
	expect(schedule.className).toContain("z-10");
});

test("a zoneless routine is UTC", async () => {
	setTimezonePreference("Asia/Singapore");
	const props = rowProps(
		job({ id: "old", schedule: { kind: "cron", expr: "30 7 * * 1-5" } })
	);
	const container = await render(<RoutineListRow {...props} kind="agent" />);
	const schedule = scheduleOf(container);
	expect(schedule.textContent).toStartWith("Weekdays at 7:30");
	expect(schedule.textContent).toEndWith(" UTC");
	expect(schedule.getAttribute("title")).toBe("30 7 * * 1-5 (UTC)");
});

test("a routine in the display zone names no zone", async () => {
	setTimezonePreference("Asia/Singapore");
	const props = rowProps(
		job({
			id: "local",
			schedule: { kind: "cron", expr: "30 7 * * 1-5", tz: "Asia/Singapore" },
		})
	);
	const container = await render(<RoutineListRow {...props} kind="agent" />);
	const schedule = scheduleOf(container);
	expect(schedule.textContent).toStartWith("Weekdays at 7:30");
	expect(schedule.textContent).not.toContain("Asia/Singapore");
	expect(schedule.textContent).not.toContain("UTC");
	expect(schedule.getAttribute("title")).toBe("30 7 * * 1-5");
});

const actions: RoutineActions = {
	deleteDialog: null,
	requestDelete: () => undefined,
	run: () => undefined,
	runningIds: new Set(),
	setEnabled: () => undefined,
	togglingIds: new Set(),
};

test("the list groups Active and Paused and filters by agent", async () => {
	const container = await render(
		<RoutinesListTab
			actions={actions}
			agentsById={new Map()}
			jobs={[
				job({ id: "a", name: "Alpha" }),
				job({ id: "b", name: "Bravo", enabled: false }),
				job({
					id: "c",
					name: "Charlie",
					target: { type: "agent", agentId: "agent-b", prompt: "Run" },
				}),
			]}
			onEdit={() => undefined}
			onNew={() => undefined}
			workflowNames={new Map()}
		/>
	);
	expect(container.querySelector("#routines-group-active")?.textContent).toBe(
		"Active"
	);
	expect(container.querySelector("#routines-group-paused")?.textContent).toBe(
		"Paused"
	);
	const filter = container.querySelector("#routines-agent-filter");
	expect(filter).toBeInstanceOf(HTMLSelectElement);
	await act(async () => {
		(filter as HTMLSelectElement).value = "agent-b";
		filter?.dispatchEvent(new Event("change", { bubbles: true }));
	});
	const rows = [...container.querySelectorAll("[data-testid='routine-row']")];
	expect(rows.map((row) => row.getAttribute("data-routine-id"))).toEqual([
		"c",
	]);
});

test("several rows are busy at once: each switch follows its own routine", async () => {
	const container = await render(
		<RoutinesListTab
			actions={{ ...actions, togglingIds: new Set(["a", "c"]) }}
			agentsById={new Map()}
			jobs={[job({ id: "a" }), job({ id: "b" }), job({ id: "c" })]}
			onEdit={() => undefined}
			onNew={() => undefined}
			workflowNames={new Map()}
		/>
	);
	const busy = [...container.querySelectorAll("[data-routine-id]")].map(
		(row) => [
			row.getAttribute("data-routine-id"),
			row.querySelector("[role='switch']")?.hasAttribute("data-disabled"),
		]
	);
	expect(busy).toEqual([
		["a", true],
		["b", false],
		["c", true],
	]);
});

test("an empty list offers New routine", async () => {
	const onNew = mock(() => undefined);
	const container = await render(
		<RoutinesListTab
			actions={actions}
			agentsById={new Map()}
			jobs={[]}
			onEdit={() => undefined}
			onNew={onNew}
			workflowNames={new Map()}
		/>
	);
	expect(container.textContent).toContain("No routines yet.");
	const button = [...container.querySelectorAll("button")].find((item) =>
		item.textContent?.includes("New routine")
	);
	await act(async () => {
		button?.click();
	});
	expect(onNew).toHaveBeenCalledTimes(1);
});
