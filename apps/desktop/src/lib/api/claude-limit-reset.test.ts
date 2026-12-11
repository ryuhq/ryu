// The reset action is offered only for a Claude subscription login that is at
// a limit, and the check after it trusts nothing but Core's own verdict. The
// path and the method are a contract with Core's `auto/recheck.rs`.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { subscriptionsSnapshotSchema } from "@ryuhq/core-client/usage.ts";
import type { ApiTarget } from "./client.ts";

// The client module graph loads react-dom. Register the DOM before it loads,
// so a component test that runs after this file in the same process still
// gets a react-dom that handles input events.
if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
const {
	CLAUDE_SUBSCRIPTION_PROVIDER_ID,
	CLAUDE_USAGE_URL,
	limitedAccounts,
	limitResetOffered,
	recheckAccountLimit,
} = await import("./claude-limit-reset.ts");

const target: ApiTarget = {
	url: "https://limit-reset.fixture",
	token: "limit-reset-token",
	userJwt: "limit-reset-user",
};
const CLAUDE = "claude-pro-max";

function usageWindow(usedPercent: number) {
	return {
		label: "5h",
		remainingPercent: 100 - usedPercent,
		resetsAt: null,
		scope: "account",
		targetId: "window:5h::18000",
		usedPercent,
		window: "5h",
		windowSeconds: 18_000,
	};
}

function saved(
	providerId: string,
	accountId: string,
	kind: string,
	usedPercent: number | null,
	label: string | null = null
) {
	return {
		accountId,
		active: false,
		gatewayActive: false,
		kind,
		label,
		needsReauth: false,
		poolEnabled: true,
		state: "ok",
		updatedAt: 0,
		usage:
			usedPercent === null
				? null
				: {
						accountId,
						available: true,
						meters: [],
						providerId,
						reason: null,
						windows: [usageWindow(usedPercent)],
					},
	};
}

function provider(providerId: string, accounts: ReturnType<typeof saved>[]) {
	return {
		accounts,
		capabilities: {
			accountPing: true,
			accountPinning: "sdk",
			accountUsage: true,
			poolStrategies: ["manual"],
			quotaObservations: true,
		},
		kind: "subscription",
		label: providerId,
		managed: false,
		providerId,
	};
}

const snapshot = subscriptionsSnapshotSchema.parse({
	generatedAt: "2026-11-25T08:00:00Z",
	providers: [
		provider(CLAUDE, [
			saved(CLAUDE, "work", "oauth", 100, "work@example.com"),
			saved(CLAUDE, "home", "oauth", 40, "home@example.com"),
			saved(CLAUDE, "key", "api_key", 100),
			saved(CLAUDE, "unread", "oauth", null),
			saved(CLAUDE, "nameless", "oauth", 100),
		]),
		provider("chatgpt", [saved("chatgpt", "work", "oauth", 100)]),
	],
	version: 1,
});

interface Call {
	method: string;
	path: string;
}

const originalFetch = globalThis.fetch;
let calls: Call[];
let respond: () => Response;

beforeEach(() => {
	calls = [];
	respond = () => Response.json({ cleared: true, state: "usable" });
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
});

afterEach(() => {
	globalThis.fetch = originalFetch;
});

test("the reset page is Claude's own usage settings", () => {
	expect(CLAUDE_SUBSCRIPTION_PROVIDER_ID).toBe(CLAUDE);
	expect(CLAUDE_USAGE_URL).toBe("https://claude.ai/settings/usage");
});

test("the action is offered only for a Claude subscription login at a limit", () => {
	const at = (usedPercent: number) => ({
		available: true,
		windows: [{ ...usageWindow(usedPercent), resetsAt: null }],
	});
	const offered = (
		providerId: string,
		kind: string,
		reading: ReturnType<typeof at> | null
	) =>
		limitResetOffered({
			kind,
			providerId,
			snapshot: reading as Parameters<
				typeof limitResetOffered
			>[0]["snapshot"],
		});
	expect(offered(CLAUDE, "oauth", at(100))).toBe(true);
	expect(offered(CLAUDE, "oauth", at(99.9))).toBe(false);
	expect(offered(CLAUDE, "api_key", at(100))).toBe(false);
	expect(offered("chatgpt", "oauth", at(100))).toBe(false);
	expect(offered(CLAUDE, "oauth", null)).toBe(false);
	expect(offered(CLAUDE, "oauth", { ...at(100), available: false })).toBe(
		false
	);
});

test("only limited Claude logins of the wanted accounts are listed", () => {
	expect(limitedAccounts(snapshot, () => true)).toEqual([
		{ accountId: "work", label: "work@example.com", providerId: CLAUDE },
		{ accountId: "nameless", label: "nameless", providerId: CLAUDE },
	]);
	expect(
		limitedAccounts(snapshot, (_provider, accountId) => accountId === "home")
	).toEqual([]);
	expect(limitedAccounts(undefined, () => true)).toEqual([]);
});

test("the check posts to Core's recheck route of that one account", async () => {
	const result = await recheckAccountLimit(target, CLAUDE, "team/a b");
	expect(calls).toEqual([
		{
			method: "POST",
			path: "/api/pi-config/providers/claude-pro-max/accounts/team%2Fa%20b/limit-recheck",
		},
	]);
	expect(result).toEqual({ cleared: true, limitedUntil: null, state: "usable" });
});

test("a limit counts as cleared only when Core reports the account usable", async () => {
	respond = () =>
		Response.json({
			cleared: true,
			limitedUntil: "2026-11-25T13:00:00+00:00",
			state: "limited",
		});
	expect(await recheckAccountLimit(target, CLAUDE, "work")).toEqual({
		cleared: false,
		limitedUntil: "2026-11-25T13:00:00+00:00",
		state: "limited",
	});
	respond = () => Response.json({ cleared: true, state: "reset" });
	expect(await recheckAccountLimit(target, CLAUDE, "work")).toEqual({
		cleared: false,
		limitedUntil: null,
		state: "unknown",
	});
});

test("a Core without the route fails the check instead of clearing anything", async () => {
	respond = () => Response.json({ error: "not found" }, { status: 404 });
	await expect(recheckAccountLimit(target, CLAUDE, "work")).rejects.toThrow();
});
