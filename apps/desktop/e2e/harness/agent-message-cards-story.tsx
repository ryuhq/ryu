// Standalone browser story for the agent message rows and the fan-out list of
// the transcript (in `packages/blocks/src/desktop/agent-elements/tools/` the
// files `agent-messages-marker.tsx`, `agent-message-rows.tsx` and
// `delegate-fanout-tool.tsx`).
//
// The first pane mounts the REAL MessageList from message parts in the shape
// Core stores them, with `status="ready"`, which is what a reloaded
// conversation has. The replies are not in those parts. They come from the
// reader the host hands in (`loadThread`), which here answers from a fixed
// table in the shape Switchboard stores a pair's history and inbox.
//
// What needs a browser and not a unit test:
//
//   1. Layout. A row holds two avatars with names, an arrow, a state chip,
//      the request and the reply. Whether that survives 390 px, text with no
//      place to break and right-to-left is geometry.
//   2. The fold. Several messages sit behind "Show messages" and open in
//      place, not in a dialog.
//   3. Both themes.
//
// HARNESS LIMIT: no agent runs here and no plugin storage is read. The parts
// are written by hand after `plugins-store/plugins/agent-comms/tools/
// agents.send.js` and `apps/core/src/sidecar/mcp/delegate.rs`.

import { ChatDisplayPrefsProvider } from "@ryu/blocks/desktop/agent-elements/chat-display-prefs.tsx";
import type {
	AgentMessageThreadContext,
	AgentThreadSnapshot,
} from "@ryu/blocks/desktop/agent-elements/tools/agent-message-thread.ts";
import { AgentMessagesMarker } from "@ryu/blocks/desktop/agent-elements/tools/agent-messages-marker.tsx";
import { DelegateFanoutTool } from "@ryu/blocks/desktop/agent-elements/tools/delegate-fanout-tool.tsx";
import { DitherAvatar } from "@ryu/ui/components/dither-kit/avatar.tsx";
import type { UIMessage } from "ai";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { MessageList } from "../../components/agent-elements/message-list.tsx";
import "../../src/index.css";

type Part = Record<string, unknown>;

const SEND = "tool-mcp-agent-comms.agents.send";
const FANOUT = "tool-mcp-ryu.delegate.fanout";
const SELF = "builder";

const NAMES: Record<string, string> = {
	archive: "Archive Agent",
	planner: "Planning Agent",
	reviewer: "Review Agent",
	tester: "Test Agent",
	writer: "Release Notes Agent",
};

const UNBROKEN = "packages/blocks/src/desktop/agent-elements/tools/".repeat(6);
const LONG_REPLY = [
	"I read the patch and ran the retry suite against it three times.",
	"The first two runs passed. The third run failed once in the backoff test, and the cause is the clock the test reads, not the patch.",
	"The patch itself is safe to merge. Before you do, pin the clock in the backoff test so the next run does not fail for the same reason.",
].join(" ");

function send(
	callId: string,
	to: string,
	text: string,
	output: Part | null,
	input: Part = {}
): Part {
	return {
		input: { text, to, ...input },
		...(output ? { output, state: "output-available" } : {}),
		...(output ? {} : { state: "input-available" }),
		toolCallId: callId,
		type: SEND,
	};
}

function stored(id: string, to: string): Part {
	return { delivery: "next_turn", from: SELF, hops: 0, id, ok: true, to };
}

