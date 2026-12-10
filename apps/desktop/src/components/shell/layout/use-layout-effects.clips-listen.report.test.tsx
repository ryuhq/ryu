import { afterAll, afterEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

// The Clips quick-attach shortcut only works through a native event listener.
// When the native bridge is present but refuses that subscription, the
// shortcut would silently never fire, so the refusal must be reported.
if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register({ url: "http://localhost/" });
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const reports: { area: string | undefined; error: unknown }[] = [];
const crash = await import("@/src/lib/crash.ts");
mock.module("@/src/lib/crash.ts", () => ({
	...crash,
	reportError: (
		error: unknown,
		context?: { tags?: Record<string, string> }
	) => {
		reports.push({ area: context?.tags?.area, error });
		return null;
	},
}));

let refuseListen = true;
Reflect.set(window, "__TAURI_INTERNALS__", {
	invoke: (command: string) => {
		if (command === "plugin:event|listen" && refuseListen) {
			return Promise.reject(new Error("event plugin refused the listener"));
		}
		return Promise.resolve(1);
	},
	transformCallback: () => 0,
});
Reflect.set(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", {
	unregisterListener: () => undefined,
});

const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { LOCAL_FALLBACK } = await import("@/src/store/useNodeStore.ts");
const { useClipsQuickAttach } = await import("./use-layout-effects.ts");

let root: ReturnType<typeof createRoot> | null = null;

function ClipsListener() {
	useClipsQuickAttach({
		activeNode: LOCAL_FALLBACK,
		activeTabId: "tab-1",
		apps: [],
		openTab: () => "tab-1",
		tabs: [],
	});
	return null;
}

async function mountAndSettle() {
	const container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	await act(async () => root?.render(createElement(ClipsListener)));
	for (let round = 0; round < 6; round += 1) {
		await act(async () => {
			await Bun.sleep(5);
		});
	}
}

afterEach(async () => {
	const mounted = root;
	root = null;
	await act(async () => mounted?.unmount());
	document.body.replaceChildren();
	reports.length = 0;
});

afterAll(() => {
	Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
	Reflect.deleteProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__");
});

test("a refused Clips quick-attach subscription is reported", async () => {
	refuseListen = true;
	await mountAndSettle();
	expect(reports).toHaveLength(1);
	expect(reports[0]?.area).toBe("clips-quick-attach");
	expect(String(reports[0]?.error)).toContain(
		"event plugin refused the listener"
	);
});

test("an accepted subscription reports nothing", async () => {
	refuseListen = false;
	await mountAndSettle();
	expect(reports).toHaveLength(0);
});
