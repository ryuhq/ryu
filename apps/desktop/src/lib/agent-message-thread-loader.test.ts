import { describe, expect, test } from "bun:test";
import {
	AGENT_COMMS_PLUGIN_ID,
	readAgentThread,
} from "./agent-message-thread-loader.ts";

const request = {
	from: "builder",
	seq: 4,
	text: "Can you review the retry patch?",
	to: "reviewer",
};
const answer = {
	from: "reviewer",
	seq: 6,
	text: "Reviewed. One nit on the retry count.",
	to: "builder",
};

function storage(values: Record<string, string>) {
	const keys: string[] = [];
	const read = (key: string) => {
		keys.push(key);
		return Promise.resolve(values[key] ?? null);
	};
	return { keys, read };
}

describe("reading a pair's stored history", () => {
	test("names the Switchboard plugin", () => {
		expect(AGENT_COMMS_PLUGIN_ID).toBe("@ryu/agent-comms");
	});

	test("reads the pair history and the peer's inbox, and nothing else", async () => {
		const store = storage({
			"inbox:reviewer": JSON.stringify([
				{ from: "planner", id: "m3", text: "not ours" },
				{ from: "builder", id: "m4", text: request.text },
			]),
			"thread:builder|reviewer": JSON.stringify([request]),
		});
		const snapshot = await readAgentThread(store.read, "builder", "reviewer");
		expect(store.keys.sort()).toEqual([
			"inbox:reviewer",
			"thread:builder|reviewer",
		]);
		expect(snapshot).toEqual({ messages: [request], queued: ["m4"] });
	});

	test("uses the same history key from either end", async () => {
		const store = storage({
			"thread:builder|reviewer": JSON.stringify([request, answer]),
		});
		const snapshot = await readAgentThread(store.read, "reviewer", "builder");
		expect(snapshot?.messages).toEqual([request, answer]);
		expect(snapshot?.queued).toEqual([]);
	});

	test("reads unset keys as an empty history, not as a failure", async () => {
		const snapshot = await readAgentThread(
			storage({}).read,
			"builder",
			"reviewer"
		);
		expect(snapshot).toEqual({ messages: [], queued: [] });
	});

	test("gives null when the storage cannot be read", async () => {
		const snapshot = await readAgentThread(
			() => Promise.reject(new Error("plugin not enabled")),
			"builder",
			"reviewer"
		);
		expect(snapshot).toBeNull();
	});
});
