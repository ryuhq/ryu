// "Manage members" hands off to the web organizations page. When the desktop
// shell cannot open it, the person sees a toast instead of a dead button.
// The roster comes from a seeded query cache; every network read is refused.
import { afterAll, afterEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { Root } from "react-dom/client";

const nativeFetch = globalThis.fetch;
if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
globalThis.fetch = Object.assign(
	() =>
		Promise.resolve(
			new Response(JSON.stringify({ error: "not in this fixture" }), {
				headers: { "content-type": "application/json" },
				status: 404,
			})
		),
	{ preconnect: nativeFetch.preconnect }
);
localStorage.setItem("ryu_session_token", "fixture-session");

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import(
	"@tanstack/react-query"
);
const { Toaster } = await import("@ryu/ui/components/sileo.tsx");
const { sileo } = await import("sileo");
const { WorkspaceSection } = await import("./WorkspaceSection.tsx");

let root: Root | undefined;
afterEach(async () => {
	await act(async () => root?.unmount());
	root = undefined;
	document.body.innerHTML = "";
	sileo.clear();
	Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
});
afterAll(() => {
	globalThis.fetch = nativeFetch;
	localStorage.removeItem("ryu_session_token");
});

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

test("a page the shell cannot open is reported in a toast", async () => {
	const client = new QueryClient({
		defaultOptions: {
			queries: { retry: false, staleTime: Number.POSITIVE_INFINITY },
		},
	});
	client.setQueryData(
		["workspace-orgs"],
		[{ id: "org-1", name: "Northwind", role: "owner" }]
	);
	client.setQueryData(["workspace-members", "org-1"], []);
	client.setQueryData(["workspace-roles", "org-1"], []);
	client.setQueryData(["workspace-my-permissions", "org-1"], []);
	client.setQueryData(["workspace-org-teams", "org-1"], []);
	root = createRoot(document.body.appendChild(document.createElement("div")));
	await act(async () =>
		root?.render(
			<QueryClientProvider client={client}>
				<Toaster />
				<WorkspaceSection />
			</QueryClientProvider>
		)
	);
	const manage = () =>
		[...document.querySelectorAll("button")].find(
			(button) => button.textContent?.trim() === "Manage members"
		);
	await until(() => manage() !== undefined);
	// The shell is present but refuses the hand-off.
	Reflect.set(window, "__TAURI_INTERNALS__", {
		invoke: () => Promise.reject(new Error("No default browser")),
		transformCallback: () => 0,
	});
	await act(async () => manage()?.click());
	await until(() =>
		(document.body.textContent ?? "").includes(
			"Couldn't open the organizations page"
		)
	);
	expect(document.body.textContent).toContain("No default browser");
	client.clear();
});
