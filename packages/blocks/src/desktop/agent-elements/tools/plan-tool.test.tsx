// A plan is an agent's own text, so the outside web links of its summary open
// with Ryu's source tag.

import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { preloadMarkdown } from "../markdown.tsx";
import { PlanTool } from "./plan-tool.tsx";

// Static markup cannot wait for a lazy chunk: load the renderer first.
await preloadMarkdown();

test("a link in a plan summary opens with the tag and reads as written", () => {
	const markup = renderToStaticMarkup(
		<PlanTool
			part={{
				input: {
					plan: {
						summary:
							"Follow [the migration guide](https://example.com/migrate?v=2) and keep [the docs](https://docs.ryuhq.com/docs) open.",
						title: "Migrate the database",
					},
				},
				state: "output-available",
				type: "tool-PlanWrite",
			}}
		/>
	);
	expect(markup).toContain(
		'href="https://example.com/migrate?v=2&amp;utm_source=ryuhq.com"'
	);
	expect(markup).toContain('href="https://docs.ryuhq.com/docs"');
	expect(markup).toContain(">the migration guide<");
});
