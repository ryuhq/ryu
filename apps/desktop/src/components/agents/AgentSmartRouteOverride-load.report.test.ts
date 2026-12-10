// A legacy smart-route preference that cannot be read still lets the gateway's
// override load, but the failed read is reported instead of vanishing.

import { beforeEach, expect, mock, test } from "bun:test";
import type { SmartRoutingConfig } from "@/src/lib/api/gateway.ts";

const reports: { area: string | undefined; error: unknown }[] = [];
let legacyRead: () => Promise<SmartRoutingConfig | null>;

const crash = await import("@/src/lib/crash.ts");
mock.module("@/src/lib/crash.ts", () => ({
	...crash,
	reportError: (
		error: unknown,
		context?: { tags?: Record<string, string> }
	) => {
		reports.push({ area: context?.tags?.area, error });
		return null;
	},
}));
const gateway = await import("@/src/lib/api/gateway.ts");
const gatewayEntry: SmartRoutingConfig = {
	...gateway.DEFAULT_SMART_ROUTING,
	classifier_model: "gateway-classifier",
};
mock.module("@/src/lib/api/gateway.ts", () => ({
	...gateway,
	fetchAgentRouteOverride: () => Promise.resolve(gatewayEntry),
}));
const preferences = await import("@/src/lib/api/preferences.ts");
mock.module("@/src/lib/api/preferences.ts", () => ({
	...preferences,
	getAgentSmartRoute: () => legacyRead(),
}));
const { loadOverride } = await import("./AgentSmartRouteOverride-load.ts");

const target = { token: "route-token", url: "https://smart-route.fixture" };

beforeEach(() => {
	reports.length = 0;
});

test("an unreadable legacy preference keeps the gateway entry and is reported", async () => {
	legacyRead = () => Promise.reject(new Error("preferences locked"));
	expect(await loadOverride(target, "agent-1")).toEqual({
		config: gatewayEntry,
		legacy: false,
	});
	expect(reports).toHaveLength(1);
	expect(reports[0]?.area).toBe("agent-smart-route");
	expect(String(reports[0]?.error)).toContain("preferences locked");
});

test("a readable legacy preference reports nothing", async () => {
	legacyRead = () => Promise.resolve(null);
	expect(await loadOverride(target, "agent-1")).toEqual({
		config: gatewayEntry,
		legacy: false,
	});
	expect(reports).toHaveLength(0);
});
