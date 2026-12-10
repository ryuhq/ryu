import { afterEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";

if (globalThis.document === undefined) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const activeFailure = new Error("GET /api/engine/active failed");
const reported: { area?: string; error: unknown }[] = [];

mock.module("@/src/hooks/useActiveNode.ts", () => ({
	useActiveNode: () => ({ url: "http://node.test", token: null }),
}));
mock.module("@/src/lib/core-refresh.ts", () => ({
	useCoreRefresh: () => undefined,
}));
mock.module("@/src/lib/api/engines.ts", () => ({
	fetchActiveEngine: () => Promise.reject(activeFailure),
	setActiveEngine: () => Promise.resolve({ gatewayRefreshed: true }),
}));
mock.module("@/src/lib/services-api.ts", () => ({
	fetchCatalog: () =>
		Promise.resolve([
			{
				category: "provider",
				name: "llamacpp",
				displayName: "llama.cpp",
				description: "Local engine",
				installState: "installed",
				installedVersion: "1.0.0",
				latestVersion: "1.0.0",
				deprecated: false,
				platforms: [],
				supported: true,
				unsupportedReason: null,
				updateAvailable: false,
			},
		]),
	installSidecar: () => Promise.resolve(),
	restartSidecar: () => Promise.resolve(),
	uninstallSidecar: () => Promise.resolve(),
}));
mock.module("@/src/lib/crash.ts", () => ({
	reportError: (error: unknown, context?: { tags?: { area?: string } }) => {
		reported.push({ area: context?.tags?.area, error });
		return null;
	},
}));

const { useEngines } = await import("./useEngines.ts");
let root = createRoot(document.createElement("div"));
let state: ReturnType<typeof useEngines>;

function Reader() {
	state = useEngines();
	return null;
}

afterEach(async () => {
	await act(() => root.unmount());
	root = createRoot(document.createElement("div"));
	reported.length = 0;
});

test("a failed active-engine read is reported while the engine rows still load", async () => {
	await act(() =>
		root.render(
			<QueryClientProvider client={new QueryClient()}>
				<Reader />
			</QueryClientProvider>
		)
	);
	await act(async () => {
		await Promise.resolve();
		await Promise.resolve();
	});

	expect(state.loading).toBe(false);
	expect(state.error).toBeNull();
	expect(state.engines.map((engine) => engine.name)).toEqual(["llamacpp"]);
	expect(state.activeEngine).toBeNull();
	expect(reported).toEqual([{ area: "engines-active", error: activeFailure }]);
});
