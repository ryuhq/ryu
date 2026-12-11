import { officialCatalogLocale } from "./catalog-locale.ts";
import {
	type LiteralCatalog,
	registerLiteralCatalogLoader,
} from "./literal-catalog.ts";

/**
 * The `native` subset of the official literal catalogs, bundled for React
 * Native (the app bundles only the strings its own screens render). Rebuild
 * with `bun tools/i18n-catalog.mjs build`.
 *
 * Each catalog is read by a `require` inside its own function. Metro runs a
 * module the first time it is required, so a launch reads only the catalog of
 * the language in use and none for English. Twelve static imports read every
 * catalog before the first frame.
 */
const OFFICIAL_NATIVE_CATALOG_READERS: Readonly<
	Record<string, () => LiteralCatalog>
> = {
	ar: () => require("../locales/native/ar.json"),
	de: () => require("../locales/native/de.json"),
	es: () => require("../locales/native/es.json"),
	fr: () => require("../locales/native/fr.json"),
	hi: () => require("../locales/native/hi.json"),
	it: () => require("../locales/native/it.json"),
	ja: () => require("../locales/native/ja.json"),
	ko: () => require("../locales/native/ko.json"),
	pl: () => require("../locales/native/pl.json"),
	"pt-BR": () => require("../locales/native/pt-BR.json"),
	ru: () => require("../locales/native/ru.json"),
	"zh-CN": () => require("../locales/native/zh-CN.json"),
};

/** The bundled `native` catalog for `locale`, or null when none ships. */
export function officialNativeLiteralCatalog(
	locale: string
): LiteralCatalog | null {
	const official = officialCatalogLocale(locale);
	const read = official ? OFFICIAL_NATIVE_CATALOG_READERS[official] : undefined;
	return read ? read() : null;
}

// Importing this module is the opt-in; the catalog answers synchronously.
registerLiteralCatalogLoader(officialNativeLiteralCatalog);