const REPLIED = send(
	"send-replied",
	"reviewer",
	"I found the retry path. Can you review the patch before I merge it?",
	stored("m4", "reviewer")
);
const WAITING = send(
	"send-waiting",
	"tester",
	"Run the retry suite on the patch and tell me what fails.",
	stored("m6", "tester"),
	{ expects_reply: true }
);
const QUEUED = send(
	"send-queued",
	"writer",
	"FYI: the retry fix lands today. Add it to the release notes.",
	stored("m7", "writer")
);
const NO_REPLY = send(
	"send-no-reply",
	"planner",
	"FYI: the retry work is done, you can close the task.",
	stored("m8", "planner")
);
const DELIVERED = send(
	"send-delivered",
	"archive",
	"Keep the old retry notes for one more release.",
	stored("m2", "archive")
);
const REFUSED = send(
	"send-refused",
	"planner",
	"Pass this on to the next agent in the chain.",
	{ from: SELF, ok: false, refused: "hop_limit", to: "planner" }
);
const SENDING = send(
	"send-sending",
	"reviewer",
	"One more question about the retry patch.",
	null
);
const LONG = send(
	"send-long",
	"reviewer",
	`Look at ${UNBROKEN} and tell me which file owns the retry.`,
	stored("m12", "reviewer")
);

const RUN = [REPLIED, WAITING, QUEUED, REFUSED];

/** What Switchboard's storage holds for each pair, as the host reads it. */
const THREADS: Record<string, AgentThreadSnapshot> = {
	archive: { messages: [], queued: [] },
	planner: {
		messages: [
			{
				from: SELF,
				seq: 8,
				text: "FYI: the retry work is done.",
				to: "planner",
			},
		],
		queued: [],
	},
	reviewer: {
		messages: [
			{ from: SELF, seq: 4, text: "Can you review the patch?", to: "reviewer" },
			{
				from: "reviewer",
				seq: 5,
				text: "Reviewed. The backoff is right. Merge it after the clock in the test is pinned.",
				to: SELF,
			},
			{
				from: SELF,
				seq: 12,
				text: "Which file owns the retry?",
				to: "reviewer",
			},
			{ from: "reviewer", seq: 13, text: LONG_REPLY, to: SELF },
		],
		queued: [],
	},
	tester: {
		messages: [
			{ from: SELF, seq: 6, text: "Run the retry suite.", to: "tester" },
		],
		queued: [],
	},
	writer: {
		messages: [
			{
				from: SELF,
				seq: 7,
				text: "FYI: the retry fix lands today.",
				to: "writer",
			},
		],
		queued: ["m7"],
	},
};

function avatar(id: string) {
	return <DitherAvatar animate={false} className="size-full" name={id} />;
}

const CONTEXT: AgentMessageThreadContext = {
	current: { avatar: avatar(SELF), id: SELF, name: "Build Agent" },
	loadThread: (_self, peer) => Promise.resolve(THREADS[peer] ?? null),
	resolve: (id) =>
		NAMES[id] ? { avatar: avatar(id), id, name: NAMES[id] } : undefined,
};

const FANOUT_TASKS = [
	{ agent_id: "reviewer", task: "Review the retry patch for missed cases." },
	{ agent_id: "tester", task: "Run the retry suite and list what fails." },
	{
		system_prompt: "You write release notes.",
		task: "Write two lines for the release notes about the retry fix.",
	},
];

function fanout(callId: string, rest: Part): Part {
	return {
		input: { max_concurrent: 3, tasks: FANOUT_TASKS },
		toolCallId: callId,
		type: FANOUT,
		...rest,
	};
}

const FANOUT_RUNNING = fanout("fanout-running", { state: "input-available" });
const FANOUT_DONE = fanout("fanout-done", {
	output: {
		count: 3,
		ok: true,
		results: [
			{
				error: null,
				index: 0,
				output: "No missed cases. One note: the last retry has no jitter.",
			},
			{ error: null, index: 1, output: "41 tests pass, 0 fail." },
			{
				error: null,
				index: 2,
				output: "Retries now back off instead of repeating at once.",
			},
		],
	},
	state: "output-available",
});
const FANOUT_PARTLY = fanout("fanout-partly", {
	output: {
		count: 3,
		ok: true,
		results: [
			{ error: null, index: 0, output: "No missed cases." },
			{
				error: "The agent 'tester' is not available on this computer.",
				index: 1,
				output: null,
			},
			{ error: null, index: 2, output: LONG_REPLY },
		],
	},
	state: "output-available",
});
const FANOUT_FAILED = fanout("fanout-failed", {
	errorText: "delegate.fanout takes at most 8 tasks.",
	state: "output-error",
});

