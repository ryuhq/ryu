import { describe, expect, test } from "bun:test";
import {
	buildSubagentGroup,
	collectSubagentRun,
	isSubagentCallPart,
} from "./subagent-group-model.ts";
import type { Loose } from "./subagent-group-read.ts";

// Parts in the shape Core stores them (see the header of the model file).

const STARTED = 1_763_560_000_000;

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

function call(id: string, input: Loose, rest: Loose = {}): Loose {
	return {
		input,
		state: "input-available",
		toolCallId: id,
		type: "tool-Task",
		...rest,
	};
}

function completed(text: string, details?: Loose): Loose {
	return {
		output: {
			output: {
				content: [{ text, type: "text" }],
				...(details && { details }),
			},
			status: "completed",
		},
		state: "output-available",
	};
}

function step(id: string, type: string, input: Loose, state: string): Loose {
	return { input, state, toolCallId: id, type };
}

function finalReply(parentId: string, text: string): Loose {
	return {
		output: { output: text, status: "completed" },
		state: "output-available",
		toolCallId: `${parentId}:out`,
		type: "tool-TaskOutput",
	};
}

function build(parts: Loose[], live = false) {
	const { calls } = collectSubagentRun(parts, 0);
	return buildSubagentGroup(calls, parts, live);
}

const TEXT = { text: "Here is what they found.", type: "text" };

describe("isSubagentCallPart", () => {
	test("is a top-level Task or Agent call", () => {
		expect(isSubagentCallPart(call("t1", {}))).toBe(true);
		expect(isSubagentCallPart({ ...call("t2", {}), type: "tool-Agent" })).toBe(
			true
		);
	});

	test("is not a child row, a call without an id or another tool", () => {
		expect(
			isSubagentCallPart({ ...call("t1:agent-0", {}), type: "tool-Agent" })
		).toBe(false);
		expect(isSubagentCallPart({ input: {}, type: "tool-Task" })).toBe(false);
		expect(
			isSubagentCallPart(step("r1", "tool-Read", {}, "output-available"))
		).toBe(false);
		expect(isSubagentCallPart(TEXT)).toBe(false);
		expect(isSubagentCallPart(null)).toBe(false);
	});
});

describe("collectSubagentRun", () => {
	test("joins calls separated only by their own steps and replies", () => {
		const parts = [
			call("a", {}),
			step("a:0", "tool-Read", {}, "output-available"),
			finalReply("a", "A is done"),
			call("b", {}),
			step("b:0", "tool-Bash", {}, "output-available"),
			TEXT,
		];
		const run = collectSubagentRun(parts, 0);
		expect(run.calls.map((part) => part.toolCallId)).toEqual(["a", "b"]);
		// The steps after the last call are skipped by the transcript itself.
		expect(run.nextIndex).toBe(4);
	});

	test("prose between two calls ends the run", () => {
		const parts = [call("a", {}), TEXT, call("b", {})];
		const run = collectSubagentRun(parts, 0);
		expect(run.calls.map((part) => part.toolCallId)).toEqual(["a"]);
		expect(run.nextIndex).toBe(1);
	});

	test("another tool between two calls ends the run", () => {
		const parts = [
			call("a", {}),
			step("r1", "tool-Read", {}, "output-available"),
			call("b", {}),
		];
		expect(collectSubagentRun(parts, 0).calls).toHaveLength(1);
	});

	test("a step of a call outside the run ends it", () => {
		const parts = [
			call("a", {}),
			step("z:0", "tool-Read", {}, "output-available"),
			call("b", {}),
		];
		expect(collectSubagentRun(parts, 0).calls).toHaveLength(1);
	});

	test("starts where it is told to", () => {
		const parts = [call("a", {}), TEXT, call("b", {}), call("c", {})];
		const run = collectSubagentRun(parts, 2);
		expect(run.calls.map((part) => part.toolCallId)).toEqual(["b", "c"]);
		expect(run.nextIndex).toBe(4);
	});

	test("is empty when the start is not a call", () => {
		const run = collectSubagentRun([TEXT, call("a", {})], 0);
		expect(run.calls).toEqual([]);
		expect(run.nextIndex).toBe(0);
	});
});

