import { afterEach, beforeEach, expect, test } from "bun:test";
import {
	button,
	click,
	installNativeBridge,
	registerDomWithNativeNetworking,
	text,
	until,
} from "../components/settings/unswept-b.test-support.ts";

// Signed out, the Credits page offers Sign in, which hands the login URL to
// the native shell. A refused open must show an error toast, not nothing.
registerDomWithNativeNetworking();

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import(
	"@tanstack/react-query"
);
const { Toaster } = await import("@ryu/ui/components/sileo.tsx");
const { sileo } = await import("sileo");
const { default: CreditsPage } = await import("./CreditsPage.tsx");

type Root = ReturnType<typeof createRoot>;

let root: Root | null = null;
let bridge: ReturnType<typeof installNativeBridge> | null = null;

beforeEach(async () => {
	localStorage.clear();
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
				<CreditsPage />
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
	sileo.clear();
	document.body.replaceChildren();
});

test("a refused browser open for Sign in shows an error toast", async () => {
	await until(() => text().includes("Sign in to view credits"), "signed out");
	bridge?.failWith("No browser is available");
	await click(button("Sign in"));
	await until(
		() => text().includes("Couldn't open this page"),
		"sign-in open failure toast"
	);
	expect(text()).toContain("No browser is available");
});
