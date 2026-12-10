"use client";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { LinkPreview, type LinkPreviewResolvers } from "./link-preview.tsx";
import type { OpenLinkHandler } from "./markdown-content.ts";
import { useAgentLinkHref } from "./outbound-link-tagging.ts";

/** A link that leaves the app: a web address or a mail address. */
const EXTERNAL = /^(?:https?:|mailto:)/i;

/**
 * The web, mail or in-app link of a Markdown block, once its destination is
 * known to be safe.
 *
 * `tagOutbound` is set for an agent's own text. Its external web links then
 * open with Ryu's source tag, unless the chat around it switched tagging off
 * (`OutboundLinkTagging`): the `href` and the address handed to `onOpenLink`
 * are the tagged one, so what a person sees on the link and what opens are
 * the same address. The hover preview is a request the app makes itself, so
 * it asks for the agent's own address and shows that one.
 */
export function MarkdownExternalLink({
	anchorProps,
	children,
	destination,
	onOpenLink,
	previewResolvers,
	tagOutbound = false,
}: {
	anchorProps: AnchorHTMLAttributes<HTMLAnchorElement>;
	children?: ReactNode;
	destination: string;
	onOpenLink?: OpenLinkHandler;
	previewResolvers?: LinkPreviewResolvers;
	tagOutbound?: boolean;
}) {
	const isExternal = EXTERNAL.test(destination);
	const agentHref = useAgentLinkHref();
	const outbound = tagOutbound ? agentHref(destination) : destination;
	const link = (
		<a
			{...anchorProps}
			className="text-primary underline-offset-2 hover:underline"
			href={outbound}
			onClick={
				isExternal && onOpenLink
					? (event) => {
							event.preventDefault();
							onOpenLink(outbound, destination);
						}
					: undefined
			}
			rel={isExternal ? "noopener noreferrer" : undefined}
			target={isExternal ? "_blank" : undefined}
		>
			{children}
		</a>
	);
	return destination.startsWith("http") ? (
		<LinkPreview
			resolvers={previewResolvers}
			target={{ kind: "website", value: destination }}
		>
			{link}
		</LinkPreview>
	) : (
		link
	);
}
