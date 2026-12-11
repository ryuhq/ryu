// Which account the chat and the pool view offer the reset action for. Both
// read state, never error text: the account Core names for the conversation or
// the members of the pool, and that account's own usage reading.

import { expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import {
	providerUsageReadingSchema,
	subscriptionsSnapshotSchema,
} from "@ryuhq/core-client/usage.ts";

// The component modules load react-dom; register the DOM before they load.
if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
const { chatClaudeAccountId, chatLimitedAccount } = await import(
	"@/src/components/chat/ChatClaudeLimitReset.tsx"
);
const { limitedPoolAccounts } = await import(
	"@/src/components/settings/AccountPoolLimitedAccounts.tsx"
);

const CLAUDE = "claude-pro-max";

function reading(accountId: string, usedPercent: number) {
	return {
		accountId,
		available: true,
		meters: [],
		providerId: CLAUDE,
		reason: null,
		windows: [
			{
				label: "5h",
				remainingPercent: 100 - usedPercent,
				resetsAt: null,
				scope: "account",
				targetId: "window:5h::18000",
				usedPercent,
				window: "5h",
				windowSeconds: 18_000,
			},
		],
	};
}

function saved(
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
		usage: usedPercent === null ? null : reading(accountId, usedPercent),
	};
}

const snapshot = subscriptionsSnapshotSchema.parse({
	generatedAt: "2026-11-25T08:00:00Z",
	providers: [
		{
			accounts: [
				saved("work", "oauth", 100, "work@example.com"),
				saved("home", "oauth", 40, "home@example.com"),
				saved("key", "api_key", 100),
				saved("unread", "oauth", null),
			],
			capabilities: {
				accountPing: true,
				accountPinning: "sdk",
				accountUsage: true,
				poolStrategies: ["manual"],
				quotaObservations: true,
			},
			kind: "subscription",
			label: "Claude",
			managed: false,
			providerId: CLAUDE,
		},
	],
	version: 1,
});

function parsed(accountId: string, usedPercent: number) {
	return providerUsageReadingSchema.parse(reading(accountId, usedPercent));
}

test("a chat names a Claude account only when Core knows which one it runs on", () => {
	expect(
		chatClaudeAccountId({
			accountId: "work",
			providerId: CLAUDE,
			source: "proxy_binding",
		})
	).toBe("work");
	expect(
		chatClaudeAccountId({
			accountId: "work",
			providerId: CLAUDE,
			source: "unknown",
		})
	).toBeNull();
	expect(
		chatClaudeAccountId({
			accountId: "work",
			providerId: "chatgpt",
			source: "active",
		})
	).toBeNull();
	expect(chatClaudeAccountId(null)).toBeNull();
});

test("a chat offers the reset only for its own Claude login at a limit", () => {
	expect(chatLimitedAccount("work", snapshot, parsed("work", 100))).toEqual({
		accountId: "work",
		label: "work@example.com",
		providerId: CLAUDE,
	});
	// Usage left, an API key, an unsaved account, no reading, no account.
	expect(chatLimitedAccount("home", snapshot, parsed("home", 40))).toBeNull();
	expect(chatLimitedAccount("key", snapshot, parsed("key", 100))).toBeNull();
	expect(chatLimitedAccount("gone", snapshot, parsed("gone", 100))).toBeNull();
	expect(chatLimitedAccount("work", snapshot, null)).toBeNull();
	expect(chatLimitedAccount("work", undefined, parsed("work", 100))).toBeNull();
	expect(chatLimitedAccount(null, snapshot, parsed("work", 100))).toBeNull();
});

test("a pool lists only its own limited Claude logins", () => {
	const members = [
		{ accountId: "work", providerId: CLAUDE },
		{ accountId: "home", providerId: CLAUDE },
		{ accountId: "key", providerId: CLAUDE },
		{ accountId: "unread", providerId: CLAUDE },
		{ accountId: "work", providerId: "chatgpt" },
	];
	expect(limitedPoolAccounts(members, snapshot)).toEqual([
		{ accountId: "work", label: "work@example.com", providerId: CLAUDE },
	]);
	expect(
		limitedPoolAccounts([{ accountId: "home", providerId: CLAUDE }], snapshot)
	).toEqual([]);
	expect(limitedPoolAccounts(members, undefined)).toEqual([]);
});
