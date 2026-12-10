import { afterEach, expect, test } from "bun:test";
import {
	button,
	click,
	installNativeBridge,
	registerDomWithNativeNetworking,
	text,
	until,
} from "./unswept-b.test-support.ts";

// "View Business plans" hands the pricing URL to the native shell. When the
// shell refuses (no default browser), the click must say so instead of doing
// nothing. Every network read is refused here, so the tab shows its own load
// error and the signed-out plan gate with the pricing button.
registerDomWithNativeNetworking();
const refuseNetwork = Object.assign(
	() => Promise.reject(new Error("offline in this test")),
	{ preconnect: globalThis.fetch.preconnect }
);
globalThis.fetch = refuseNetwork;
window.fetch = refuseNetwork;

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Toaster } = await import("@ryu/ui/components/sileo.tsx");
const { sileo } = await import("sileo");
const { NodeRoutingSettings } = await import("./NodeRoutingSettings.tsx");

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

test("a refused pricing open shows an error toast with the shell's reason", async () => {
	bridge = installNativeBridge();
	bridge.failWith("no default browser");
	const container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	await act(async () =>
		root?.render(
			<>
				<NodeRoutingSettings />
				<Toaster position="bottom-right" />
			</>
		)
	);
	await until(
		() => text().includes("View Business plans"),
		"signed-out plan gate"
	);
	expect(text()).not.toContain("Couldn't open the pricing page");

	await click(button("View Business plans"));
	await until(
		() => text().includes("Couldn't open the pricing page"),
		"pricing open failure toast"
	);
	expect(text()).toContain("no default browser");
	expect(
		bridge.calls.some((call) => call.command === "open_external")
	).toBeTrue();
});
