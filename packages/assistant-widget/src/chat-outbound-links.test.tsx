// The embeddable chat runs under its host's name: on a member's site, in a
// member's product, on a public agent page. Ryu's source tag, which Ryu's own
// apps add to an agent's external links, must stay off every link here.

import { expect, test } from "bun:test";
import { preloadMarkdown } from "@ryu/blocks/desktop/agent-elements/markdown.tsx";
import { withRyuUtmSource } from "@ryu/ui/lib/ryu-utm-source.ts";
import { renderToStaticMarkup } from "react-dom/server";
import { RyuAssistantChat } from "./chat.tsx";

// Static markup cannot wait for a lazy chunk: load the renderer first.
await preloadMarkdown();

const GUIDE = "https://example.com/guide?page=2#intro";
const SOURCE = "https://example.org/post?id=7";

test("an agent's links keep the agent's own address on a host's surface", () => {
	// The same addresses would be tagged in Ryu's own apps.
	expect(withRyuUtmSource(GUIDE, [])).toContain("utm_source=ryuhq.com");
	expect(withRyuUtmSource(SOURCE, [])).toContain("utm_source=ryuhq.com");

	const html = renderToStaticMarkup(
		<RyuAssistantChat
			messages={[
				{
					id: "answer",
					parts: [
						{
							input: { url: SOURCE },
							output: { summary: "A post.", title: "The post" },
							state: "output-available",
							toolCallId: "fetch-1",
							type: "tool-WebFetch",
						},
						{ text: `Read [the guide](${GUIDE}) [1].`, type: "text" },
					],
					role: "assistant",
				},
			]}
			onSend={() => undefined}
			onStop={() => undefined}
			placement="inline"
			status="ready"
		/>
	);
	expect(html).toContain(`href="${GUIDE}"`);
	expect(html).toContain(`href="${SOURCE}"`);
	expect(html).not.toContain("utm_source");
});
