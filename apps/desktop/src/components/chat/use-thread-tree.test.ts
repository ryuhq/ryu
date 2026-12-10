import { afterAll, beforeEach, expect, test } from "bun:test";
import type { Conversation } from "@/types/chat.ts";
import { loadThreadTree } from "./use-thread-tree.ts";

// A fixture Core on a real socket: the tree route and the older sessions
// route, answered per test. The load goes through the production client.
interface Answer {
	body: unknown;
	status?: number;
}
const answers = new Map<string, Answer>();
const asked: string[] = [];
const server = Bun.serve({
	fetch(request) {
		const { pathname } = new URL(request.url);
		asked.push(pathname);
		const answer = answers.get(pathname);
		if (!answer) {
			return Response.json({ error: "not found" }, { status: 404 });
		}
		return Response.json(answer.body, { status: answer.status ?? 200 });
	},
	hostname: "127.0.0.1",
	port: 0,
});
const target = {
	token: "fixture-node",
	url: server.url.toString(),
	userJwt: "fixture-delegation",
};

beforeEach(() => {
	answers.clear();
	asked.length = 0;
});
afterAll(() => server.stop(true));

const TREE = "/api/hierarchy/threads/main/tree";
const SESSIONS = "/api/hierarchy/threads/main/sessions";

function row(id: string, runStatus: string | null = null) {
	return {
		agent_id: "scout",
		id,
		message_count: 2,
		run_status: runStatus,
		title: `Title ${id}`,
		updated_at: 42,
	};
}

const conversation: Conversation = {
	agentId: "scout",
	createdAt: 1,
	id: "main",
	messages: [],
	runStatus: "running",
	title: "Main thread",
	updatedAt: 7,
};

test("the tree route's answer is the nest, as Core gave it", async () => {
	answers.set(TREE, {
		body: {
			nodes: [
				{ conversation: row("root"), parent_id: null },
				{ conversation: row("main", "running"), parent_id: "root" },
				{ conversation: row("leaf", "failed"), parent_id: "main" },
			],
			truncated: true,
		},
	});
	const tree = await loadThreadTree(target, conversation);
	expect(tree.truncated).toBe(true);
	expect(
		tree.nodes.map((node) => [
			node.conversation.id,
			node.parent_id ?? null,
			node.conversation.run_status ?? null,
		])
	).toEqual([
		["root", null, null],
		["main", "root", "running"],
		["leaf", "main", "failed"],
	]);
	// The older route is not asked when the tree route answers.
	expect(asked).toEqual([TREE]);
});

test("a Core without the tree route still gives one level: the thread and the sessions it spawned", async () => {
	answers.set(SESSIONS, {
		body: { sessions: [row("s1", "running"), row("s2", "completed")] },
	});
	const tree = await loadThreadTree(target, conversation);
	expect(asked).toEqual([TREE, SESSIONS]);
	expect(tree.truncated).toBe(false);
	expect(
		tree.nodes.map((node) => [
			node.conversation.id,
			node.parent_id ?? null,
			node.conversation.run_status ?? null,
		])
	).toEqual([
		["main", null, "running"],
		["s1", "main", "running"],
		["s2", "main", "completed"],
	]);
	// The thread itself is described by what this desktop holds for it.
	expect(tree.nodes[0]?.conversation).toMatchObject({
		agent_id: "scout",
		message_count: 0,
		title: "Main thread",
		updated_at: 7,
	});
});

test("a tree route that refuses falls back as well, and a thread with no sessions is a nest of one", async () => {
	answers.set(TREE, { body: { error: "forbidden" }, status: 403 });
	answers.set(SESSIONS, { body: { sessions: [] } });
	const tree = await loadThreadTree(target, conversation);
	expect(tree.nodes.map((node) => node.conversation.id)).toEqual(["main"]);
	expect(tree.truncated).toBe(false);
});

test("when neither route answers, the load fails instead of showing an empty nest", async () => {
	answers.set(TREE, { body: { error: "boom" }, status: 500 });
	answers.set(SESSIONS, { body: { error: "boom" }, status: 500 });
	await expect(loadThreadTree(target, conversation)).rejects.toBeDefined();
	expect(asked).toEqual([TREE, SESSIONS]);
});
