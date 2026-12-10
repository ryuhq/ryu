import { afterEach, beforeEach, expect, test } from "bun:test";
import {
	button,
	click,
	installNativeBridge,
	registerDomWithNativeNetworking,
	text,
	until,
} from "../components/settings/unswept-b.test-support.ts";

// A hosted standalone window whose app cannot load offers Close window. A
// refused native close must show an error toast instead of doing nothing.
registerDomWithNativeNetworking();

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import(
	"@tanstack/react-query"
);
const { Toaster } = await import("@ryu/ui/components/sileo.tsx");
const { sileo } = await import("sileo");
const { default: HostedStandaloneAppEntry } = await import(
	"./HostedStandaloneAppEntry.tsx"
);

type Root = ReturnType<typeof createRoot>;

const realFetch = globalThis.fetch;
let root: Root | null = null;
let bridge: ReturnType<typeof installNativeBridge> | null = null;

beforeEach(async () => {
	// Core cannot list the app's contributions, so the window shows the
	// "Standalone app unavailable" state with its Close window button.
	globalThis.fetch = (async () =>
		Response.json(
			{ error: "Core is unavailable" },
			{ status: 500 }
		)) as unknown as typeof fetch;
	window.fetch = globalThis.fetch;
	bridge = installNativeBridge();
	const container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	const queryClient = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	await act(async () =>
		root?.render(
			<QueryClientProvider client={queryClient}>
				<Toaster />
				<HostedStandaloneAppEntry appId="missing-app" />
			</QueryClientProvider>
		)
	);
});

afterEach(async () => {
	const mounted = root;
	root = null;
	await act(async () => mounted?.unmount());
	bridge?.uninstall();
	bridge = null;
	globalThis.fetch = realFetch;
	window.fetch = realFetch;
	sileo.clear();
	document.body.replaceChildren();
});

test("a refused window close shows an error toast", async () => {
	await until(
		() => text().includes("Standalone app unavailable"),
		"unavailable state"
	);
	bridge?.failWith("The window refused to close");
	await click(button("Close window"));
	await until(
		() => text().includes("Couldn't close this window"),
		"close failure toast"
	);
	expect(text()).toContain("The window refused to close");
});
