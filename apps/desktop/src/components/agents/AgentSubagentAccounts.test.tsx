// The choice "Accounts for subagents": what the closed control shows for each
// stored choice, which choices are offered, what a pick sends to the panel, that
// the sentence about external programs is always there, and that the hint about
// another pool being open to the agent itself shows for that choice only.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";
import type {
	AccountPool,
	SubagentAccounts,
} from "@/src/lib/api/account-pools.ts";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
const { createRoot } = await import("react-dom/client");
const { AgentSubagentAccounts } = await import("./AgentSubagentAccounts.tsx");

const SAME = "Same account as the agent";
const SPREAD = "Spread over the accounts of this agent";
const SAME_HELP =
	"Every subagent runs on the account of the conversation that started it, so they reach its usage limit together.";
const SPREAD_HELP = "Each subagent gets an account of its own";
const NEEDS_ACCOUNTS =
	"To spread its subagents over the accounts of this agent, put the agent on Auto or on a pool first.";
const EXTERNAL =
	"Subagents that an external program such as Claude Code or Codex starts inside its own process use the login of that program and cannot be spread.";
const POOL_HINT =
	"Choosing another pool for subagents also lets this agent itself use the accounts of that pool.";
const POOLS: AccountPool[] = [
	{ accounts: [], id: "pool-2", name: "General" },
	{ accounts: [], id: "pool-3", name: "Research" },
];

let root: Root;
let container: HTMLDivElement;
let changes: SubagentAccounts[];

interface Options {
	busy?: boolean;
	disabled?: boolean;
	ownAccounts?: boolean;
	pools?: AccountPool[];
}

async function mount(value: SubagentAccounts, options: Options = {}) {
	await act(async () =>
		root.render(
			<AgentSubagentAccounts
				busy={options.busy}
				disabled={options.disabled}
				onChange={(next) => changes.push(next)}
				ownAccounts={options.ownAccounts ?? true}
				pools={options.pools ?? POOLS}
				value={value}
			/>
		)
	);
}

function trigger(): HTMLElement {
	const element = container.querySelector<HTMLElement>(
		'[data-slot="select-trigger"]'
	);
	if (!element) {
		throw new Error(`select trigger absent: ${container.textContent}`);
	}
	return element;
}

/** What the closed control shows: its value text, without the chevron. */
function shown(): string {
	return (
		trigger()
			.querySelector('[data-slot="select-value"]')
			?.textContent?.trim() ?? ""
	);
}

/** Whether the control refuses a pick. */
function locked(): boolean {
	const control = trigger();
	return (
		control.hasAttribute("disabled") || control.hasAttribute("data-disabled")
	);
}

async function settle() {
	await act(async () => {
		await Bun.sleep(30);
	});
}

function options(): HTMLElement[] {
	return [...document.querySelectorAll<HTMLElement>('[role="option"]')];
}

async function open(): Promise<string[]> {
	await act(async () => trigger().click());
	await settle();
	return options().map((option) => option.textContent?.trim() ?? "");
}

async function choose(label: string) {
	await open();
	const option = options().find(
		(candidate) => candidate.textContent?.trim() === label
	);
	if (!option) {
		throw new Error(`option ${label} absent`);
	}
	await act(async () => option.click());
	await settle();
}

beforeEach(() => {
	changes = [];
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
});

afterEach(async () => {
	await act(async () => root.unmount());
	document.body.replaceChildren();
});

test("the default of an agent with accounts of its own reads as a spread", async () => {
	await mount({ mode: "spread" });
	expect(container.textContent).toContain("Accounts for subagents");
	expect(shown()).toBe(SPREAD);
	expect(container.textContent).toContain(SPREAD_HELP);
	expect(container.textContent).toContain(
		"This covers delegated agent runs on Claude and ChatGPT login accounts."
	);
	expect(container.textContent).not.toContain(SAME_HELP);
	expect(container.textContent).not.toContain(NEEDS_ACCOUNTS);
});

test("the stored same account says that subagents reach the limit together", async () => {
	await mount({ mode: "same" });
	expect(shown()).toBe(SAME);
	expect(container.textContent).toContain(SAME_HELP);
	expect(container.textContent).not.toContain(SPREAD_HELP);
	// The agent has accounts to spread over, so no hint to give it some.
	expect(container.textContent).not.toContain(NEEDS_ACCOUNTS);
});

