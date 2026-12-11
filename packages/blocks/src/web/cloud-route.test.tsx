import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
	CLOUD_PAGE_PATH,
	CLOUD_PRODUCT_PATH,
	cloudRouteHref,
} from "./cloud-route.ts";
import { productMenuGroupsFor } from "./data/product-realms.ts";
import { PLAN_LINKS } from "./data/resources.tsx";
import Footer from "./footer.tsx";
import { footerColumnsFor } from "./footer-links.ts";
import {
	isWithinPrefixes,
	PRODUCT_ACTIVE_PREFIXES,
	RESOURCE_ACTIVE_PREFIXES,
} from "./header-active-routes.ts";
import { productSheet, resourceSheet } from "./mobile-nav-sheet-data.ts";
import { homeProductCards } from "./product-realm-selector.tsx";

// One Ryu Cloud link per surface: the older product page while /cloud is
// off, /cloud once `cloud.nodes` is on, never both and never a second entry.

interface Link {
	readonly href: string;
	readonly label: string;
}

const cloudHrefs = (links: readonly Link[]) =>
	links
		.map((link) => link.href)
		.filter((href) => href === CLOUD_PAGE_PATH || href === CLOUD_PRODUCT_PATH);

const menuLinks = (live: boolean): Link[] =>
	productMenuGroupsFor([], live).flatMap((group) => [...group.items]);
const sheetLinks = (live: boolean): Link[] =>
	productSheet([], live).flatMap((group) => group.links);
const footerLinks = (live: boolean): Link[] =>
	footerColumnsFor([], [], live).flatMap((column) => column.links);
const cardLinks = (live: boolean): Link[] => homeProductCards([], live);

const SURFACES = {
	"Products menu": menuLinks,
	"Products sheet": sheetLinks,
	footer: footerLinks,
	"home product cards": cardLinks,
} as const;

test("only the product page's own href moves, and only once /cloud is live", () => {
	expect(cloudRouteHref(CLOUD_PRODUCT_PATH, false)).toBe(CLOUD_PRODUCT_PATH);
	expect(cloudRouteHref(CLOUD_PRODUCT_PATH, true)).toBe(CLOUD_PAGE_PATH);
	for (const href of ["/products/core", "/products/cloud/x", "/pricing"]) {
		expect(cloudRouteHref(href, true)).toBe(href);
	}
});

for (const [surface, links] of Object.entries(SURFACES)) {
	test(`${surface}: one Ryu Cloud link, the product page while off, /cloud once live`, () => {
		expect(cloudHrefs(links(false))).toEqual([CLOUD_PRODUCT_PATH]);
		expect(cloudHrefs(links(true))).toEqual([CLOUD_PAGE_PATH]);
		// Nothing else moves: same links, same labels, same order.
		const off = links(false);
		const on = links(true);
		expect(on.map((link) => link.label)).toEqual(off.map((link) => link.label));
		expect(
			on.map((link) =>
				link.href === CLOUD_PAGE_PATH ? CLOUD_PRODUCT_PATH : link.href
			)
		).toEqual(off.map((link) => link.href));
	});
}

test("the Resources menu and sheet carry no Cloud link in either state", () => {
	expect(PLAN_LINKS.map((link) => link.href)).not.toContain(CLOUD_PAGE_PATH);
	const sheet = resourceSheet([]).flatMap((group) => group.links);
	expect(cloudHrefs(sheet)).toEqual([]);
});

test("the rendered footer links Ryu Cloud once, at the page the flag allows", () => {
	const off = renderToStaticMarkup(<Footer />);
	expect(off).toContain(`href="${CLOUD_PRODUCT_PATH}"`);
	expect(off).not.toContain(`href="${CLOUD_PAGE_PATH}"`);
	const on = renderToStaticMarkup(<Footer cloudPageLive />);
	expect(on.match(new RegExp(`href="${CLOUD_PAGE_PATH}"`, "g"))).toHaveLength(
		1
	);
	expect(on).not.toContain(`href="${CLOUD_PRODUCT_PATH}"`);
});

test("/cloud highlights the Products trigger, where its link lives", () => {
	expect(isWithinPrefixes(CLOUD_PAGE_PATH, PRODUCT_ACTIVE_PREFIXES)).toBe(true);
	expect(isWithinPrefixes(CLOUD_PAGE_PATH, RESOURCE_ACTIVE_PREFIXES)).toBe(
		false
	);
});
