// A tool-bridge map that cannot be read hides the tools switch and is reported,
// instead of showing the default (on) for an agent whose owner turned it off.

import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const reports: { area: string | undefined; error: unknown }[] = [];
let toolMap: () => Promise<Record<string, boolean>>;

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
const agents = await import("@/src/lib/api/agents.ts");
mock.module("@/src/lib/api/agents.ts", () => ({
	...agents,
	fetchAgent: () =>
		Promise.resolve({ engine: "acp-exec:byo-agent --stdio", name: "BYO" }),
}));
const preferences = await import("@/src/lib/api/preferences.ts");
mock.module("@/src/lib/api/preferences.ts", () => ({
	...preferences,
	getAgentGatewayRouting: () => Promise.resolve(true),
	getAgentToolBridgeMap: () => toolMap(),
}));

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { GatewayRoutingConfig } = await import("./GatewayRoutingConfig.tsx");

const TOOLS_TITLE = "Let this agent use Ryu's tools";
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

async function settle(check: () => boolean, what: string): Promise<void> {
	const deadline = Date.now() + 3000;
	while (!check()) {
		if (Date.now() >= deadline) {
			throw new Error(`${what}: ${container.textContent}`);
		}
		await act(async () => {
			await Bun.sleep(5);
		});
	}
	await act(async () => {
		await Bun.sleep(5);
	});
}

beforeEach(() => {
	reports.length = 0;
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
});

afterEach(async () => {
	await act(async () => root.unmount());
	container.remove();
});

test("an unreadable tool-bridge map hides the switch and is reported", async () => {
	toolMap = () => Promise.reject(new Error("preferences locked"));
	await act(async () => root.render(<GatewayRoutingConfig agentId="byo" />));
	await settle(() => reports.length > 0, "the failed read was not reported");
	expect(container.textContent).not.toContain(TOOLS_TITLE);
	expect(reports).toHaveLength(1);
	expect(reports[0]?.area).toBe("agent-tool-bridge");
});

test("a readable tool-bridge map shows the switch and reports nothing", async () => {
	toolMap = () => Promise.resolve({ byo: false });
	await act(async () => root.render(<GatewayRoutingConfig agentId="byo" />));
	await settle(
		() => container.textContent?.includes(TOOLS_TITLE) === true,
		"the tools switch never rendered"
	);
	expect(reports).toHaveLength(0);
});
