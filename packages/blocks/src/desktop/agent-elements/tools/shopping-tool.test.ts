import { afterEach, describe, expect, test } from "bun:test";
import {
	formatShortlistPrice,
	hasHiddenCharacter,
	isShoppingShortlistPart,
	readShortlistDecision,
	SHORTLIST_ITEMS_MAX,
	SHORTLIST_NAME_MAX,
	SHORTLIST_STORE_MAX,
	SHORTLIST_TITLE_MAX,
	shortlistFollowUp,
	shortlistFromInput,
	storeHost,
	writeShortlistDecision,
} from "./shopping-tool.ts";

const ITEM = {
	availability: "in_stock",
	currency: "SGD",
	name: "Sony WH-1000XM6",
	note: "Best noise cancelling of the three.",
	price: "349.90",
	rating: 4.6,
	review_count: 1280,
	store: "Example Audio",
	url: "https://shop.exampleaudio.com/products/wh-1000xm6?variant=black",
};

function list(items: unknown[], extra: Record<string, unknown> = {}) {
	return { items, title: "Headphones under SGD 400", ...extra };
}

describe("isShoppingShortlistPart", () => {
	test("matches the typed part and the dynamic tool name only", () => {
		expect(isShoppingShortlistPart("tool-shopping.shortlist", undefined)).toBe(
			true
		);
		expect(isShoppingShortlistPart("dynamic-tool", "shopping.shortlist")).toBe(
			true
		);
		expect(isShoppingShortlistPart("dynamic-tool", "shopping.buy")).toBe(false);
		expect(
			isShoppingShortlistPart("dynamic-tool", "my.shopping.shortlist")
		).toBe(false);
		expect(isShoppingShortlistPart("tool-shortlist", undefined)).toBe(false);
		expect(isShoppingShortlistPart("text", "shopping.shortlist")).toBe(false);
	});
});

describe("storeHost", () => {
	test("returns the host of a public https store page", () => {
		expect(storeHost("https://shop.exampleaudio.com/p/1")).toBe(
			"shop.exampleaudio.com"
		);
		expect(storeHost("https://SHOP.ExampleAudio.com./p/1")).toBe(
			"shop.exampleaudio.com"
		);
		expect(storeHost("https://shop.exampleaudio.com:443/p/1?a=b#c")).toBe(
			"shop.exampleaudio.com"
		);
	});

	test("refuses every link Core refuses", () => {
		const refused = [
			"http://shop.exampleaudio.com/p/1",
			"javascript:alert(1)",
			"data:text/html,<p>pay</p>",
			"file:///C:/Users/me/pay.html",
			"ryu://vault/cards",
			"//shop.exampleaudio.com/p/1",
			"shop.exampleaudio.com/p/1",
			"https://user:secret@shop.exampleaudio.com/p/1",
			"https://user@shop.exampleaudio.com/p/1",
			"https://shop.exampleaudio.com:8443/p/1",
			"https://127.0.0.1/p/1",
			"https://192.168.1.10/p/1",
			"https://2130706433/p/1",
			"https://0x7f.1/p/1",
			"https://[::1]/p/1",
			"https://localhost/p/1",
			"https://intranet/p/1",
			"https://printer.local/p/1",
			"https://wiki.corp/p/1",
			"https://core.internal/p/1",
			"https://shop.localhost./p/1",
			"https://hidden.onion/p/1",
			`https://shop.exampleaudio.com/${"a".repeat(2000)}`,
			"",
		];
		for (const link of refused) {
			expect([link, storeHost(link)]).toEqual([link, null]);
		}
	});
});

