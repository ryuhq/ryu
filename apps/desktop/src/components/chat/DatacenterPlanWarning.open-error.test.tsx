import { afterEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";

// "Learn more" must say so when the browser hand-off fails instead of leaving
// the click with no effect. Only the native bridge and the toast sink are
// replaced.

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
const realBridge = await import("@/lib/tauri-bridge.ts");
mock.module("@/lib/tauri-bridge.ts", () => ({
	...realBridge,
	openExternal: () => Promise.reject(new Error("No default browser")),
}));
const toasts: unknown[] = [];
const toast = {
	error: (payload: unknown) => {
		toasts.push(payload);
	},
};
mock.module("@ryu/ui/components/sileo.tsx", () => ({ toast }));
mock.module("@ryu/ui/components/sileo", () => ({ toast }));
const { createRoot } = await import("react-dom/client");
const { DatacenterPlanWarning } = await import("./DatacenterPlanWarning.tsx");

let root: Root | null = null;

afterEach(async () => {
	await act(async () => root?.unmount());
	root = null;
	document.body.replaceChildren();
	toasts.length = 0;
});

test("Learn more reports a browser hand-off that fails", async () => {
	const container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	await act(async () => root?.render(<DatacenterPlanWarning />));
	const button = [...container.querySelectorAll("button")].find(
		(candidate) => candidate.textContent === "Learn more"
	);
	expect(button).toBeDefined();
	await act(async () => {
		button?.click();
		await new Promise<void>((resolve) => setTimeout(resolve, 0));
	});
	expect(toasts).toEqual([
		{ title: "Couldn't open the help page", description: "No default browser" },
	]);
});
