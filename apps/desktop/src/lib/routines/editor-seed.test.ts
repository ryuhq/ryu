import { describe, expect, test } from "bun:test";
import {
	agentOptionsFor,
	seedAgentId,
	seedConversationId,
} from "./editor-seed.ts";

const AGENTS = [
	{ id: "agent-a", name: "Alpha" },
	{ id: "agent-b", name: "Bravo" },
];
const CHATS = [
	{ agentId: "agent-a", id: "chat-a" },
	{ agentId: "agent-b", id: "chat-b" },
	{ agentId: "agent-retired", id: "chat-retired" },
	{ agentId: null, id: "chat-plain" },
];

describe("seedAgentId", () => {
	test("a seeded agent the picker offers is taken", () => {
		expect(seedAgentId({ agentId: "agent-b" }, { agents: AGENTS })).toBe(
			"agent-b"
		);
	});

	test("a seeded agent the picker does not offer leaves the picker empty", () => {
		// Never the first agent in its place: the dialog would then show one
		// agent while the request names another, or save for an unseen agent.
		expect(seedAgentId({ agentId: "agent-retired" }, { agents: AGENTS })).toBe(
			""
		);
		expect(seedAgentId({ agentId: "agent-a" }, { agents: [] })).toBe("");
	});

	test("without a seed the picker starts on the first agent it shows", () => {
		expect(seedAgentId({}, { agents: AGENTS })).toBe("agent-a");
		expect(seedAgentId({}, { agents: [] })).toBe("");
	});

	test("an editor without a picker keeps its own agent", () => {
		expect(seedAgentId({}, { fixedAgentId: "agent-b" })).toBe("agent-b");
		expect(
			seedAgentId(
				{ agentId: "agent-a" },
				{ agents: AGENTS, fixedAgentId: "agent-b" }
			)
		).toBe("agent-b");
	});
});

describe("seedConversationId", () => {
	test("the seeded chat is kept only for its own agent", () => {
		expect(
			seedConversationId({ conversationId: "chat-a" }, "agent-a", CHATS)
		).toBe("chat-a");
		expect(
			seedConversationId({ conversationId: "chat-a" }, "agent-b", CHATS)
		).toBe("");
	});

	test("a chat is dropped when the picker dropped its agent", () => {
		const agentId = seedAgentId(
			{ agentId: "agent-retired" },
			{ agents: AGENTS }
		);
		expect(
			seedConversationId({ conversationId: "chat-retired" }, agentId, CHATS)
		).toBe("");
	});

	test("an unknown chat and a chat without an agent are not carried over", () => {
		expect(
			seedConversationId({ conversationId: "chat-gone" }, "agent-a", CHATS)
		).toBe("");
		expect(
			seedConversationId({ conversationId: "chat-plain" }, "agent-a", CHATS)
		).toBe("");
		expect(seedConversationId({}, "agent-a", CHATS)).toBe("");
	});
});

describe("agentOptionsFor", () => {
	test("the picker's own agents are offered unchanged", () => {
		expect(agentOptionsFor(AGENTS, "agent-a")).toBe(AGENTS);
		expect(agentOptionsFor(AGENTS, "")).toBe(AGENTS);
	});

	test("a routine's agent the list lacks is added, so the picker shows it", () => {
		expect(
			agentOptionsFor(AGENTS, "agent-retired", (id) =>
				id === "agent-retired" ? "Retired" : undefined
			)
		).toEqual([{ id: "agent-retired", name: "Retired" }, ...AGENTS]);
		expect(agentOptionsFor(AGENTS, "agent-retired")[0]).toEqual({
			id: "agent-retired",
			name: "agent-retired",
		});
	});
});
