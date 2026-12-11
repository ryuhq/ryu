/*
 * Ryu Cloud has two pages on the marketing site: the older product page
 * (/products/cloud, managed hosting) and the Cloud page for developers
 * (/cloud), which answers 404 until `cloud.nodes` is on. While it is off the
 * site keeps linking the product page, as before. Once it is on, the product
 * page answers a permanent redirect to /cloud and every link to it (the
 * Products menu and sheet, the footer, the home page's scheduled-runs card)
 * points at /cloud instead, so the site never shows two Cloud links. Hosts
 * read the flag and pass `cloudPageLive`; this module only maps the href.
 */

/** The older Ryu Cloud product page. */
export const CLOUD_PRODUCT_PATH = "/products/cloud";
/** Ryu Cloud's page for developers. */
export const CLOUD_PAGE_PATH = "/cloud";

/** `href`, or /cloud in place of the product page once /cloud is live. */
export function cloudRouteHref(href: string, cloudPageLive: boolean): string {
	return cloudPageLive && href === CLOUD_PRODUCT_PATH ? CLOUD_PAGE_PATH : href;
}
