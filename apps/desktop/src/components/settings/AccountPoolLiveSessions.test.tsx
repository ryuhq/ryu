// The live sessions list of one pool: every account of the pool with the
// number Core reports for it, 0 for an account Core leaves out, and nothing at
// all on a Core that reports no live sessions.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";
import type {
	AccountPool,
	AccountPoolCatalog,
	AccountPoolMember,
} from "@/src/lib/api/account-pools.ts";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
const { createRoot } = await import("react-dom/client");
const { AccountPoolLiveSessions, poolLiveSessions } = await import(
	"./AccountPoolLiveSessions.tsx"
);

const WORK = { accountId: "work", providerId: "claude-pro-max" };
const HOME = { accountId: "home", providerId: "claude-pro-max" };
const CHAT = { accountId: "work", providerId: "chatgpt" };
const POOL: AccountPool = {
	accounts: [WORK, HOME, CHAT],
	id: "pool-1",
	name: "Mythos",
};
const NAMES: Record<string, string> = {
	"claude-pro-max/work": "work@example.com",
	"claude-pro-max/home": "Home",
};
const labelOf = (member: AccountPoolMember) =>
	NAMES[`${member.providerId}/${member.accountId}`];

function catalogWith(
	liveSessions: AccountPoolCatalog["liveSessions"]
): AccountPoolCatalog {
	return {
		agents: {},
		liveSessions,
		maxPoolAccounts: 200,
		maxPools: 50,
		pools: [POOL],
	};
}

let root: Root;
let container: HTMLDivElement;

async function mount(catalog: AccountPoolCatalog, pool: AccountPool = POOL) {
	await act(async () =>
		root.render(
			<AccountPoolLiveSessions
				catalog={catalog}
				labelOf={labelOf}
				pool={pool}
			/>
		)
	);
}

function rows(): [string, string][] {
	return [...container.querySelectorAll("dl > div")].map((row) => [
		row.querySelector("dt")?.textContent ?? "",
		row.querySelector("dd")?.textContent ?? "",
	]);
}

beforeEach(() => {
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
});

afterEach(async () => {
	await act(async () => root.unmount());
	container.remove();
});

test("every account of the pool has a line, in the pool's order", () => {
	const catalog = catalogWith([
		{ ...HOME, sessions: 4 },
		{ ...WORK, sessions: 7 },
	]);
	expect(poolLiveSessions(catalog, POOL, labelOf)).toEqual([
		{ key: expect.any(String), label: "work@example.com", sessions: 7 },
		{ key: expect.any(String), label: "Home", sessions: 4 },
		// No saved name: the id. Not reported by Core: 0.
		{ key: expect.any(String), label: "work", sessions: 0 },
	]);
});

test("equal account ids of two providers are two lines with their own numbers", () => {
	const catalog = catalogWith([
		{ ...WORK, sessions: 1 },
		{ ...CHAT, sessions: 30 },
	]);
	const lines = poolLiveSessions(catalog, POOL, labelOf);
	expect(lines.map((line) => line.sessions)).toEqual([1, 0, 30]);
	expect(new Set(lines.map((line) => line.key)).size).toBe(3);
});

test("shows the name and the number of each account under one heading", async () => {
	await mount(catalogWith([{ ...WORK, sessions: 12 }]));
	expect(container.textContent).toContain("Live sessions per account");
	expect(rows()).toEqual([
		["work@example.com", "12"],
		["Home", "0"],
		["work", "0"],
	]);
});

test("an empty report still lists the accounts, all with 0", async () => {
	await mount(catalogWith([]));
	expect(rows().map(([, sessions]) => sessions)).toEqual(["0", "0", "0"]);
});

test("account names are never sent through translation", async () => {
	await mount(catalogWith([]));
	for (const name of container.querySelectorAll("dt")) {
		expect(name.getAttribute("data-ryu-i18n")).toBe("off");
		expect(name.getAttribute("translate")).toBe("no");
	}
	expect(container.querySelectorAll("dt").length).toBe(3);
});

test("shows nothing on a Core that reports no live sessions", async () => {
	await mount(catalogWith(undefined));
	expect(container.textContent).toBe("");
});

test("shows nothing for a pool without accounts", async () => {
	await mount(catalogWith([{ ...WORK, sessions: 3 }]), {
		accounts: [],
		id: "pool-2",
		name: "Empty",
	});
	expect(container.textContent).toBe("");
});
