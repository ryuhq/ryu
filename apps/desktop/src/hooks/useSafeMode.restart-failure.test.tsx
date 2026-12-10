import { afterEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { SafeModeState } from "@/src/lib/api/safe-mode.ts";

if (globalThis.document === undefined) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const restartFailure = new Error("Core failed to start");
const state: SafeModeState = {
	enabled: true,
	preferenceEnabled: true,
	source: "preference",
	suppressed: { kernelPlugins: 0, mcpServers: 0, plugins: 0, skills: 0 },
	userClearable: true,
};

mock.module("@/lib/tauri-bridge.ts", () => ({
	restartRyuCore: () => Promise.reject(restartFailure),
}));
mock.module("@/src/lib/api/safe-mode.ts", () => ({
	applySafeMode: () => Promise.resolve(),
	fetchSafeMode: () => Promise.resolve(state),
	readSafeModeSentinel: () => Promise.resolve(false),
}));
mock.module("@/src/store/useNodeStore.ts", () => ({
	isLocalNode: () => true,
}));

const { useSafeMode } = await import("./useSafeMode.ts");
const target = { url: "http://127.0.0.1:7980", token: null, userJwt: null };
let root = createRoot(document.createElement("div"));
let hook: ReturnType<typeof useSafeMode>;

function Host() {
	hook = useSafeMode(target);
	return null;
}

afterEach(async () => {
	await act(() => root.unmount());
	root = createRoot(document.createElement("div"));
});

test("a failed Core restart after applying Safe Mode rejects to the caller", async () => {
	await act(() => root.render(<Host />));

	let rejection: unknown;
	await act(async () => {
		await hook.apply(true).catch((error: unknown) => {
			rejection = error;
		});
	});

	expect(rejection).toBe(restartFailure);
	expect(hook.busy).toBe(false);
	expect(hook.state).toEqual(state);
});
