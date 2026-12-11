// Standalone browser story for the subagent group of the transcript
// (`packages/blocks/src/desktop/agent-elements/tools/subagent-group.tsx`).
//
// The first pane mounts the REAL MessageList from message parts in the shape
// Core stores them, with `status="ready"`: that is what a reloaded
// conversation has, so the group, its rows and their replies there come from
// stored data alone. The other panes mount the card directly, one per state,
// so each state can be looked at and photographed on its own.
//
// What needs a browser and not a unit test:
//
//   1. Layout. A row holds a status mark, a title, a status word, a kind, a
//      time and a chevron. Whether that survives 390 px, a title with no
//      spaces and right-to-left text is geometry.
//   2. The reply is Markdown. Only a painted page shows that it is rendered
//      (headings, lists, code) and that it stays inside the card.
//   3. Both themes.
//
// HARNESS LIMIT: no agent runs here. The parts are written by hand after the
// shapes in `apps/core/src/sidecar/adapters/acp_stream_tools.rs` and the
// managed Pi agent's Task tool.

import { ChatDisplayPrefsProvider } from "@ryu/blocks/desktop/agent-elements/chat-display-prefs.tsx";
import type { ToolRendererProps } from "@ryu/blocks/desktop/agent-elements/message-list-types.ts";
import { SubagentGroup } from "@ryu/blocks/desktop/agent-elements/tools/subagent-group.tsx";
import { ToolRenderer } from "@ryu/blocks/desktop/agent-elements/tools/tool-renderer.tsx";
import type { UIMessage } from "ai";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { MessageList } from "../../components/agent-elements/message-list.tsx";
import "../../src/index.css";

type Part = Record<string, unknown>;

const NOW = Date.now();
const STARTED = NOW - 95_000;

function stamp(startedAt: number, durationMs?: number) {
	return {
		callProviderMetadata: {
			ryu:
				durationMs === undefined
					? { startedAt }
					: { completedAt: startedAt + durationMs, durationMs, startedAt },
		},
	};
}