describe("shortlistFromInput", () => {
	test("parses a full shortlist and numbers the options from 1", () => {
		const parsed = shortlistFromInput(
			list([ITEM, { ...ITEM, name: "Bose QC Ultra" }], {
				recommended: 2,
				summary: "  Two options that ship to Singapore.  ",
			})
		);
		expect(parsed?.title).toBe("Headphones under SGD 400");
		expect(parsed?.summary).toBe("Two options that ship to Singapore.");
		expect(parsed?.recommended).toBe(2);
		expect(parsed?.items.map((item) => item.position)).toEqual([1, 2]);
		expect(parsed?.items[0]).toEqual({
			availability: "in_stock",
			currency: "SGD",
			host: "shop.exampleaudio.com",
			name: "Sony WH-1000XM6",
			note: "Best noise cancelling of the three.",
			position: 1,
			price: "349.90",
			rating: 4.6,
			reviewCount: 1280,
			store: "Example Audio",
			url: "https://shop.exampleaudio.com/products/wh-1000xm6?variant=black",
		});
	});

	test("optional fields may be absent, blank or null", () => {
		const parsed = shortlistFromInput(
			list([
				{
					availability: "",
					name: "Bose QC Ultra",
					note: "  ",
					price: null,
					rating: null,
					store: "Example Audio",
					url: "https://www.exampleaudio.com/p/1",
				},
			])
		);
		expect(parsed?.items[0]).toMatchObject({
			availability: "unknown",
			currency: null,
			note: null,
			price: null,
			rating: null,
			reviewCount: null,
		});
		expect(parsed?.recommended).toBeNull();
		expect(parsed?.summary).toBeNull();
	});

	test("one bad link drops the whole card", () => {
		const bad = { ...ITEM, url: "http://shop.exampleaudio.com/p/1" };
		expect(shortlistFromInput(list([ITEM, bad]))).toBeNull();
		const local = { ...ITEM, url: "https://192.168.1.10/pay" };
		expect(shortlistFromInput(list([local]))).toBeNull();
		// Core refuses hidden characters in the link too.
		const zeroWidth = String.fromCodePoint(0x20_0b);
		const hidden = `https://shop.example${zeroWidth}audio.com/`;
		expect(shortlistFromInput(list([{ ...ITEM, url: hidden }]))).toBeNull();
	});

	test("a price needs its currency and both are plain", () => {
		const { currency: _currency, ...noCurrency } = ITEM;
		expect(shortlistFromInput(list([noCurrency]))).toBeNull();
		const { price: _price, ...noPrice } = ITEM;
		expect(shortlistFromInput(list([noPrice]))).toBeNull();
		for (const price of ["$349.90", "349,90", "1e3", "-5", "349.", ".90"]) {
			expect(shortlistFromInput(list([{ ...ITEM, price }]))).toBeNull();
		}
		expect(shortlistFromInput(list([{ ...ITEM, price: 349.9 }]))).toBeNull();
		for (const currency of ["sgd", "SG", "S$", "SGDX"]) {
			expect(shortlistFromInput(list([{ ...ITEM, currency }]))).toBeNull();
		}
	});

	test("counts, ratings and availability are bounded", () => {
		expect(shortlistFromInput(list([{ ...ITEM, rating: 5.1 }]))).toBeNull();
		expect(shortlistFromInput(list([{ ...ITEM, rating: "4.5" }]))).toBeNull();
		expect(
			shortlistFromInput(list([{ ...ITEM, review_count: 1.5 }]))
		).toBeNull();
		expect(
			shortlistFromInput(list([{ ...ITEM, review_count: 100_000_001 }]))
		).toBeNull();
		expect(
			shortlistFromInput(list([{ ...ITEM, availability: "preorder" }]))
		).toBeNull();
		// Core trims before it compares, so padding is no reason to refuse.
		const padded = shortlistFromInput(
			list([{ ...ITEM, availability: " out_of_stock " }])
		);
		expect(padded?.items[0]?.availability).toBe("out_of_stock");
	});

	test("the list holds one to six options", () => {
		expect(shortlistFromInput(list([]))).toBeNull();
		const six = Array.from({ length: SHORTLIST_ITEMS_MAX }, () => ITEM);
		expect(shortlistFromInput(list(six))?.items).toHaveLength(6);
		expect(shortlistFromInput(list([...six, ITEM]))).toBeNull();
		expect(shortlistFromInput({ title: "Headphones" })).toBeNull();
		expect(shortlistFromInput(undefined)).toBeNull();
	});

	test("recommended must point at an option", () => {
		expect(shortlistFromInput(list([ITEM], { recommended: 0 }))).toBeNull();
		expect(shortlistFromInput(list([ITEM], { recommended: 2 }))).toBeNull();
		expect(shortlistFromInput(list([ITEM], { recommended: 1.5 }))).toBeNull();
		expect(
			shortlistFromInput(list([ITEM], { recommended: 1 }))?.recommended
		).toBe(1);
	});

	test("text is bounded by characters and carries no hidden ones", () => {
		const long = (count: number) => "x".repeat(count);
		expect(
			shortlistFromInput(list([{ ...ITEM, name: long(SHORTLIST_NAME_MAX) }]))
		).not.toBeNull();
		expect(
			shortlistFromInput(
				list([{ ...ITEM, name: long(SHORTLIST_NAME_MAX + 1) }])
			)
		).toBeNull();
		expect(
			shortlistFromInput(
				list([{ ...ITEM, store: "店".repeat(SHORTLIST_STORE_MAX) }])
			)
		).not.toBeNull();
		expect(
			shortlistFromInput({
				items: [ITEM],
				title: long(SHORTLIST_TITLE_MAX + 1),
			})
		).toBeNull();
		const override = String.fromCodePoint(0x20_2e);
		const zeroWidth = String.fromCodePoint(0x20_0b);
		for (const store of [
			"Example\nAudio",
			`Example${override}oiduA`,
			`Exam${zeroWidth}ple`,
		]) {
			expect(hasHiddenCharacter(store)).toBe(true);
			expect(shortlistFromInput(list([{ ...ITEM, store }]))).toBeNull();
		}
		expect(hasHiddenCharacter("Example Audio 店")).toBe(false);
	});
});

