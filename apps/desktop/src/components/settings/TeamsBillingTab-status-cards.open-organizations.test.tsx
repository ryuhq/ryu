import { afterEach, expect, test } from "bun:test";
import {
	button,
	click,
	installNativeBridge,
	registerDomWithNativeNetworking,
	text,
	until,
} from "./unswept-b.test-support.ts";

// "Create or select an organization" hands the organizations page to the
// native shell. When the shell refuses (no default browser), the click must say
// so instead of doing nothing.
registerDomWithNativeNetworking();

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Toaster } = await import("@ryu/ui/components/sileo.tsx");
const { sileo } = await import("sileo");
const { TeamsBillingNoOrganization } = await import(
	"./TeamsBillingTab-status-cards.tsx"
);

let root: ReturnType<typeof createRoot> | null = null;
let bridge: ReturnType<typeof installNativeBridge> | null = null;

afterEach(async () => {
	const mounted = root;
	root = null;
	await act(async () => mounted?.unmount());
	await act(async () => sileo.clear());
	bridge?.uninstall();
	bridge = null;
	document.body.replaceChildren();
});

test("a refused organizations open shows an error toast with the shell's reason", async () => {
	bridge = installNativeBridge();
	bridge.failWith("open_external: no default browser");
	const container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	await act(async () =>
		root?.render(
			<>
				<TeamsBillingNoOrganization />
				<Toaster position="bottom-right" />
			</>
		)
	);
	expect(text()).not.toContain("Couldn't open the link");

	await click(button("Create or select an organization"));
	await until(
		() => text().includes("Couldn't open the link"),
		"organizations open failure toast"
	);
	expect(text()).toContain("open_external: no default browser");
	const opened = bridge.calls.filter(
		(call) => call.command === "open_external"
	);
	expect(opened).toHaveLength(1);
	expect(String((opened[0]?.args as { url?: unknown }).url)).toEndWith(
		"/organizations"
	);
});
