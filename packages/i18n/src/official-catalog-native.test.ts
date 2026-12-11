import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { OFFICIAL_CATALOG_LOCALES } from "./catalog-locale.ts";
import type { LiteralCatalog } from "./literal-catalog.ts";
import { officialNativeLiteralCatalog } from "./official-catalog-native.ts";

async function catalogFile(locale: string): Promise<LiteralCatalog> {
	const loaded = await import(`../locales/native/${locale}.json`, {
		with: { type: "json" },
	});
	return loaded.default;
}

describe("the official native subset", () => {
	test("answers every official locale with its own catalog file, at once", async () => {
		for (const locale of OFFICIAL_CATALOG_LOCALES) {
			const catalog = officialNativeLiteralCatalog(locale);
			// The registered loader contract: the first lookup is already
			// translated, so the answer is the catalog and not a promise of it.
			expect(catalog).not.toBeInstanceOf(Promise);
			expect(catalog).not.toBeNull();
			expect(catalog).toEqual(await catalogFile(locale));
			expect(Object.keys(catalog ?? {}).length).toBeGreaterThan(0);
		}
	});

	test("ships no catalog for English or for a language without one", () => {
		expect(officialNativeLiteralCatalog("en")).toBeNull();
		expect(officialNativeLiteralCatalog("en-GB")).toBeNull();
		expect(officialNativeLiteralCatalog("sv")).toBeNull();
	});

	test("a regional variant reads the catalog of its official locale", () => {
		expect(officialNativeLiteralCatalog("pt-PT")).toBe(
			officialNativeLiteralCatalog("pt-BR")
		);
		expect(officialNativeLiteralCatalog("de-AT")).toBe(
			officialNativeLiteralCatalog("de")
		);
	});

	test("a second lookup returns the same catalog object", () => {
		expect(officialNativeLiteralCatalog("ja")).toBe(
			officialNativeLiteralCatalog("ja")
		);
	});

	test("no catalog is imported statically, so a launch reads only the one in use", () => {
		const source = readFileSync(
			join(import.meta.dir, "official-catalog-native.ts"),
			"utf8"
		);
		expect(source).not.toMatch(/^import[^;]*locales\/native\//mu);
		for (const locale of OFFICIAL_CATALOG_LOCALES) {
			expect(source).toContain(
				`() => require("../locales/native/${locale}.json")`
			);
		}
	});
});
