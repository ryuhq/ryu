import {
	afterAll,
	afterEach,
	describe,
	expect,
	setDefaultTimeout,
	test,
} from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import type { Loose } from "./subagent-group-read.ts";

// The card itself: what each state says, and what a row shows once opened.
// How the transcript picks the calls of one group is covered by
// subagent-group-model.test.ts and message-list-subagents.test.tsx.
if (typeof document === "undefined") {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
Reflect.set(Element.prototype, "getAnimations", () => []);
// On a PC that is busy with other builds one render took 19 s, far past the
// default 5 s.
setDefaultTimeout(60_000);
const { SubagentGroup } = await import("./subagent-group.tsx");
// Load the Markdown renderer before the first opened row, so a reply is drawn
// by the real renderer and nothing finishes loading outside act().
const { preloadMarkdown } = await import("../markdown.tsx");
await preloadMarkdown();
afterAll(async () => {
	await GlobalRegistrator.unregister();
});

const STARTED = 1_763_560_000_000;

function closedAt(durationMs: number) {
	return {
		callProviderMetadata: {
			ryu: {
				completedAt: STARTED + durationMs,
				durationMs,
				startedAt: STARTED,
			},
		},
	};
}

function task(id: string, input: Loose, rest: Loose = {}): Loose {
	return {
		input,
		state: "input-available",
		toolCallId: id,
		type: "tool-Task",
		...rest,
	};
}

function wrapped(status: string, text: string, details?: Loose): Loose {
	return {
		output: {
			output: {
				content: [{ text, type: "text" }],
				...(details && { details }),
			},
			status,
		},
		state: "output-available",
	};
}

function reply(parentId: string, text: string): Loose {
	return {
		output: { output: text, status: "completed" },
		state: "output-available",
		toolCallId: `${parentId}:out`,
		type: "tool-TaskOutput",
	};
}

/** One parallel call with three children: done, failed and still running. */
function parallel(status: "completed" | "in_progress"): Loose[] {
	const details = {
		mode: "parallel",
		results: [
			{
				agent: "researcher",
				exitCode: 0,
				messages: [
					{
						content: [{ text: "Three callers in two files.", type: "text" }],
						role: "assistant",
					},
				],
				ryuSteps: [
					{ id: "agent-0", name: "Agent", status: "completed" },
					{
						input: { path: "src/parser.ts" },
						name: "read",
						status: "completed",
					},
					{ input: { command: "bun test" }, name: "bash", status: "failed" },
				],
				task: "Find every caller of parse.",
			},
			{
				agent: "tester",
				errorMessage: "bun exited with code 1",
				exitCode: 1,
				messages: [],
				task: "Run the parser tests.",
			},
			{ agent: "writer", exitCode: -1, messages: [], task: "Write the notes." },
		],
	};
	return [
		task(
			"p1",
			{
				tasks: [
					{ agent: "researcher", task: "Find every caller of parse." },
					{ agent: "tester", task: "Run the parser tests." },
					{ agent: "writer", task: "Write the notes." },
				],
			},
			wrapped(status, "2 of 3 finished", details)
		),
	];
}

function single(rest: Loose, extra: Loose[] = []): Loose[] {
	return [
		task(
			"t1",
			{
				description: "Audit the parser",
				prompt: "Read src/parser.ts and list every bug.",
				subagent_type: "reviewer",
			},
			rest
		),
		...extra,
	];
}

function markup(parts: Loose[], chatStatus?: string): string {
	return renderToStaticMarkup(
		<SubagentGroup
			calls={parts.filter((part) => part.type === "tool-Task")}
			chatStatus={chatStatus}
			parts={parts}
		/>
	);
}

let mounted: { container: HTMLElement; root: Root } | null = null;
afterEach(() => {
	if (mounted) {
		act(() => mounted?.root.unmount());
		mounted.container.remove();
		mounted = null;
	}
});

function render(parts: Loose[], chatStatus?: string) {
	act(() =>
		mounted?.root.render(
			<SubagentGroup
				calls={parts.filter((part) => part.type === "tool-Task")}
				chatStatus={chatStatus}
				parts={parts}
			/>
		)
	);
}

function mount(parts: Loose[], chatStatus?: string): HTMLElement {
	const container = document.createElement("div");
	document.body.append(container);
	mounted = { container, root: createRoot(container) };
	render(parts, chatStatus);
	return container;
}

function all(container: HTMLElement, testId: string): HTMLElement[] {
	return [
		...container.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`),
	];
}

function texts(container: HTMLElement, testId: string): string[] {
	return all(container, testId).map((node) => node.textContent ?? "");
}

function toggleRow(container: HTMLElement, index: number) {
	const button = all(container, "subagent-group-row")[index]?.querySelector(
		"button"
	);
	if (!button) {
		throw new Error(`row ${index} has no button`);
	}
	act(() => button.click());
}

describe("the group header", () => {
	test("counts the subagents and how many have finished while they run", () => {
		const container = mount(parallel("in_progress"), "streaming");
		const group = all(container, "subagent-group")[0];
		expect(group?.getAttribute("data-state")).toBe("working");
		expect(group?.getAttribute("aria-label")).toBe("Running 3 subagents");
		expect(texts(container, "subagent-group-summary")).toEqual([
			"Running 3 subagents",
		]);
		expect(texts(container, "subagent-group-progress")).toEqual([
			"2 of 3 subagents finished",
		]);
		expect(texts(container, "subagent-group-status")).toEqual([
			"Done",
			"Failed",
			"Working",
		]);
	});

	test("freezes when the turn is over: an unfinished row is stopped", () => {
		const container = mount(parallel("in_progress"));
		expect(
			all(container, "subagent-group")[0]?.getAttribute("data-state")
		).toBe("settled");
		expect(texts(container, "subagent-group-summary")).toEqual([
			"Ran 3 subagents",
		]);
		expect(texts(container, "subagent-group-progress")).toEqual([
			"3 of 3 subagents finished",
		]);
		expect(texts(container, "subagent-group-status")).toEqual([
			"Done",
			"Failed",
			"Stopped",
		]);
	});

	test("names each row by its task and shows the subagent kind", () => {
		const container = mount(parallel("completed"));
		expect(texts(container, "subagent-group-title")).toEqual([
			"Find every caller of parse",
			"Run the parser tests",
			"Write the notes",
		]);
		expect(texts(container, "subagent-group-kind")).toEqual([
			"researcher",
			"tester",
			"writer",
		]);
	});

	test("one subagent alone has no header", () => {
		const html = markup(
			single({ ...wrapped("completed", "Done"), ...closedAt(42_000) })
		);
		expect(html).not.toContain("subagent-group-summary");
		expect(html).toContain('aria-label="Ran 1 subagent"');
		expect(html).toContain("Audit the parser");
		expect(html).toContain("reviewer");
		// Core's own measurement of the call.
		expect(html).toContain("42s");
	});

	test("nothing is drawn without a call", () => {
		expect(markup([])).toBe("");
	});

	test("a call without a description or a prompt still has a name", () => {
		expect(markup([task("t1", {})], "streaming")).toContain("Running subagent");
		expect(markup([task("t1", {}, wrapped("completed", "ok"))])).toContain(
			"Subagent completed"
		);
	});
});

describe("an opened row", () => {
	test("rows start closed and hold no reply text", () => {
		const container = mount(parallel("completed"));
		expect(all(container, "subagent-group-detail")).toHaveLength(0);
		expect(container.textContent).not.toContain("Three callers in two files.");
		for (const row of all(container, "subagent-group-row")) {
			expect(row.querySelector("button")?.getAttribute("aria-expanded")).toBe(
				"false"
			);
		}
	});

	test("shows the task, the final reply and the steps", () => {
		const container = mount(parallel("completed"));
		toggleRow(container, 0);
		const row = all(container, "subagent-group-row")[0] as HTMLElement;
		const button = row.querySelector("button");
		expect(button?.getAttribute("aria-expanded")).toBe("true");
		expect(button?.getAttribute("aria-controls")).toBe(
			all(row, "subagent-group-detail")[0]?.id ?? "missing"
		);
		expect(texts(row, "subagent-group-task")).toEqual([
			"Find every caller of parse.",
		]);
		expect(texts(row, "subagent-group-reply")[0]).toContain(
			"Three callers in two files."
		);
		expect(row.textContent).toContain("2 steps");
		const steps = all(row, "subagent-group-step");
		expect(steps.map((node) => node.getAttribute("data-state"))).toEqual([
			"done",
			"failed",
		]);
		expect(steps[0]?.textContent).toContain("src/parser.ts");
		expect(steps[1]?.textContent).toContain("bun test");
		expect(all(row, "subagent-group-error")).toHaveLength(0);
		// The other rows stay closed.
		expect(all(container, "subagent-group-detail")).toHaveLength(1);
	});

	test("closes again on a second press", () => {
		const container = mount(parallel("completed"));
		toggleRow(container, 0);
		toggleRow(container, 0);
		expect(all(container, "subagent-group-detail")).toHaveLength(0);
	});

	test("a failed row shows what went wrong and no reply", () => {
		const container = mount(parallel("completed"));
		toggleRow(container, 1);
		const row = all(container, "subagent-group-row")[1] as HTMLElement;
		expect(row.getAttribute("data-status")).toBe("failed");
		expect(texts(row, "subagent-group-error")).toEqual([
			"bun exited with code 1",
		]);
		expect(all(row, "subagent-group-reply")).toHaveLength(0);
		expect(all(row, "subagent-group-note")).toHaveLength(0);
	});

	test("a stopped row without an error says it did not finish", () => {
		const container = mount(parallel("completed"));
		toggleRow(container, 2);
		expect(texts(container, "subagent-group-note")).toEqual([
			"The subagent stopped before it finished.",
		]);
	});

	test("a finished row without a reply says so", () => {
		const container = mount(single(wrapped("completed", "")));
		toggleRow(container, 0);
		expect(texts(container, "subagent-group-note")).toEqual([
			"The subagent finished without a reply.",
		]);
	});

	test("a running row shows its task and no closing note", () => {
		const container = mount(single({}), "streaming");
		toggleRow(container, 0);
		expect(texts(container, "subagent-group-task")).toEqual([
			"Read src/parser.ts and list every bug.",
		]);
		expect(all(container, "subagent-group-note")).toHaveLength(0);
		expect(all(container, "subagent-group-reply")).toHaveLength(0);
	});

	test("stays open and gains the reply when the subagent finishes", () => {
		const container = mount(single({}), "streaming");
		toggleRow(container, 0);
		expect(texts(container, "subagent-group-status")).toEqual(["Working"]);

		render(
			single({ ...wrapped("completed", "Summary"), ...closedAt(3200) }, [
				reply("t1", "Two bugs, both in the tokenizer."),
			])
		);
		expect(texts(container, "subagent-group-status")).toEqual(["Done"]);
		expect(texts(container, "subagent-group-duration")).toEqual(["3.2s"]);
		expect(texts(container, "subagent-group-reply")[0]).toContain(
			"Two bugs, both in the tokenizer."
		);
	});
});