describe("a call that records no child processes", () => {
	const input = {
		description: "Audit the parser",
		prompt: "Read src/parser.ts and list every bug.",
		subagent_type: "reviewer",
	};
	const done = [
		call("t1", input, {
			...completed("Summary line"),
			...stamp(STARTED, 42_000),
		}),
		step(
			"t1:0",
			"tool-Read",
			{ file_path: "src/parser.ts" },
			"output-available"
		),
		{
			...step(
				"t1:1",
				"dynamic-tool",
				{ query: "token  stream" },
				"output-error"
			),
			toolName: "custom_lookup",
		},
		step("t1:2", "tool-Bash", { command: "bun test" }, "input-available"),
		finalReply("t1", "## Bugs\n1. Off by one."),
	];

	test("is one row with the call's title, kind, task and time", () => {
		const group = build(done);
		expect(group.rows).toHaveLength(1);
		const row = group.rows[0];
		expect(row?.id).toBe("t1");
		expect(row?.title).toBe("Audit the parser");
		expect(row?.kind).toBe("reviewer");
		expect(row?.prompt).toBe("Read src/parser.ts and list every bug.");
		expect(row?.durationMs).toBe(42_000);
		expect(row?.startedAt).toBe(STARTED);
	});

	test("shows the final reply part, not the call's own summary", () => {
		const row = build(done).rows[0];
		expect(row?.status).toBe("done");
		expect(row?.reply).toBe("## Bugs\n1. Off by one.");
		expect(row?.error).toBe("");
	});

	test("falls back to the call's own text without a final reply part", () => {
		const row = build(done.slice(0, 4)).rows[0];
		expect(row?.reply).toBe("Summary line");
	});

	test("lists the fanned out steps with their state", () => {
		const steps = build(done).rows[0]?.steps ?? [];
		expect(steps.map((entry) => entry.id)).toEqual(["t1:0", "t1:1", "t1:2"]);
		expect(steps.map((entry) => entry.state)).toEqual([
			"done",
			"failed",
			"working",
		]);
		expect(steps[0]?.detail).toBe("src/parser.ts");
		expect(steps[0]?.label).not.toBe("");
		// A tool the registry does not know keeps its own name.
		expect(steps[1]?.label).toBe("custom_lookup");
		expect(steps[1]?.detail).toBe("token stream");
		expect(steps[2]?.detail).toBe("bun test");
	});

	test("cuts a long step detail to one line", () => {
		const parts = [
			call("t1", input),
			step("t1:0", "tool-mystery", { url: "x".repeat(200) }, "input-available"),
		];
		const detail = build(parts, true).rows[0]?.steps[0]?.detail ?? "";
		expect(detail).toHaveLength(80);
		expect(detail.endsWith("…")).toBe(true);
	});

	test("is working while the message streams and stopped once it does not", () => {
		const open = [call("t1", input, stamp(STARTED))];
		expect(build(open, true).rows[0]?.status).toBe("working");
		expect(build(open, true).working).toBe(true);
		const stopped = build(open, false);
		expect(stopped.rows[0]?.status).toBe("stopped");
		expect(stopped.rows[0]?.durationMs).toBeNull();
		expect(stopped.working).toBe(false);
		expect(stopped.finished).toBe(1);
		expect(stopped.done).toBe(0);
	});

	test("a progress update is not the end of the call", () => {
		const progress = [
			call("t1", input, {
				output: { output: { content: [] }, status: "in_progress" },
				state: "output-available",
			}),
		];
		expect(build(progress, true).rows[0]?.status).toBe("working");
		expect(build(progress, true).rows[0]?.reply).toBe("");
		expect(build(progress, false).rows[0]?.status).toBe("stopped");
	});

	test("a failed call shows its error and no reply", () => {
		const failed = [
			call("t1", input, { errorText: "model refused", state: "output-error" }),
		];
		const row = build(failed).rows[0];
		expect(row?.status).toBe("failed");
		expect(row?.error).toBe("model refused");
		expect(row?.reply).toBe("");
	});

	test("a call that was cancelled reads as stopped", () => {
		const cancelled = [
			call("t1", input, {
				errorText: "The operation was aborted",
				state: "output-error",
			}),
		];
		expect(build(cancelled).rows[0]?.status).toBe("stopped");
	});

	test("a failed child row fails a call that reports success", () => {
		const parts = [
			call("t1", input, completed("Subagent failed: exit code 1")),
			{
				...step("t1:agent-0", "tool-Agent", {}, "output-error"),
				errorText: "exit code 1",
			},
		];
		const row = build(parts).rows[0];
		expect(row?.status).toBe("failed");
		expect(row?.error).toBe("exit code 1");
		expect(row?.reply).toBe("");
		// The child row is the subagent itself, not a step it took.
		expect(row?.steps).toEqual([]);
	});

	test("a call with neither description nor prompt has an empty title", () => {
		expect(build([call("t1", {})], true).rows[0]?.title).toBe("");
	});
});

