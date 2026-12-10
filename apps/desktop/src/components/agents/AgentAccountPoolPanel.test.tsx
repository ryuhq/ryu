// The agent's pool picker reads the same pool list as the settings page and
// shows which pool, if any, the agent is limited to. On a Core with Auto it
// also offers Auto and the agent's ordered backup models, and on a Core that
// spreads subagents the accounts the agent's subagents use.

import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { AccountPoolCatalog } from "@/src/lib/api/account-pools.ts";
import type { ApiTarget } from "@/src/lib/api/client.ts";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
const target: ApiTarget = {
	url: "https://agent-account-pool.fixture",
	token: "agent-pool-token",
	userJwt: "account-pools-user",
};
mock.module("@/src/hooks/useActiveNode.ts", () => ({
	useActiveNode: () => target,
}));
const { createRoot } = await import("react-dom/client");
const { AgentAccountPoolPanel } = await import("./AgentAccountPoolPanel.tsx");

const originalFetch = globalThis.fetch;
const piCatalog = {
	apiTypes: [],
	providers: [
		{
			api: "anthropic-messages",
			authEnv: "",
			authKind: "subscription",
			configured: true,
			custom: false,
			id: "claude-pro-max",
			label: "Claude (Pro/Max)",
			routing: "direct",
			suggestedModels: ["claude-opus-4-7"],
		},
	],
	thinkingLevels: [],
};
let catalog: AccountPoolCatalog;
let status: number;
let paths: string[];
let writes: { body: unknown; path: string }[];
let root: Root;
let container: HTMLDivElement;
let client: QueryClient;

async function until(check: () => boolean): Promise<void> {
	const deadline = Date.now() + 3000;
	while (!check()) {
		if (Date.now() >= deadline) {
			throw new Error(`Pool panel did not settle: ${container.textContent}`);
		}
		await act(async () => {
			await Bun.sleep(5);
		});
	}
}

async function mount(agentId: string): Promise<void> {
	await act(async () =>
		root.render(
			<QueryClientProvider client={client}>
				<AgentAccountPoolPanel agentId={agentId} />
			</QueryClientProvider>
		)
	);
	await until(() => paths.length > 0);
	await until(
		() =>
			container.querySelector("button") !== null ||
			container.textContent?.includes("No account pools yet.") === true ||
			container.textContent?.includes("Could not load") === true
	);
}

beforeEach(() => {
	catalog = {
		agents: { security: "pool-1" },
		maxPoolAccounts: 200,
		maxPools: 50,
		pools: [
			{
				accounts: [{ accountId: "work", providerId: "claude-pro-max" }],
				id: "pool-1",
				name: "Mythos",
			},
			{ accounts: [], id: "pool-2", name: "General" },
		],
	};
	status = 200;
	paths = [];
	writes = [];
	client = new QueryClient({
		defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
	});
	globalThis.fetch = Object.assign(
		(input: RequestInfo | URL, init?: RequestInit) => {
			const path = new URL(String(input)).pathname;
			paths.push(path);
			if (init?.method === "PUT") {
				const body = JSON.parse(String(init.body)) as Record<string, unknown>;
				writes.push({ body, path });
				return Promise.resolve(
					Response.json({
						agentId: "security",
						backups: body.backups ?? [],
						mode: body.mode ?? "none",
						poolId: body.poolId ?? null,
						...(body.subagents ? { subagents: body.subagents } : {}),
					})
				);
			}
			if (path === "/api/pi-config/catalog") {
				return Promise.resolve(Response.json(piCatalog));
			}
			return Promise.resolve(
				status === 200
					? Response.json(catalog)
					: Response.json({ error: "down" }, { status })
			);
		},
		{ preconnect: originalFetch.preconnect }
	);
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
});

afterEach(async () => {
	await act(async () => root.unmount());
	container.remove();
	client.clear();
});

afterAll(() => {
	globalThis.fetch = originalFetch;
});

