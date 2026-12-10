import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { DelegateFanoutTool } from "./delegate-fanout-tool.tsx";

const context = {
	current: { id: "builder", name: "Build Agent" },
	resolve: (id: string) =>
		({
			reviewer: { id: "reviewer", name: "Review Agent" },
		})[id],
};

const input = {
	tasks: [
		{ agent_id: "reviewer", task: "Review the retry patch" },
		{ system_prompt: "You are a release writer.", task: "Draft the notes" },
	],
};

function render(part: Record<string, unknown>, chatStatus = "ready"): string {
	return renderToStaticMarkup(
		<DelegateFanoutTool
			chatStatus={chatStatus}
			context={context}
			part={{ type: "tool-mcp-delegate.delegate.fanout", ...part }}
		/>
	);
}

function count(markup: string, needle: string): number {
	return markup.split(needle).length - 1;
}

describe("the delegate.fanout list", () => {
	test("while it runs, every task is a row that says 'Running'", () => {
		const markup = render({ input, state: "input-available" }, "streaming");
		expect(markup).toContain('data-state="running"');
		expect(markup).toContain("Delegating 2 tasks");
		expect(count(markup, 'data-testid="delegate-fanout-row"')).toBe(2);
		expect(count(markup, ">Running<")).toBe(2);
		// A named agent shows by name; an inline one is a numbered sub-agent.
		expect(markup).toContain("Review Agent");
		expect(markup).toContain("Sub-agent 2");
		expect(markup).toContain("Review the retry patch");
		expect(markup).toContain("Draft the notes");
	});

	test("when it ends, each row shows its result or its error", () => {
		const markup = render({
			input,
			output: {
				count: 2,
				ok: true,
				results: [
					{ error: null, index: 0, output: "The patch is safe to merge." },
					{ error: "model timed out", index: 1, output: null },
				],
			},
			state: "output-available",
		});
		expect(markup).toContain('data-state="done" data-testid="delegate-fanout"');
		expect(markup).toContain("Delegated 2 tasks");
		expect(markup).toContain("· 1 failed");
		expect(count(markup, ">Done<")).toBe(1);
		expect(count(markup, ">Failed<")).toBe(1);
		expect(markup).toContain("The patch is safe to merge.");
		expect(markup).toContain('data-testid="delegate-fanout-error"');
		expect(markup).toContain("model timed out");
	});

	test("a call that failed says so once and marks every row failed", () => {
		const markup = render({
			errorText: "delegation fan-out failed: no agent runner",
			input,
			state: "output-error",
		});
		expect(markup).toContain(
			"Couldn't delegate 2 tasks".replace("'", "&#x27;")
		);
		expect(count(markup, "delegation fan-out failed: no agent runner")).toBe(1);
		expect(count(markup, ">Failed<")).toBe(2);
	});

	test("a call cut off by the end of the turn reads 'Stopped'", () => {
		const markup = render({ input, state: "input-available" }, "ready");
		expect(markup).toContain("Delegation of 2 tasks stopped");
		expect(count(markup, ">Stopped<")).toBe(2);
	});

	test("before the tasks have streamed in there is only the line", () => {
		const markup = render({ state: "input-streaming" }, "streaming");
		expect(markup).toContain("Delegating tasks…");
		expect(markup).not.toContain('data-testid="delegate-fanout-row"');
	});

	test("one task reads in the singular", () => {
		const markup = render({
			input: { tasks: [{ task: "List the open bugs" }] },
			output: { ok: true, results: [{ index: 0, output: "Four are open." }] },
			state: "output-available",
		});
		expect(markup).toContain("Delegated 1 task<");
		expect(markup).toContain("Sub-agent 1");
	});
});
