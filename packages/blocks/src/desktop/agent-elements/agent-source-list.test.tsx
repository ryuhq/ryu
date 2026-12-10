// The source list under an agent's reply: a row opens its source with Ryu's
// source tag in Ryu's own apps and as the agent wrote it where the chat
// switched tagging off; the favicon request never carries the tag.

import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AgentSourceList } from "./agent-source-list.tsx";
import type { Citation } from "./inline-citation.tsx";
import { OutboundLinkTagging } from "./outbound-link-tagging.ts";

const TAG = "utm_source=ryuhq.com";
const citations: Citation[] = [
	{ number: 1, title: "The post", url: "https://www.example.com/post?id=7" },
	{ number: 2, title: "Ryu docs", url: "https://docs.ryuhq.com/docs" },
	{
		number: 3,
		title: "Signed file",
		url: "https://files.example.org/f.pdf?X-Amz-Signature=ab",
	},
];

/** Every value of one attribute of one tag, entities decoded for `&`. */
function attributesOf(markup: string, tag: string, name: string): string[] {
	const pattern = new RegExp(`<${tag}\\b[^>]*\\s${name}="([^"]*)"`, "g");
	return [...markup.matchAll(pattern)].map((match) =>
		(match[1] ?? "").replaceAll("&amp;", "&")
	);
}
/** The addresses the rows open (React also preloads the favicons by link). */
const rowHrefs = (markup: string) => attributesOf(markup, "a", "href");

describe("the source list under an agent's reply", () => {
	test("a row opens its source with the tag; own and signed ones stay", () => {
		const markup = renderToStaticMarkup(
			<AgentSourceList citations={citations} />
		);
		expect(rowHrefs(markup)).toEqual([
			`https://www.example.com/post?id=7&${TAG}`,
			"https://docs.ryuhq.com/docs",
			"https://files.example.org/f.pdf?X-Amz-Signature=ab",
		]);
		// Title and host name are the citation's own; no tag is shown as text.
		expect(markup).toContain("The post");
		expect(markup).toContain(">example.com<");
	});

	test("the favicon of a source is asked without the tag", () => {
		const markup = renderToStaticMarkup(
			<AgentSourceList citations={citations} />
		);
		const images = attributesOf(markup, "img", "src");
		expect(images).toContain("https://www.example.com/favicon.ico");
		for (const src of images) {
			expect(src).not.toContain("utm_source");
		}
	});

	test("a chat that switched tagging off opens every source as written", () => {
		const markup = renderToStaticMarkup(
			<OutboundLinkTagging.Provider value={false}>
				<AgentSourceList citations={citations} />
			</OutboundLinkTagging.Provider>
		);
		expect(rowHrefs(markup)).toEqual(citations.map((citation) => citation.url));
		expect(markup).not.toContain("utm_source");
	});
});
