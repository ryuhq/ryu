import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}

import { expect, mock, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

// The switches fall back to Core's defaults either way, so the crash report is
// what records that the saved settings could not be read.
const reports: { error: unknown; tags?: Record<string, string> }[] = [];
const realCrash = await import("@/src/lib/crash.ts");
mock.module("@/src/lib/crash.ts", () => ({
	...realCrash,
	reportError: (
		error: unknown,
		context?: { tags?: Record<string, string> }
	) => {
		reports.push({ error, tags: context?.tags });
		return null;
	},
}));
const { ApiError } = await import("@/src/lib/api/client.ts");
let settingsFailure: unknown = null;
const realReflect = await import("@/src/lib/api/memory-reflect.ts");
mock.module("@/src/lib/api/memory-reflect.ts", () => ({
	...realReflect,
	getReflectDashboard: async () => ({ activity: [], insights: [], topics: [] }),
	getReflectSettings: async () => {
		throw settingsFailure;
	},
}));

const { MemoryReflectDashboard } = await import("./MemoryReflectDashboard.tsx");

async function mount() {
	const host = document.createElement("div");
	document.body.append(host);
	const root = createRoot(host);
	const target = { token: null, url: "http://reflect.test" };
	await act(async () => {
		root.render(<MemoryReflectDashboard target={target} />);
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
	await act(() => root.unmount());
	host.remove();
}

test("settings that failed to load are reported, not dropped", async () => {
	reports.length = 0;
	settingsFailure = new Error("Core is unreachable");
	await mount();
	expect(reports).toEqual([
		{ error: settingsFailure, tags: { area: "memory-reflect" } },
	]);
});

test("a node without the settings routes is not a fault", async () => {
	reports.length = 0;
	settingsFailure = new ApiError("/api/reflect/settings", 404);
	await mount();
	expect(reports).toEqual([]);
});
