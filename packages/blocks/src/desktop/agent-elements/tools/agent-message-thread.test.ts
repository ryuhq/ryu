import { describe, expect, it } from "bun:test";
import {
	type AgentThreadSnapshot,
	agentInboxStorageKey,
	agentThreadStorageKey,
	exchangeRows,
	exchangeView,
	messageSeq,
	parseAgentInboxIds,
	parseAgentThread,
	repliesFor,
	summarizeExchangeRows,
} from "./agent-message-thread.ts";
import {
	type AgentMessageExchangeEntry,
	summarizeAgentMessageRun,
} from "./agent-message-tool-logic.ts";

function entry(
	overrides: Partial<AgentMessageExchangeEntry["payload"]> = {},
	delivery: AgentMessageExchangeEntry["delivery"] = "sent"
): AgentMessageExchangeEntry {
	return {
		delivery,
		key: "call-1",
		payload: {
			from: "builder",
			id: "m4",
			kind: "send",
			text: "Can you review the patch?",
			to: "reviewer",
			...overrides,
		},
	};
}

const request = {
	from: "builder",
	seq: 4,
	text: "Can you review the patch?",
	to: "reviewer",
};
const answer = {
	from: "reviewer",
	seq: 6,
	text: "Reviewed. One nit on the retry count.",
	to: "builder",
};

function snapshot(
	overrides: Partial<AgentThreadSnapshot> = {}
): AgentThreadSnapshot {
	return { messages: [request], queued: [], ...overrides };
}

describe("agent message storage keys", () => {
	it("gives both ends of a pair the same history key, as the plugin does", () => {
		expect(agentThreadStorageKey("reviewer", "builder")).toBe(
			"thread:builder|reviewer"
		);
		expect(agentThreadStorageKey("builder", "reviewer")).toBe(
			"thread:builder|reviewer"
		);
	});

	it("encodes ids the way the plugin's keys do", () => {
		expect(agentThreadStorageKey("acp:codex", "ryu")).toBe(
			"thread:acp%3Acodex|ryu"
		);
		expect(agentInboxStorageKey("acp:codex")).toBe("inbox:acp%3Acodex");
	});
});

describe("stored values", () => {
	it("reads a history value oldest first and drops rows that are not messages", () => {
		const raw = JSON.stringify([answer, { seq: "x" }, null, request]);
		expect(parseAgentThread(raw)).toEqual([request, answer]);
	});

	it("reads a missing, empty or broken value as no history", () => {
		expect(parseAgentThread(null)).toEqual([]);
		expect(parseAgentThread("")).toEqual([]);
		expect(parseAgentThread("{not json")).toEqual([]);
		expect(parseAgentThread('{"seq":1}')).toEqual([]);
	});

	it("keeps only this sender's ids from an inbox value", () => {
		const raw = JSON.stringify([
			{ from: "builder", id: "m4", text: "one" },
			{ from: "planner", id: "m5", text: "not ours" },
			{ from: "builder", id: "m7", text: "two" },
		]);
		expect(parseAgentInboxIds(raw, "builder")).toEqual(["m4", "m7"]);
		expect(parseAgentInboxIds(undefined, "builder")).toEqual([]);
	});

	it("reads the sequence number of a message id", () => {
		expect(messageSeq("m12")).toBe(12);
		expect(messageSeq("12")).toBeNull();
		expect(messageSeq("m")).toBeNull();
		expect(messageSeq(undefined)).toBeNull();
	});
});

describe("replies", () => {
	it("gives a request the peer's messages that follow it", () => {
		expect(repliesFor(4, "builder", "reviewer", [request, answer])).toEqual([
			answer,
		]);
	});

	it("does not give a request the answer to a later request", () => {
		const second = { ...request, seq: 5, text: "And the docs?" };
		const messages = [request, second, answer];
		expect(repliesFor(4, "builder", "reviewer", messages)).toEqual([]);
		expect(repliesFor(5, "builder", "reviewer", messages)).toEqual([answer]);
	});

	it("ignores what the peer said before the request", () => {
		const earlier = { ...answer, seq: 2, text: "Morning." };
		expect(repliesFor(4, "builder", "reviewer", [earlier, request])).toEqual(
			[]
		);
	});
});

