"use client";
import {
	type CitationItem,
	CitationList,
} from "@ryu/ui/components/agents/citations";
import type { Citation } from "./inline-citation.tsx";
import { hostnameOfCitation } from "./message-list-helpers.ts";
import { useAgentLinkHref } from "./outbound-link-tagging.ts";

/**
 * The list of cited sources under an agent's reply (the turn's web tools:
 * WebFetch, WebSearch). A row opens its source at the address for agent links
 * of this chat (`useAgentLinkHref`, so Ryu's source tag in Ryu's own apps). The
 * row's id, its host name and its title are the citation's own, and its
 * favicon is asked from the root of the host, so the tag never reaches a
 * request the app makes itself.
 */
export function AgentSourceList({ citations }: { citations: Citation[] }) {
	const agentHref = useAgentLinkHref();
	const items: CitationItem[] = citations.map((citation) => ({
		id: citation.url,
		title: citation.title,
		domain: hostnameOfCitation(citation.url),
		url: agentHref(citation.url),
	}));
	return (
		<CitationList citations={items} className="mt-2" surface="transcript" />
	);
}
