// "Manage in web" hands off to the web organizations page. When the desktop
// shell cannot open it, the person sees a toast instead of a dead button.
import { afterEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { Root } from "react-dom/client";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Toaster } = await import("@ryu/ui/components/sileo.tsx");
const { sileo } = await import("sileo");
const { GatewayKeysCard } = await import("./gateway-keys-card.tsx");

let root: Root | undefined;
afterEach(async () => {
	await act(async () => root?.unmount());
	root = undefined;
	document.body.innerHTML = "";
	sileo.clear();
	Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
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
	// The shell is present but refuses the hand-off.
	Reflect.set(window, "__TAURI_INTERNALS__", {
		invoke: () => Promise.reject(new Error("No default browser")),
		transformCallback: () => 0,
	});
	root = createRoot(document.body.appendChild(document.createElement("div")));
	await act(async () =>
		root?.render(
			<>
				<Toaster />
				<GatewayKeysCard
					reachable={false}
					target={{ token: "fixture-node", url: "http://127.0.0.1:1" }}
				/>
			</>
		)
	);
	const manage = [...document.querySelectorAll("button")].find((button) =>
		button.textContent?.includes("Manage in web")
	);
	await act(async () => manage?.click());
	await until(() =>
		(document.body.textContent ?? "").includes(
			"Couldn't open the organizations page"
		)
	);
	expect(document.body.textContent).toContain("No default browser");
});
