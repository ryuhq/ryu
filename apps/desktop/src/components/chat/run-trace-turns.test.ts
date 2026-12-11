// Cutting a conversation's run trace into the turns its replies belong to.
import { expect, test } from "bun:test";
import type { RunTraceTree, TraceNode } from "@/src/lib/api/runs.ts";
import { formatWorkedDuration } from "./RunTracePanel-format.ts";
import { sliceTurnTrace, TURN_MATCH_SLACK_MS } from "./run-trace-turns.ts";

const RUN_START = 100_000;

function node(
	name: string,
	startedAt: number,
	endedAt: number | null,
	extra: Partial<TraceNode> = {},
	status: "ok" | "error" | "running" = "ok"
): TraceNode {
	return {
		children: [],
		depth: 0,
		durationMs: endedAt === null ? null : endedAt - startedAt,
		normalizedKind: "tool_call",
		offsetMs: startedAt - RUN_START,
		span: {
			agentId: null,
			argsHash: null,
			attributes: {},
			conversationId: "run-1",
			endedAt,
			error: null,
			id: name,
			kind: "tool_call",
			name,
			parentSpanId: null,
			seq: startedAt,
			sessionId: null,
			spanId: name,
			startedAt,
			status,
			traceId: null,
		},
		...extra,
	};
}

function tree(roots: TraceNode[]): RunTraceTree {
	return {
		durationMs: null,
		endedAt: null,
		errorCount: 0,
		roots,
		runId: "run-1",
		spanCount: roots.length,
		startedAt: RUN_START,
	};
}

// Two turns: the first sent at +0s, the second at +60s.
const FIRST = RUN_START;
const SECOND = RUN_START + 60_000;

const twoTurns = tree([
	node("model-a", FIRST + 200, FIRST + 1200),
	node("read_file", FIRST + 1300, FIRST + 4200, {}, "error"),
	node("model-b", SECOND + 100, SECOND + 900, {
		usage: {
			auditId: "a",
			costMicroUsd: 4500,
			inputTokens: 1200,
			latencyMs: 700,
			model: "m",
			outputTokens: 300,
		},
	}),
]);

test("a turn takes the spans that started inside its window", () => {
	const first = sliceTurnTrace(twoTurns, {
		isFirstTurn: true,
		nextStartedAtMs: SECOND,
		startedAtMs: FIRST,
	});
	expect(first?.steps.map((step) => step.span.name)).toEqual([
		"model-a",
		"read_file",
	]);
	expect(first?.stepCount).toBe(2);
	expect(first?.errorCount).toBe(1);
	// First span start to last span end, not the turn's wall-clock gap.
	expect(first?.durationMs).toBe(4000);
	expect(first?.originOffsetMs).toBe(200);

	const second = sliceTurnTrace(twoTurns, {
		isFirstTurn: false,
		nextStartedAtMs: null,
		startedAtMs: SECOND,
	});
	expect(second?.steps.map((step) => step.span.name)).toEqual(["model-b"]);
	expect(second?.tokens).toBe(1500);
	expect(second?.costMicroUsd).toBe(4500);
	expect(second?.modelCalls).toBe(1);
	expect(second?.originOffsetMs).toBe(60_100);
});

test("a span that starts just before its message still belongs to it", () => {
	const skewed = tree([
		node("early", SECOND - TURN_MATCH_SLACK_MS + 1, SECOND + 500),
	]);
	const first = sliceTurnTrace(skewed, {
		isFirstTurn: true,
		nextStartedAtMs: SECOND,
		startedAtMs: FIRST,
	});
	const second = sliceTurnTrace(skewed, {
		isFirstTurn: false,
		nextStartedAtMs: null,
		startedAtMs: SECOND,
	});
	expect(first).toBeNull();
	expect(second?.stepCount).toBe(1);
});

