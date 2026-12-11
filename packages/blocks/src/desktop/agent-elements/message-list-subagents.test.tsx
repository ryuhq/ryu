import {
	afterAll,
	afterEach,
	describe,
	expect,
	setDefaultTimeout,
	test,
} from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { UIMessage } from "ai";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

// The real MessageList, mounted from parts in the shape Core stores them. A
// stored conversation is all a reload has, so every test here that passes
// `status="ready"` is the reload case: the subagent group, its rows and their
// replies come from the message parts alone.
if (typeof document === "undefined") {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
Reflect.set(Element.prototype, "getAnimations", () => []);
// The first mount draws the whole transcript. On a PC that is busy with other
// builds one test took 27 s, far past the default 5 s.
setDefaultTimeout(60_000);
const { MessageList } = await import("./message-list.tsx");
const { ChatDisplayPrefsProvider } = await import("./chat-display-prefs.tsx");
// Load the Markdown renderer before the first mount. Left lazy it finishes
// loading in the middle of a later test, outside act(), and React can run that
// retry after the DOM is unregistered ("window is not defined").
const { preloadMarkdown } = await import("./markdown.tsx");
await preloadMarkdown();
afterAll(async () => {
	await GlobalRegistrator.unregister();
});

/** The transcript's `slots.ToolRenderer` contract (its props type is not exported). */
type HostToolRenderer = NonNullable<
	NonNullable<React.ComponentProps<typeof MessageList>["slots"]>["ToolRenderer"]
>;

let mounted: { container: HTMLElement; root: Root } | null = null;
function unmount() {
	if (mounted) {
		act(() => mounted?.root.unmount());
		mounted.container.remove();
		mounted = null;
	}
}
afterEach(unmount);

const STARTED = 1_763_560_000_000;

function task(id: string, description: string, rest: object = {}) {
	return {
		callProviderMetadata: {
			ryu: {
				completedAt: STARTED + 8000,
				durationMs: 8000,
				startedAt: STARTED,
			},
		},
		input: {
			description,
			prompt: `${description}. Report back in one paragraph.`,
			subagent_type: "general",
		},
		output: {
			output: { content: [{ text: `${description}: done`, type: "text" }] },
			status: "completed",
		},
		state: "output-available",
		toolCallId: id,
		type: "tool-Task",
		...rest,
	};
}

function step(id: string, filePath: string) {
	return {
		input: { file_path: filePath },
		output: { status: "completed" },
		state: "output-available",
		toolCallId: id,
		type: "tool-Read",
	};
}

function finalReply(parentId: string, text: string) {
	return {
		output: { output: text, status: "completed" },
		state: "output-available",
		toolCallId: `${parentId}:out`,
		type: "tool-TaskOutput",
	};
}

/** What Core stores for a turn that delegated to two subagents. */
const STORED = [
	{ text: "I will split this in two.", type: "text" },
	task("a", "Audit the parser"),
	step("a:0", "src/parser.ts"),
	finalReply("a", "The parser has two bugs."),
	task("b", "Check the tests"),
	step("b:0", "src/parser.test.ts"),
	step("b:1", "src/lexer.test.ts"),
	finalReply("b", "All tests pass."),
	{ text: "Both subagents are back.", type: "text" },
];

function turn(parts: unknown[]): UIMessage[] {
	return [
		{
			id: "u1",
			parts: [{ text: "Review the parser", type: "text" }],
			role: "user",
		},
		{ id: "a1", parts, role: "assistant" },
	] as UIMessage[];
}

function mount(
	messages: UIMessage[],
	extra: Partial<React.ComponentProps<typeof MessageList>> = {},
	prefs: { groupToolUses?: boolean; hideToolDetail?: boolean } = {}
): HTMLElement {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	mounted = { container, root };
	act(() =>
		root.render(
			<ChatDisplayPrefsProvider value={prefs}>
				<MessageList messages={messages} status="ready" {...extra} />
			</ChatDisplayPrefsProvider>
		)
	);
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

describe("subagents in the transcript", () => {
	test("a stored turn draws its subagents as one group with a row each", () => {
		const container = mount(turn(STORED));
		expect(all(container, "subagent-group")).toHaveLength(1);
		expect(texts(container, "subagent-group-summary")).toEqual([
			"Ran 2 subagents",
		]);
		expect(texts(container, "subagent-group-progress")).toEqual([
			"2 of 2 subagents finished",
		]);
		expect(texts(container, "subagent-group-title")).toEqual([
			"Audit the parser",
			"Check the tests",
		]);
		expect(texts(container, "subagent-group-status")).toEqual(["Done", "Done"]);
		expect(texts(container, "subagent-group-duration")).toEqual([
			"8.0s",
			"8.0s",
		]);
	});

	test("the group sits between the prose around it", () => {
		const container = mount(turn(STORED));
		const text = container.textContent ?? "";
		const before = text.indexOf("I will split this in two.");
		const group = text.indexOf("Ran 2 subagents");
		const after = text.indexOf("Both subagents are back.");
		expect(before).toBeGreaterThanOrEqual(0);
		expect(group).toBeGreaterThan(before);
		expect(after).toBeGreaterThan(group);
	});

	test("steps and replies stay inside the rows until one is opened", () => {
		const container = mount(turn(STORED));
		expect(container.textContent).not.toContain("The parser has two bugs.");
		expect(container.textContent).not.toContain("src/parser.test.ts");

		const second = all(container, "subagent-group-row")[1] as HTMLElement;
		act(() => second.querySelector("button")?.click());
		expect(texts(second, "subagent-group-reply")[0]).toContain(
			"All tests pass."
		);
		expect(texts(second, "subagent-group-task")).toEqual([
			"Check the tests. Report back in one paragraph.",
		]);
		expect(
			all(second, "subagent-group-step").map((node) => node.textContent)
		).toEqual([
			expect.stringContaining("src/parser.test.ts"),
			expect.stringContaining("src/lexer.test.ts"),
		]);
		// The first row is still closed.
		expect(container.textContent).not.toContain("The parser has two bugs.");
	});

	test("prose between two calls splits them into two groups", () => {
		const container = mount(
			turn([
				task("a", "Audit the parser"),
				finalReply("a", "The parser has two bugs."),
				{ text: "Now the tests.", type: "text" },
				task("b", "Check the tests"),
			])
		);
		expect(all(container, "subagent-group")).toHaveLength(2);
		// One row alone carries no header.
		expect(all(container, "subagent-group-summary")).toHaveLength(0);
		expect(texts(container, "subagent-group-title")).toEqual([
			"Audit the parser",
			"Check the tests",
		]);
	});

	test("an unfinished call is working while its turn streams", () => {
		const open = task("a", "Audit the parser", {
			callProviderMetadata: { ryu: { startedAt: Date.now() - 5000 } },
			output: undefined,
			state: "input-available",
		});
		const container = mount(turn([open]), { status: "streaming" });
		expect(texts(container, "subagent-group-status")).toEqual(["Working"]);
		expect(
			all(container, "subagent-group")[0]?.getAttribute("data-state")
		).toBe("working");
	});

	test("a streaming turn with only another tool still waits for its first prose", () => {
		// The rule the subagent call is the one exception to: until the reply
		// has prose, a live turn shows its status row and no tool row.
		const HostRenderer: HostToolRenderer = ({ part }) => (
			<div data-testid="host-tool-row">{String(part.toolCallId)}</div>
		);
		const slots = { ToolRenderer: HostRenderer };
		const parts = [step("r1", "src/parser.ts")];
		const settled = mount(turn(parts), { slots });
		expect(texts(settled, "host-tool-row")).toEqual(["r1"]);
		unmount();
		const live = mount(turn(parts), { slots, status: "streaming" });
		expect(texts(live, "host-tool-row")).toEqual([]);
	});

	test("the same call is stopped once the conversation is reloaded", () => {
		const open = task("a", "Audit the parser", {
			callProviderMetadata: { ryu: { startedAt: STARTED } },
			output: undefined,
			state: "input-available",
		});
		const container = mount(turn([open]));
		expect(texts(container, "subagent-group-status")).toEqual(["Stopped"]);
		expect(all(container, "subagent-group-duration")).toHaveLength(0);
	});

	test("a host-supplied tool renderer still sees every call on its own", () => {
		const HostRenderer: HostToolRenderer = ({ part }) => (
			<div data-testid="host-tool-row">{String(part.toolCallId)}</div>
		);
		const container = mount(turn(STORED), {
			slots: { ToolRenderer: HostRenderer },
		});
		expect(all(container, "subagent-group")).toHaveLength(0);
		expect(texts(container, "host-tool-row")).toEqual(["a", "b"]);
	});

	test("with tool grouping off the calls keep their plain rows", () => {
		const container = mount(turn(STORED), {}, { groupToolUses: false });
		expect(all(container, "subagent-group")).toHaveLength(0);
	});

	test("at Detail level None a finished subagent is hidden", () => {
		const container = mount(turn(STORED), {}, { hideToolDetail: true });
		expect(all(container, "subagent-group")).toHaveLength(0);
		expect(container.textContent).toContain("Both subagents are back.");
		expect(container.textContent).not.toContain("Audit the parser");
	});
});
