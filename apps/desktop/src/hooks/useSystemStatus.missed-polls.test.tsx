import { afterEach, expect, mock, test } from "bun:test";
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
	name: "remote",
	url: "https://node.example",
	token: null,
	userJwt: null,
};
const nodeState = {
	getActiveNode: () => node,
	setActiveNodeOnline: () => undefined,
};
mock.module("@/src/store/useNodeStore.ts", () => ({
	useNodeStore: <T,>(select: (state: typeof nodeState) => T) =>
		select(nodeState),
	isLocalNode: () => false,
}));
// A queued request that times out looks like a transport failure.
let nodeUp = true;
const transportFailure = () => Promise.reject(new TypeError("aborted"));
mock.module("@/src/lib/api/system.ts", () => ({
	fetchSystemStatus: () =>
		nodeUp
			? Promise.resolve({
					coreReachable: true,
					activeEngine: null,
					engineRunning: false,
					gatewayReachable: true,
					sidecars: {},
					mesh: null,
				})
			: transportFailure(),
	fetchHealth: () => (nodeUp ? Promise.resolve({}) : transportFailure()),
}));
mock.module("@/src/lib/core-refresh.ts", () => ({
	triggerGlobalRefresh: () => undefined,
}));
mock.module("@/src/lib/tauri-ready.ts", () => ({
	isTauriReady: () => false,
	invokeWhenReady: async () => ({}),
}));
const { OFFLINE_AFTER_MISSED_POLLS, useSystemStatus } = await import(
	"./useSystemStatus.ts"
);
let result: ReturnType<typeof useSystemStatus>;
function Harness() {
	result = useSystemStatus();
	return null;
}
const container = document.createElement("div");
let root = createRoot(container);
afterEach(async () => {
	await act(async () => root.unmount());
	root = createRoot(container);
	nodeUp = true;
});

test("a node that was up stays up through fewer missed polls than the limit", async () => {
	await act(async () => root.render(<Harness />));
	await act(async () => result.refresh());
	expect(result.nodeReachable).toBe(true);
	nodeUp = false;
	for (let poll = 1; poll < OFFLINE_AFTER_MISSED_POLLS; poll++) {
		await act(async () => result.refresh());
		expect(result.nodeReachable).toBe(true);
	}
	await act(async () => result.refresh());
	expect(result.nodeReachable).toBe(false);
});

test("one good poll resets the count of missed polls", async () => {
	await act(async () => root.render(<Harness />));
	await act(async () => result.refresh());
	nodeUp = false;
	for (let poll = 1; poll < OFFLINE_AFTER_MISSED_POLLS; poll++) {
		await act(async () => result.refresh());
	}
	nodeUp = true;
	await act(async () => result.refresh());
	nodeUp = false;
	for (let poll = 1; poll < OFFLINE_AFTER_MISSED_POLLS; poll++) {
		await act(async () => result.refresh());
		expect(result.nodeReachable).toBe(true);
	}
});

test("a node that never answered is shown as unreachable at once", async () => {
	nodeUp = false;
	await act(async () => root.render(<Harness />));
	await act(async () => result.refresh());
	expect(result.nodeReachable).toBe(false);
});
