"use client";
import { withRyuUtmSource } from "@ryu/ui/lib/ryu-utm-source.ts";
import { createContext, useContext } from "react";

/**
 * Whether the chat around a component opens an agent's external links with
 * Ryu's source tag (`withRyuUtmSource`).
 *
 * On by default: in Ryu's own apps the visited site may learn that the visit
 * came from Ryu. A surface that a member publishes or embeds under the
 * member's own name (the assistant widget, a public agent page) switches it
 * off. Its visitors are not Ryu's, a paid plan removes Ryu's name from it
 * (`canRemovePoweredByRyu`), and a link to the member's own site must not
 * arrive there with a foreign source.
 */
export const OutboundLinkTagging = createContext(true);

const tagged = (url: string): string => withRyuUtmSource(url);
const asWritten = (url: string): string => url;

/**
 * The address an agent's link opens in the chat around the caller: tagged in
 * Ryu's own apps, as the agent wrote it where the chat switched tagging off.
 * Only for what opens in the person's browser; a request the app makes itself
 * (a preview, a favicon, an image) keeps the agent's own address.
 */
export function useAgentLinkHref(): (url: string) => string {
	return useContext(OutboundLinkTagging) ? tagged : asWritten;
}
