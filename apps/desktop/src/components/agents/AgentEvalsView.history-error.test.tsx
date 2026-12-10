// When the gateway audit cannot be read, the run history says it is
// unavailable instead of claiming no runs were recorded.

import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { ApiTarget } from "@/src/lib/api/client.ts";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import(
	"@tanstack/react-query"
);
const { AgentEvalsView } = await import("./AgentEvalsView.tsx");

const target: ApiTarget = {
	url: "https://agent-evals.fixture",
	token: "evals-token",
	userJwt: null,
};
const originalFetch = globalThis.fetch;
let auditReads: number;
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let client: InstanceType<typeof QueryClient>;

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
	auditReads = 0;
	client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	globalThis.fetch = Object.assign(
		(input: RequestInfo | URL) => {
			if (new URL(String(input)).pathname === "/api/gateway/audit") {
				auditReads += 1;
			}
			return Promise.resolve(
				Response.json({ error: "gateway down" }, { status: 502 })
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

test("a failed audit read shows the history as unavailable", async () => {
	await act(async () =>
		root.render(
			<QueryClientProvider client={client}>
				<AgentEvalsView
					agentId={null}
					defaultModel="gpt-test"
					target={target}
				/>
			</QueryClientProvider>
		)
	);
	await until(() => auditReads > 0, "the audit was never read");
	await until(
		() => container.textContent?.includes("Gateway audit is unavailable") === true,
		"the failed read was not shown"
	);
	expect(container.textContent).not.toContain("No runs recorded yet.");
});