function wrapped(status: string, text: string, details?: Part): Part {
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

function childRow(parentId: string, index: number, state: string, rest: Part) {
	return {
		input: {},
		state,
		toolCallId: `${parentId}:agent-${index}`,
		type: "tool-Agent",
		...rest,
	};
}

const FINDINGS = [
	"## Findings",
	"",
	"The parser has **two** problems:",
	"",
	"1. `parseHeader` reads one byte past the end of a short frame.",
	"2. A frame without a length field is accepted as empty.",
	"",
	"```ts",
	"if (offset + 4 > frame.length) {",
	'\tthrow new FrameError("short frame");',
	"}",
	"```",
	"",
	"Both are covered by the new cases in `parser.test.ts`.",
].join("\n");

const RESEARCHER = {
	agent: "researcher",
	exitCode: 0,
	messages: [
		{ content: [{ text: FINDINGS, type: "text" }], role: "assistant" },
	],
	ryuSteps: [
		{ id: "agent-0", name: "Agent", status: "completed" },
		{ input: { pattern: "parseHeader" }, name: "grep", status: "completed" },
		{
			input: { path: "src/protocol/parser.ts" },
			name: "read",
			status: "completed",
		},
		{
			input: { command: "bun test src/protocol" },
			name: "bash",
			status: "failed",
		},
	],
	stopReason: "stop",
	task: "Find every bug in the frame parser. Read src/protocol/parser.ts and its tests, then list each bug with the line it is on.",
};

const TESTER = {
	agent: "tester",
	errorMessage:
		"The model stopped answering after 3 attempts (HTTP 529). No test was run.",
	exitCode: 1,
	messages: [],
	ryuSteps: [{ id: "agent-1", name: "Agent", status: "failed" }],
	stopReason: "error",
	task: "Run the protocol tests on Windows and report every failure.",
};

const WRITER_TASK =
	"Write the release note for the parser fix in two sentences.";

const TASKS = {
	tasks: [
		{ agent: "researcher", task: RESEARCHER.task },
		{ agent: "tester", task: TESTER.task },
		{ agent: "writer", task: WRITER_TASK },
	],
};

/** A parallel call whose third child was cut off: what a reload shows. */
const SETTLED: Part[] = [
	{
		input: TASKS,
		toolCallId: "settled",
		type: "tool-Task",
		...wrapped("completed", "2 of 3 subagents finished", {
			mode: "parallel",
			results: [
				RESEARCHER,
				TESTER,
				{
					agent: "writer",
					exitCode: 1,
					messages: [],
					stopReason: "aborted",
					task: WRITER_TASK,
				},
			],
		}),
		...stamp(STARTED, 64_000),
	},
	childRow("settled", 0, "output-available", stamp(STARTED, 48_300)),
	childRow("settled", 1, "output-error", stamp(STARTED, 12_400)),
	childRow("settled", 2, "output-error", stamp(STARTED, 64_000)),
];

/** The same call while it runs: one child back, two still working. */
const RUNNING: Part[] = [
	{
		input: TASKS,
		toolCallId: "running",
		type: "tool-Task",
		...wrapped("in_progress", "", {
			mode: "parallel",
			results: [
				RESEARCHER,
				{ agent: "tester", exitCode: -1, messages: [], task: TESTER.task },
				{ agent: "writer", exitCode: -1, messages: [], task: WRITER_TASK },
			],
		}),
		...stamp(STARTED),
	},
	childRow("running", 0, "output-available", stamp(STARTED, 48_300)),
	childRow("running", 1, "input-available", stamp(STARTED + 2000)),
	childRow("running", 2, "input-available", stamp(STARTED + 2500)),
];

const SINGLE_INPUT = {
	description: "Check the changelog against the merged pull requests",
	prompt:
		"Compare CHANGELOG.md with the pull requests merged since the last tag. List every pull request that has no changelog line.",
	subagent_type: "general",
};

const SINGLE_DONE: Part[] = [
	{
		input: SINGLE_INPUT,
		toolCallId: "single-done",
		type: "tool-Task",
		...wrapped("completed", "Three pull requests have no changelog line."),
		...stamp(STARTED, 21_700),
	},
	{
		input: { file_path: "CHANGELOG.md" },
		output: { status: "completed" },
		state: "output-available",
		toolCallId: "single-done:0",
		type: "tool-Read",
	},
	{
		input: { command: "git log --merges --oneline v0.5.1..HEAD" },
		output: { status: "completed" },
		state: "output-available",
		toolCallId: "single-done:1",
		type: "tool-Bash",
	},
	{
		output: {
			output:
				"Three merged pull requests have no changelog line:\n\n- #1290 browser takeover\n- #1308 Daytona proxy\n- #1312 Bun 1.4.5",
			status: "completed",
		},
		state: "output-available",
		toolCallId: "single-done:out",
		type: "tool-TaskOutput",
	},
];

const SINGLE_FAILED: Part[] = [
	{
		errorText:
			"Subagent could not start: the agent runtime exited with code 127 (command not found).",
		input: SINGLE_INPUT,
		state: "output-error",
		toolCallId: "single-failed",
		type: "tool-Task",
		...stamp(STARTED, 900),
	},
];

/** A call that never closed: after a reload it reads as stopped. */
const SINGLE_STOPPED: Part[] = [
	{
		input: SINGLE_INPUT,
		state: "input-available",
		toolCallId: "single-stopped",
		type: "tool-Task",
		...stamp(STARTED),
	},
	{
		input: { file_path: "CHANGELOG.md" },
		state: "input-available",
		toolCallId: "single-stopped:0",
		type: "tool-Read",
	},
];

const UNBROKEN = "packages/blocks/src/desktop/agent-elements/tools/".repeat(4);

/** Text with no place to break: titles, kinds, errors and step details. */
const LONG: Part[] = [
	{
		errorText: `ENOENT: no such file or directory, open '${UNBROKEN}missing.ts'`,
		input: {
			description: `Refactor_${"VeryLongIdentifierWithoutAnySpaces".repeat(4)}`,
			prompt: `Open ${UNBROKEN}subagent-group.tsx and rename every export.`,
			subagent_type: "a-subagent-kind-with-a-very-long-name-that-cannot-fit",
		},
		state: "output-error",
		toolCallId: "long",
		type: "tool-Task",
		...stamp(STARTED, 3_725_000),
	},
	{
		input: { file_path: `${UNBROKEN}subagent-group.tsx` },
		output: { status: "completed" },
		state: "output-available",
		toolCallId: "long:0",
		type: "tool-Read",
	},
];

function message(id: string, role: "assistant" | "user", parts: unknown[]) {
	return { id, parts, role } as UIMessage;
}

const TRANSCRIPT = [
	message("story-user", "user", [
		{ text: "Find the parser bugs and prepare the release.", type: "text" },
	]),
	message("story-assistant", "assistant", [
		{ text: "I will hand this to four subagents.", type: "text" },
		...SETTLED,
		...SINGLE_DONE,
		{
			text: "Two of the four finished. The tester failed and the writer was stopped.",
			type: "text",
		},
	]),
];

function calls(parts: Part[]): Part[] {
	return parts.filter(
		(part) =>
			part.type === "tool-Task" && !String(part.toolCallId).includes(":")
	);
}

/**
 * The tool renderer handed in as a host renderer. The transcript draws the
 * group only for its own default renderer, so this pane shows the same stored
 * turn the way it was drawn before the group existed: one row per call, no
 * reply. It is the "before" picture.
 */
function RowPerCallRenderer(props: ToolRendererProps) {
	return <ToolRenderer {...props} />;
}
const BEFORE_SLOTS = { ToolRenderer: RowPerCallRenderer };

function Pane({
	children,
	id,
	label,
}: {
	children: ReactNode;
	id: string;
	label: string;
}) {
	return (
		<section className="flex min-w-0 flex-col gap-2" data-testid={id}>
			<h2 className="text-muted-foreground text-xs">{label}</h2>
			{children}
		</section>
	);
}

function Story() {
	return (
		<ChatDisplayPrefsProvider value={{ hideToolDetail: false }}>
			<main className="min-h-screen bg-background p-4 text-foreground sm:p-6">
				<div className="mx-auto flex max-w-2xl flex-col gap-6">
					<Pane id="story-transcript" label="Stored turn in the transcript">
						<div className="h-[420px] overflow-hidden rounded-2xl border bg-background">
							<MessageList
								assistantName="Ryu"
								currentUser={{ id: "me", name: "You" }}
								initialScrollBehavior="top"
								messages={TRANSCRIPT}
								status="ready"
							/>
						</div>
					</Pane>
					<Pane
						id="story-before"
						label="Before this change: the same stored turn, one row per call"
					>
						<div className="h-[320px] overflow-hidden rounded-2xl border bg-background">
							<MessageList
								assistantName="Ryu"
								currentUser={{ id: "me", name: "You" }}
								initialScrollBehavior="top"
								messages={TRANSCRIPT}
								slots={BEFORE_SLOTS}
								status="ready"
							/>
						</div>
					</Pane>
					<Pane id="story-running" label="While the subagents run">
						<SubagentGroup
							calls={calls(RUNNING)}
							chatStatus="streaming"
							parts={RUNNING}
						/>
					</Pane>
					<Pane
						id="story-settled"
						label="After the turn: done, failed, stopped"
					>
						<SubagentGroup calls={calls(SETTLED)} parts={SETTLED} />
					</Pane>
					<Pane id="story-single-done" label="One subagent, done">
						<SubagentGroup calls={calls(SINGLE_DONE)} parts={SINGLE_DONE} />
					</Pane>
					<Pane id="story-single-failed" label="One subagent, failed">
						<SubagentGroup calls={calls(SINGLE_FAILED)} parts={SINGLE_FAILED} />
					</Pane>
					<Pane
						id="story-single-stopped"
						label="One subagent that never finished, after a reload"
					>
						<SubagentGroup
							calls={calls(SINGLE_STOPPED)}
							parts={SINGLE_STOPPED}
						/>
					</Pane>
					<Pane id="story-long" label="Text with no place to break">
						<SubagentGroup calls={calls(LONG)} parts={LONG} />
					</Pane>
				</div>
			</main>
		</ChatDisplayPrefsProvider>
	);
}

// `?theme=dark` paints the dark tokens from the first frame, and `?dir=rtl`
// lays the page out right to left, so a screenshot never catches a switch.
const query = new URLSearchParams(window.location.search);
if (query.get("theme") === "dark") {
	document.documentElement.classList.add("dark");
}
if (query.get("dir") === "rtl") {
	document.documentElement.dir = "rtl";
}

const root = document.getElementById("root");
if (root) {
	createRoot(root).render(<Story />);
}
