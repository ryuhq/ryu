import { afterEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot } from "react-dom/client";

if (globalThis.document === undefined) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

interface Toasted {
	description?: string;
	title?: string;
}

const errors: Toasted[] = [];
const toast = {
	error: (input: Toasted) => errors.push(input),
	info: () => undefined,
	success: () => undefined,
};
mock.module("@ryu/ui/components/sileo.tsx", () => ({ toast }));

function card(id: string) {
	return { id, kind: "skill", name: id };
}

mock.module("@/src/lib/api/marketplace.ts", () => ({
	fetchCatalogPage: (
		_kind: string,
		_query: string,
		options: { cursor?: string | null } = {}
	) =>
		options.cursor
			? Promise.reject(new Error("catalog page 2 unavailable"))
			: Promise.resolve({ items: [card("a")], nextCursor: "2" }),
	MarketplaceError: class MarketplaceError extends Error {},
}));

const { useMarketplaceCatalog } = await import("./useMarketplaceCatalog.ts");
let root = createRoot(document.createElement("div"));
let state: ReturnType<typeof useMarketplaceCatalog>;

function Reader() {
	state = useMarketplaceCatalog("skill", "");
	return null;
}

afterEach(async () => {
	await act(() => root.unmount());
	root = createRoot(document.createElement("div"));
	errors.length = 0;
});

test("a failed Load more shows an error toast and keeps the loaded items", async () => {
	await act(() => root.render(<Reader />));
	expect(state.items.map((item) => item.id)).toEqual(["a"]);

	await act(() => state.loadMore());

	expect(errors).toEqual([
		{
			description: "catalog page 2 unavailable",
			title: "Couldn't load more items",
		},
	]);
	expect(state.items.map((item) => item.id)).toEqual(["a"]);
	expect(state.hasMore).toBe(true);
	expect(state.loadingMore).toBe(false);
});
