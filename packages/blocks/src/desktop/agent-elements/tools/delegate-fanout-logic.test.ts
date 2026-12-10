import { describe, expect, it } from "bun:test";
import {
	isDelegateFanoutPart,
	readDelegateFanout,
} from "./delegate-fanout-logic.ts";

const input = {
	tasks: [
		{ agent_id: "reviewer", task: "Review the retry patch" },
		{ system_prompt: "You are a release writer.", task: "Draft the notes" },
		{ task: "List the open bugs" },
	],
};

describe("delegate.fanout parts", () => {
	it("recognizes the MCP and the dynamic-tool form and nothing else", () => {
		expect(isDelegateFanoutPart("tool-mcp-delegate.delegate.fanout")).toBe(
			true
		);
		expect(isDelegateFanoutPart("tool-delegate.fanout")).toBe(true);
		expect(isDelegateFanoutPart("dynamic-tool", "delegate.fanout")).toBe(true);
		expect(isDelegateFanoutPart("dynamic-tool", "agents.send")).toBe(false);
		expect(isDelegateFanoutPart("tool-Task")).toBe(false);
	});

	it("shows every task as running while the call is in flight", () => {
		const view = readDelegateFanout(
			{ input, state: "input-available" },
			"streaming"
		);
		expect(view.state).toBe("running");
		expect(view.rows.map((row) => row.state)).toEqual([
			"running",
			"running",
			"running",
		]);
		expect(view.rows[0]?.agentId).toBe("reviewer");
		expect(view.rows[1]?.inline).toBe(true);
		expect(view.rows[1]?.agentId).toBeUndefined();
		expect(view.rows[2]?.agentId).toBeUndefined();
	});

	it("reads a streamed JSON input", () => {
		const view = readDelegateFanout(
			{ input: JSON.stringify(input), state: "input-streaming" },
			"streaming"
		);
		expect(view.rows.map((row) => row.task)).toEqual([
			"Review the retry patch",
			"Draft the notes",
			"List the open bugs",
		]);
	});

	it("pairs each task with its result by index", () => {
		const view = readDelegateFanout({
			input,
			output: {
				count: 3,
				ok: true,
				results: [
					{ error: null, index: 2, output: "Four bugs are open." },
					{ error: null, index: 0, output: "The patch is safe." },
					{ error: "model timed out", index: 1, output: null },
				],
			},
			state: "output-available",
		});
		expect(view.state).toBe("done");
		expect(view.done).toBe(2);
		expect(view.failed).toBe(1);
		expect(view.rows.map((row) => row.state)).toEqual([
			"done",
			"failed",
			"done",
		]);
		expect(view.rows[0]?.output).toBe("The patch is safe.");
		expect(view.rows[1]?.error).toBe("model timed out");
		expect(view.rows[2]?.output).toBe("Four bugs are open.");
	});

	it("reads an MCP text envelope around the result", () => {
		const view = readDelegateFanout({
			input,
			output: [
				{
					text: JSON.stringify({
						ok: true,
						results: [{ index: 0, output: { verdict: "safe" } }],
					}),
					type: "text",
				},
			],
			state: "output-available",
		});
		expect(view.rows[0]?.state).toBe("done");
		expect(view.rows[0]?.output).toContain('"verdict": "safe"');
		// A task without a result did not finish.
		expect(view.rows[1]?.state).toBe("failed");
	});

	it("marks every task failed when the call itself failed", () => {
		const view = readDelegateFanout({
			errorText: "delegation fan-out failed: no agent runner",
			input,
			state: "output-error",
		});
		expect(view.state).toBe("failed");
		expect(view.error).toBe("delegation fan-out failed: no agent runner");
		expect(view.failed).toBe(3);
	});

	it("marks the tasks stopped when the turn ended before the result", () => {
		const view = readDelegateFanout(
			{ input, state: "input-available" },
			"ready"
		);
		expect(view.state).toBe("stopped");
		expect(view.rows.every((row) => row.state === "stopped")).toBe(true);
	});

	it("has no rows before the tasks have streamed in", () => {
		expect(
			readDelegateFanout({ state: "input-streaming" }, "streaming")
		).toEqual({
			done: 0,
			error: undefined,
			failed: 0,
			rows: [],
			state: "running",
		});
	});
});
