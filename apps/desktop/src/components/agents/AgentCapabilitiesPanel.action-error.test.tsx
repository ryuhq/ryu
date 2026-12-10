// A capability override that Core refuses to save says so in a toast instead
// of leaving the toggle where it was with no reason given.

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
	url: "https://agent-capabilities.fixture",
	token: "capabilities-token",
	userJwt: null,
};
interface Shown {
	description?: string;
	title: string;
}
const shown: Shown[] = [];
mock.module("@/src/hooks/useActiveNode.ts", () => ({
	useActiveNode: () => target,
}));
mock.module("@ryu/ui/components/sileo.tsx", () => ({
	toast: {
		error: (options: Shown) => {
			shown.push(options);
			return "toast";
		},
	},
}));
const { createRoot } = await import("react-dom/client");
const { AgentCapabilitiesPanel } = await import("./AgentCapabilitiesPanel.tsx");

const originalFetch = globalThis.fetch;
const report = {
	detected: { reasoning: false, tools: true, vision: false },
	overrides: { reasoning: null, tools: null, vision: null },
	reasoning: false,
	source: "gguf",
	tools: true,
	vision: false,
};
let writes: string[];
let root: Root;
let container: HTMLDivElement;
let client: QueryClient;

async function until(check: () => boolean, what: string): Promise<void> {
	const deadline = Date.now() + 3000;
	while (!check()) {
		if (Date.now() >= deadline) {
			throw new Error(`${what}: ${container.textContent}`);
		}
		await act(async () => {
			await Bun.sleep(5);
		});
	}
}

beforeEach(() => {
	shown.length = 0;
	writes = [];
	client = new QueryClient({
		defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
	});
	globalThis.fetch = Object.assign(
		(input: RequestInfo | URL, init?: RequestInit) => {
			if (init?.method === "PUT") {
				writes.push(new URL(String(input)).pathname);
				return Promise.resolve(
					Response.json({ error: "store locked" }, { status: 500 })
				);
			}
			return Promise.resolve(Response.json(report));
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

test("a capability override that fails to save shows why", async () => {
	await act(async () =>
		root.render(
			<QueryClientProvider client={client}>
				<AgentCapabilitiesPanel agentId="writer" />
			</QueryClientProvider>
		)
	);
	await until(
		() => container.querySelector("fieldset") !== null,
		"capabilities did not load"
	);
	const tools = container.querySelector("fieldset");
	const on = Array.from(tools?.querySelectorAll("button") ?? []).find(
		(button) => button.textContent === "On"
	);
	if (!on) {
		throw new Error(`On toggle absent: ${container.textContent}`);
	}
	await act(async () => on.click());
	await until(() => shown.length > 0, "no toast appeared");
	expect(writes).toEqual(["/api/agents/writer/capabilities"]);
	expect(shown).toHaveLength(1);
	expect(shown[0]?.title).toBe("Could not save agent settings");
	expect(shown[0]?.description).toBeTruthy();
});
