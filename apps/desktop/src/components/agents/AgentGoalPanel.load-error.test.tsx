// A goal the panel cannot read is reported instead of being hidden behind an
// empty, editable goal field.

import { afterAll, afterEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (globalThis.document === undefined) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const reports: { area: string | undefined; error: unknown }[] = [];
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

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AgentGoalPanel } = await import("./AgentGoalPanel.tsx");

const target = {
	token: "goal-token",
	url: "https://agent-goal-load.fixture",
	userJwt: null,
};
const originalFetch = globalThis.fetch;

async function until(check: () => boolean, what: string): Promise<void> {
	const deadline = Date.now() + 3000;
	while (!check()) {
		if (Date.now() >= deadline) {
			throw new Error(`${what} did not settle: ${document.body.textContent}`);
		}
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 10));
		});
	}
}

afterEach(() => {
	reports.length = 0;
	document.body.innerHTML = "";
});

afterAll(() => {
	globalThis.fetch = originalFetch;
});

test("a goal that cannot be read is reported", async () => {
	globalThis.fetch = Object.assign(
		() =>
			Promise.resolve(Response.json({ error: "store locked" }, { status: 500 })),
		{ preconnect: originalFetch.preconnect }
	);
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	await act(async () => {
		root.render(<AgentGoalPanel agentId="agent-1" target={target} />);
	});
	await until(
		() => container.querySelector("textarea")?.disabled === false,
		"fallback goal"
	);
	expect(reports).toHaveLength(1);
	expect(reports[0]?.area).toBe("agent-goal");
	expect(reports[0]?.error).toBeInstanceOf(Error);
	await act(async () => root.unmount());
});
