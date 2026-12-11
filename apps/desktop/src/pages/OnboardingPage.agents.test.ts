import { afterEach, expect, mock, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

// The catalog read and the install call, counted. Neither reaches a node.
const catalogReads: (Record<string, unknown> | undefined)[] = [];
const installs: string[] = [];
let catalogAnswer: () => Promise<unknown[]> = () => Promise.resolve([]);
const realAgentsApi = await import("@/src/lib/api/agents.ts");
mock.module("@/src/lib/api/agents.ts", () => ({
	...realAgentsApi,
	fetchAgentCatalog: (
		_target: unknown,
		_signal: unknown,
		options?: Record<string, unknown>
	) => {
		catalogReads.push(options);
		return catalogAnswer();
	},
	installAgent: (_target: unknown, id: string) => {
		installs.push(id);
		return Promise.resolve();
	},
}));
const tracked: unknown[] = [];
const realAnalytics = await import("@/src/lib/analytics.ts");
mock.module("@/src/lib/analytics.ts", () => ({
	...realAnalytics,
	track: (payload: unknown) => {
		tracked.push(payload);
	},
}));

const { detectOnboardingAgents, failReason } = await import(
	"./OnboardingPage.agents.tsx"
);

const TARGET = { token: "node-token", url: "http://127.0.0.1:7980" };

afterEach(() => {
	catalogReads.length = 0;
	installs.length = 0;
	tracked.length = 0;
	catalogAnswer = () => Promise.resolve([]);
});

test("detection reads the catalog once, without the version lookups", async () => {
	expect(await detectOnboardingAgents(TARGET)).toBe(true);
	expect(catalogReads).toEqual([{ versions: false }]);
	expect(tracked).toEqual([]);
});

test("a CLI found on the machine is not added: detection installs nothing", async () => {
	catalogAnswer = () =>
		Promise.resolve([
			{ added: false, detected: true, id: "acp:claude", name: "Claude Code" },
			{ added: false, detected: true, id: "acp:codex", name: "Codex" },
			{ added: false, detected: false, id: "acp:gemini", name: "Gemini CLI" },
		]);
	expect(await detectOnboardingAgents(TARGET)).toBe(true);
	expect(installs).toEqual([]);
});

test("a failed read resolves false, records why, and never throws", async () => {
	const timeout = new Error("The operation timed out.");
	timeout.name = "TimeoutError";
	const cases: [Error, ReturnType<typeof failReason>][] = [
		[new Error("catalog fetch failed: 401"), "unauthorized"],
		[timeout, "timeout"],
		[new Error("fetch failed"), "unreachable"],
	];
	for (const [error, reason] of cases) {
		catalogAnswer = () => Promise.reject(error);
		expect(await detectOnboardingAgents(TARGET)).toBe(false);
		expect(tracked.at(-1)).toEqual({
			event: "onboarding_agent_catalog_failed",
			reason,
		});
		expect(failReason(error)).toBe(reason);
	}
	expect(tracked).toHaveLength(cases.length);
	expect(installs).toEqual([]);
});

test("no onboarding source can reach the agent install route", () => {
	const pages = import.meta.dir;
	const steps = path.join(pages, "..", "components", "onboarding");
	const sources = [
		...readdirSync(pages)
			.filter((name) => name.startsWith("OnboardingPage"))
			.map((name) => path.join(pages, name)),
		...readdirSync(steps).map((name) => path.join(steps, name)),
	].filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file));
	// The page hooks, the renders and the steps they mount.
	expect(sources.length).toBeGreaterThan(20);
	for (const file of sources) {
		const source = readFileSync(file, "utf8");
		expect({ file, installs: source.includes("installAgent") }).toEqual({
			file,
			installs: false,
		});
		expect({
			file,
			route: source.includes("/api/agents/catalog/install"),
		}).toEqual({ file, route: false });
		expect({ file, hook: source.includes("useAgentsCatalog") }).toEqual({
			file,
			hook: false,
		});
	}
});
