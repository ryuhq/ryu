import { afterEach, expect, test } from "bun:test";
import type { ReactNode } from "react";
import {
	button,
	click,
	installNativeBridge,
	registerDomWithNativeNetworking,
	text,
	until,
} from "../unswept-b.test-support.ts";

// The provider key notice and the spend limit confirmation hand their links to
// the native shell. When the shell refuses (no default browser), the click must
// say so in an error toast instead of doing nothing.
registerDomWithNativeNetworking();

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Toaster } = await import("@ryu/ui/components/sileo.tsx");
const { sileo } = await import("sileo");
const { ProviderKeySafetyNotice, SpendLimitConfirm } = await import(
	"./provider-key-safety.tsx"
);

const REFUSAL = "open_external: no default browser";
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

async function mountRefusing(children: ReactNode) {
	bridge = installNativeBridge();
	bridge.failWith(REFUSAL);
	const container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	await act(async () =>
		root?.render(
			<>
				{children}
				<Toaster position="bottom-right" />
			</>
		)
	);
	expect(text()).not.toContain("Couldn't open the link");
}

function openedUrls(): unknown[] {
	return (bridge?.calls ?? [])
		.filter((call) => call.command === "open_external")
		.map((call) => (call.args as { url?: unknown }).url);
}

test("a refused provider limits open shows an error toast with the shell's reason", async () => {
	await mountRefusing(
		<SpendLimitConfirm
			checked={false}
			id="spend-limit"
			onCheckedChange={() => undefined}
			providerId="openai"
			providerLabel="OpenAI"
		/>
	);

	await click(button("Open OpenAI limits"));
	await until(
		() => text().includes("Couldn't open the link"),
		"limits open failure toast"
	);
	expect(text()).toContain(REFUSAL);
	expect(openedUrls()).toEqual([
		"https://platform.openai.com/settings/organization/limits",
	]);
});

test("a refused Learn more open on the key notice shows an error toast", async () => {
	await mountRefusing(<ProviderKeySafetyNotice storage="vault" />);

	await click(button("Learn more"));
	await until(
		() => text().includes("Couldn't open the link"),
		"docs open failure toast"
	);
	expect(text()).toContain(REFUSAL);
	expect(String(openedUrls()[0])).toEndWith(
		"/docs/security/provider-api-keys"
	);
});