function message(id: string, role: "assistant" | "user", parts: unknown[]) {
	return { id, parts, role } as UIMessage;
}

const TRANSCRIPT = [
	message("story-user", "user", [
		{
			text: "Get the retry patch reviewed, tested and into the notes.",
			type: "text",
		},
	]),
	message("story-assistant", "assistant", [
		{ text: "I will ask the other agents.", type: "text" },
		REPLIED,
		WAITING,
		QUEUED,
		{ text: "And I will hand the checks to sub-agents.", type: "text" },
		FANOUT_PARTLY,
	]),
];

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

function Single({ chatStatus, part }: { chatStatus?: string; part: Part }) {
	return (
		<AgentMessagesMarker
			chatStatus={chatStatus}
			context={CONTEXT}
			parts={[part]}
			sentAt={new Date()}
		/>
	);
}

function Story() {
	return (
		<ChatDisplayPrefsProvider value={{ hideToolDetail: false }}>
			<main className="min-h-screen bg-background p-4 text-foreground sm:p-6">
				<div className="mx-auto flex max-w-2xl flex-col gap-6">
					<Pane id="story-transcript" label="Stored turn in the transcript">
						<div className="h-[520px] overflow-hidden rounded-2xl border bg-background">
							<MessageList
								agentMessageContext={CONTEXT}
								assistantName="Ryu"
								currentUser={{ id: "me", name: "You" }}
								initialScrollBehavior="top"
								messages={TRANSCRIPT}
								status="ready"
							/>
						</div>
					</Pane>
					<Pane id="story-run" label="Several messages fold into one line">
						<AgentMessagesMarker
							context={CONTEXT}
							parts={RUN}
							sentAt={new Date()}
						/>
					</Pane>
					<Pane id="story-replied" label="Replied">
						<Single part={REPLIED} />
					</Pane>
					<Pane
						id="story-waiting"
						label="A reply was asked for and has not come"
					>
						<Single part={WAITING} />
					</Pane>
					<Pane id="story-queued" label="Still in the recipient's inbox">
						<Single part={QUEUED} />
					</Pane>
					<Pane id="story-no-reply" label="Read, no reply">
						<Single part={NO_REPLY} />
					</Pane>
					<Pane id="story-delivered" label="Older than the stored history">
						<Single part={DELIVERED} />
					</Pane>
					<Pane id="story-failed" label="Not delivered: the relay limit">
						<Single part={REFUSED} />
					</Pane>
					<Pane id="story-sending" label="While the message is sent">
						<Single chatStatus="streaming" part={SENDING} />
					</Pane>
					<Pane id="story-long" label="Text with no place to break, long reply">
						<Single part={LONG} />
					</Pane>
					<Pane id="story-fanout-running" label="Fan-out: running">
						<DelegateFanoutTool
							chatStatus="streaming"
							context={CONTEXT}
							part={FANOUT_RUNNING}
						/>
					</Pane>
					<Pane id="story-fanout-done" label="Fan-out: all done">
						<DelegateFanoutTool context={CONTEXT} part={FANOUT_DONE} />
					</Pane>
					<Pane id="story-fanout-partly" label="Fan-out: one task failed">
						<DelegateFanoutTool context={CONTEXT} part={FANOUT_PARTLY} />
					</Pane>
					<Pane id="story-fanout-failed" label="Fan-out: the call was refused">
						<DelegateFanoutTool context={CONTEXT} part={FANOUT_FAILED} />
					</Pane>
					<Pane
						id="story-fanout-stopped"
						label="Fan-out that never returned, after a reload"
					>
						<DelegateFanoutTool context={CONTEXT} part={FANOUT_RUNNING} />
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
