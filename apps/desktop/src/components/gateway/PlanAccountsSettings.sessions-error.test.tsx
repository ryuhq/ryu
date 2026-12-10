// A failed session list must not read as "no sessions": the accounts still
// render and Core's refusal shows in the settings alert. A local Core stand-in
// serves the accounts and refuses the sessions route.
import { afterAll, afterEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { Root } from "react-dom/client";

const nativeFetch = globalThis.fetch;
const NativeResponse = globalThis.Response;
const NativeAbortController = globalThis.AbortController;
if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
globalThis.fetch = nativeFetch;
globalThis.AbortController = NativeAbortController;
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
mock.module("@/src/hooks/useAgents.ts", () => ({
	useAgents: () => ({ agents: [] }),
}));

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { PlanAccountsSettings } = await import("./PlanAccountsSettings.tsx");

const server = Bun.serve({
	hostname: "127.0.0.1",
	port: 0,
	fetch(request) {
		const { pathname } = new URL(request.url);
		if (pathname === "/api/cloud-task-backends/accounts") {
			return NativeResponse.json({
				accounts: [
					{
						builtin: true,
						id: "default",
						installed: true,
						isDefault: true,
						label: "Default",
						provider: "anthropic",
						signIn: "subscription",
						tag: "Claude",
					},
				],
			});
		}
		if (pathname === "/api/cloud-task-backends/sessions") {
			return NativeResponse.json(
				{ error: "Session history is unavailable" },
				{ status: 403 }
			);
		}
		return NativeResponse.json({});
	},
});

let root: Root | undefined;
afterEach(async () => {
	await act(async () => root?.unmount());
	root = undefined;
	document.body.innerHTML = "";
});
afterAll(() => server.stop(true));

async function until(check: () => boolean) {
	for (let i = 0; i < 250; i++) {
		if (check()) {
			return;
		}
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 8));
		});
	}
	throw new Error("Timed out waiting for the condition");
}

test("a refused session list keeps the accounts and shows why", async () => {
	root = createRoot(document.body.appendChild(document.createElement("div")));
	await act(async () =>
		root?.render(
			<PlanAccountsSettings
				busy={false}
				draft={{
					accountFallbacks: {},
					agentAccounts: {},
					agentOverrides: {},
					defaultAccounts: {},
					defaultOrder: [],
					enabled: true,
					environments: {},
				}}
				save={() => Promise.resolve()}
				target={{ token: "fixture-node", url: server.url.origin }}
			/>
		)
	);
	await until(() => document.querySelector('[role="alert"]') !== null);
	expect(document.querySelector('[role="alert"]')?.textContent).toBe(
		"Session history is unavailable"
	);
	expect(document.body.textContent).toContain("Claude accounts");
	expect(document.body.textContent).not.toContain("Sessions on your plans");
});
