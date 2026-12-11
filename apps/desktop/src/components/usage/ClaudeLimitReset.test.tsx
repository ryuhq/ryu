// The reset block never claims a reset. It opens Claude's own usage page,
// offers the check only afterwards, and reports exactly what Core's check
// returned. These tests drive it against a fake Core and a fake browser opener.

import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { ApiTarget } from "@/src/lib/api/client.ts";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
const target: ApiTarget = {
	url: "https://limit-reset-block.fixture",
	token: "limit-reset-block-token",
	userJwt: "limit-reset-block-user",
};
mock.module("@/src/hooks/useActiveNode.ts", () => ({
	useActiveNode: () => target,
}));
const { createRoot } = await import("react-dom/client");
const { ClaudeLimitReset } = await import("./ClaudeLimitReset.tsx");
const { CLAUDE_USAGE_URL } = await import(
	"@/src/lib/api/claude-limit-reset.ts"
);
const { subscriptionQueryKeys } = await import("@/src/lib/api/usage.ts");

const CLAUDE = "claude-pro-max";
const RECHECK =
	"/api/pi-config/providers/claude-pro-max/accounts/work/limit-recheck";
const READING_KEY = subscriptionQueryKeys.reading(target, CLAUDE, "work");

interface Call {
	method: string;
	path: string;
}

const originalFetch = globalThis.fetch;
let calls: Call[];
let opened: string[];
let openFails: boolean;
let respond: () => Response;
let root: Root;
let container: HTMLDivElement;
let client: QueryClient;

function openUrl(url: string): Promise<void> {
	opened.push(url);
	return openFails
		? Promise.reject(new Error("no browser"))
		: Promise.resolve();
}

async function until(check: () => boolean): Promise<void> {
	const deadline = Date.now() + 3000;
	while (!check()) {
		if (Date.now() >= deadline) {
			throw new Error(`Reset block did not settle: ${container.textContent}`);
		}
		await act(async () => {
			await Bun.sleep(5);
		});
	}
}

function button(label: string): HTMLButtonElement | undefined {
	return [...container.querySelectorAll("button")].find(
		(candidate) => candidate.textContent?.trim() === label
	);
}

async function click(label: string): Promise<void> {
	const found = button(label);
	if (!found) {
		throw new Error(`${label} button absent: ${container.textContent}`);
	}
	await act(async () => found.click());
}

function text(): string {
	return container.textContent ?? "";
}

async function mount(): Promise<void> {
	await act(async () =>
		root.render(
			<QueryClientProvider client={client}>
				<ClaudeLimitReset
					accountId="work"
					accountLabel="work@example.com"
					openUrl={openUrl}
					providerId={CLAUDE}
				/>
			</QueryClientProvider>
		)
	);
}

async function openThenCheck(): Promise<void> {
	await mount();
	await click("Reset limit on Claude");
	await until(() => button("Check again") !== undefined);
	await click("Check again");
	await until(
		() =>
			container.querySelector('[data-testid="claude-limit-reset-result"]') !==
			null
	);
}

beforeEach(() => {
	calls = [];
	opened = [];
	openFails = false;
	respond = () => Response.json({ cleared: true, state: "usable" });
	client = new QueryClient({
		defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
	});
	client.setQueryData(READING_KEY, { marker: "before" });
	globalThis.fetch = Object.assign(
		(input: RequestInfo | URL, init?: RequestInit) => {
			calls.push({
				method: init?.method ?? "GET",
				path: new URL(String(input)).pathname,
			});
			return Promise.resolve(respond());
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

test("says where a reset happens, names the account and asks Core nothing", async () => {
	await mount();
	expect(text()).toContain(
		"A limit reset can be used only on Claude's own page."
	);
	expect(text()).toContain("Sign in there as work@example.com");
	expect(text()).toContain(
		"Ryu cannot see whether this account has a reset left."
	);
	expect(button("Reset limit on Claude")).toBeDefined();
	expect(button("Check again")).toBeUndefined();
	expect(calls).toEqual([]);
	expect(opened).toEqual([]);
});

test("opens Claude's usage page and only then offers the check", async () => {
	await mount();
	await click("Reset limit on Claude");
	await until(() => button("Check again") !== undefined);
	expect(opened).toEqual([CLAUDE_USAGE_URL]);
	// Opening the page is not a reset: Core is not asked and nothing is cleared.
	expect(calls).toEqual([]);
	expect(client.getQueryState(READING_KEY)?.isInvalidated).toBe(false);
});

test("a usable check says so and makes the account's readings stale", async () => {
	await openThenCheck();
	expect(calls).toEqual([{ method: "POST", path: RECHECK }]);
	expect(text()).toContain("Claude reports usage left for this account.");
	await until(
		() => client.getQueryState(READING_KEY)?.isInvalidated === true
	);
});

test("a check that still finds the limit changes nothing and says until when", async () => {
	respond = () =>
		Response.json({
			cleared: false,
			limitedUntil: "2026-11-25T13:00:00+00:00",
			state: "limited",
		});
	await openThenCheck();
	expect(text()).toContain(
		"Claude still reports this account at its limit, until"
	);
	expect(text()).toContain("Nothing was changed.");
	expect(text()).not.toContain("Claude reports usage left");
	expect(client.getQueryState(READING_KEY)?.isInvalidated).toBe(false);
});

test("an unknown reading and a failed check both say Ryu could not read", async () => {
	respond = () => Response.json({ cleared: false, state: "unknown" });
	await openThenCheck();
	expect(text()).toContain(
		"Ryu could not read this account's usage from Claude."
	);
	expect(client.getQueryState(READING_KEY)?.isInvalidated).toBe(false);
	respond = () => Response.json({ error: "not found" }, { status: 404 });
	await click("Check again");
	await until(() => calls.length === 2);
	await until(() => text().includes("Ryu could not read this account's usage"));
	expect(text()).not.toContain("Claude reports usage left");
});

test("a browser that cannot be opened names the page and keeps the check", async () => {
	openFails = true;
	await mount();
	await click("Reset limit on Claude");
	await until(() => button("Check again") !== undefined);
	expect(text()).toContain(
		`Could not open your browser. Go to ${CLAUDE_USAGE_URL} yourself.`
	);
});
