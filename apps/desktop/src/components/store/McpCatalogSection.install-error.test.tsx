// A card's Install button selects the row and installs once the selection
// lands. The hook keeps no install error state, so a refused install must
// reach the person as an error toast instead of vanishing.

import { afterAll, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act, type ReactNode, useState } from "react";
import { createRoot } from "react-dom/client";

if (globalThis.document === undefined) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const toasts: string[] = [];
mock.module("sileo", () => ({
	Toaster: () => null,
	sileo: {
		error: ({ title, description }: { title: string; description?: string }) =>
			toasts.push(`error:${title}:${description ?? ""}`),
	},
}));

mock.module("@/src/hooks/useMcpCatalog.ts", () => ({
	useMcpCatalog: () => {
		const [selectedId, setSelectedId] = useState<string | null>(null);
		return {
			activeSource: "official",
			detail: null,
			detailError: null,
			detailLoading: false,
			error: null,
			fetchNextPage: () => undefined,
			hasNextPage: false,
			install: () => Promise.reject(new Error("registry unreachable")),
			installing: null,
			loading: false,
			loadingMore: false,
			query: "",
			retryList: () => Promise.resolve(),
			select: (id: string) => setSelectedId(id || null),
			selectedId,
			selectingSource: false,
			selectSource: () => undefined,
			servers: [
				{
					description: "Reads fixture files",
					hasPackages: true,
					hasRemotes: false,
					id: "io.github.fixture/files",
					installed: false,
					name: "Fixture Files",
					transports: ["stdio"],
					version: "1.2.0",
				},
			],
			setQuery: () => undefined,
			sources: [],
		};
	},
}));
mock.module("@/src/hooks/usePluginSettingsOpener.ts", () => ({
	usePluginSettingsOpener: () => () => null,
}));
mock.module("@ryu/marketplace/catalog/installed-filter", () => ({
	useInstalledOnly: () => false,
}));
// Replace the Store chrome only: the section's own install flow stays real.
mock.module("@ryu/marketplace/catalog/chrome/store-catalog-layout", () => ({
	default: ({ list }: { list: ReactNode }) => list,
	StoreCardGrid: ({ children }: { children: ReactNode }) => children,
}));
mock.module("@ryu/marketplace/catalog/chrome/store-catalog-card", () => ({
	default: ({ action }: { action: ReactNode }) => action,
}));
mock.module("@ryu/marketplace/catalog/chrome/store-item-action", () => ({
	default: ({ onInstall }: { onInstall: () => void }) => (
		<button onClick={onInstall} type="button">
			Install
		</button>
	),
	StoreItemOverflowMenu: () => null,
	storeItemContextMenu: () => undefined,
}));
mock.module("@/src/components/store/InfiniteSentinel.tsx", () => ({
	default: () => null,
}));
mock.module("@/src/components/store/McpCatalogSection-detail-panel.tsx", () => ({
	McpDetailPanel: () => null,
}));

const { default: McpCatalogSection } = await import("./McpCatalogSection.tsx");

afterAll(async () => {
	await GlobalRegistrator.unregister();
});

test("a card install that fails shows an error toast with the reason", async () => {
	const host = document.createElement("div");
	document.body.append(host);
	const root = createRoot(host);
	await act(async () => {
		root.render(<McpCatalogSection />);
	});
	const button = [...host.querySelectorAll("button")].find(
		(b) => b.textContent === "Install"
	);
	expect(button).toBeDefined();
	await act(async () => {
		button?.click();
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
	expect(toasts).toEqual([
		"error:Couldn't add this MCP server:registry unreachable",
	]);
	act(() => root.unmount());
});
