import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot } from "react-dom/client";

if (globalThis.document === undefined) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
mock.module("@/src/lib/api/client.ts", () => ({
	ApiError: class ApiError extends Error {},
}));
const node = {
	name: "local",
	url: "http://127.0.0.1:7980",
	token: null,
	userJwt: null,
};
let local = true;
const originalFetch = globalThis.fetch;
const nodeState = {
	getActiveNode: () => node,
	setActiveNodeOnline: () => undefined,
};
mock.module("@/src/store/useNodeStore.ts", () => ({
	useNodeStore: <T,>(select: (state: typeof nodeState) => T) =>
		select(nodeState),
	isLocalNode: () => local,
}));
let statusRequests = 0;
mock.module("@/src/lib/api/system.ts", () => ({
	fetchSystemStatus: async () => {
		statusRequests += 1;
		return {
			coreReachable: true,
			activeEngine: null,
			engineRunning: false,
			gatewayReachable: true,
			sidecars: {},
			mesh: null,
		};
	},
	fetchHealth: async () => ({}),
}));
mock.module("@/src/lib/core-refresh.ts", () => ({
	triggerGlobalRefresh: () => undefined,
}));
mock.module("@/src/lib/tauri-ready.ts", () => ({
	isTauriReady: () => false,
	invokeWhenReady: async () => ({}),
}));
// The real gate on purpose: this file pins what the shipped constant does.
const { ISLAND_ENABLED } = await import("@/src/lib/island-availability.ts");
const { useSystemStatus } = await import("./useSystemStatus.ts");
let result: ReturnType<typeof useSystemStatus>;
function Harness() {
	result = useSystemStatus();
	return null;
}
const container = document.createElement("div");
let root = createRoot(container);
let probes: string[] = [];
function stubIslandPort(): void {
	const fetchStub = Object.assign(
		async (input: Parameters<typeof fetch>[0]) => {
			probes.push(String(input));
			return new Response(null, { status: 200 });
		},
		{ preconnect: originalFetch.preconnect }
	);
	spyOn(globalThis, "fetch").mockImplementation(fetchStub);
}
function setPageVisibility(state: DocumentVisibilityState | null): void {
	if (state === null) {
		Reflect.deleteProperty(document, "visibilityState");
		return;
	}
	Object.defineProperty(document, "visibilityState", {
		configurable: true,
		get: () => state,
	});
}
afterEach(async () => {
	await act(async () => root.unmount());
	root = createRoot(container);
	local = true;
	probes = [];
	statusRequests = 0;
	setPageVisibility(null);
	globalThis.fetch = originalFetch;
});

test("a local node probes the Island port only while the release gate is open", async () => {
	stubIslandPort();
	await act(async () => root.render(<Harness />));
	await act(async () => result.refresh());

	expect(result.loading).toBe(false);
	expect(result.coreReachable).toBe(true);
	expect(probes.length > 0).toBe(ISLAND_ENABLED);
	// With the gate closed a local node reads "not running", the value the
	// refused probe gave before, and never "not relevant".
	expect(result.islandReachable).toBe(ISLAND_ENABLED);
});

test("a remote node never probes the Island port and reads not relevant", async () => {
	local = false;
	stubIslandPort();
	await act(async () => root.render(<Harness />));
	await act(async () => result.refresh());

	expect(probes).toEqual([]);
	expect(result.islandReachable).toBeNull();
});

test("a window that starts hidden still makes the first status request", async () => {
	setPageVisibility("hidden");
	stubIslandPort();
	await act(async () => root.render(<Harness />));

	expect(statusRequests).toBe(1);
	expect(result.loading).toBe(false);
	expect(result.coreReachable).toBe(true);
});