describe("formatShortlistPrice", () => {
	test("always names the currency by its code", () => {
		const sgd = formatShortlistPrice("349.90", "SGD", "en");
		expect(sgd).toContain("SGD");
		expect(sgd).toContain("349.90");
		const usd = formatShortlistPrice("349.90", "USD", "en");
		expect(usd).toContain("USD");
		expect(usd).not.toContain("$");
	});

	test("follows the reader's number format", () => {
		expect(formatShortlistPrice("1349.90", "EUR", "de")).toContain("1.349,90");
	});
});

describe("shortlistFollowUp", () => {
	test("carries fixed wording and positions, nothing from the page", () => {
		expect(shortlistFollowUp({ kind: "chosen", positions: [2] })).toBe(
			"I pick these positions from the shortlist: 2. I will open the store and pay there myself. Do not buy anything for me."
		);
		expect(shortlistFollowUp({ kind: "chosen", positions: [1, 3] })).toBe(
			"I pick these positions from the shortlist: 1 and 3. I will open the store and pay there myself. Do not buy anything for me."
		);
		expect(shortlistFollowUp({ kind: "none" })).toBe(
			"None of these options fit. Do not buy anything."
		);
	});
});

describe("remembered choice", () => {
	const store = new Map<string, string>();
	const original = Reflect.get(globalThis, "localStorage");
	const install = (storage: unknown) =>
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			value: storage,
		});

	afterEach(() => {
		store.clear();
		install(original);
	});

	const memoryStorage = {
		getItem: (key: string) => store.get(key) ?? null,
		setItem: (key: string, value: string) => {
			store.set(key, value);
		},
	};

	test("survives a reload, keyed by the tool call", () => {
		install(memoryStorage);
		expect(readShortlistDecision("call-1")).toBeNull();
		writeShortlistDecision("call-1", { kind: "chosen", positions: [1, 2] });
		writeShortlistDecision("call-2", { kind: "none" });
		expect(readShortlistDecision("call-1")).toEqual({
			kind: "chosen",
			positions: [1, 2],
		});
		expect(readShortlistDecision("call-2")).toEqual({ kind: "none" });
		expect(readShortlistDecision("call-3")).toBeNull();
		// Only positions are kept, never a product, a store or a link.
		expect([...store.values()].join("")).not.toContain("http");
	});

	test("ignores a missing id, corrupt records and failing storage", () => {
		install(memoryStorage);
		writeShortlistDecision(undefined, { kind: "none" });
		expect(store.size).toBe(0);
		store.set("ryu.shopping-shortlist:bad", "{not json");
		store.set(
			"ryu.shopping-shortlist:odd",
			JSON.stringify({ kind: "chosen", positions: [9] })
		);
		store.set("ryu.shopping-shortlist:paid", JSON.stringify({ kind: "paid" }));
		expect(readShortlistDecision("bad")).toBeNull();
		expect(readShortlistDecision("odd")).toBeNull();
		expect(readShortlistDecision("paid")).toBeNull();
		install({
			getItem: () => {
				throw new Error("blocked");
			},
			setItem: () => {
				throw new Error("quota");
			},
		});
		expect(readShortlistDecision("call-1")).toBeNull();
		expect(() =>
			writeShortlistDecision("call-1", { kind: "none" })
		).not.toThrow();
	});
});