test("shows the pool the agent is limited to", async () => {
	await mount("security");
	expect(paths).toEqual(["/api/pi-config/providers/account-pools"]);
	expect(container.textContent).toContain("Account pool");
	expect(container.textContent).toContain("Mythos");
});

test("an agent with no pool uses all accounts", async () => {
	await mount("writer");
	expect(container.textContent).toContain("All accounts (no pool)");
});

test("points to the provider settings when no pool exists", async () => {
	catalog = { ...catalog, agents: {}, pools: [] };
	await mount("security");
	expect(container.textContent).toContain(
		"No account pools yet. Create one in the LLM provider settings."
	);
	expect(container.querySelector('[role="combobox"]')).toBeNull();
});

test("is left out on a node whose Core has no account pools", async () => {
	status = 404;
	await act(async () =>
		root.render(
			<QueryClientProvider client={client}>
				<AgentAccountPoolPanel agentId="security" />
			</QueryClientProvider>
		)
	);
	await until(() => paths.length > 0 && container.textContent === "");
});

test("says so when the pools cannot be read", async () => {
	status = 500;
	await mount("security");
	expect(container.textContent).toContain("Could not load account pools.");
});

/** Core with Auto: the same catalog plus Auto, backups and their limit. */
function withAuto(extra: Partial<AccountPoolCatalog> = {}): void {
	catalog = { ...catalog, auto: [], backups: {}, maxBackups: 8, ...extra };
}

test("a Core without Auto shows no Auto choice and no backup list", async () => {
	await mount("writer");
	expect(container.textContent).not.toContain("Auto (try every account)");
	expect(container.textContent).not.toContain("Backup models");
});

test("an agent on Auto shows Auto and how it works", async () => {
	withAuto({ agents: {}, auto: ["security"] });
	await mount("security");
	expect(container.textContent).toContain("Auto (try every account)");
	expect(container.textContent).toContain(
		"Each request tries the saved accounts of its provider one after another."
	);
	expect(container.textContent).toContain("No backup models yet.");
});

test("Auto is offered even before any pool exists", async () => {
	withAuto({ agents: {}, pools: [] });
	await mount("writer");
	expect(container.textContent).not.toContain("No account pools yet.");
	expect(container.textContent).toContain("All accounts (no pool)");
	expect(container.textContent).toContain("Backup models");
});

test("a backup change is saved with the agent's mode and pool", async () => {
	withAuto({
		backups: {
			security: [
				{ model: "claude-opus-4-7", providerId: "claude-pro-max" },
				{ model: "claude-sonnet-4-6", providerId: "claude-pro-max" },
			],
		},
	});
	await mount("security");
	expect(container.textContent).toContain("1. claude-opus-4-7");
	const down = container.querySelector<HTMLButtonElement>(
		'button[aria-label="Move claude-opus-4-7 down"]'
	);
	if (!down) {
		throw new Error(`move button absent: ${container.textContent}`);
	}
	await act(async () => down.click());
	await until(() => writes.length > 0);
	expect(writes).toEqual([
		{
			body: {
				backups: [
					{ model: "claude-sonnet-4-6", providerId: "claude-pro-max" },
					{ model: "claude-opus-4-7", providerId: "claude-pro-max" },
				],
				mode: "pool",
				poolId: "pool-1",
			},
			path: "/api/pi-config/providers/account-pools/agents/security",
		},
	]);
});

/** Core that spreads subagents: Auto plus the three modes it reports. */
function withSubagents(extra: Partial<AccountPoolCatalog> = {}): void {
	withAuto({ subagentModes: ["same", "spread", "pool"], ...extra });
}

/** The closed control under "Accounts for subagents". */
function subagentControl(): HTMLElement {
	const control = container.querySelector<HTMLElement>(
		'[data-subagent-accounts] [data-slot="select-trigger"]'
	);
	if (!control) {
		throw new Error(`subagent control absent: ${container.textContent}`);
	}
	return control;
}