test("a named pool shows its name", async () => {
	await mount({ mode: "pool", poolId: "pool-3" });
	expect(shown()).toBe("Research");
	expect(container.textContent).toContain(SPREAD_HELP);
});

test("a pool that is not offered reads as the agent's own accounts", async () => {
	// The panel leaves the agent's own pool out of the list: subagents on that
	// pool are subagents spread over the agent's accounts.
	await mount({ mode: "pool", poolId: "pool-1" });
	expect(shown()).toBe(SPREAD);
});

test("an agent without a pool and not on Auto has nothing of its own to spread over", async () => {
	await mount({ mode: "spread" }, { ownAccounts: false });
	expect(shown()).toBe(SAME);
	expect(container.textContent).toContain(SAME_HELP);
	expect(container.textContent).toContain(NEEDS_ACCOUNTS);
	expect(await open()).toEqual([SAME, "General", "Research"]);
});

test("offers the same account, the agent's accounts and every other pool", async () => {
	await mount({ mode: "spread" });
	expect(await open()).toEqual([SAME, SPREAD, "General", "Research"]);
	expect(document.body.textContent).toContain("Spread over another pool");
});

test("offers no pool group when there is no other pool", async () => {
	await mount({ mode: "spread" }, { pools: [] });
	expect(await open()).toEqual([SAME, SPREAD]);
	expect(document.body.textContent).not.toContain("Spread over another pool");
});

test("a pick hands the panel the choice Core stores", async () => {
	await mount({ mode: "spread" });
	await choose(SAME);
	await choose("General");
	expect(changes).toEqual([
		{ mode: "same" },
		{ mode: "pool", poolId: "pool-2" },
	]);
});

test("picking the spread from the same account sends spread", async () => {
	await mount({ mode: "same" });
	await choose(SPREAD);
	expect(changes).toEqual([{ mode: "spread" }]);
});

test("picking what is already chosen sends nothing", async () => {
	await mount({ mode: "pool", poolId: "pool-2" });
	await choose("General");
	expect(changes).toEqual([]);
});

test("cannot be changed while the panel saves or the agent is read only", async () => {
	await mount({ mode: "spread" }, { busy: true });
	expect(locked()).toBe(true);
	await mount({ mode: "spread" }, { disabled: true });
	expect(locked()).toBe(true);
	await mount({ mode: "spread" });
	expect(locked()).toBe(false);
});

test("always says that subagents inside an external program cannot be spread", async () => {
	for (const value of [
		{ mode: "same" },
		{ mode: "spread" },
		{ mode: "pool", poolId: "pool-2" },
	] satisfies SubagentAccounts[]) {
		await mount(value);
		expect(container.textContent).toContain(EXTERNAL);
	}
});

test("the label names the control and the sentences describe it", async () => {
	await mount({ mode: "spread" });
	const control = trigger();
	const label = container.querySelector("label");
	expect(label?.textContent).toBe("Accounts for subagents");
	expect(label?.getAttribute("for")).toBe(control.id);
	const help = document.getElementById(
		control.getAttribute("aria-describedby") ?? ""
	);
	expect(help?.textContent).toContain(SPREAD_HELP);
	expect(help?.textContent).toContain(EXTERNAL);
});

test("another pool for subagents says that the agent itself can use it too", async () => {
	await mount({ mode: "pool", poolId: "pool-2" });
	const help = document.getElementById(
		trigger().getAttribute("aria-describedby") ?? ""
	);
	expect(help?.textContent).toContain(POOL_HINT);
});

test("the hint about another pool shows for no other choice", async () => {
	for (const [value, ownAccounts] of [
		[{ mode: "same" }, true],
		[{ mode: "spread" }, true],
		[{ mode: "spread" }, false],
		// The agent's own pool is not offered: no other pool is opened.
		[{ mode: "pool", poolId: "pool-1" }, true],
	] satisfies [SubagentAccounts, boolean][]) {
		await mount(value, { ownAccounts });
		expect(container.textContent).not.toContain(POOL_HINT);
	}
});

test("the hint goes away when the choice leaves the other pool", async () => {
	await mount({ mode: "pool", poolId: "pool-3" });
	expect(container.textContent).toContain(POOL_HINT);
	await mount({ mode: "spread" });
	expect(container.textContent).not.toContain(POOL_HINT);
});
