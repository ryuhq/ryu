import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
	AgentMessageRow,
	AgentMessageRows,
	AgentMessageRowsToggle,
} from "./agent-message-rows.tsx";
import type {
	AgentExchangeRow,
	AgentExchangeState,
} from "./agent-message-thread.ts";

const context = {
	current: { id: "builder", name: "Build Agent" },
	resolve: (id: string) =>
		({
			reviewer: { id: "reviewer", name: "Review Agent" },
		})[id],
};
const sender = { id: "builder", name: "Build Agent" };

function row(
	state: AgentExchangeState,
	overrides: Partial<AgentExchangeRow["entry"]["payload"]> = {},
	replies: AgentExchangeRow["view"]["replies"] = []
): AgentExchangeRow {
	return {
		entry: {
			delivery:
				state === "sending" || state === "failed" ? state : ("sent" as const),
			key: `call-${state}`,
			payload: {
				from: "builder",
				id: "m4",
				kind: "send",
				text: "Can you review the retry patch?",
				to: "reviewer",
				...overrides,
			},
		},
		peer: "reviewer",
		self: "builder",
		view: { replies, state },
	};
}

function markup(value: AgentExchangeRow): string {
	return renderToStaticMarkup(
		<AgentMessageRow context={context} row={value} sender={sender} />
	);
}

describe("one agent message row", () => {
	test("names the sender and the recipient and shows the request", () => {
		const html = markup(row("delivered"));
		expect(html).toContain('data-state="delivered"');
		expect(html).toContain("Message from Build Agent to Review Agent");
		expect(html).toContain("Build Agent");
		expect(html).toContain("Review Agent");
		expect(html).toContain("Can you review the retry patch?");
		expect(html).toContain("Delivered");
	});

	test.each([
		["sending", "Sending…", null],
		[
			"queued",
			"Queued",
			"Review Agent reads it at the start of its next turn.",
		],
		[
			"no-reply",
			"No reply yet",
			"Review Agent has read it and has not replied.",
		],
		["waiting", "Waiting for a reply", "Review Agent has not replied yet."],
		["failed", "Not delivered", "This message did not reach Review Agent."],
	] as const)("state %s reads '%s'", (state, label, detail) => {
		const html = markup(row(state));
		expect(html).toContain(`data-state="${state}"`);
		expect(html).toContain(label);
		if (detail) {
			expect(html).toContain(detail);
		} else {
			expect(html).not.toContain('data-testid="agent-message-detail"');
		}
		expect(html).not.toContain('data-testid="agent-message-reply-row"');
	});

	test("a refused relay says why it was not sent", () => {
		const html = markup(row("failed", { refused: "hop_limit" }));
		expect(html).toContain("one more relay between agents than the limit");
	});

	test("a reply shows under the request with the name of who replied", () => {
		const html = markup(
			row("replied", {}, [
				{
					from: "reviewer",
					seq: 6,
					text: "Reviewed. One nit on the retry count.",
					to: "builder",
				},
			])
		);
		expect(html).toContain("Replied");
		expect(html).toContain('data-testid="agent-message-reply-row"');
		expect(html).toContain("Review Agent replied");
		expect(html).toContain("Reviewed. One nit on the retry count.");
		expect(html).not.toContain('data-testid="agent-message-detail"');
	});

	test("a long request folds behind 'Show all'", () => {
		const long = "Please check every retry path. ".repeat(20);
		const html = markup(row("delivered", { text: long }));
		expect(html).toContain("line-clamp-3");
		expect(html).toContain("Show all");
		expect(html).toContain('aria-expanded="false"');
		expect(markup(row("delivered"))).not.toContain("Show all");
	});
});

describe("the rows of a run", () => {
	test("list every message and offer a refresh only when asked to", () => {
		const rows = [row("replied"), row("waiting")];
		const without = renderToStaticMarkup(
			<AgentMessageRows context={context} rows={rows} />
		);
		expect(without.match(/data-testid="agent-message-row"/g)?.length).toBe(2);
		expect(without).toContain('aria-label="Messages to other agents"');
		expect(without).not.toContain("Check for replies");

		const withRefresh = renderToStaticMarkup(
			<AgentMessageRows
				context={context}
				id="rows-1"
				onRefresh={() => undefined}
				rows={rows}
			/>
		);
		expect(withRefresh).toContain("Check for replies");
		expect(withRefresh).toContain('id="rows-1"');
	});

	test("the refresh button is disabled while a read is running", () => {
		const html = renderToStaticMarkup(
			<AgentMessageRows
				context={context}
				loading
				onRefresh={() => undefined}
				rows={[row("waiting")]}
			/>
		);
		expect(html).toContain("disabled");
	});

	test("the toggle says what a press does and which list it opens", () => {
		const closed = renderToStaticMarkup(
			<AgentMessageRowsToggle
				controls="rows-1"
				expanded={false}
				onToggle={() => undefined}
			/>
		);
		expect(closed).toContain("Show messages");
		expect(closed).toContain('aria-expanded="false"');
		expect(closed).toContain('aria-controls="rows-1"');
		const open = renderToStaticMarkup(
			<AgentMessageRowsToggle
				controls="rows-1"
				expanded
				onToggle={() => undefined}
			/>
		);
		expect(open).toContain("Hide messages");
		expect(open).toContain('aria-expanded="true"');
	});
});