describe("a call that records its child processes", () => {
	const tasks = {
		tasks: [
			{ agent: "researcher", task: "Find the callers. Then stop." },
			{ agent: "tester", task: "Run the tests" },
			{ agent: "writer", task: "Write the notes" },
		],
	};
	function results(third: Loose): Loose {
		return {
			mode: "parallel",
			results: [
				{
					agent: "researcher",
					exitCode: 0,
					messages: [
						{
							content: [{ text: "Three callers.", type: "text" }],
							role: "assistant",
						},
					],
					ryuSteps: [
						{ id: "agent-0", name: "Agent", status: "completed" },
						{ input: { pattern: "parse(" }, name: "grep", status: "completed" },
						{ input: { path: "src/a.ts" }, name: "read", status: "failed" },
						{ input: { command: "ls" }, name: "bash", status: "running" },
					],
					stopReason: "stop",
					task: "Find the callers. Then stop.",
				},
				{
					agent: "tester",
					errorMessage: "bun exited with 1",
					exitCode: 1,
					messages: [],
					task: "Run the tests",
				},
				{ agent: "writer", messages: [], task: "Write the notes", ...third },
			],
		};
	}
	const running = {
		output: {
			output: { content: [], details: results({ exitCode: -1 }) },
			status: "in_progress",
		},
		state: "output-available",
	};
	const lifecycle = [
		{
			...step("p1:agent-0", "tool-Agent", {}, "output-available"),
			...stamp(STARTED + 5, 9000),
		},
		{
			...step("p1:agent-1", "tool-Agent", {}, "output-error"),
			...stamp(STARTED + 6, 4000),
		},
		step("p1:agent-2", "tool-Agent", {}, "input-available"),
	];

	test("is one row per child, in the order they were asked", () => {
		const group = build(
			[call("p1", tasks, { ...running, ...stamp(STARTED) }), ...lifecycle],
			true
		);
		expect(group.rows.map((row) => row.id)).toEqual([
			"p1:agent-0",
			"p1:agent-1",
			"p1:agent-2",
		]);
		expect(group.rows.map((row) => row.kind)).toEqual([
			"researcher",
			"tester",
			"writer",
		]);
		expect(group.rows.map((row) => row.title)).toEqual([
			"Find the callers",
			"Run the tests",
			"Write the notes",
		]);
		expect(group.rows.map((row) => row.status)).toEqual([
			"done",
			"failed",
			"working",
		]);
		expect(group.done).toBe(1);
		expect(group.finished).toBe(2);
		expect(group.working).toBe(true);
	});

	test("each row carries its own reply, error, time and steps", () => {
		const [first, second, third] = build(
			[call("p1", tasks, { ...running, ...stamp(STARTED) }), ...lifecycle],
			true
		).rows;
		expect(first?.reply).toBe("Three callers.");
		expect(first?.durationMs).toBe(9000);
		expect(first?.steps.map((entry) => entry.state)).toEqual([
			"done",
			"failed",
			"working",
		]);
		expect(first?.steps.map((entry) => entry.detail)).toEqual([
			"parse(",
			"src/a.ts",
			"ls",
		]);
		expect(second?.error).toBe("bun exited with 1");
		expect(second?.reply).toBe("");
		expect(second?.durationMs).toBe(4000);
		// A running child without its own stamp started with the call.
		expect(third?.startedAt).toBe(STARTED);
		expect(third?.durationMs).toBeNull();
		expect(third?.steps).toEqual([]);
	});

	test("an unfinished child is stopped once nothing is streaming", () => {
		const group = build([call("p1", tasks, running), ...lifecycle], false);
		expect(group.rows[2]?.status).toBe("stopped");
		expect(group.rows[2]?.startedAt).toBeNull();
		expect(group.working).toBe(false);
		expect(group.finished).toBe(3);
	});

	test("an unfinished child of a closed call is stopped even while streaming", () => {
		const closed = completed("2 of 3 done", results({ exitCode: -1 }));
		const group = build([call("p1", tasks, closed)], true);
		expect(group.rows[2]?.status).toBe("stopped");
	});

	test("an aborted child is stopped, not failed", () => {
		const closed = completed(
			"aborted",
			results({ exitCode: 1, stopReason: "aborted" })
		);
		expect(build([call("p1", tasks, closed)]).rows[2]?.status).toBe("stopped");
	});

	test("a single recorded child keeps the call as its row", () => {
		const details = {
			mode: "single",
			results: [
				{
					agent: "reviewer",
					exitCode: 0,
					messages: [],
					ryuSteps: [],
					task: "Check the diff for mistakes.",
				},
			],
		};
		const parts = [
			call(
				"s1",
				{ description: "Review the diff", subagent_type: "general" },
				{ ...completed("Looks fine", details), ...stamp(STARTED, 1500) }
			),
			step("s1:0", "tool-Read", { file_path: "a.ts" }, "output-available"),
			finalReply("s1", "No mistakes found."),
		];
		const row = build(parts).rows[0];
		expect(row?.id).toBe("s1");
		expect(row?.title).toBe("Review the diff");
		expect(row?.kind).toBe("reviewer");
		expect(row?.prompt).toBe("Check the diff for mistakes.");
		expect(row?.durationMs).toBe(1500);
		// No transcript of its own: the final reply part and the fanned out steps.
		expect(row?.reply).toBe("No mistakes found.");
		expect(row?.steps.map((entry) => entry.id)).toEqual(["s1:0"]);
	});
});

describe("several calls in one run", () => {
	test("rows follow the calls in order", () => {
		const parts = [
			call("a", { description: "First" }, completed("one")),
			call("b", { description: "Second" }, completed("two")),
			finalReply("b", "two, in full"),
		];
		const group = build(parts);
		expect(group.rows.map((row) => row.title)).toEqual(["First", "Second"]);
		expect(group.rows.map((row) => row.reply)).toEqual(["one", "two, in full"]);
		expect(group.done).toBe(2);
		expect(group.finished).toBe(2);
	});
});
