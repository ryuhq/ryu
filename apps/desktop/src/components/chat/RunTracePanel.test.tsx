// The run trace under a reply: a nested span tree from Core, with Gateway audit
// usage joined onto model calls, collapsible rows, and a span detail drawer.
// The conversation's trace is read once and each reply shows its own share.
import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

function span(
	id: string,
	kind: string,
	startedAt: number,
	endedAt: number,
	children: unknown[] = [],
	extra: Record<string, unknown> = {}
) {
	return {
		id: `row-${id}`,
		conversation_id: "run-1",
		kind,
		name: id,
		args_hash: null,
		started_at: startedAt,
		ended_at: endedAt,
		error: null,
		session_id: kind === "model_call" ? "run-1" : null,
		seq: startedAt,
		trace_id: "a".repeat(32),
		span_id: id,
		parent_span_id: null,
		status: "ok",
		agent_id: "agent-1",
		attributes: {},
		normalized_kind: kind,
		depth: 0,
		offset_ms: startedAt - 1000,
		duration_ms: endedAt - startedAt,
		children,
		...extra,
	};
}

const treeBody = {
	format: "tree",
	run_id: "run-1",
	started_at: 1000,
	ended_at: 3000,
	duration_ms: 2000,
	span_count: 4,
	error_count: 1,
	roots: [
		span("assistant", "agent_run", 1000, 3000, [
			span("gpt-test", "model_call", 1100, 1900, [], { depth: 1 }),
			span(
				"search_docs",
				"tool_call",
				2000,
				2500,
				[
					span("auto-recall", "retrieval", 2100, 2200, [], {
						depth: 2,
						attributes: { hits: 2 },
					}),
				],
				{ depth: 1, status: "error", error: "timeout" }
			),
		]),
	],
};

const auditEntries = [
	{
		id: "audit-1",
		session_id: "run-1",
		event_type: "model_call",
		timestamp: new Date(1900).toISOString(),
		model: "gpt-test",
		input_tokens: 1200,
		output_tokens: 300,
		cost_micro_usd: 4500,
		latency_ms: 700,
	},
];

mock.module("@/src/lib/api/gateway.ts", () => ({
	fetchGatewayAudit: async () => ({
		reachable: true,
		entries: auditEntries,
		count: 1,
	}),
}));

const target = {
	token: "t",
	url: "http://core.test",
	fetch: (async () => Response.json(treeBody)) as unknown as typeof fetch,
};

const { createRoot } = await import("react-dom/client");
const { TurnTraceSlot } = await import(
	"@ryu/blocks/desktop/agent-elements/turn-trace-host-context.tsx"
);
const { barGeometry, formatDuration } = await import("./RunTracePanel.tsx");
const { RunTraceProvider } = await import("./TurnRunTrace.tsx");

let root: Root | undefined;
let host: HTMLElement;

beforeEach(() => {
	host = document.body.appendChild(document.createElement("div"));
	root = createRoot(host);
});

afterEach(async () => {
	await act(async () => root?.unmount());
	host.remove();
});

async function settle() {
	for (let i = 0; i < 5; i++) {
		await act(async () => {
			await Promise.resolve();
		});
	}
}

function clickButton(label: string) {
	const button = [...host.querySelectorAll("button")].find((element) =>
		element.textContent?.includes(label)
	);
	if (!button) {
		throw new Error(`no button labelled ${label}`);
	}
	return act(async () => button.click());
}

function turnRows() {
	return host.querySelectorAll('[data-testid="turn-run-trace"]');
}

test("a reply shows its own steps, with joined usage and collapsible rows", async () => {
	await act(async () =>
		root?.render(
			<RunTraceProvider enabled runId="run-1" target={target}>
				<TurnTraceSlot
					isFirstTurn
					isLastTurn
					nextStartedAtMs={null}
					startedAtMs={900}
					turnKey="turn-1"
				/>
			</RunTraceProvider>
		)
	);
	await settle();
	expect(turnRows().length).toBe(1);
	// The agent_run wrapper is the reply itself, so its three spans are the steps.
	expect(host.textContent).toContain("Worked for 2s · 3 steps · 1 failed");
	// Collapsed until asked for: the waterfall is not even mounted.
	expect(host.querySelector('[data-testid="run-trace-waterfall"]')).toBeNull();

	await clickButton("Worked for");
	await settle();
	const rows = () =>
		host.querySelectorAll('[data-testid="trace-waterfall-row"]');
	expect(rows().length).toBe(3);
	expect(host.textContent).toContain("1.5k tokens");
	expect(host.textContent).toContain("$0.0045");

	const collapse = host.querySelectorAll('button[aria-label="Collapse span"]');
	expect(collapse.length).toBe(1);
	await act(async () => (collapse[0] as HTMLButtonElement).click());
	expect(rows().length).toBe(2);

	await clickButton("search_docs");
	const detail = host.querySelector('[data-testid="trace-span-detail"]');
	expect(detail?.textContent).toContain("timeout");
});

test("each reply gets only the spans of its own turn", async () => {
	await act(async () =>
		root?.render(
			<RunTraceProvider enabled runId="run-1" target={target}>
				<TurnTraceSlot
					isFirstTurn
					isLastTurn={false}
					nextStartedAtMs={60_000}
					startedAtMs={900}
					turnKey="turn-1"
				/>
				<TurnTraceSlot
					isFirstTurn={false}
					isLastTurn
					nextStartedAtMs={null}
					startedAtMs={60_000}
					turnKey="turn-2"
				/>
			</RunTraceProvider>
		)
	);
	await settle();
	// The run's only spans started at 1s, so the second reply draws no row.
	expect(turnRows().length).toBe(1);
	expect(host.textContent).toContain("3 steps");
});

test("a surface that hides run detail draws no rows", async () => {
	await act(async () =>
		root?.render(
			<RunTraceProvider enabled={false} runId="run-1" target={target}>
				<TurnTraceSlot
					isFirstTurn
					isLastTurn
					nextStartedAtMs={null}
					startedAtMs={900}
					turnKey="turn-1"
				/>
			</RunTraceProvider>
		)
	);
	await settle();
	expect(turnRows().length).toBe(0);
});

test("bar geometry stays inside the track", () => {
	const node = {
		children: [],
		depth: 0,
		durationMs: null,
		normalizedKind: "tool_call",
		offsetMs: 900,
		span: {} as never,
	};
	expect(barGeometry(node, 1000)).toEqual({ left: 90, width: 10 });
	// A reply's bars are placed from its own first span, not the run's.
	expect(barGeometry({ ...node, durationMs: 50 }, 200, 800)).toEqual({
		left: 50,
		width: 25,
	});
	expect(barGeometry({ ...node, offsetMs: 0, durationMs: 0 }, 1000).width).toBe(
		0.5
	);
	expect(formatDuration(250)).toBe("250ms");
	expect(formatDuration(1500)).toBe("1.50s");
	expect(formatDuration(null)).toBe("in flight");
});