function subagentChoice(): string {
	return (
		subagentControl()
			.querySelector('[data-slot="select-value"]')
			?.textContent?.trim() ?? ""
	);
}

/** Lets the list finish opening or closing before the next step. */
async function settle(): Promise<void> {
	await act(async () => {
		await Bun.sleep(30);
	});
}

/**
 * Opens the list of the control and returns its options. Only the list the
 * control names counts: the provider list of the backup editor is in the
 * document too.
 */
async function subagentOptions(): Promise<HTMLElement[]> {
	await act(async () => subagentControl().click());
	const options = () => {
		const listId = subagentControl().getAttribute("aria-controls") ?? "";
		const list = document.getElementById(listId);
		return [...(list?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
	};
	await until(() => options().length > 0);
	await settle();
	return options();
}

async function pickSubagentAccounts(label: string): Promise<void> {
	const option = (await subagentOptions()).find(
		(candidate) => candidate.textContent?.trim() === label
	);
	if (!option) {
		throw new Error(`option ${label} absent: ${document.body.textContent}`);
	}
	// The click, the save and the closing list settle inside one act.
	await act(async () => {
		option.click();
		await Bun.sleep(30);
	});
	await until(() => writes.length > 0);
	await settle();
}

test("a Core that does not spread subagents shows no choice for them", async () => {
	withAuto();
	await mount("security");
	expect(container.textContent).toContain("Backup models");
	expect(container.textContent).not.toContain("Accounts for subagents");
});

test("an agent with a pool spreads its subagents when nothing is stored", async () => {
	withSubagents();
	await mount("security");
	expect(container.textContent).toContain("Accounts for subagents");
	expect(subagentChoice()).toBe("Spread over the accounts of this agent");
	expect(container.textContent).toContain(
		"use the login of that program and cannot be spread."
	);
});

test("an agent with neither a pool nor Auto shares its account with its subagents", async () => {
	withSubagents();
	await mount("writer");
	expect(subagentChoice()).toBe("Same account as the agent");
	expect(container.textContent).toContain(
		"put the agent on Auto or on a pool first."
	);
});

test("shows the stored choice: the same account, or another pool by its name", async () => {
	withSubagents({
		auto: ["writer"],
		subagents: {
			security: { mode: "pool", poolId: "pool-2" },
			writer: { mode: "same" },
		},
	});
	await mount("security");
	expect(subagentChoice()).toBe("General");
	await mount("writer");
	await until(() => subagentChoice() === "Same account as the agent");
});

test("a subagent change is saved with the agent's mode and pool", async () => {
	withSubagents();
	await mount("security");
	await pickSubagentAccounts("General");
	// Without the mode and the pool Core would clear the agent's pool.
	expect(writes).toEqual([
		{
			body: {
				mode: "pool",
				poolId: "pool-1",
				subagents: { mode: "pool", poolId: "pool-2" },
			},
			path: "/api/pi-config/providers/account-pools/agents/security",
		},
	]);
});

test("the same account is saved for an agent on Auto with its mode", async () => {
	withSubagents({ agents: {}, auto: ["security"] });
	await mount("security");
	await pickSubagentAccounts("Same account as the agent");
	expect(writes).toEqual([
		{
			body: { mode: "auto", subagents: { mode: "same" } },
			path: "/api/pi-config/providers/account-pools/agents/security",
		},
	]);
});

test("the agent's own pool is not offered a second time for its subagents", async () => {
	withSubagents();
	await mount("security");
	const offered = (await subagentOptions()).map((option) =>
		option.textContent?.trim()
	);
	expect(offered).toEqual([
		"Same account as the agent",
		"Spread over the accounts of this agent",
		"General",
	]);
	await act(async () => {
		document.dispatchEvent(
			new KeyboardEvent("keydown", { bubbles: true, key: "Escape" })
		);
	});
	await settle();
});
