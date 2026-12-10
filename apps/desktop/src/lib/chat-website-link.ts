// Opening a web link of a chat message.
//
// The chat's link component hands over the address to open. For an external
// link of an agent's message it carries Ryu's source tag (`withRyuUtmSource`),
// and it is the address the link itself shows. An installed app's panel that
// takes the link (the in-app browser) loads the page for the person, which is
// a visit to that site as much as a tab of the system browser is. So both ways
// get the same address: what the link shows is what opens.

export interface ChatWebsiteLinkWays<Opened> {
	/** Offer the address to an installed app's panel; null when none takes it. */
	openInApp: (address: string) => Promise<Opened | null>;
	/** Open the address in the person's browser. */
	openInBrowser: (address: string) => Promise<unknown>;
}

/**
 * Open a chat link: in an app's panel when one takes it, else in the browser.
 * Answers with what the panel returned, or null when the browser was used. It
 * never throws: a failing panel falls back to the browser, as before.
 */
export async function openChatWebsiteLink<Opened>(
	ways: ChatWebsiteLinkWays<Opened>,
	href: string
): Promise<Opened | null> {
	const opened = await ways.openInApp(href).catch(() => null);
	if (opened) {
		return opened;
	}
	await ways.openInBrowser(href).catch(() => undefined);
	return null;
}
