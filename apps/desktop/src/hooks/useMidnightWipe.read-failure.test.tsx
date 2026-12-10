import { afterEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot } from "react-dom/client";

if (globalThis.document === undefined) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

class TauriUnavailableError extends Error {}

let failure: Error = new Error("get_midnight_wipe failed");
const reported: { area?: string; error: unknown }[] = [];

mock.module("@/src/lib/tauri-ready.ts", () => ({
	invokeWhenReady: () => Promise.reject(failure),
	TauriUnavailableError,
}));
mock.module("@/src/lib/crash.ts", () => ({
	reportError: (error: unknown, context?: { tags?: { area?: string } }) => {
		reported.push({ area: context?.tags?.area, error });
		return null;
	},
}));

const { useMidnightWipe } = await import("./useMidnightWipe.ts");
let root = createRoot(document.createElement("div"));
let state: ReturnType<typeof useMidnightWipe>;

function Reader() {
	state = useMidnightWipe();
	return null;
}

afterEach(async () => {
	await act(() => root.unmount());
	root = createRoot(document.createElement("div"));
	reported.length = 0;
});

test("a failed status read inside Tauri is reported instead of vanishing", async () => {
	failure = new Error("get_midnight_wipe failed");
	await act(() => root.render(<Reader />));
	await act(async () => {
		await Promise.resolve();
	});

	expect(state.status).toBeNull();
	expect(reported).toEqual([{ area: "midnight-wipe", error: failure }]);
});

test("no Tauri bridge is the documented null status and reports nothing", async () => {
	failure = new TauriUnavailableError("get_midnight_wipe");
	await act(() => root.render(<Reader />));
	await act(async () => {
		await Promise.resolve();
	});

	expect(state.status).toBeNull();
	expect(reported).toEqual([]);
});
