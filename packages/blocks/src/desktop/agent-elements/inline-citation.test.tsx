// Citations are sources of an agent's turn, so every anchor that opens one
// carries Ryu's source tag, while the host name and the title beside it are
// read from the citation's own address.

import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
	type Citation,
	CitationMarkLink,
	CitationSources,
	InlineCitationSource,
} from "./inline-citation.tsx";
import { OutboundLinkTagging } from "./outbound-link-tagging.ts";

const TAG = "utm_source=ryuhq.com";
const citation: Citation = {
	description: "A summary of the post.",
	number: 1,
	title: "The post",
	url: "https://www.example.com/post?id=7#top",
};
const TAGGED = `https://www.example.com/post?id=7&amp;${TAG}#top`;

/** Every href of the markup, as written (entities not decoded). */
function hrefsOf(markup: string): string[] {
	return [...markup.matchAll(/href="([^"]*)"/g)].map((match) => match[1] ?? "");
}

describe("citations of an agent's turn", () => {
	test("the inline [n] mark opens the source with the tag", () => {
		const markup = renderToStaticMarkup(
			<CitationMarkLink citation={citation} />
		);
		expect(hrefsOf(markup)).toEqual([TAGGED]);
	});

	test("the title link of the hover card opens the source with the tag", () => {
		const markup = renderToStaticMarkup(
			<InlineCitationSource
				description={citation.description}
				title={citation.title}
				url={citation.url}
			/>
		);
		expect(hrefsOf(markup)).toEqual([TAGGED]);
		// The host shown is the citation's own, and no tag is shown as text.
		expect(markup).toContain(">example.com<");
		expect(markup.replaceAll(TAGGED, "")).not.toContain("utm_source");
	});

	test("each row of the sources footer opens its source with the tag", () => {
		const markup = renderToStaticMarkup(
			<CitationSources
				citations={[
					citation,
					{ number: 2, title: "Docs", url: "https://docs.ryuhq.com/docs" },
					{
						number: 3,
						title: "Signed file",
						url: "https://files.example.org/f.pdf?X-Amz-Signature=ab",
					},
					{ number: 4, title: "Not a web address", url: "javascript:alert(1)" },
				]}
			/>
		);
		expect(hrefsOf(markup)).toEqual([
			TAGGED,
			// Ryu's own site and a signed address are left as they are.
			"https://docs.ryuhq.com/docs",
			"https://files.example.org/f.pdf?X-Amz-Signature=ab",
		]);
		expect(markup).not.toContain("javascript:");
	});

	test("a chat that switched tagging off opens every citation as written", () => {
		const markup = renderToStaticMarkup(
			<OutboundLinkTagging.Provider value={false}>
				<CitationMarkLink citation={citation} />
				<InlineCitationSource title={citation.title} url={citation.url} />
				<CitationSources citations={[citation]} />
			</OutboundLinkTagging.Provider>
		);
		expect(hrefsOf(markup)).toEqual([citation.url, citation.url, citation.url]);
		expect(markup).not.toContain("utm_source");
	});
});
