import { afterAll, afterEach, expect, setDefaultTimeout, test } from "bun:test";
import {
	button,
	click,
	installInertWebgl,
	installNativeBridge,
	registerDomWithNativeNetworking,
	text,
	until,
} from "./unswept-b.test-support.ts";

// "Share your Ryu Wrapped" hands this account's Wrapped page to the native
// shell. A refusal there (no default browser) must reach the person as an
// error toast, not leave the click without any effect. One loopback peer plays
// the control plane's session and profile reads; every other read is refused.
const FRONTEND = "https://ryu-frontend.stats-share.test";
process.env.VITE_APP_FRONTEND_URL = FRONTEND;
const nativeFetch = globalThis.fetch;
const NativeResponse = globalThis.Response;
registerDomWithNativeNetworking();
setDefaultTimeout(30_000);
const restoreWebgl = installInertWebgl();

const SESSION_TOKEN = "stats-share-session";
const USER_ID = "user-share";

const server = Bun.serve({
	hostname: "127.0.0.1",
	port: 0,
	fetch(request) {
		const path = new URL(request.url).pathname;
		const signedIn =
			request.headers.get("authorization") === `Bearer ${SESSION_TOKEN}`;
		if (path === "/api/auth/get-session") {
			return NativeResponse.json(
				signedIn
					? {
							session: { activeOrganizationId: null, userId: USER_ID },
							user: {
								email: "share@example.test",
								id: USER_ID,
								image: null,
								name: "Share Tester",
							},
						}
					: null
			);
		}
		if (path === "/api/profile/me/profile" && signedIn) {
			return NativeResponse.json({
				image: null,
				joinedAt: "2025-03-14T00:00:00.000Z",
				level: 2,
				name: "Share Tester",
				plan: "pro",
				pointsBalance: 0,
				profileVisibility: "private",
				streak: { current: 1, longest: 1 },
				totals: {
					agentSeconds: 0,
					costMicroUsd: 0,
					inputTokens: 10,
					outputTokens: 5,
					requestCount: 1,
					sessionCount: 1,
				},
				userId: USER_ID,
				xp: 20,
			});
		}
		return NativeResponse.json({ error: "not in this test" }, { status: 404 });
	},
});

process.env.VITE_APP_BACKEND_URL = server.url.origin;
const ownedFetch = Object.assign(
	(input: RequestInfo | URL, init?: RequestInit) => {
		const url =
			typeof input === "string"
				? input
				: input instanceof URL
					? input.href
					: input.url;
		if (new URL(url).origin !== server.url.origin) {
			return Promise.reject(new Error(`Unowned origin ${url}`));
		}
		return nativeFetch(input, init);
	},
	{ preconnect: nativeFetch.preconnect }
);
globalThis.fetch = ownedFetch;
window.fetch = ownedFetch;

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryClientProvider } = await import("@tanstack/react-query");
const { Toaster } = await import("@ryu/ui/components/sileo.tsx");
const { sileo } = await import("sileo");
const { TOKEN_KEY } = await import("@/lib/auth-client.ts");
const { queryClient } = await import("@/src/lib/query-client.ts");
const { EntitlementProvider } = await import(
	"@/src/contexts/entitlement-context.tsx"
);
const { StatsTab } = await import("./StatsTab.tsx");

let root: ReturnType<typeof createRoot> | null = null;
let bridge: ReturnType<typeof installNativeBridge> | null = null;

afterEach(async () => {
	const mounted = root;
	root = null;
	await act(async () => mounted?.unmount());
	await act(async () => {
		await queryClient.cancelQueries();
		queryClient.clear();
		sileo.clear();
	});
	bridge?.uninstall();
	bridge = null;
	localStorage.removeItem(TOKEN_KEY);
	document.body.replaceChildren();
});

afterAll(() => {
	restoreWebgl();
	server.stop(true);
	globalThis.fetch = nativeFetch;
	window.fetch = nativeFetch;
});

test("a refused Wrapped open shows an error toast with the shell's reason", async () => {
	localStorage.setItem(TOKEN_KEY, SESSION_TOKEN);
	bridge = installNativeBridge();
	const container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	await act(async () =>
		root?.render(
			<QueryClientProvider client={queryClient}>
				<EntitlementProvider>
					<StatsTab />
					<Toaster position="bottom-right" />
				</EntitlementProvider>
			</QueryClientProvider>
		)
	);
	await until(
		() => text().includes("Share your Ryu Wrapped"),
		"Stats tab with the share button",
		10_000
	);
	bridge.failWith("open_external: no default browser");
	expect(text()).not.toContain("Couldn't open the link");

	await click(button("Share your Ryu Wrapped"));
	await until(
		() => text().includes("Couldn't open the link"),
		"Wrapped open failure toast"
	);
	expect(text()).toContain("open_external: no default browser");
	expect(
		bridge.calls.filter((call) => call.command === "open_external")
	).toEqual([
		{ args: { url: `${FRONTEND}/wrapped/${USER_ID}` }, command: "open_external" },
	]);
});
