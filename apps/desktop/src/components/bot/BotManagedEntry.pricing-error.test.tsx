import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

// Run this file in its own Bun process: its module mocks (a browser hand-off
// that fails) must not replace another test file's contracts.
if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { create } = await import("zustand");

const toasts: unknown[] = [];
const toast = {
	error: (payload: unknown) => {
		toasts.push(payload);
	},
};
mock.module("@ryu/ui/components/sileo.tsx", () => ({ toast }));
mock.module("@ryu/ui/components/sileo", () => ({ toast }));
const fallbackNode = {
	name: "Local",
	url: "http://local.test",
	token: null,
	managed: false,
};
const nodeStore = create(() => ({
	cloudNodes: [],
	nodes: [],
	defaultNode: "",
	getActiveNode: () => fallbackNode,
	hydrateCloudNodes: async () => undefined,
}));
mock.module("@/src/store/useNodeStore.ts", () => ({ useNodeStore: nodeStore }));
mock.module("@/src/hooks/useCreditsWallet.ts", () => ({
	useCreditsWallet: () => ({
		entitlement: { managedInference: false },
		loading: false,
		refresh: async () => undefined,
	}),
}));
mock.module("@/src/components/layout/Layout.tsx", () => ({
	default: () => null,
}));
mock.module("@/lib/auth-client.ts", () => ({
	TOKEN_KEY: "bot-pricing-account-token",
	getActiveToken: () => null,
}));
mock.module("@/src/lib/realtime/jwt.ts", () => ({
	getRealtimeJwt: async () => null,
}));
mock.module("@/lib/tauri-bridge.ts", () => ({
	openExternal: () => Promise.reject(new Error("No default browser")),
}));

const { BotManagedEntry } = await import("./BotManagedEntry.tsx");

let root: ReturnType<typeof createRoot>;
let container: HTMLDivElement;

beforeEach(() => {
	toasts.length = 0;
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
});
afterEach(async () => {
	await act(async () => root.unmount());
	container.remove();
});

test("a pricing page that cannot open is reported instead of doing nothing", async () => {
	await act(async () => root.render(createElement(BotManagedEntry)));
	const subscribe = container.querySelector<HTMLButtonElement>(
		'[data-testid="bot-subscribe"]'
	);
	expect(subscribe).not.toBeNull();
	await act(async () => {
		subscribe?.click();
		await new Promise<void>((resolve) => setTimeout(resolve, 0));
	});
	expect(toasts).toEqual([
		{
			title: "Couldn't open the pricing page",
			description: "No default browser",
		},
	]);
});