describe("exchange state", () => {
	it("follows the call while it is not sent", () => {
		expect(exchangeView(entry({}, "sending"), "builder", null).state).toBe(
			"sending"
		);
		expect(exchangeView(entry({}, "failed"), "builder", snapshot()).state).toBe(
			"failed"
		);
	});

	it("is delivered when nothing can be read about the pair", () => {
		expect(exchangeView(entry(), "builder", null).state).toBe("delivered");
		expect(exchangeView(entry(), "builder", undefined).state).toBe("delivered");
		expect(
			exchangeView(entry({ id: undefined }), "builder", snapshot()).state
		).toBe("delivered");
	});

	it("is queued while the message is still in the recipient's inbox", () => {
		expect(
			exchangeView(entry(), "builder", snapshot({ queued: ["m4"] })).state
		).toBe("queued");
	});

	it("has no reply yet once the recipient picked it up", () => {
		expect(exchangeView(entry(), "builder", snapshot()).state).toBe("no-reply");
	});

	it("waits for a reply only when the call asked for one", () => {
		expect(
			exchangeView(entry({ expectsReply: true }), "builder", snapshot()).state
		).toBe("waiting");
		expect(
			exchangeView(entry({ expectsReply: true }), "builder", null).state
		).toBe("waiting");
	});

	it("shows the stored reply", () => {
		const view = exchangeView(
			entry({ expectsReply: true }),
			"builder",
			snapshot({ messages: [request, answer] })
		);
		expect(view.state).toBe("replied");
		expect(view.replies).toEqual([answer]);
	});

	it("shows the reply an ask call returned without any stored history", () => {
		const view = exchangeView(
			entry({ kind: "ask", reply: "Looks fine" }),
			"builder",
			null
		);
		expect(view.state).toBe("replied");
		expect(view.replies.map((reply) => reply.text)).toEqual(["Looks fine"]);
		expect(view.replies[0]?.from).toBe("reviewer");
	});

	it("does not wait on a message that is itself a reply", () => {
		expect(
			exchangeView(entry({ replyTo: "m2" }), "builder", snapshot()).state
		).toBe("delivered");
	});

	it("stays delivered when the message has left the stored history", () => {
		const later = { ...request, seq: 40, text: "Much later" };
		expect(
			exchangeView(
				entry({ expectsReply: true }),
				"builder",
				snapshot({ messages: [later] })
			).state
		).toBe("delivered");
	});
});

describe("rows of a run", () => {
	const parts = [
		{
			input: { text: "Can you review the patch?", to: "reviewer" },
			output: { from: "builder", id: "m4", ok: true, to: "reviewer" },
			state: "output-available",
			toolCallId: "call-1",
			type: "tool-mcp-agent-comms.agents.send",
		},
		{
			input: { text: "Draft the post", to: "marketing" },
			output: { from: "builder", id: "m5", ok: true, to: "marketing" },
			state: "output-available",
			toolCallId: "call-2",
			type: "tool-mcp-agent-comms.agents.send",
		},
		{
			input: { text: "Loop", to: "legal" },
			output: { ok: false, refused: "hop_limit" },
			state: "output-available",
			toolCallId: "call-3",
			type: "tool-mcp-agent-comms.agents.send",
		},
	];

	it("builds one row per call and counts what is open, replied and failed", () => {
		const { peers } = summarizeAgentMessageRun(parts, "ready");
		const rows = exchangeRows(
			peers,
			"builder",
			new Map<string, AgentThreadSnapshot>([
				["reviewer", { messages: [request, answer], queued: [] }],
				[
					"marketing",
					{
						messages: [
							{ from: "builder", seq: 5, text: "Draft", to: "marketing" },
						],
						queued: ["m5"],
					},
				],
			])
		);
		expect(rows.map((row) => `${row.peer}:${row.view.state}`)).toEqual([
			"reviewer:replied",
			"marketing:queued",
			"legal:failed",
		]);
		expect(summarizeExchangeRows(rows)).toEqual({
			failed: 1,
			open: 1,
			replied: 1,
			total: 3,
		});
	});

	it("counts nothing as open without stored history", () => {
		const { peers } = summarizeAgentMessageRun(parts.slice(0, 2), "ready");
		const rows = exchangeRows(peers, "builder", new Map());
		expect(summarizeExchangeRows(rows)).toEqual({
			failed: 0,
			open: 0,
			replied: 0,
			total: 2,
		});
	});
});