test("the first turn also takes spans from before its message", () => {
	const early = tree([node("warmup", FIRST - 30_000, FIRST - 29_000)]);
	const first = sliceTurnTrace(early, {
		isFirstTurn: true,
		nextStartedAtMs: null,
		startedAtMs: FIRST,
	});
	expect(first?.stepCount).toBe(1);
	// A later page of history must not claim the spans of turns it cannot see.
	const paged = sliceTurnTrace(early, {
		isFirstTurn: false,
		nextStartedAtMs: null,
		startedAtMs: FIRST,
	});
	expect(paged).toBeNull();
});

test("an undated turn draws nothing unless it opens the conversation", () => {
	expect(
		sliceTurnTrace(twoTurns, {
			isFirstTurn: false,
			nextStartedAtMs: null,
			startedAtMs: null,
		})
	).toBeNull();
	expect(
		sliceTurnTrace(twoTurns, {
			isFirstTurn: true,
			nextStartedAtMs: null,
			startedAtMs: null,
		})?.stepCount
	).toBe(3);
});

test("nested spans count as steps and an open span marks the turn running", () => {
	const nested = tree([
		node("agent", FIRST + 100, FIRST + 5000, {
			children: [
				node("model", FIRST + 200, FIRST + 900, { depth: 1 }),
				node("tool", FIRST + 1000, null, { depth: 1 }, "running"),
			],
		}),
	]);
	const slice = sliceTurnTrace(nested, {
		isFirstTurn: true,
		nextStartedAtMs: null,
		startedAtMs: FIRST,
	});
	expect(slice?.stepCount).toBe(3);
	expect(slice?.running).toBe(true);
	expect(slice?.durationMs).toBe(4900);
});

const WHOLE_CHAT = {
	isFirstTurn: true,
	nextStartedAtMs: null,
	startedAtMs: FIRST,
};

function agentRun(
	children: TraceNode[],
	status: "ok" | "error" = "ok"
): TraceNode {
	const run = node("ryu", FIRST + 100, FIRST + 9000, { children }, status);
	return {
		...run,
		normalizedKind: "agent_run",
		span: { ...run.span, kind: "agent_run" },
	};
}

test("the turn's run wrapper is the reply, not one of its steps", () => {
	const slice = sliceTurnTrace(
		tree([
			agentRun([
				node("model", FIRST + 200, FIRST + 900, { depth: 1 }),
				node("read_file", FIRST + 1000, FIRST + 1400, { depth: 1 }),
			]),
		]),
		WHOLE_CHAT
	);
	expect(slice?.steps.map((step) => step.span.name)).toEqual([
		"model",
		"read_file",
	]);
	expect(slice?.stepCount).toBe(2);
	// Rows start at the edge even though the steps sit one level down.
	expect(slice?.baseDepth).toBe(1);
	// The wrapper still sets the clock: it covers the waits between steps.
	expect(slice?.durationMs).toBe(8900);
	expect(slice?.originOffsetMs).toBe(100);
});

test("a wrapper stays when it is all there is to show", () => {
	const bare = sliceTurnTrace(tree([agentRun([])]), WHOLE_CHAT);
	expect(bare?.steps.map((step) => step.span.name)).toEqual(["ryu"]);
	expect(bare?.stepCount).toBe(1);

	const failed = sliceTurnTrace(
		tree([
			agentRun(
				[node("model", FIRST + 200, FIRST + 900, { depth: 1 })],
				"error"
			),
		]),
		WHOLE_CHAT
	);
	expect(failed?.steps.map((step) => step.span.name)).toEqual(["ryu"]);
	expect(failed?.stepCount).toBe(2);
	expect(failed?.errorCount).toBe(1);
	expect(failed?.baseDepth).toBe(0);
});

test("working time reads in whole units", () => {
	expect(formatWorkedDuration(120, "en")).toBe("1s");
	expect(formatWorkedDuration(8400, "en")).toBe("8s");
	expect(formatWorkedDuration(83_000, "en")).toBe("1m 23s");
	expect(formatWorkedDuration(120_000, "en")).toBe("2m");
	expect(formatWorkedDuration(7_500_000, "en")).toBe("2h 5m");
	expect(formatWorkedDuration(83_000, "ja")).toBe("1分 23秒");
});
